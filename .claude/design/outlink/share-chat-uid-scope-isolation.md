# 分享链接：身份与会话的作用域隔离

- 关联问题提交：`dbb4641db050545b6d27854e87ad2a2f612cbacf`（[AI-COMMIT][FIX] 修复分享链接免密登录关闭时对话日志使用者显示为 shareChat 而非用户名）
- 引入副作用的提交：`2b9d59ba8`（新增 `share.tsx:514-518` 的匿名身份"自愈重置"分支）
- 工作分支：`c:\code\FastGPT` / `develop-1.5.0-fix`
- 日期：2026-09-11
- 状态：待实施

## 1. 问题现象

同一部署、同一浏览器：

1. 打开**免密登录开启**的链接（应用 A）聊一句 → 对话 A，此时 `outLinkUid = shareChat-X`
2. 同一浏览器打开**免密登录关闭**的链接（应用 B）→ 要求登录 → 登录成功 → `setLocalUId(tmbId)`
3. 回到第 1 步的链接**刷新** → 报错 `没有权限操作此对话记录`（`ChatErrEnum.unAuthChat`，code 504000），侧边栏历史为空
4. 点「新对话」后恢复正常

## 2. 根因分析

### 2.1 直接链路（代码已验证）

| 步骤 | 代码位置 | 发生了什么 |
| --- | --- | --- |
| ① | `share.tsx:513` | `localUId` 为空 → 生成 `shareChat-X`；对话落库为 `{shareId: A, outLinkUid: 'shareChat-X'}` |
| ② | `share.tsx:566`（dbb4641 引入） | `setLocalUId(tmbId)` —— **覆写了同一个全局 localStorage 槽位** |
| ③ | `share.tsx:514-518`（2b9d59ba8 引入） | 匿名页检测到 `localUId` 不以 `shareChat-` 开头 → **重新生成** `shareChat-Y` |
| ④ | `useChatStore.ts:81-82` | `chatId` 从全局 `lastChatId` 恢复为对话 A 的 `chatId_A` |
| ⑤ | `auth/chat.ts:177` | `chat.outLinkUid ('shareChat-X') !== uid ('shareChat-Y')` → `ChatErrEnum.unAuthChat` |
| ⑥ | 侧边栏 | `getHistories` 按 `{shareId, outLinkUid: 'shareChat-Y'}` 查询 → 空列表 |

补充证据：`useShareChatStore` 没有跨 tab 的 `storage` 监听（`useChatStore` 有），因此**不刷新时**另一个 tab 覆写 localStorage 不会影响当前 tab 的内存值 —— 这正是"只有刷新才炸"的原因。

### 2.2 5-Why

```
匿名链接的对话 A 打不开
  → 为什么？outLinkUid 从 shareChat-X 变成 shareChat-Y
  → 为什么？匿名页"自愈"逻辑发现 localUId 不以 shareChat- 开头，重新生成
  → 为什么？localUId 里存的是另一个链接登录后的 tmbId
  → 为什么？登录路径把 tmbId 写进了 localUId
根因：匿名身份与登录身份被建模成同一个持久化字段（单槽复用），
      而 localUId 的语义是「该浏览器 × 该分享链接的匿名访客身份」，
      存储粒度却是「浏览器全局单值」。两次修复（覆写 / 重置）都在错误的粒度上操作。
```

### 2.3 正交缺陷：`chatId` 跨分享链接串用

`useChatStore.lastChatId` 同样是全局单值，恢复条件只判断 `startsWith(source)`（`useChatStore.ts:81-82`），而所有分享链接的 `source` 都是 `'share'`（`ChatSourceEnum.share = 'share'`），无法区分 `shareId`。

后果：

- **同应用两条链接**：新 tab 打开链接 B 会恢复链接 A 的 `chatId` → `chat.auth` 比对失败 → 一进来就报同样的错（用户所见的「点新对话→正常」正是在绕过它）
- **不同应用两条链接**：不报错，但会用链接 A 的 `chatId` 去写链接 B 应用的对话记录（`MongoChat` 唯一索引是 `{appId, chatId}`，不冲突但语义已乱）

## 3. 方案设计

### 3.1 核心原则

**两种语义不同的身份必须分别存储；分享链接的会话状态必须以 `shareId` 为命名空间。**

### 3.2 身份分离（修 2.1）

- **匿名身份**：继续持久化在 `localUId`（`shareChat-xxx`），**仅免密开启的链接读写**
- **登录身份**：改为组件内存态 `loginUId`，**不写入 localStorage**

取值优先级抽成可单测的纯函数 `getShareChatOutLinkUid`：

```
authToken || customUid || (allowAnonymous === false ? loginUId : localUId) || ''
```

| 场景 | 结果 |
| --- | --- |
| 免密开启链接 A 刷新 | `localUId` 未被污染 = `shareChat-X` → 对话 A 正常 ✅ |
| 免密关闭链接 B 登录 | `loginUId = tmbId` → 日志"使用者"显示用户名（dbb4641 诉求不回归）✅ |
| 链接配置 false→true 变更 | `allowAnonymous=true` 只看 `localUId`，天然干净 ✅ |

