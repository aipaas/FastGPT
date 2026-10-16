# BullMQ Worker 自愈与看门狗设计（修复统计队列静默卡死）

> 状态：已实施（分支 bjq-fix-bug）
> 日期：2026-10-16
> 关联故障：2026-09-15 起 collectionUpdate 等全部 BullMQ 队列 worker 静默死亡约一个月，知识库文件列表统计（分块数/状态）冻结，文件永远显示"排队中"。重启后 2847 条积压 job 自动排空，数据恢复。

---

## 1. 背景与故障回顾

### 1.1 故障时间线（+08:00）

| 时间 | 事件 |
| --- | --- |
| 09-12 09:43 | 应用滚动更新，BullMQ worker 全部就绪，统计正常写入 |
| 09-15 15:29 | Redis 连接抖动，断连告警 |
| 09-15 16:16 | `Failed to refresh slots cache` 超时 ×14（ioredis Cluster 槽位刷新失败） |
| 09-15 19:04 | **最后一次**统计成功写入（statsUpdatedAt） |
| 09-15 20:18-20:19 | 重连波次，连接层显示恢复 |
| 09-15 之后 | worker 消费循环死亡且无自愈、无告警；队列只进不出 |
| 10-16 | 发现故障：collectionUpdate delayed 积压 2847 条，全部过期未消费 |
| 10-16 重启后 | worker 重建，积压数分钟内全部排空，统计回填，闭环 |

### 1.2 故障特征

- 进程存活、HTTP 正常、AI 训练主流程（Mongo change-stream 驱动）完全正常 → 高度隐蔽；
- 所有 BullMQ worker 同时死亡，且**没有任何日志、没有 crash、没有重启**；
- 连接层显示"ready"，但消费永远不再发生。

---

## 2. 根因定位（代码层面）

### 2.1 BullMQ 5.63.0 源码机制（已解包核实）

```js
// worker.js 构造函数（autorun 默认 true）：
if (this.opts.autorun) {
  this.run().catch(error => this.emit('error', error));   // ← 唯一的兜底
}

// worker.js run()：
async run() {
  ...
  this.running = true;
  ...
  this.mainLoopRunning = this.mainLoop(client, bclient);
  await this.mainLoopRunning;
  ...
  finally {
    this.running = false;    // ← 循环退出后 running 归位，无人知晓
  }
}

// isRunning() 是同步属性读取：
isRunning() { return this.running; }
```

**结论：`run()` 主循环一旦因异常退出，BullMQ 只会 emit 一次 `error` 事件，`running` 静默归 false，之后永远不再消费，也不会触发 `closed` 事件。**

### 2.2 FastGPT 现有自愈逻辑及其覆盖范围

`packages/service/common/bullmq/index.ts` 的 `getWorker()`：

| 现有机制 | 覆盖的故障 | 未覆盖的故障 |
| --- | --- | --- |
| `worker.on('closed')` → 重建 worker（无限重试） | 主动 close 后 | run 循环异常退出**不触发 closed** ✗ |
| `worker.on('paused')` → 1s 后 resume | 队列被暂停 | 不适用 |
| `worker.on('error')` → 仅打日志 | —— | **这正是 9/15 的死亡路径：只记日志，无人重启** ✗ |
| ioredis `retryStrategy` 永久重试 | 连接断开重连 | 连接恢复 ≠ 消费循环恢复 ✗ |

**根因一句话：连接自愈（ioredis 层）与循环自愈（BullMQ worker 层）之间缺少一环——循环死了没有任何机制重新拉起，且没有任何告警。**

另：本次故障的触发面是 ioredis **Cluster 模式**（当前实际只有 1 个节点）。Cluster 模式下槽位刷新失败会**直接 reject 命令**（`Failed to refresh slots cache`），绕过 `maxRetriesPerRequest: null` 的无限等待语义，这是 standalone 模式没有的故障面。精确到行号的死亡路径难以 100% 还原（集群故障期间的异常组合复杂），因此本设计**不依赖对单一异常路径的精确修补，而是采用行为级看门狗兜底**。

---

## 3. 目标与非目标

### 目标

1. worker run 循环异常退出后，**分钟级自动重建**，无需人工重启；
2. "循环假活但不再消费"的僵尸状态可被**检测、告警并自愈**；
3. 同类 Redis 抖动后，系统在可观测的短时间内恢复消费能力；
4. 修复本身零配置变更、对现有 9+ 队列透明。

