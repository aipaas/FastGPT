# Train 模块 API 接口文档

> **版本**: 1.0 | **更新日期**: 2026-04-25 | **模块**: Embedding & Rerank 训练

---

## 目录

- [1. 概述](#1-概述)
- [2. 通用类型定义](#2-通用类型定义)
- [3. Embedding 训练模块](#3-embedding-训练模块)
  - [3.1 训练集 (Trainset) API](#31-训练集-trainset-api)
  - [3.2 训练数据 (Training Data) API](#32-训练数据-training-data-api)
  - [3.3 训练任务 (Training Task) API](#33-训练任务-training-task-api)
- [4. Rerank 训练模块](#4-rerank-训练模块)
  - [4.1 训练集 (Trainset) API](#41-训练集-trainset-api)
  - [4.2 训练数据 (Training Data) API](#42-训练数据-training-data-api)
  - [4.3 训练任务 (Training Task) API](#43-训练任务-training-task-api)
- [5. 错误码参考](#5-错误码参考)
- [6. 枚举值参考](#6-枚举值参考)

---

## 1. 概述

Train 模块提供 Embedding 和 Rerank 两种模型训练能力，整体架构对称。每个子模块包含三层 API：

| 层级 | 说明 | Embedding 路由前缀 | Rerank 路由前缀 |
|------|------|-------------------|-----------------|
| **Trainset** | 训练集管理 | `/api/core/train/embedding/trainset` | `/api/core/train/rerank/trainset` |
| **Training Data** | 训练数据（正负样本） | `/api/core/train/embedding/trainset/data` | `/api/core/train/rerank/trainset/data` |
| **Training Task** | 训练任务（含评估） | `/api/core/train/embedding/task` | `/api/core/train/rerank/task` |

**认证方式**: 所有 API 支持 Token 认证（`authToken: true`）和 API Key 认证（`authApiKey: true`）。

---

## 2. 通用类型定义

### 2.1 分页参数

```typescript
// 请求分页（offset / pageNum 二选一）
type PaginationProps<T = {}> = T & {
  pageSize: number | string;
} & RequireOnlyOne<{
  offset: number | string;
  pageNum: number | string;
}>;

// 分页响应
type PaginationResponse<T = any> = {
  total: number;
  list: T[];
};
```

### 2.2 排序参数

```typescript
type SortParams<T extends string> = {
  sortField?: T;
  sortOrder?: 'asc' | 'desc';
};
```

### 2.3 通用查询参数

```typescript
type TrainsetIdQuery = { trainsetId: string };
type TaskIdQuery = { taskId: string };
type DataIdQuery = { dataId: string };
type MessageResponse = { message: string };
```

### 2.4 增强错误信息

```typescript
type EnhancedErrorMessage = {
  stage: string | null;       // 发生错误的阶段
  type: string;               // 错误码（支持 i18n）
  message: string;            // 详细错误消息
  suggestion?: string;        // 解决建议
  originalError?: string;     // 原始错误（调试用）
};
```

---

## 3. Embedding 训练模块

### 3.1 训练集 (Trainset) API

#### 3.1.1 创建训练集

```
POST /api/core/train/embedding/trainset/create
```

**描述**: 创建一个新的 Embedding 训练集。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 | 示例 |
|------|------|------|------|------|
| name | string | 否 | 训练集名称 | `"我的训练集"` |
| description | string | 否 | 训练集描述 | `"用于微调embedding模型"` |

**响应体** (`EmbeddingTrainsetSchemaType`):

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 训练集 ID |
| teamId | string | 团队 ID |
| tmbId | string | 创建者团队成员 ID |
| name | string | 训练集名称 |
| description | string? | 训练集描述 |
| status | `EmbeddingTrainsetStatusEnum` | 状态：pending/generating/ready/error |
| errorMsg | EnhancedErrorMessage? | 错误信息 |
| jobId | string? | 异步任务 Job ID |
| createTime | Date | 创建时间 |
| updateTime | Date | 更新时间 |
| statistics | EmbeddingTrainsetStatistics? | 统计信息（动态计算） |

**统计信息** (`EmbeddingTrainsetStatistics`):

| 字段 | 类型 | 说明 |
|------|------|------|
| dataCount | number | 数据总量 |
| positiveCount | number | 正样本数 |
| negativeCount | number | 负样本数 |
| sourceSummary | array | 按来源汇总 |

---

#### 3.1.2 获取训练集列表

```
POST /api/core/train/embedding/trainset/list
```

**描述**: 分页获取当前团队的 Embedding 训练集列表。

**权限**: `ReadPermissionVal`

**请求体** (JSON，继承分页+排序):

| 字段 | 类型 | 必填 | 说明 | 示例 |
|------|------|------|------|------|
| pageSize | number/string | 是 | 每页条数 | `20` |
| offset | number/string | 二选一 | 偏移量 | `0` |
| pageNum | number/string | 二选一 | 页码 | `1` |
| status | string | 否 | 按状态筛选 | `"ready"` |
| sortField | string | 否 | 排序字段（createTime/updateTime/name） | `"createTime"` |
| sortOrder | string | 否 | 排序方向（asc/desc），默认 desc | `"desc"` |

**响应体** (`PaginationResponse<EmbeddingTrainsetSchemaType>`):

```json
{
  "total": 10,
  "list": [ /* EmbeddingTrainsetSchemaType[] */ ]
}
```

---

#### 3.1.3 获取训练集详情

```
GET /api/core/train/embedding/trainset/detail?trainsetId={trainsetId}
```

**描述**: 根据训练集 ID 获取训练集详细信息。

**权限**: `ReadPermissionVal`

**查询参数**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| trainsetId | string | 是 | 训练集 ID |

**响应体**: `EmbeddingTrainsetSchemaType`（同 3.1.1 响应体）

---

#### 3.1.4 删除训练集

```
DELETE /api/core/train/embedding/trainset/delete?trainsetId={trainsetId}
```

**描述**: 删除训练集及其所有训练数据（级联删除，事务保证原子性）。

**约束**: 当训练集被 `pending` 或 `running` 状态的训练任务使用时，不允许删除。

**权限**: `WritePermissionVal`

**查询参数**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| trainsetId | string | 是 | 训练集 ID |

**响应体**:

```json
"success"
```

---

### 3.2 训练数据 (Training Data) API

#### 3.2.1 生成训练数据（异步）

```
POST /api/core/train/embedding/trainset/data/generate
```

**描述**: 从知识库数据集中自动采样生成训练数据（正负样本）。任务异步执行，通过 BullMQ 队列管理。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 | 示例 |
|------|------|------|------|------|
| trainsetId | string | 是 | 目标训练集 ID | `"68ad85a7463006c963799a05"` |
| datasetIds | string[] | 是 | 知识库 ID 列表（支持 folder 类型自动展开） | `["ds1", "ds2"]` |
| generateConfig | object | 否 | 生成配置（缺省使用环境默认值） | 见下方 |

**generateConfig**:

| 字段 | 类型 | 必填 | 说明 | 默认值 |
|------|------|------|------|--------|
| sampleSize | number | 否 | 总采样预算 M | — |
| weights | Record<string, number> | 否 | 按知识库的采样权重（需配合 sampleSize） | — |
| forceRegenerate | boolean | 否 | 是否强制重新生成 | `false` |
| indexType | string | 是 | 索引类型（DatasetDataIndexTypeEnum） | `trainEnv.TRAIN_INDEX_TYPE` |
| indexMultiStrategy | 1 \| 2 | 否 | 多索引元素策略：1=最长，2=全部 | — |
| negativeStrategy | 1 \| 2 \| 3 \| 4 | 否 | 负采样策略 | `2` |
| minNegativeSamples | number | 否 | 每条样本最少负样本数 | `1` |
| maxNegativeSamples | number | 否 | 每条样本最多负样本数 | `10` |

**响应体**:

```json
{
  "jobId": "bull:embeddingTrainDataGenerate:xxx",
  "status": "pending"
}
```

---

#### 3.2.2 手动创建训练数据

```
POST /api/core/train/embedding/trainset/data/create
```

**描述**: 手动添加一条训练数据（正负样本）。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 | 示例 |
|------|------|------|------|------|
| trainsetId | string | 是 | 目标训练集 ID | `"68ad85a7463006c963799a05"` |
| query | string | 是 | 查询文本 | `"如何使用FastGPT?"` |
| positiveDocs | string[] | 是 | 正样本文档 ID 列表 | `["doc1", "doc2"]` |
| negativeDocs | string[] | 是 | 负样本文档 ID 列表 | `["doc3"]` |
| reason | string | 否 | 添加原因 | `"补充边界case"` |

**响应体** (`EmbeddingTrainsetDataSchemaType`):

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 数据 ID |
| trainsetId | string | 所属训练集 ID |
| teamId | string | 团队 ID |
| query | string | 查询文本 |
| positiveDocs | string[] | 正样本文档 ID 列表 |
| negativeDocs | string[] | 负样本文档 ID 列表 |
| source | `EmbeddingTrainDataSourceEnum` | 来源：dataset/chat_log/manual |
| metadata | object | 元数据（含来源详情和生成配置） |
| createTime | Date | 创建时间 |

---

#### 3.2.3 获取训练数据列表

```
POST /api/core/train/embedding/trainset/data/list
```

**描述**: 分页获取某个训练集的训练数据列表。

**权限**: `ReadPermissionVal`

**请求体** (JSON，继承分页+排序):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| trainsetId | string | 是 | 训练集 ID |
| pageSize | number/string | 是 | 每页条数 |
| offset/pageNum | number/string | 是 | 偏移量或页码 |
| source | string | 否 | 按来源筛选（dataset/chat_log/manual） |
| sortField | string | 否 | 排序字段（createTime/updateTime） |
| sortOrder | string | 否 | 排序方向，默认 desc |

**响应体** (`PaginationResponse<EmbeddingTrainsetDataSchemaType>`):

```json
{
  "total": 100,
  "list": [ /* EmbeddingTrainsetDataSchemaType[] */ ]
}
```

---

#### 3.2.4 更新训练数据

```
POST /api/core/train/embedding/trainset/data/update
```

**描述**: 更新一条训练数据的 query、正负样本。

**权限**: `WritePermissionVal`（通过所属 trainset 鉴权）

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| dataId | string | 是 | 数据 ID |
| query | string | 否 | 新的查询文本 |
| positiveDocs | string[] | 否 | 新的正样本文档列表 |
| negativeDocs | string[] | 否 | 新的负样本文档列表 |

**响应体**:

```json
"success"
```

---

#### 3.2.5 删除训练数据

```
POST /api/core/train/embedding/trainset/data/delete
```

**描述**: 批量删除训练数据。

**权限**: `WritePermissionVal`（通过所属 trainset 鉴权）

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| dataIds | string[] | 是 | 要删除的数据 ID 列表 |

**响应体**:

```json
{
  "deletedCount": 5
}
```

---

### 3.3 训练任务 (Training Task) API

#### 3.3.1 创建训练任务

```
POST /api/core/train/embedding/task/create
```

**描述**: 创建一个新的 Embedding 训练任务，支持两种模式：
- **自动模式**（无 `trainsetId`）：自动生成训练集 → 微调 → 评估
- **精确模式**（有 `trainsetId`）：跳过训练集生成，直接用已有训练集微调

任务通过 BullMQ 队列异步执行（最多重试 3 次，指数退避 5s）。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 | 示例 |
|------|------|------|------|------|
| datasetIds | string[] | **是** | 知识库 ID 列表（所有模式都必填） | `["ds1", "ds2"]` |
| baseModelId | string | **是** | 基座模型 ID（BaseModelItemType.model） | `"text-embedding-3-small"` |
| trainsetId | string | 否 | 已有训练集 ID（精确模式） | — |
| evalDatasetId | string | 否 | 已有评估数据集 ID（精确模式） | — |
| newModelName | string | 否 | 训练后的模型名称 | `"my-embedding-v2"` |
| name | string | 否 | 任务名称 | — |
| trainMethod | string | 否 | 训练方式：lora / task_tuning，默认 task_tuning | `"task_tuning"` |
| generateConfig | object | 否 | 训练集合成配置（自动模式时使用） | 见下方 |

**generateConfig**（自动模式专属）:

| 字段 | 类型 | 必填 | 说明 | 默认值 |
|------|------|------|------|--------|
| sampleSize | number | 否 | 总采样预算 | — |
| weights | Record<string, number> | 否 | 按知识库采样权重 | — |
| indexType | string | 是 | 索引类型 | `trainEnv.TRAIN_INDEX_TYPE` |
| indexMultiStrategy | 1 \| 2 | 否 | 多索引策略 | — |
| negativeStrategy | 1 \| 2 \| 3 \| 4 | 否 | 负采样策略 | — |
| minNegativeSamples | number | 否 | 最少负样本数 | — |
| maxNegativeSamples | number | 否 | 最多负样本数 | — |

**响应体** (`EmbeddingTrainTaskSchemaType`): 见下方 3.3.3 任务详情响应。

---

#### 3.3.2 获取训练任务列表

```
POST /api/core/train/embedding/task/list
```

**描述**: 分页获取当前团队的训练任务列表。支持按基座模型、微调后模型（链式遍历）、状态筛选。

**权限**: `ReadPermissionVal`

**请求体** (JSON，继承分页+排序):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| pageSize | number/string | 是 | 每页条数 |
| offset/pageNum | number/string | 是 | 偏移量或页码 |
| baseModelId | string | 否 | 按基座模型筛选 |
| tunedModelId | string | 否 | 按微调后模型筛选（触发训练链遍历） |
| status | string | 否 | 按状态筛选（pending/running/completed/failed/cancelled） |
| sortField | string | 否 | 排序字段（createTime/updateTime/finishTime） |
| sortOrder | string | 否 | 排序方向，默认 desc |

**响应体** (`PaginationResponse<EmbeddingTrainTaskListItem>`):

列表项 (`EmbeddingTrainTaskListItem`) = `EmbeddingTrainTaskSchemaType` + `{ creatorName?, creatorAvatar? }`

```json
{
  "total": 5,
  "list": [ /* EmbeddingTrainTaskListItem[] */ ]
}
```

---

#### 3.3.3 获取训练任务详情

```
GET /api/core/train/embedding/task/detail?taskId={taskId}
```

**描述**: 获取训练任务完整详情（含创建者信息和聚合数据）。

**权限**: `ReadPermissionVal`

**查询参数**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |

**响应体** (`EmbeddingTrainTaskDetailResponse`):

| 字段 | 类型 | 说明 |
|------|------|------|
| _id | string | 任务 ID |
| teamId | string | 团队 ID |
| tmbId | string | 创建者团队成员 ID |
| name | string | 任务名称 |
| baseModelId | string | 基座模型 ID |
| baseModelEndpoint | object | 基座模型端点 `{ base_url?, api_key?, model }` |
| trainMethod | string? | 训练方式：lora / task_tuning |
| trainsetId | string? | 训练集 ID |
| evalDatasetId | string? | 评估数据集 ID |
| datasetIds | string[] | 关联知识库 ID 列表 |
| newModelName | string? | 训练后模型名称 |
| generateConfig | object? | 训练集合成配置 |
| status | `EmbeddingTrainTaskStatusEnum` | 任务状态 |
| **checkpoint** | object | **训练检查点（分阶段记录）** |
| checkpoint.stage | string \| null | 当前所处阶段 |
| checkpoint.data | object? | 各阶段产出数据 |
| checkpoint.data.generate_trainset | object? | trainDatasetId, trainDatasetFilePath, autoGenerated |
| checkpoint.data.generate_evaldataset | object? | evalDatasetId, autoGenerated |
| checkpoint.data.eval_basemodel | object? | baseModelEvalResult (EmbeddingEvalResult) |
| checkpoint.data.finetuning | object? | sftTaskId, tunedModelEndpoint |
| checkpoint.data.registering | object? | tunedModelId |
| checkpoint.data.eval_tunedmodel | object? | tunedModelEvalResult (EmbeddingEvalResult) |
| checkpoint.stageEndTime | object? | 各阶段完成时间 |
| **result** | object? | **最终结果（任务完成后汇总）** |
| result.trainDatasetId | string | 训练数据集 ID |
| result.trainDatasetFilePath | string | 训练数据集文件路径 |
| result.tunedModelId | string | 微调后的模型 ID |
| result.evalDatasetId | string | 评估数据集 ID |
| result.baseModelEvalResult | EmbeddingEvalResult | 基座模型评估结果 |
| result.tunedModelEvalResult | EmbeddingEvalResult | 微调模型评估结果 |
| errorMsg | EnhancedErrorMessage? | 错误信息 |
| jobId | string? | BullMQ Job ID |
| createTime | Date | 创建时间 |
| updateTime | Date | 更新时间 |
| finishTime | Date? | 完成时间 |
| creatorName | string? | 创建者名称 |
| creatorAvatar | string? | 创建者头像 |

**EmbeddingEvalResult** 结构:

| 字段 | 类型 | 说明 |
|------|------|------|
| detailed_results | EmbeddingDiTingDetailedResults | 详细指标（MRR/NDCG/MAP/Precision @ top5/10/15） |
| mrr_scores | Record<string, number[]>? | 逐条 MRR 分数 |
| ndcg_scores | Record<string, number[]>? | 逐条 NDCG 分数 |
| map_scores | Record<string, number[]>? | 逐条 MAP 分数 |
| precision_scores | Record<string, number[]>? | 逐条 Precision 分数 |
| retrieval_ranks | number[][]? | 每个 case 的检索排名 |
| column_stats | Record<string, any>? | 列统计 |
| total_rows | number? | 总行数 |
| expect_count | number? | 预期数量 |

---

#### 3.3.4 重试训练任务

```
POST /api/core/train/embedding/task/retry
```

**描述**: 重试失败（failed）的训练任务。如果关联的训练集也失败了，会先重试训练集的数据生成。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |

**响应体**:

```json
{
  "success": true,
  "jobId": "bull:xxx"
}
```

---

#### 3.3.5 取消训练任务

```
POST /api/core/train/embedding/task/cancel
```

**描述**: 取消一个正在执行中的训练任务。

**权限**: `WritePermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |

**响应体**:

```json
{
  "success": true
}
```

---

#### 3.3.6 删除训练任务

```
DELETE /api/core/train/embedding/task/delete?taskId={taskId}&force={force}
```

**描述**: 删除训练任务。默认不允许删除 pending/running 状态的任务，除非 `force=true`。

**权限**: `WritePermissionVal`

**查询参数**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |
| force | string | 否 | 设为 `"true"` 强制删除进行中的任务 |

**响应体**:

```json
{
  "success": true
}
```

---

#### 3.3.7 导出评估数据集（JSONL）

```
POST /api/core/train/embedding/task/eval-dataset
```

**描述**: 导出训练任务的评估数据集，返回 JSONL 格式文件。Embedding 不包含 `retrievalContextsFull` 字段。

**权限**: `ReadPermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |

**响应**: `Content-Type: application/jsonl`，文件下载。

**JSONL 每行格式**:

```json
{"dataId":"...","question":"...","answer":"...","expectedContextIds":["..."]}
```

---

#### 3.3.8 导出评估报告（XLSX）

```
POST /api/core/train/embedding/task/eval-report
```

**描述**: 导出训练任务评估报告（XLSX 格式），对比基座模型与微调模型的检索排名。

**权限**: `ReadPermissionVal`

**请求体** (JSON):

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| taskId | string | 是 | 任务 ID |
| headers | object | 否 | 自定义列头（支持 i18n） |

**headers 结构**:

| 字段 | 类型 | 说明 | 默认值 |
|------|------|------|--------|
| question | string | Question 列头 | `"Question"` |
| bestMatchContext | string | Best Match Context 列头 | `"Best Match Context"` |
| collectionName | string | Collection Name 列头 | `"Collection Name"` |
| rankBefore | string | Rank Before Training 列头 | `"Rank Before Training"` |
| rankAfter | string | Rank After Training 列头 | `"Rank After Training"` |
| improvement | string | Improvement 列头 | `"Improvement"` |

**响应**: `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`，XLSX 文件下载。

**XLSX 内容说明**:
- 每行对应一个问题，展示最佳匹配上下文的排名变化
- 按"训练前排名（降序）→ 提升幅度（降序）"排序
- 最佳匹配上下文截断为 100 字符

---

## 4. Rerank 训练模块

Rerank 模块的 API 结构与 Embedding 完全对称，仅路由前缀和类型名称不同。以下列出差异点，相同结构不再重复。

### 4.1 训练集 (Trainset) API

| API | 方法 | 路由 | 说明 |
|-----|------|------|------|
| 创建训练集 | POST | `/api/core/train/rerank/trainset/create` | 同 Embedding 3.1.1 |
| 获取列表 | POST | `/api/core/train/rerank/trainset/list` | 同 Embedding 3.1.2 |
| 获取详情 | GET | `/api/core/train/rerank/trainset/detail` | 同 Embedding 3.1.3 |
| 删除训练集 | DELETE | `/api/core/train/rerank/trainset/delete` | 同 Embedding 3.1.4 |

**类型对应**: `RerankTrainsetSchemaType` / `RerankTrainsetStatistics` 与 Embedding 结构一致，枚举值为 `RerankTrainsetStatusEnum`。

---

### 4.2 训练数据 (Training Data) API

| API | 方法 | 路由 | 说明 |
|-----|------|------|------|
| 生成数据 | POST | `/api/core/train/rerank/trainset/data/generate` | 同 Embedding 3.2.1 |
| 手动创建 | POST | `/api/core/train/rerank/trainset/data/create` | 同 Embedding 3.2.2 |
| 获取列表 | POST | `/api/core/train/rerank/trainset/data/list` | 同 Embedding 3.2.3 |
| 更新数据 | POST | `/api/core/train/rerank/trainset/data/update` | 同 Embedding 3.2.4 |
| 删除数据 | POST | `/api/core/train/rerank/trainset/data/delete` | 同 Embedding 3.2.5 |

**类型对应**: `RerankTrainsetDataSchemaType` — 字段结构同 Embedding，枚举值为 `RerankTrainDataSourceEnum`。

---

### 4.3 训练任务 (Training Task) API

| API | 方法 | 路由 | 差异说明 |
|-----|------|------|----------|
| 创建任务 | POST | `/api/core/train/rerank/task/create` | trainMethod 默认值为 `lora`（Embedding 默认为 `task_tuning`） |
| 获取列表 | POST | `/api/core/train/rerank/task/list` | 同 Embedding 3.3.2 |
| 获取详情 | GET | `/api/core/train/rerank/task/detail` | 同 Embedding 3.3.3 |
| 重试任务 | POST | `/api/core/train/rerank/task/retry` | 同 Embedding 3.3.4 |
| 取消任务 | POST | `/api/core/train/rerank/task/cancel` | 同 Embedding 3.3.5 |
| 删除任务 | DELETE | `/api/core/train/rerank/task/delete` | 同 Embedding 3.3.6 |
| 导出评估数据集 | POST | `/api/core/train/rerank/task/eval-dataset` | **包含 `retrievalContextsFull` 字段**（Embedding 不含） |
| 导出评估报告 | POST | `/api/core/train/rerank/task/eval-report` | 同 Embedding 3.3.8 |

**Rerank 评估数据集 JSONL 格式**（比 Embedding 多一个字段）:

```json
{"dataId":"...","question":"...","answer":"...","expectedContextIds":["..."],"retrievalContextsFull":[...]}
```

**RerankEvalResult** 比 `EmbeddingEvalResult` 多了 `rerank_top10_recall` 指标。

**Rerank 任务 Checkpoint 阶段** 与 Embedding 相同（6 个阶段），枚举名不同（`RerankTaskCheckpointStageEnum`）。

---

## 5. 错误码参考

### 通用参数错误

| 错误码 | 说明 |
|--------|------|
| `CommonErrEnum.missingParams` | 缺少必填参数 |

### Embedding 错误码 (`EmbeddingTrainErrEnum`)

| 错误码 | 说明 |
|--------|------|
| `embeddingTrainsetNotExist` | 训练集不存在 |
| `embeddingTrainsetInUse` | 训练集正在被训练任务使用 |
| `embeddingTrainsetGenerating` | 训练集正在生成数据中 |
| `embeddingTrainDataNotExist` | 训练数据不存在 |
| `embeddingTaskNotExist` | 训练任务不存在 |
| `embeddingTaskCannotRetry` | 任务无法重试（非 failed 状态或缺少 jobId） |
| `embeddingTaskCannotDelete` | 任务无法删除（进行中且未使用 force） |
| `embeddingEvalDatasetNotGenerated` | 评估数据集未生成 |
| `embeddingEvalDatasetEmpty` | 评估数据集为空 |
| `embeddingEvalResultsNotFound` | 评估结果未找到 |
| `embeddingValidationBaseModelNotConfigured` | 未配置基座模型 |
| `embeddingValidationNoDatasetConfigured` | 未配置知识库 |

### Rerank 错误码 (`RerankTrainErrEnum`)

| 错误码 | 说明 |
|--------|------|
| `rerankTrainsetNotExist` | 训练集不存在 |
| `rerankTrainsetInUse` | 训练集正在被训练任务使用 |
| `rerankTrainsetGenerating` | 训练集正在生成数据中 |
| `rerankTrainDataNotExist` | 训练数据不存在 |
| `rerankTaskNotExist` | 训练任务不存在 |
| `rerankTaskCannotRetry` | 任务无法重试 |
| `rerankTaskCannotDelete` | 任务无法删除 |
| `rerankEvalDatasetNotGenerated` | 评估数据集未生成 |
| `rerankEvalDatasetEmpty` | 评估数据集为空 |
| `rerankEvalResultsNotFound` | 评估结果未找到 |
| `rerankValidationBaseModelNotConfigured` | 未配置基座模型 |
| `rerankValidationNoDatasetConfigured` | 未配置知识库 |

---

## 6. 枚举值参考

### 6.1 训练集状态

```typescript
// EmbeddingTrainsetStatusEnum / RerankTrainsetStatusEnum（相同值）
enum TrainsetStatus {
  pending = 'pending',         // 待处理（初始状态，等待生成数据）
  generating = 'generating',   // 生成中（从知识库生成训练数据）
  ready = 'ready',             // 就绪
  error = 'error'              // 错误
}
```

### 6.2 训练任务状态

```typescript
// EmbeddingTrainTaskStatusEnum / RerankTrainTaskStatusEnum（相同值）
enum TrainTaskStatus {
  pending = 'pending',         // 等待中
  running = 'running',         // 运行中
  completed = 'completed',     // 已完成
  failed = 'failed',           // 失败
  cancelled = 'cancelled'      // 已取消
}
```

### 6.3 训练方式

```typescript
// EmbeddingTrainMethodEnum / RerankTrainMethodEnum（相同值）
enum TrainMethod {
  lora = 'lora',               // LoRA 微调
  task_tuning = 'task_tuning'  // 任务调优
}
// 默认值：Embedding 为 task_tuning，Rerank 为 lora
```

### 6.4 检查点阶段

```typescript
// EmbeddingTaskCheckpointStageEnum / RerankTaskCheckpointStageEnum（相同值）
enum CheckpointStage {
  generate_trainset = 'generate_trainset',       // 生成训练集
  generate_evaldataset = 'generate_evaldataset', // 生成评估数据集
  eval_basemodel = 'eval_basemodel',             // 基座模型评估
  finetuning = 'finetuning',                     // 模型微调
  registering = 'registering',                   // 模型注册
  eval_tunedmodel = 'eval_tunedmodel'            // 微调模型评估
}
```

### 6.5 训练数据来源

```typescript
// EmbeddingTrainDataSourceEnum / RerankTrainDataSourceEnum（相同值）
enum TrainDataSource {
  dataset = 'dataset',     // 从知识库生成
  chat_log = 'chat_log',   // 从对话日志转换
  manual = 'manual'        // 手动添加
}
```

---

## 附录：Embedding vs Rerank 差异总结

| 差异点 | Embedding | Rerank |
|--------|-----------|--------|
| 路由前缀 | `/api/core/train/embedding/` | `/api/core/train/rerank/` |
| 默认 trainMethod | `task_tuning` | `lora` |
| 评估指标 | MRR/NDCG/MAP/Precision | MRR/NDCG/MAP/Precision/**Recall** |
| eval-dataset 导出字段 | 无 `retrievalContextsFull` | 含 `retrievalContextsFull` |
| 详细结果类型 | `EmbeddingDiTingDetailedResults` | `RerankDiTingDetailedResults` |
| 鉴权模块 | `authEmbeddingTrainset` / `authEmbeddingTrainTask` | `authRerankTrainset` / `authRerankTrainTask` |
