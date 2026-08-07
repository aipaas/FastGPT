# 数据集解析卡死加固 开发文档

日期：2026-08-06（范围收窄 2026-08-07）
状态：已确认（范围：仅文档解析相关，不涉及 parse 之外的通用逻辑）
前置：需求分析文档 `dataset-parse-stuck-hardening-需求分析文档.md`

## 1. 修改目标（范围限定：只动文档解析相关）

1. **源头防护**：parse 任务处理期间心跳续租 lockTime，避免对仍在处理的任务并发重取（防 OOM）。
2. **解析状态显示**：listV2 将终态（retryCount<=0）卡死任务计入错误，UI 显示 error 而非永远"解析中"。

不修改 parse 之外的其他训练模式（chunk/qa/vector 等）的统计、重试、展示逻辑。

## 2. 修改清单

### 2.1 parse 任务心跳续租（源头防护）

`projects/app/src/service/core/dataset/queues/datasetParse.ts` `runParseQueue`：

- 拿到 data 后（checkTeamAiPointsAndLock 之前）启动心跳定时器：
  ```
  心跳间隔 = clamp(timeout * 60 * 1000 / 2, 30s, 5min)
  ```
  timeout 为 `customPdfParse.timeout`（默认 10 分钟 → 心跳 5 分钟封顶）。
- 心跳动作：`MongoDatasetTraining.updateOne({ _id: data._id }, { $set: { lockTime: new Date() } })`，失败仅告警不抛出。
- 所有退出路径停止心跳：checkTeamAiPointsAndLock 失败、dataset/collection 缺失、sourceReadType 为 null、try 成功、catch 失败；并在 while 循环外 `finally` 兜底清理，防止泄漏。
- 心跳只刷新 lockTime，不递减 retryCount；重取（崩溃恢复）仍由 `retryCount>0 && lockTime<=now-timeout` 驱动。

**效果**：
- 正常处理：lockTime 持续刷新 → 其他 cron worker 的 filter 不匹配 → 不会并发重取。
- 进程崩溃：心跳停止 → timeout 后任务被重取（retryCount 递减）→ 崩溃恢复保留。
- 失败快速重试：catch 分支先停心跳，再设 `lockTime = now - 10min` → 下次 cron 立即重取。

### 2.2 listV2 解析状态显示

`projects/app/src/pages/api/core/dataset/collection/listV2.ts`：

| 位置 | 改动 |
|---|---|
| `getErrorCountMap` $match | 删 `errorMsg: { $exists: true }`，终态（retryCount<=0）即计入错误数 |
| `getFileStatus` error 分支 | error 判断新增 `errorCount >= trainingAmount`：所有 training 记录均终态即 error，覆盖 parse 崩溃前已建成部分 Data 的卡死场景，避免永远"解析中" |

**理由**：retryCount=0 表示任务不再被 pick up（终态）。成功任务走 `deleteOne`，不会残留；残留即失败/卡死。进程崩溃时 errorMsg 可能未写入，但任务已终态。该改动仅影响 listV2 列表的状态/错误数展示，不改变其他训练模式的统计口径。

## 3. 已评估但按范围要求撤销的改动（不在本次提交内）

以下通用逻辑改动经评估会影响 parse 之外的其他训练模式，已撤销：

- 6 处统计口径中的其余 5 处：`mq.ts`、`detail.ts`、`trainingDetail.ts`、`getTrainingError.ts`、`getDatasetTrainingQueue.ts`
- `updateTrainingData.ts`"重试全部"过滤条件
- 前端错误弹窗空 errorMsg 兜底 3 处

## 4. 不修改项

- `markParseEnd` / `markIndexingEnd`（`training/utils.ts`）：用 `retryCount > 0` 判断"是否还有活跃任务"，与本次口径无关。
- generateVector / generateQA 等其他队列的重取逻辑：本次聚焦 parse 队列（问题场景），其他队列若存在同型缺陷，后续单独评估。
- 不新增 i18n 文案。

## 5. 测试计划

- `pnpm lint` 检查涉及文件；`tsc --noEmit` 验证类型（依赖 `@wecom/aibot-node-sdk` 缺失为既有错误）。
- 由于依赖 MongoDB 与运行环境，解析状态口径改动建议在测试/线上库验证：构造 retryCount=0 无 errorMsg 的 parse training 记录，确认 listV2 对对应 collection 返回 error 状态。