### 非目标

- 不改造训练主流程（Mongo change-stream，未受影响）；
- 不解决 Redis 服务端的抖动本身（另立运维项：排查 9/15 抖动根源、评估 Cluster 单节点架构）;
- 不引入外部队列系统。

---

## 4. 方案设计（三层防线）

### 4.1 总览

```
┌─────────────────────────────────────────────────────────┐
│ L1 run-loop 看门狗（30s）                                │
│    worker.isRunning() === false 且非关闭中 → 强制重建     │
│    覆盖：run() 异常退出（9/15 的死亡路径）                 │
├─────────────────────────────────────────────────────────┤
│ L2 消费停滞看门狗（60s）                                  │
│    wait/active 有积压但 lastProgressAt 超 10min          │
│    （含 delayed 头部 job 已过期）→ 告警 + 强制重建        │
│    覆盖：循环假活、连接半死、任何未知的僵尸形态            │
├─────────────────────────────────────────────────────────┤
│ L3 连接层加固（降低触发面）                                │
│    TCP keepalive + Cluster 参数收紧 + 单节点部署建议      │
└─────────────────────────────────────────────────────────┘
```

L1 是修复主洞；L2 是行为级兜底，保证无论未来出现什么新的僵尸形态，最迟 10 分钟被发现并自愈。

### 4.2 L1：run-loop 看门狗

**位置**：`packages/service/common/bullmq/index.ts`

**实现**：

```ts
// 全局单例看门狗（首次 getWorker 时启动）
const WORKER_WATCHDOG_INTERVAL_MS = 30_000;
const WORKER_WATCHDOG_GRACE_MS = 60_000; // 新建 worker 的宽限期，避免误判启动间隙

let watchdogTimer: NodeJS.Timeout | null = null;
const rebuilding = new Set<QueueNames>(); // 幂等互斥：防止 L1/L2/closed 三处同时重建

function startWorkerWatchdog() {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    for (const [name, worker] of workers) {
      // 1) 幂等：已在重建中 / 实例已被替换则跳过
      if (rebuilding.has(name)) continue;
      if (workers.get(name) !== worker) continue;
      // 2) 宽限期保护（刚创建还没进入 run 循环）
      if (Date.now() - (worker as any).__createdAt < WORKER_WATCHDOG_GRACE_MS) continue;

      // 3) 核心判定：run 循环已死且不在正常关闭流程
      if (!worker.isRunning() && !worker.closing) {
        logger.error('BullMQ worker run loop dead, force rebuilding', { name });
        void rebuildWorker(name);
      }
    }
  }, WORKER_WATCHDOG_INTERVAL_MS);
  watchdogTimer.unref?.();
}
```

**重建器（L1/L2/closed 三处共用，保证幂等）**：

```ts
export async function rebuildWorker(name: QueueNames) {
  if (rebuilding.has(name)) return;
  rebuilding.add(name);
  try {
    const old = workers.get(name);
    if (!old) return;
    workers.delete(name); // 先摘除，避免看门狗反复命中同一实例

    // close 挂死保护：10s 强制放弃（连接半死时 close 可能永久挂起）
    await Promise.race([
      old.close().catch(() => {}),
      delay(10_000)
    ]);
    old.removeAllListeners();

    // 复用 getWorker 的创建逻辑（内部含完整事件绑定）
    const fresh = getWorker(name, processorRegistry.get(name)!, workerOptsRegistry.get(name));
    logger.info('BullMQ worker rebuilt', { name });
    return fresh;
  } finally {
    rebuilding.delete(name);
  }
}
```

**配套改造 `getWorker()`**：

1. 新增 `processorRegistry` / `workerOptsRegistry`（`Map<QueueNames, {processor, opts}>`），创建 worker 时登记——重建时无需各业务模块重新传入 processor；
2. 现有 `'closed'` 重启处理器改为调用 `rebuildWorker()`（保留其循环重试语义，增加指数退避 1s→2s→4s…上限 30s）；
3. worker 实例上记录 `__createdAt`；
4. 首次 `getWorker` 时启动看门狗；
5. `'error'` 事件处理器**保持只记日志不变**（L1 看门狗会在 30s 内接管，不需要在 error 回调里盲目重启，避免风暴）。

