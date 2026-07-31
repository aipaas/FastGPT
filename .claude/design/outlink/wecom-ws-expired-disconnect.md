# 修复：企微长连接模式下分享链接过期后未断开连接

## 1. 问题背景

企微发布应用支持两种连接模式：

- **Webhook 模式**（`mode='webhook'`）：每次企微推送是独立 HTTP 请求，在入口 `authOutLinkLimit`（`runtime/auth.ts:79`）校验 `limit.expiredTime`，过期即拒绝，**无连接态需管理**。
- **长连接模式**（`mode='websocket'`）：通过 `@wecom/aibot-node-sdk` 维持 WebSocket 持久连接，连接态由 `connection.ts` + `wsClient.ts` + 分布式锁管理。

### Bug 现象

分享链接（OutLink）设置了 `limit.expiredTime` 过期时间后：

| 行为 | Webhook 模式 | 长连接模式 |
|---|---|---|
| 过期后新消息被拒绝 | ✅ 生效（`authOutLinkLimit` 拦截） | ✅ 生效（新消息同样走 `authOutLinkLimit`） |
| 过期后连接主动断开 | ✅ 无连接态，不涉及 | ❌ **不生效** |

长连接模式下，链接过期后：
1. WebSocket 连接、分布式锁、进程内 `activeClients` Map entry **不会释放**（资源泄漏）。
2. 后台 `status` 仍显示 `online`，与实际可用状态不符（状态不一致）。
3. 30s 健康检查（`connection.ts:165-189`）只看 `app.status === 'online'`，会反复尝试接管这些已过期的 online 渠道（健康检查空转）。

根因：健康检查与锁续期 tick（`onRenewTick`，`connection.ts:85-95`）**只校验 `mode/botId/secret/status`，未校验 `limit.expiredTime`**。

## 2. 设计目标

1. 长连接模式下，`limit.expiredTime` 到期时**主动断开连接**并释放锁/Map 占位。
2. 断开后**不能陷入"断开→重连→又过期→又断开"的死循环**。
3. 用户调整 `expiredTime` 把过期时间改回有效时，连接能**自动恢复**。
4. 多实例安全：依赖抢锁 + DB 状态，不假设保存请求落在哪个实例。
5. 改动最小，复用现有 `onRenewTick` 30s tick 与 `update.ts` 配置变更入口。

## 3. 方案设计

### 3.1 核心思路：新增 `expired` 状态 + 两处改动

OutLink 渠道 `app.status` 现有取值：`connecting` / `online` / `offline` / `error`。
**新增 `expired` 值**，专门表示"因分享链接过期而被断开"，与"用户主动切回 webhook / 删除"导致的 `offline` 区分，避免恢复逻辑误判。

| 时机 | 动作 | 状态流转 |
|---|---|---|
| 锁续期 tick 发现 `expiredTime < now` | 断开连接 + 置 `expired` | `online` → `expired` |
| 用户保存时 `expiredTime` 已恢复有效 + 当前 `expired` | 置 `online`，交给健康检查自愈接管 | `expired` → `online` |

### 3.2 为什么 `expired` 置成后靠健康检查自愈（而非显式 connect）

断开时若保留 `online`，`onDisconnected`（`connection.ts:104-121`）会看到 online → 5s 自动重连 → 下个 tick 又过期 → 又断开，**死循环空转**（最差方案）。

置成 `expired` 后：
- `onDisconnected` 检查 `status !== 'online'` → **不重连**，死循环规避。
- 健康检查只接管 `online` 渠道，不会碰 `expired` → **不会空转接管**。

恢复路径：用户改 `expiredTime` → `update.ts` 把 `expired` 置回 `online` → 健康检查 30s 内抢锁接管重连（带分布式锁，多实例下天然安全，最多延迟 30s）。

> 此方案无需在 `update.ts` 显式调 `connectWecomWs`，只置状态，靠自愈。优点是多实例下抢锁安全；缺点是恢复有 ≤30s 延迟。若需即时生效，可在置 `online` 后追加 `connectWecomWs(shareId)`（本实例抢锁，失败则等健康检查）。