`share.tsx:514-518` 的自愈分支**保留**，但语义降级为"清理历史版本（登录身份误写入 `localUId` 的版本）的残留"，正常路径下不再产生该残留。

不采用「`localUIdMap[shareId]` 按链接分 key」：隔离更彻底，但升级后匿名 uid 会变一次，已有匿名对话需要额外迁移才能保住，改动面更大且无必要。

### 3.3 会话作用域隔离（修 2.3）

`useChatStore` 的 `lastChatId: string` 改为：

```ts
/** 各会话作用域各自的上一次会话：scopeKey -> chatId。localStorage 持久化，跨 tab 共享 */
lastChatIdMap: Record<string, string>;
/** 当前标签页所处的会话作用域。sessionStorage 存储，per-tab */
chatScopeKey: string;
```

`setSource(source, scopeKey?)` 新增可选 `scopeKey`，缺省等于 `source`：

| 调用方 | scopeKey |
| --- | --- |
| `chat/share.tsx` | `share:${shareId}` |
| `chatPageContext.tsx`、`app/detail/index.tsx` 等 | 缺省（= `source`） |

`setSource` 新逻辑：

```ts
const key = scopeKey ?? e;
if (!state.chatId) {
  // 当前 tab 还没有会话：恢复该作用域上一次的会话，没有则新建
  state.chatId = state.lastChatIdMap[key] ?? getNanoid(24);
} else if (state.chatScopeKey !== key) {
  // 已处于别的会话作用域（来源改变 / 同来源不同分享链接）：强制新建
  state.chatId = getNanoid(24);
}
state.chatScopeKey = key;
```

行为对照（旧 → 新）：

| 场景 | 旧行为 | 新行为 |
| --- | --- | --- |
| 新 tab，同来源 | 恢复上次会话 | 恢复上次会话（等价） |
| 新 tab，不同来源 | 新建 | 恢复该来源上次会话，无则新建（`lastChatIdMap` 语义更精确） |
| 同 tab 切来源 | 新建 | 新建（等价） |
| 同 tab 内分享链接 A→B | **串用 A 的 chatId** | 新建 ✅ |
| 新 tab 打开分享链接 B | **恢复 A 的 chatId** | 恢复 B 自己的会话 ✅ |

`setChatId` 写入改为 `lastChatIdMap[chatScopeKey] = id`（`chatScopeKey` 为空时回退 `source`，再为空则不写）。

配套改动：

- `createCustomStorage` 的 `sessionKeys` 增加 `chatScopeKey`（与 `source`/`chatId`/`appId` 同为 per-tab 状态），抽成模块级常量并与 `createStorageListener` 共用
- `partialize` 用 `lastChatIdMap` 替代 `lastChatId`；旧字段不再被读取，首次写入时自然从 localStorage 清除，**不做迁移**

## 4. 改动清单

| 文件 | 改动 |
| --- | --- |
| `projects/app/src/web/core/chat/utils.ts` | 新增纯函数 `getShareChatOutLinkUid` |
| `projects/app/src/pages/chat/share.tsx` | 新增 `loginUId` 内存态；两处登录回调改写 `loginUId`；`setSource('share', \`share:${shareId}\`)`；更新自愈分支注释 |
| `projects/app/src/web/core/chat/context/useChatStore.ts` | `lastChatId` → `lastChatIdMap` + `chatScopeKey`；`setSource` 支持 `scopeKey`；`setChatId` 写入 map；`sessionKeys` 抽常量并加 `chatScopeKey` |
| `projects/app/test/web/core/chat/getShareChatOutLinkUid.test.ts` | 新增 |
| `projects/app/test/web/core/chat/context/useChatStore.test.ts` | 适配新结构，新增作用域隔离用例 |

**保持不变的契约**：

- `authToken || customUid` 优先级最高（外部鉴权链接）
- 免密开启链接的 `outLinkUid` 仍为持久化的 `shareChat-xxx`
- 免密关闭链接的 `outLinkUid` 仍为登录用户 `tmbId`（保证日志"使用者"显示用户名）
- 后端无需任何改动：`authChatCrud` 一如既往按 `{shareId, outLinkUid}` 匹配

## 5. 影响面与风险

| 风险 | 评估 |
| --- | --- |
| 正常对话页（`online`/`test`）会话恢复行为变化 | keep `scopeKey = source`，唯一差异是"新 tab 打开不同来源页面会恢复该来源上次会话"。可控，纳入回归 |
| 老用户升级后 `lastChatId` 不再恢复 | 首次进入变成新对话，无数据损失。已确认不做迁移 |
| `extra` 字段 `lastChatId` 残留在 localStorage | persist `merge` 会带进内存但不被读取，首次写入即清除。无害 |
| 登录态不持久化，依赖 `getTokenLogin` 重建 | 免密关闭链接在 `isConfirmed` 前由 `AutoLoginChecker` 挡住渲染，不会以空 `outLinkUid` 发请求。若 `getTokenLogin` 异常且登录回调也拿不到 `tmbId`，会白页（改动前会错误回退到 `shareChat-xxx`，不回退更安全） |