**关键取舍——为什么用看门狗而不是在 `error` 回调里直接重建**：
`error` 事件在 Redis 抖动期间会高频触发（9/15 一次故障 14+ 条），回调里重建会造成重建风暴与并发创建；看门狗轮询天然合并风暴，且覆盖"无 error 事件但循环已死"的未知路径。

### 4.3 L2：消费停滞看门狗（行为级兜底）

**位置**：同文件，与 L1 共用一个定时器（60s 节流执行 L2 逻辑）。

**进度追踪**：

```ts
// global.queueProgress: Map<QueueNames, number>，worker 事件驱动更新
newWorker.on('active', () => { queueProgress.set(name, Date.now()) });
newWorker.on('completed', () => { queueProgress.set(name, Date.now()) });
newWorker.on('failed', () => { queueProgress.set(name, Date.now()) });
```

**停滞判定（每 60s）**：

```ts
const QUEUE_STALL_ALARM_MS = 10 * 60_000;

for (const [name, worker] of workers) {
  if (rebuilding.has(name) || worker.paused) continue;
  const counts = await worker.getJobCounts('wait', 'active', 'delayed'); // 1 次 Redis 调用
  const lastProgress = queueProgress.get(name) ?? worker.__createdAt;

  if (counts.wait === 0 && counts.active === 0 && counts.delayed === 0) {
    queueProgress.set(name, Date.now()); // 空队列 = 无从判断，刷新基线
    continue;
  }
  if (Date.now() - lastProgress < QUEUE_STALL_ALARM_MS) continue;

  // 区分两类积压：
  if (counts.wait > 0 || counts.active > 0) {
    // 有待取/在途 job 却 10 分钟无任何进度 → 必然异常
    logger.error('BullMQ queue stall detected (wait/active backlog), force rebuilding', {
      name, counts, idleMs: Date.now() - lastProgress
    });
    void rebuildWorker(name);
    continue;
  }
  // 仅 delayed 有量：检查头部 job 是否已过期（9/15 形态：delayed 全部 overdue 但 wait=0）
  if (counts.delayed > 0 && await hasOverdueDelayedJob(name)) {
    logger.error('BullMQ queue stall detected (overdue delayed jobs), force rebuilding', {
      name, counts, idleMs: Date.now() - lastProgress
    });
    void rebuildWorker(name);
  }
}

// 头部过期检查：只取 1 条，成本可控
async function hasOverdueDelayedJob(name: QueueNames) {
  const queue = queues.get(name);
  const jobs = await queue?.getDelayed(0, 0);
  const job = jobs?.[0];
  return !!job && job.timestamp + job.delay < Date.now() - 60_000;
}
```

**误报防护**：
- 空队列（三类计数全 0）只刷新基线不告警——定时类队列（wechatPoll 长周期、eval 系列）常态为空；
- 仅 delayed 且头部未过期 → 正常的延迟调度，不动；
- `delayed 2847 条全部过期 + wait=0` 的 9/15 实际形态由 overdue 检查覆盖；
- 每队列每 60s 一次 `getJobCounts`（pipeline、1 次往返）+ 过期检查时 1 次 `getDelayed(0,0)`，9 个队列的常态开销可忽略。

### 4.4 L3：连接层加固

**位置**：`packages/service/common/redis/connection.ts`

1. `REDIS_BASE_OPTION` 增加：

```ts
keepAlive: 30_000,   // TCP 保活，防 NAT/代理静默踢长连接（proxy 5min 踢连接问题的通用缓解）
enableReadyCheck: true,
```

2. Cluster 模式参数收紧（`createRedisConnection` 的 clusterOptions）：

```ts
slotsRefreshTimeout: 5_000,  // 槽位刷新超时从默认值收紧，快速失败进入重连
```

3. **部署建议（运维项，非本次代码）**：当前 `REDIS_CLUSTER_NODES` 只配了 1 个节点——单节点 Cluster 不提供任何高可用收益，却引入了槽位刷新这一额外故障面（9/15 的触发点）。建议评估切为 standalone 模式（`REDIS_URL` 直连 leader/proxy），仅改环境变量，代码两模式均支持。

### 4.5 涉及文件与改动点汇总