### 3.3 边界与不变量

- **过期断开不影响消息层兜底**：即使连接已断，若有在途消息或时序竞态，`authOutLinkLimit` 仍会拒绝过期消息，双保险。
- **`expired` 状态的渠道不出现在"online 列表"**：健康检查与 `resumeWecomWsConnections` 的查询条件均为 `status: 'online'`（或 `{$in:['online','connecting']}`），不含 `expired`，不会被误接管。
- **切回 webhook / 删除仍走 `offline`**：与现有 `update.ts:108-115` / `delete.ts:32-41` 逻辑不冲突，`expired` 仅由过期逻辑写入。
- **续期时 `expiredTime` 可能被清除（设为永久）**：需把"无 `expiredTime`"视为永久有效，不断开。

## 4. 改动点

### 改动 1：`packages/global/support/outLink/type.ts`

`WecomAppType.status` 类型补 `expired`：

```typescript
// 运行时状态（仅长连接模式使用，不由用户直接填写）
status?: 'connecting' | 'online' | 'offline' | 'error' | 'expired';
```

### 改动 2：`packages/service/support/outLink/wecom/connection.ts` — `onRenewTick`

在配置校验后、锁续期前，增加 `expiredTime` 检查。

**当前**（`connection.ts:85-95`）：
```typescript
onRenewTick: async () => {
  const cur = (await MongoOutLink.findOne(
    { shareId },
    { 'app.botId': 1, 'app.secret': 1, 'app.mode': 1, 'app.status': 1 }
  ).lean()) as unknown as { app: WecomAppType } | null;
  if (!cur || cur.app?.mode !== 'websocket' || cur.app?.status !== 'online') return false;
  if (cur.app?.botId !== botId || cur.app?.secret !== secret) return false;
  return true;
},
```

**改后**：
```typescript
onRenewTick: async () => {
  const cur = (await MongoOutLink.findOne(
    { shareId },
    { 'app.botId': 1, 'app.secret': 1, 'app.mode': 1, 'app.status': 1, limit: 1 }
  ).lean()) as unknown as { app: WecomAppType; limit?: { expiredTime?: Date } } | null;
  if (!cur || cur.app?.mode !== 'websocket' || cur.app?.status !== 'online') return false;
  if (cur.app?.botId !== botId || cur.app?.secret !== secret) return false;

  // 分享链接过期检查：过期则置 expired 并断开（返回 false 触发 disconnect）。
  // 置 expired 而非保留 online，避免 onDisconnected 5s 重连 → 下个 tick 又过期 → 死循环。
  const expiredTime = cur.limit?.expiredTime;
  if (expiredTime && new Date(expiredTime).getTime() < Date.now()) {
    logger.warn('wecom ws outlink expired, disconnecting', { shareId });
    await MongoOutLink.updateOne({ shareId }, { $set: { 'app.status': 'expired' } }).catch(() => {});
    return false;
  }
  return true;
},
```

> `return false` → `wsClient.ts:228-238` 走 `this.disconnect()` + `onDisconnected({kicked:false})`。
> `onDisconnected`（`connection.ts:104-121`）查 status 发现是 `expired`（非 online）→ **不重连**。✅ 死循环规避。

### 改动 3：`projects/app/src/pages/api/support/outLink/update.ts` — 恢复 `expired`

现有逻辑（`update.ts:81-116`）只在 `mode/botId/secret` 变化或切回 webhook 时动 status。需补：**用户只改 `limit.expiredTime`（其它没变）且已从过期恢复有效时**，把 `expired` 置回 `online` 让健康检查自愈接管。

在 `update.ts` 的企微分支内（mode 为 websocket 且配置有效 的分支末尾，`configChanged` 判断之后）追加：

