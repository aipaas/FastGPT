# 数据集解析卡死加固需求分析文档

日期：2026-08-06
状态：草稿（待确认）

## 1. 背景与问题

线上环境（pod `fastgpt-75dd9c8cc7-mcnfx`）上传 448009 行 CSV 时：
- pdf2text 服务端显示解析成功（"Successfully parsed CSV"）
- 但 FastGPT 客户端 UI 永远显示"解析中(0/0)"，不结束、不报错

## 2. 根因（已确认）

部署中 `customPdfParse.timeout` 被配置为 **1**（分钟），参考配置应为 **60**。该字段有双重用途：

1. **HTTP 请求超时**（`packages/service/common/file/read/utils.ts` `parseByCustomService`）：`timeout * 60 * 1000`，1 分钟过短。
2. **解析任务重取阈值**（`projects/app/src/service/core/dataset/queues/datasetParse.ts` `runParseQueue`）：
   `lockTime <= now - timeout` 的任务会被 cron（每分钟）重新 pick up。

故障链条：
- 448009 行 CSV 解析远超 1 分钟 → 任务被每分钟并发重取 → retryCount（5）快速耗尽为 0
- 多个并发处理各自持有超大 markdown buffer → **OOM 崩溃**（容器 08:53:05Z 重启，8Gi 限制）
- 进程在 catch 之前崩溃 → **errorMsg 从未写入**
- retryCount=0 且无 errorMsg → 任务不再被 pick up → training 记录永久残留
- 前端 `getFileStatus`：`allParse && parseStartTime → parsing`；`getErrorCountMap` 只统计 `errorMsg 存在` 的记录 → 卡死任务不算错误
- **结果：UI 永远"解析中"**

## 3. 代码缺陷清单

### 缺陷 A：终态错误统计口径排除了"无 errorMsg 的卡死任务"

`errorMsg: { $exists: true } && retryCount: { $lte: 0 }` 的统计口径出现在 6 处：

| 位置 | 作用 | 影响 |
|---|---|---|
| `packages/service/core/dataset/collection/mq.ts` `buildTrainingAggregationPipeline` | stats 预计算 hasError/errorCount | getFileStatus 状态判断 |
| `listV2.ts` `getErrorCountMap` | listV2 实时 errorCount | 同上 |
| `detail.ts` | collection 详情 errorCount | 详情页 |
| `trainingDetail.ts` `terminalErrorMatch` | collection 训练详情 errorCounts | 训练详情弹窗 |
| `getTrainingError.ts` | 错误列表 | 错误弹窗 |
| `getDatasetTrainingQueue.ts` | dataset 级错误计数 | 数据集入口红点 |

**问题**：retryCount=0 但无 errorMsg 的任务（进程崩溃/被杀）不被统计为错误 → 状态永远 parsing/indexing，且不会出现在错误列表中。

### 缺陷 B：任务重取机制对"仍在处理"的任务并发重取

`runParseQueue` 的 findOneAndUpdate filter：
```js
lockTime: { $lte: addMinutes(new Date(), -timeout) }
```
任务被 pick up 后 lockTime 不再更新，若处理时长 > timeout，会被 cron 每分钟并发重取。timeout 误配为 1 时，几乎必然发生 → retryCount 快速耗尽 + 内存膨胀 OOM。

### 缺陷 C：卡死任务无法通过 UI 一键恢复

`updateTrainingData.ts`"重试全部"的 filter 也是 `errorMsg: { $exists: true, $ne: null }`，无 errorMsg 的卡死任务被排除。单条"重训练"接口无此过滤，可恢复单条。

### 缺陷 D（次要）：错误弹窗对空 errorMsg 显示空白

`ExceptionInfoModal.tsx` / `TrainingStates.tsx` 用 `t(item.errorMsg)` 渲染，errorMsg 为空时显示空白，无兜底文案。

## 4. 加固目标（范围已收窄：仅文档解析相关）

1. **源头**：任务处理期间续租 lockTime（心跳），防止对仍在处理的任务并发重取，从源头避免 retryCount 耗尽 + OOM。
2. **状态**：listV2 将终态（retryCount<=0）即视为错误（不依赖 errorMsg），解析卡死任务的 UI 显示 error 而非永远"解析中"。

不修改 parse 之外的其他训练模式（chunk/qa/vector 等）的统计、重试、展示逻辑。

## 5. 待确认问题

- [x] Q1：终态错误统计口径仅改 listV2（getErrorCountMap + getFileStatus），其余 5 处通用统计撤销（2026-08-07 范围收窄确认）
- [x] Q2：`updateTrainingData`"重试全部"等通用重试/前端兜底逻辑一并撤销（2026-08-07 范围收窄确认）
- [x] Q3：心跳续租间隔取 timeout 一半，封顶 5 分钟，下限 30 秒（开发文档确定）

## 6. 实施补充

- listV2 `getErrorCountMap` 去掉 errorMsg 条件；`getFileStatus` error 判断新增 `errorCount >= trainingAmount`，覆盖 parse 崩溃前已建成部分 Data 的卡死场景。
- datasetParse `runParseQueue` 心跳续租 lockTime。
- 测试说明：`test/cases/pages/api/core/dataset/collection/listV2.test.ts` 内联的 getFileStatus 副本为旧版逻辑（用 hasError、缺 statsUpdatedAt/errorCount），与源码已有 drift；本地环境无 mongod binary 且网络受限无法下载 mongodb-memory-server，MongoDB 集成测试无法运行，需在可用环境验证。