| 文件 | 改动 |
| --- | --- |
| `packages/service/common/bullmq/watchdog.ts` | 核心改动（新文件）：QueueNames/queues/getQueue/defaultWorkerOpts 迁入 + getWorker 重构（processor/opts 登记、progress 基线、closed 处理器）、rebuildWorker、L1/L2 看门狗、退避 |
| `packages/service/common/bullmq/index.ts` | 改为纯 re-export 门面（`export * from './watchdog'` + bullmq），保持对外 API 兼容；拆分为独立文件是为了让单测绕过 test/mocks 的全局 mock 直接导入真实实现 |
| `packages/service/common/bullmq/type.ts` | global 声明补充 workerRegistry / queueProgress / rebuildingWorkers / workerWatchdogTimer |
| `packages/service/common/redis/connection.ts` | keepAlive / slotsRefreshTimeout |
| `packages/service/test/common/bullmq/workerWatchdog.test.ts` | 新增：16 个单测（checkWorkerHealth 纯函数 6 个 + 集成 10 个），走独立配置 `test/watchdog.vitest.config.mts`（不依赖 MongoDB 等基础设施 mock） |
| `vitest.config.mts` / `test/watchdog.vitest.config.mts` | watchdog 测试目录从根配置排除，新增专用配置 |
| `projects/app/src/service/common/bullmq/index.ts` | 无改动（initBullMQWorkers 透明受益） |
| 各业务 worker 模块（mq.ts 等） | 无改动（getWorker 签名不变） |

---

## 5. 验证方案

### 单元测试（`test/` 或就近目录）

1. L1：mock worker 实例 `isRunning()=false`、`closing=false` → 触发一轮看门狗 → 断言 rebuildWorker 被调用、`rebuilding` 互斥生效；
2. L1 宽限期：`__createdAt` 距今 <60s → 不触发；
3. L2：mock `getJobCounts` 返回 `{wait: 5, active: 0, delayed: 0}` + lastProgress 超时 → 重建被调用；仅 `{delayed: N}` 且头部未过期 → 不触发；
4. rebuildWorker：close 挂起（永不 resolve）→ 10s 后放弃并成功创建新 worker；
5. 幂等：closed 事件与看门狗同帧触发 → 仅一次重建。

### 手工故障注入（测试环境）

1. **复现原始死亡**：测试环境 kill Redis 约 60s 再恢复 → 观察连接恢复后消费是否恢复；若 run 循环死亡，30s 内看门狗日志出现 `run loop dead` 并自动重建；
2. **僵尸模拟**：`redis-cli CLIENT KILL TYPE normal`（截断 worker 阻塞连接）→ 验证重连与恢复；
3. **挂起注入**：iptables drop Redis 端口（不 reset）→ 验证 L2 在 10 分钟内检测并告警。

### 生产验证（本次故障环境的回归项）

重启后 24h 检查：无 `stall detected` 告警、`collectionUpdate` 事件流持续有 `completed`、`statsUpdatedAt` 持续更新。

---

## 6. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 看门狗误判（启动间隙、暂停态） | 宽限期 + `closing/paused` 判断 + 幂等互斥 |
| close() 挂死导致重建卡住 | `Promise.race` 10s 强制放弃，旧实例泄漏仅在极端场景发生并留有 error 日志 |
| Redis 抖动期间重建风暴 | 看门狗轮询合并 + rebuilding 互斥 + closed 重启指数退避 |
| `getJobCounts` 增加Redis 压力 | 9 队列 × 1 次/分钟，可忽略；异常时也仅多 1 次 getDelayed(0,0) |
| worker 实例泄漏（重复重建） | `workers.get(name) !== worker` 身份校验 + 先 delete 后重建 |
| 重建瞬时消费间隙 | 单队列秒级间隙，job 留在 wait，无丢失 |

---

## 7. TODO

- [x] 1. `getWorker` 重构：processor/opts 登记表 + workerCreatedAt + 启动看门狗（watchdog.ts）
- [x] 2. `rebuildWorker` 实现（幂等互斥 + close 超时保护 + 指数退避）
- [x] 3. L1 run-loop 看门狗
- [x] 4. L2 消费停滞看门狗（进度追踪 + getJobCounts + overdue-delayed 检查）
- [x] 5. L3 连接加固：keepAlive / slotsRefreshTimeout（connection.ts）
- [x] 6. 单元测试（16 个用例全部通过：`pnpm vitest run -c test/watchdog.vitest.config.mts`）
- [ ] 7. 测试环境故障注入验证
- [ ] （独立项）运维：排查 9/15 Redis 抖动根源；评估 Cluster 单节点 → standalone 切换