```typescript
// 过期恢复：链接曾因过期置 expired，用户把 expiredTime 改回有效 → 置 online 让健康检查自愈重连。
// 不显式 connectWecomWs：多实例下靠 30s 健康检查抢锁接管最安全（最多延迟 30s）。
// expiredTime 已在本次 save 写入 doc，此处按新值判断。
if (limit?.expiredTime) {
  const expiredTime = new Date(limit.expiredTime);
  if (!isNaN(expiredTime.getTime()) && expiredTime.getTime() >= Date.now()) {
    const cur = (await MongoOutLink.findById(_id, { 'app.status': 1 }).lean()) as any;
    if (cur?.app?.status === 'expired') {
      await MongoOutLink.updateOne(
        { _id },
        { $set: { 'app.status': 'online' } }
      ).catch(() => {});
    }
  }
}
```

> 注意：`expired` 仅由过期逻辑写入，普通切回 webhook 走 `offline`，不会误触发恢复。若用户改 `expiredTime` 同时 `mode/botId/secret` 也变了，`configChanged` 分支会先 `disconnect + 置 online + connectWecomWs`，本段 `cur.app.status` 已是 online，不会重复处理。

## 5. 涉及文件清单

| 文件 | 改动 | 说明 |
|---|---|---|
| `packages/global/support/outLink/type.ts` | 类型补 `expired` | `WecomAppType.status` 增加取值 |
| `packages/service/support/outLink/wecom/connection.ts` | `onRenewTick` 加过期判断 | 断开 + 置 `expired` |
| `projects/app/src/pages/api/support/outLink/update.ts` | 过期恢复置 online | `expired` → `online`，靠健康检查自愈 |

## 6. 状态流转图

```
              保存(mode=ws, botId, secret)
  (无) ──────────────────────────────────────► connecting
                                                    │ onReady
                                                    ▼
                ┌─────────────────────────── online ◄────────────┐
                │                                       │         │
                │ expiredTime 到期(onRenewTick)         │ 用户改回有效 expiredTime
                │ 置 expired + return false              │ update.ts 置 online
                ▼                                       │         │
             expired ───────────────────────────────────┘         │
                │  onDisconnected 见 expired → 不重连(不死循环)    │
                │                                                  │
                │ 用户切回 webhook / 删除(走原有逻辑,置 offline)    │
                ▼                                                  │
             offline                                               │
                                                                   │
   网络断开(onDisconnected,kicked=false) ─见 online─ 5s 重连────────┘
   被踢(kicked=true) ─不重连
   认证失败/建连超时 ─ error
```

## 7. 验证清单

- [ ] 设置 `expiredTime` 为几秒后 → 观察日志 `wecom ws outlink expired, disconnecting`，DB `status` 变 `expired`，连接断开，**无 5s 重连日志**（死循环规避）。
- [ ] 过期状态下发消息 → 被拒绝"分享链接已过期"（消息层兜底）。
- [ ] `expired` 状态下把 `expiredTime` 改为未来时间 → `update.ts` 置 `online`，≤30s 健康检查接管重连，`status` 回 `online`，消息恢复正常。
- [ ] `expiredTime` 改为未来 + 同时改 `botId` → 走 `configChanged` 重连分支，不重复处理。
- [ ] 清空 `expiredTime`（永久）→ `onRenewTick` 不触发断开，连接保持。
- [ ] 多实例：A 实例持有连接并过期断开置 `expired`；B 实例健康检查不接管 `expired`；用户恢复后任意实例健康检查抢锁接管。
- [ ] 删除渠道 / 切回 webhook → 仍置 `offline`，与 `expired` 互不影响。

## 8. 风险与回滚

- **风险低**：仅长连接模式新增一条过期断开路径，Webhook 模式完全不受影响。
- **回滚**：还原 `onRenewTick` 与 `update.ts` 改动即可；`expired` 状态值即便残留，因健康检查不接管它，最坏是过期渠道保持断开（与不修时相反——不修是连着，回滚后是断着），不影响功能正确性。