## 6. 验证方案

| 编号 | 场景 | 预期 |
| --- | --- | --- |
| V1 | 复现步骤 1→2→3 | 匿名链接刷新后仍能访问对话 A，侧边栏有记录，无报错 |
| V2 | 免密关闭链接登录后对话 | 日志"使用者"显示用户名（dbb4641 行为不回归） |
| V3 | 免密关闭链接未登录 | 显示登录弹窗，不发起分享鉴权请求 |
| V4 | 带 `authToken` 的链接 | 仍以 `authToken` 作为 `outLinkUid` |
| V5 | 历史残留（localStorage 里是 `tmbId`）打开免密链接 | 重置为新的 `shareChat-xxx` |
| V6 | 免密开启链接，浏览器已登录账号 | 仍使用匿名 `shareChat-xxx` |
| V7 | 同应用两条分享链接 A/B，先 A 后新 tab 开 B | B 不恢复 A 的 `chatId`，各自侧边栏独立 |
| V8 | 同 tab 内 A→B 切链接 | 生成新会话，不串 A 的 `chatId` |
| V9 | 正常对话页切换来源 | 行为与改动前一致（来源改变强制新建） |

## 7. TODO

- [x] T1 新增 `getShareChatOutLinkUid` 纯函数（`web/core/chat/utils.ts`）
- [x] T2 `share.tsx` 增加 `loginUId` 内存态，两处登录回调改写 `loginUId`（移除 `setLocalUId(tmbId)`）
- [x] T3 `share.tsx` 的 `chatHistoryProviderParams` 改用 `getShareChatOutLinkUid`
- [x] T4 `share.tsx` 更新自愈分支注释；`setSource('share', 'share:' + shareId)`
- [x] T5 `useChatStore` 改造：`lastChatIdMap` + `chatScopeKey` + `setSource(scopeKey)` + `setChatId` 写 map
- [x] T6 `useChatStore` 的 `sessionKeys` 抽常量并加 `chatScopeKey`，与 storage 监听共用
- [x] T7 新增单测 `getShareChatOutLinkUid.test.ts`（覆盖 bug 场景与优先级）
- [x] T8 适配 `useChatStore.test.ts` 并新增作用域隔离用例（V7/V8/V9）
- [x] T9 运行局部测试：上述两个测试文件，31/31 通过
- [x] T10 ESLint 0 error（2 个 warning 为改动前既有）；`tsc --noEmit` 无输出
- [ ] T11 按 spec-commit 规范提交，回写修复记录
- [ ] T12 人工回归 V1–V6（需浏览器环境）

## 8. 修复记录

- 改动文件：
  - `projects/app/src/web/core/chat/utils.ts`（新增 `getShareChatOutLinkUid`）
  - `projects/app/src/pages/chat/share.tsx`（`loginUId` 内存态 + 取值改走纯函数 + `setSource` 带 scopeKey）
  - `projects/app/src/web/core/chat/context/useChatStore.ts`（`lastChatId` → `lastChatIdMap` + `chatScopeKey`）
  - `projects/app/test/web/core/chat/getShareChatOutLinkUid.test.ts`（新增）
  - `projects/app/test/web/core/chat/context/useChatStore.test.ts`（适配 + 新增作用域隔离用例）
- Bug 场景测试：`getShareChatOutLinkUid.test.ts` 9/9；`useChatStore.test.ts` 22/22
- 变异验证（确认测试真的能捕获缺陷，而不只是"恰好通过"）：
  - 把 `setSource` 的 `const key = scopeKey ?? e` 改成 `const key = e`（丢弃作用域）→ 恰好 3 个作用域隔离用例失败
  - 把 `getShareChatOutLinkUid` 回退为修复前的 `authToken || customUid || localUId` → 恰好 2 个身份归属用例失败
- 回归测试：`tsc --noEmit` 通过；改动文件 ESLint 0 error
- 未执行：全量测试（本机离线，`test/setup.ts` 与 `test/globalSetup.ts` 都依赖 MongoDB 内存实例，`fastdl.mongodb.org` 不可达）；人工回归 V1–V6 未执行
- 测试执行方式：因上述离线限制，本次用临时聚焦配置 `.claude/vitest.focused.config.mts` 跳过 Mongo 相关 setup，仅加载两个纯前端测试文件
- 残余风险：
  1. `loginUId` 依赖 `getTokenLogin()` / 登录回调返回 `user.team.tmbId`；若该字段缺失（异常会话），免密关闭链接会因 `outLinkUid` 为空而不渲染对话（改动前会回退到 `shareChat-xxx`，属于错误归因，不回退更安全）
  2. 老浏览器 localStorage 里遗留的 `lastChatId` 字段不再被读取，首次写入时自动清除；该用户首次进入会得到新会话而非上次会话

