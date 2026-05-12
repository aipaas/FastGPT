# FastGPT Train 模块测试指导文档

> 本文档指导测试人员对 FastGPT 的 Embedding 训练和 Rerank 训练两个模块进行系统性测试。
> 当前分支: `chore/env-optimize-with-train-threshold`，目标分支: `develop-1.0.6`。

---

## 1. 模块概述

Train 模块实现对 Embedding 模型和 Rerank 模型的微调训练，采用 **BullMQ + MongoDB** 异步任务架构，通过 **6 阶段流水线**实现全流程自动化。

### 1.1 两个子模块

| 模块 | 用途 | 模型类型 | 模型应用方式 |
|------|------|---------|------------|
| **Embedding 训练** | 微调向量化模型，提升知识库检索精度 | `embedding` | 手动更新 Dataset 的 `vectorModel` |
| **Rerank 训练** | 微调重排序模型，提升搜索排序效果 | `rerank` | 手动更新 App 中 DatasetSearchNode 的 rerankModel |

### 1.2 两种训练模式

| 模式 | 训练集 | 评测集 | 适用场景 |
|------|--------|--------|---------|
| **精确模式 (Exact)** | 用户提供已有训练集 | 用户提供已有评测集 | 已有准备好的数据 |
| **自动模式 (Auto)** | 系统自动从知识库生成 | 系统自动生成 QA 评测集 | 无需预先准备数据 |

### 1.3 六阶段流水线

```
Stage 1: generate_trainset  → 准备训练数据 JSONL
Stage 2: generate_evaldataset → 生成评测数据集
Stage 3: eval_basemodel      → 评测基础模型（建立基线）
Stage 4: finetuning           → SFT Bridge 微调训练
Stage 5: registering          → 注册微调模型 + 创建 AI Proxy 通道
Stage 6: eval_tunedmodel      → 评测微调模型（对比基线）
```

---

## 2. 环境准备

### 2.1 外部服务依赖

| 服务 | 用途 | 环境变量 | 说明 |
|------|------|---------|------|
| **DiTing** | QA 对生成、模型评测 | `DITING_BASE_URL` | Embedding 和 Rerank 共用 |
| **SFT Bridge** | 模型微调和部署 | `SFT_BRIDGE_BASE_URL` | Embedding 和 Rerank 共用 |
| **AI Proxy** | 模型通道管理 | `AIPROXY_API_ENDPOINT` | 微调模型注册时使用 |

### 2.2 Mock 模式（推荐用于功能测试）

由于完整训练耗时较长（数小时），系统提供 Mock 模式用于功能验证。以下环境变量控制 Mock 行为：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `DITING_MOCK_ENABLE` | false | 启用 DiTing Mock（跳过真实 QA 生成和评测） |
| `DITING_MOCK_SYNTH_FAIL` | false | Mock DiTing 合成失败场景 |
| `SFT_BRIDGE_MOCK_ENABLE` | false | 启用 SFT Bridge Mock（跳过真实微调） |
| `SFT_BRIDGE_MOCK_RERANK_FAIL` | false | Mock Rerank SFT 失败场景 |
| `SFT_BRIDGE_MOCK_EMBED_FAIL` | false | Mock Embedding SFT 失败场景 |

**测试建议**：
- **功能流程测试**：开启 `DITING_MOCK_ENABLE=true` + `SFT_BRIDGE_MOCK_ENABLE=true`
- **错误处理测试**：配合 `*_FAIL` 变量验证异常路径
- **真实训练测试**：关闭所有 Mock，连接真实外部服务

### 2.3 关键环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `TRAIN_DATA_SPLIT_RATIO` | 0.8 | 训练/评测数据分割比例 |
| `TRAIN_MIN_CHUNK_COUNT` | 300 | 最小训练块数 |
| `TRAIN_MIN_EVAL_QA_COUNT` | 200 | 最小评测 QA 数 |
| `TRAIN_MIN_TASK_CHUNK_THRESHOLD` | 500 | 创建任务时最小知识库块数阈值 |
| `TRAIN_INDEX_TYPE` | question | 默认索引类型 |
| `SFT_BRIDGE_LEARNING_RATE` | 0.0001 | SFT 学习率 |
| `SFT_BRIDGE_MAX_POLLS` | 600 | SFT 最大轮询次数 |

---

## 3. 数据模型

### 3.1 核心实体

```
Trainset (训练集)
  ├── TrainsetData (训练数据) — 三元组: query / positiveDocs / negativeDocs
  │    ├── source: dataset / chat_log / manual
  │    └── metadata.sourceInfo: 来源详情
  │
TrainTask (训练任务)
  ├── baseModelId: 基础模型
  ├── trainsetId: 关联训练集（精确模式/自动模式写回）
  ├── evalDatasetId: 评测集 ID
  ├── datasetIds: 关联知识库
  ├── checkpoint: 阶段进度（支持断点续传）
  ├── result: 最终结果
  └── status: pending → running → completed/failed/cancelled
```

### 3.2 状态枚举

**训练集状态**: `pending` → `generating` → `ready` / `error`

**训练任务状态**: `pending` → `running` → `completed` / `failed` / `cancelled`

**训练数据来源**: `dataset` / `chat_log` / `manual`

---

## 4. API 接口清单

### 4.1 Embedding 训练

#### 训练集管理
| 方法 | 路径 | 功能 |
|------|------|------|
| POST | `/api/core/train/embedding/trainset/create` | 创建训练集 |
| POST | `/api/core/train/embedding/trainset/list` | 列表查询（分页、状态筛选） |
| GET | `/api/core/train/embedding/trainset/detail` | 获取详情（含统计） |
| DELETE | `/api/core/train/embedding/trainset/delete` | 删除训练集 |

#### 训练数据管理
| 方法 | 路径 | 功能 |
|------|------|------|
| POST | `/api/core/train/embedding/trainset/data/create` | 手动添加数据 |
| POST | `/api/core/train/embedding/trainset/data/list` | 数据列表（支持 source 过滤） |
| POST | `/api/core/train/embedding/trainset/data/update` | 更新数据 |
| POST | `/api/core/train/embedding/trainset/data/delete` | 删除数据 |
| POST | `/api/core/train/embedding/trainset/data/generate` | 从知识库异步生成数据 |

#### 训练任务管理
| 方法 | 路径 | 功能 |
|------|------|------|
| POST | `/api/core/train/embedding/task/create` | 创建训练任务 |
| POST | `/api/core/train/embedding/task/list` | 任务列表（支持过滤） |
| GET | `/api/core/train/embedding/task/detail` | 任务详情 |
| POST | `/api/core/train/embedding/task/retry` | 重试失败任务 |
| POST | `/api/core/train/embedding/task/cancel` | 取消任务 |
| DELETE | `/api/core/train/embedding/task/delete` | 删除任务 |
| POST | `/api/core/train/embedding/task/eval-dataset` | 下载评测数据集 JSONL |
| POST | `/api/core/train/embedding/task/eval-report` | 下载评测报告 XLSX |

### 4.2 Rerank 训练（API 结构对标 Embedding）

Rerank 训练的 API 结构与 Embedding 完全对称，路径前缀为 `/api/core/train/rerank/`，功能一致。

**额外差异**：
- Rerank 有独立的 `/api/core/train/rerank/task/create-with-trainset` 端点（同时创建训练集和任务）

---

## 5. 测试用例

### 5.1 训练集管理测试

#### 5.1.1 基本 CRUD

| 编号 | 测试场景 | 前置条件 | 操作 | 预期结果 |
|------|---------|---------|------|---------|
| TS-01 | 创建训练集 | 正常登录 | POST create | 返回 trainset 对象，`status=pending` |
| TS-02 | 创建训练集（带描述） | 正常登录 | POST create + description | 返回完整 trainset |
| TS-03 | 查询训练集列表 | 已有多个 trainset | POST list | 返回分页列表，按创建时间倒序 |
| TS-04 | 列表状态筛选 | 混合状态的 trainset | POST list + status=ready | 仅返回 ready 状态的 trainset |
| TS-05 | 获取训练集详情 | 已有 trainset | GET detail | 返回 trainset + statistics |
| TS-06 | 删除训练集（状态 ready） | 无关联任务的 trainset | DELETE | 删除成功，训练数据级联删除 |
| TS-07 | 删除正在使用的训练集 | trainset 关联 running 任务 | DELETE | 返回错误 `trainsetInUse` |

#### 5.1.2 统计信息验证

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| TS-08 | 空训练集统计 | GET detail | dataCount=0, positiveCount=0, negativeCount=0 |
| TS-09 | 有数据训练集统计 | 添加多源数据后 GET detail | dataCount/positiveCount/negativeCount 正确, sourceSummary 分类正确 |

---

### 5.2 训练数据管理测试

#### 5.2.1 手动数据操作

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| TD-01 | 手动添加训练数据 | POST create (query + pos + neg) | 返回数据对象，source=manual |
| TD-02 | 添加数据（缺少必填字段） | POST create (缺少 query) | 参数校验失败 |
| TD-03 | 查询数据列表 | POST list (trainsetId) | 返回分页数据列表 |
| TD-04 | 按 source 过滤数据 | POST list + source=manual | 仅返回手动添加的数据 |
| TD-05 | 更新训练数据 | POST update (修改 positiveDocs) | 更新成功 |
| TD-06 | 删除训练数据 | POST delete (dataIds) | 删除成功，对应数据消失 |
| TD-07 | 手动添加（空 positiveDocs） | POST create (positiveDocs=[]) | 根据校验规则处理（场景覆盖） |

#### 5.2.2 自动数据生成

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| TD-08 | 从知识库生成数据 | POST generate (trainsetId + datasetIds) | 返回 jobId，trainset 状态变为 generating |
| TD-09 | 生成完成 → ready | 等待生成完成 | trainset 状态变为 ready，数据写入 |
| TD-10 | 生成时重复触发 | trainset 正在 generating 时 POST generate | 返回错误 `alreadyGenerating` |
| TD-11 | 生成失败处理 | Mock DiTing 失败 | trainset 状态变为 error，errorMsg 有值 |
| TD-12 | 强制重新生成 | generate (forceRegenerate=true) | 清理旧数据后重新生成 |

---

### 5.3 训练任务管理测试

#### 5.3.1 任务创建前置校验

| 编号 | 测试场景 | 前置条件 | 预期结果 |
|------|---------|---------|---------|
| TK-01 | 正常创建（自动模式） | baseModelId + datasetIds | 任务创建成功，status=pending |
| TK-02 | 正常创建（精确模式） | baseModelId + datasetIds + trainsetId + evalDatasetId | 任务创建成功 |
| TK-03 | baseModelId 不存在 | 无效的 baseModelId | 返回 `taskModelNotFound` |
| TK-04 | baseModel 已禁用 | baseModel 的 isActive=false | 返回 `taskBaseModelDisabled` |
| TK-05 | 同 model 已有运行任务 | 同一 team+baseModelId 已有 running/pending 任务 | 返回 `taskAlreadyRunning` |
| TK-06 | datasetIds 为空 | datasetIds=[] | 返回 `noDatasetConfigured` |
| TK-07 | 知识库无目标索引类型 | 知识库无对应 indexType 的索引 | 返回 `datasetNoSynthesisIndex` |
| TK-08 | 知识库块数不足 | 总有效 chunk 数 < TRAIN_MIN_TASK_CHUNK_THRESHOLD(default:500) | 返回 `taskInsufficientChunks` |
| TK-09 | 环境依赖不可用 | SFT Bridge 不可达 | 返回 `validationSftBridgeUnaccessible` |
| TK-10 | 环境依赖不可用 | DiTing 不可达 | 返回 `validationDitingUnaccessible` |
| TK-11 | 自动模式缺少 generateConfig | trainsetId 为空且 generateConfig 为空 | 创建成功但 stage 1 报 `prepareMissingGenerateConfig` |

#### 5.3.2 任务生命周期

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| TK-12 | pending → running | 创建后等待 Worker 取出 | status 变为 running，checkpoint.stage 推进 |
| TK-13 | running → completed | 全部 6 阶段完成 | status=completed，result 有值，finishTime 有值 |
| TK-14 | running → cancelled | 在 running 状态 POST cancel | status=cancelled，finishTime 有值 |
| TK-15 | pending → cancelled | 在 pending 状态 POST cancel | status=cancelled |
| TK-16 | completed 不可取消 | completed 状态 POST cancel | 返回 `taskCannotCancel` |
| TK-17 | cancelled 不可取消 | cancelled 状态 POST cancel | 返回 `taskCannotCancel` |
| TK-18 | running 不可删除 | running 状态 DELETE | 返回 `taskCannotDelete` |
| TK-19 | completed 可删除 | completed 状态 DELETE | 删除成功，级联清理资源 |
| TK-20 | failed 可删除 | failed 状态 DELETE | 删除成功 |
| TK-21 | cancelled 可删除 | cancelled 状态 DELETE | 删除成功 |
| TK-22 | 任务重试 | failed 状态 POST retry | 返回 jobId，任务重新入队，从断点续传 |

#### 5.3.3 任务列表与详情

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| TK-23 | 任务列表分页 | POST list (pageSize=10) | 返回分页数据 |
| TK-24 | 按状态筛选 | POST list + status=running | 仅返回 running 状态任务 |
| TK-25 | 按 baseModelId 筛选 | POST list + baseModelId | 仅返回对应模型的任务 |
| TK-26 | 任务详情 | GET detail | 返回完整任务对象 + creatorName/creatorAvatar |
| TK-27 | 查询不存在任务 | GET detail (无效 taskId) | 返回 `taskNotExist` |

---

### 5.4 训练流水线测试（6 Stages）

#### 5.4.1 Stage 1: generate_trainset

| 编号 | 测试场景 | 模式 | 预期结果 |
|------|---------|------|---------|
| ST-01 | 自动模式: 创建 trainset + 生成数据 | Auto | trainset 创建 → 写回 task.trainsetId → 数据生成 → ready → JSONL 导出 |
| ST-02 | 精确模式: 等待已有 trainset | Exact | 等待 trainset ready → JSONL 导出 |
| ST-03 | Trainset 生成超时 | Auto | 360 次轮询 × 10s = 60min 后抛 `prepareTimeout` |
| ST-04 | Trainset 生成失败 | Auto (Mock DiTing fail) | trainset status=error → 任务 failed |
| ST-05 | Trainset 数据为空 | trainset ready 但 dataCount=0 | 任务 failed: `prepareDataEmpty` |
| ST-06 | JSONL 导出文件系统错误 | 磁盘不可写 | 任务 failed: `prepareFileSystemError` |

#### 5.4.2 Stage 2: generate_evaldataset

| 编号 | 测试场景 | 模式 | 预期结果 |
|------|---------|------|---------|
| ST-07 | 自动模式: DiTing 生成 QA | Auto | 采样 → DiTing → 创建 EvalDatasetCollection |
| ST-08 | 精确模式: 使用已有评测集 | Exact (evalDatasetId 存在) | 跳过生成，直接返回 |
| ST-09 | 采样数据为空 | 知识库无有效数据 | 任务 failed: `evalNoDataAvailable` |
| ST-10 | DiTing 生成 QA 不足 | 生成 QA < TRAIN_MIN_EVAL_QA_COUNT(200) | 任务 failed: `evalDitingGenerationFailed` |
| **ST-11** | **Rerank 特有: performDatasetSearch** | Auto | 生成 QA 后为每个样本执行检索,写入 retrievalContextsFull |
| **ST-12** | **Embedding 特有: 跳过检索** | Auto | 直接存储 expectedContextIds，无 retrievalContextsFull |

#### 5.4.3 Stage 3: eval_basemodel

| 编号 | 测试场景 | 预期结果 |
|------|---------|---------|
| ST-13 | 基础模型评测 | 调用 DiTing `/evaluations/embed`(或rerank)，返回 MRR/Precision 等指标 |
| ST-14 | 评测服务异常 | DiTing 不可用 → 任务 retry 或 failed |

#### 5.4.4 Stage 4: finetuning

| 编号 | 测试场景 | 预期结果 |
|------|---------|---------|
| ST-15 | 创建 SFT 任务 | SFT Bridge 创建微调任务，返回 sftTaskId |
| ST-16 | 轮询等待完成 | 轮询 SFT Bridge 直到任务完成，返回 tunedModelEndpoint |
| ST-17 | 用户取消检测 | 在 stage 4 运行时 cancel → 检测到 cancelled → 任务停止 |
| ST-18 | SFT 任务失败 | SFT Bridge 报告失败 → 任务 failed: `finetuneTrainingFailed` |
| ST-19 | SFT 轮询超时 | 超过 SFT_BRIDGE_MAX_POLLS(600) × 60s → 任务 failed: `finetuneTimeout` |
| ST-20 | 部署无端点返回 | SFT 完成但无 endpoint 信息 → 任务 failed: `finetuneDeploymentNoEndpoint` |
| ST-21 | SFT 服务不可达 | 创建任务时 SFT Bridge 无响应 → 任务 retry/failed |

#### 5.4.5 Stage 5: registering

| 编号 | 测试场景 | 预期结果 |
|------|---------|---------|
| ST-22 | 注册微调模型 | 创建 SystemModel (type=embedding/rerank, isTuned=true) |
| ST-23 | 创建 AI Proxy 通道 | 注册 channel，轮询等待 channel 可用 |
| ST-24 | Channel 不可用超时 | 超过 TRAIN_CHANNEL_AVAILABILITY_MAX_DURATION(300s) → 任务 failed |
| ST-25 | AI Proxy 注册失败 | AI Proxy API 错误 → 任务 failed: `registerAiProxyFailed` |

#### 5.4.6 Stage 6: eval_tunedmodel

| 编号 | 测试场景 | 预期结果 |
|------|---------|---------|
| ST-26 | 微调模型评测 | 调用 DiTing 评测，返回与基线的对比指标 |
| ST-27 | 评测结果对比 | result 中同时包含 baseModelEvalResult 和 tunedModelEvalResult |

#### 5.4.7 断点续传

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| ST-28 | 从 stage 3 断点续传 | stage 2 完成后手动停止 → retry | 从 stage 3 继续，不重复 stage 1-2 |
| ST-29 | 从 stage 5 断点续传 | stage 4 完成 → retry | 从 stage 5 继续 |

---

### 5.5 错误处理与重试

| 编号 | 测试场景 | 触发条件 | 预期结果 |
|------|---------|---------|---------|
| ER-01 | 可重试错误自动重试 | 网络超时等 | BullMQ 自动重试（最多 3 次，指数退避 5s） |
| ER-02 | 不可恢复错误立即失败 | 数据丢失、模型不存在 | 任务直接 failed，不重试 |
| ER-03 | Trainset error 感知 | trainset status=error | waitForTrainsetReady 立即抛 UnrecoverableError |
| ER-04 | Trainset 被删除 | 轮询期间 trainset 被删 | 抛 `prepareTrainsetDeleted` |
| ER-05 | 手动 retry（仅 failed 状态） | 非 failed 状态调用 retry | 返回 `taskCannotRetry` |

---

### 5.6 资源清理测试

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| CL-01 | 删除 completed 任务 | DELETE task (completed) | 清理: 模型配置 + Channel + 自动生成的 EvalDataset + 自动生成的 Trainset + Task + JSONL |
| CL-02 | 删除精确模式任务 | DELETE (exact模式, trainsetId 是用户提供) | 不删除用户提供的 trainset |
| CL-03 | 删除自动模式任务 | DELETE (auto模式, 自动生成的 trainset) | 级联删除自动生成的 trainset |
| CL-04 | SFT 资源清理 | DELETE task | async 清理 SFT Bridge 资源，不影响删除返回 |

---

### 5.7 Embedding vs Rerank 差异测试

| 编号 | 差异点 | Embedding | Rerank |
|------|--------|-----------|--------|
| DF-01 | API 前缀 | `/api/core/train/embedding/` | `/api/core/train/rerank/` |
| DF-02 | Stage 2: datasetSearch | **无** performDatasetSearch | **有** performDatasetSearch,存储 retrievalContextsFull |
| DF-03 | SFT Bridge taskType | `'embed'` | `'rerank'` |
| DF-04 | 模型 type | `ModelTypeEnum.embedding` | `ModelTypeEnum.rerank` |
| DF-05 | 评测 API | `/evaluations/embed` | `/evaluations/rerank` |
| DF-06 | 评测指标字段前缀 | `embed_top5_mrr` 等 | `rerank_top5_mrr` 等 |
| DF-07 | 模型应用目标 | Dataset.vectorModel | App 中 DatasetSearchNode 的 rerankModel |
| DF-08 | 错误码前缀 | 502100+ | 502000+ |
| DF-09 | i18n 词条前缀 | `embedding_` | `rerank_` |

---

### 5.8 UI 前端测试

前端相关组件位于:
- `projects/app/src/components/core/ai/ModelTable/BaseModelTrainModal.tsx` — 创建训练任务弹窗
- `projects/app/src/components/core/ai/ModelTable/TrainDetailModal.tsx` — 训练任务详情弹窗
- `projects/app/src/components/core/ai/ModelTable/TrainExceptionModal.tsx` — 训练异常信息弹窗
- `projects/app/src/components/core/ai/ModelTable/hooks/useTrainTask.ts` — 训练任务 Hook

| 编号 | 测试场景 | 预期结果 |
|------|---------|---------|
| UI-01 | 训练任务列表展示 | 列表正确显示任务状态、进度、时间 |
| UI-02 | 创建训练任务弹窗 | 表单校验正常，baseModel 选择、dataset 选择、模式切换 |
| UI-03 | 训练详情弹窗 | 各阶段进度、耗时、checkpoint 信息正确展示 |
| UI-04 | 异常信息弹窗 | 错误信息正确解析并显示 stage、错误类型、建议 |
| UI-05 | 评测报告下载 | XLSX 文件下载成功，内容格式正确 |
| UI-06 | 评测数据集下载 | JSONL 文件下载成功，格式符合预期 |
| UI-07 | i18n 国际化 | 中文/英文/繁体三种语言下文案正确 |
| UI-08 | 任务取消/重试/删除按钮 | 各状态下的按钮可用性正确 |

---

### 5.9 评测报告和数据集下载

| 编号 | 测试场景 | 操作 | 预期结果 |
|------|---------|------|---------|
| DW-01 | 下载评测报告 (completed) | POST eval-report + taskId | 返回 XLSX 文件，含 base 和 tuned 模型对比 |
| DW-02 | 下载评测数据集 (completed) | POST eval-dataset + taskId | 返回 JSONL 文件 |
| DW-03 | 未完成任务下载 | 非 completed 状态下载 | 返回 `taskNotCompleted` |
| DW-04 | Embedding JSONL 无 retrievalContextsFull | 下载 embedding eval-dataset | JSONL 中不含 retrievalContextsFull 字段 |
| DW-05 | Rerank JSONL 含 retrievalContextsFull | 下载 rerank eval-dataset | JSONL 中包含 retrievalContextsFull 字段 |

---

## 6. 测试执行建议

### 6.1 测试优先级

**P0 (必须通过)**：
- 训练集/数据 CRUD 基本功能（TS-01~TD-07）
- 任务创建前置校验（TK-01~TK-11）
- 任务生命周期管理（TK-12~TK-22）
- Mock 模式下的全流程（ST-01~ST-27，开启所有 Mock）
- 错误处理与重试（ER-01~ER-05）

**P1 (重要)**：
- 资源清理（CL-01~CL-04）
- 断点续传（ST-28~ST-29）
- Embedding vs Rerank 差异（DF-01~DF-09）
- UI 关键流程（UI-01~UI-08）
- 评测报告下载（DW-01~DW-05）

**P2 (补充)**：
- 边界条件（空数据、大数据量、并发）
- 真实外部服务集成
- 性能压力测试

### 6.2 Mock 测试配置

```bash
# 功能流程测试（推荐）
DITING_MOCK_ENABLE=true
SFT_BRIDGE_MOCK_ENABLE=true

# 异常路径测试 - DiTing 失败
DITING_MOCK_ENABLE=true
DITING_MOCK_SYNTH_FAIL=true
SFT_BRIDGE_MOCK_ENABLE=true

# 异常路径测试 - SFT 失败
DITING_MOCK_ENABLE=true
SFT_BRIDGE_MOCK_ENABLE=true
SFT_BRIDGE_MOCK_RERANK_FAIL=true   # 或 SFT_BRIDGE_MOCK_EMBED_FAIL=true
```

### 6.3 测试数据准备

1. **知识库准备**：创建至少 2 个知识库，每个导入 500+ 条文档，确保索引已生成
2. **模型准备**：在 SystemModel 中创建一个 embedding 模型和一个 rerank 模型（isActive=true）
3. **手动训练数据**：准备一些 query/positiveDocs/negativeDocs 三元组数据

### 6.4 关键观察点

1. **日志输出**：检查 `addLog.info/error` 日志，确认各阶段执行顺序和执行时间
2. **MongoDB 数据一致性**：checkpoint 数据、result 数据、status 状态链的正确性
3. **BullMQ 队列**：检查任务是否正确入队、重试次数、退避延迟
4. **临时文件清理**：JSONL 文件在任务完成后是否正确清理

---

## 7. 当前分支重点测试项

当前分支 `chore/env-optimize-with-train-threshold` 的核心变更：

1. **环境变量集中化** (`packages/service/core/train/common/env.ts`):
   - 所有训练相关环境变量统一在 `trainEnv` 中管理，使用 zod schema 校验
   - 重点验证各环境变量的默认值是否正确生效

2. **知识库块数阈值校验**:
   - `TRAIN_MIN_TASK_INDEX_THRESHOLD` (默认 500) - 创建任务时校验总有效 chunk关联索引 数
   - `TRAIN_MIN_INDEX_COUNT` (默认 300) - 最小训练块索引数
   - 测试场景 TK-08: 块数不足时应返回 `taskInsufficientIndexes`

3. **采样逻辑** (`packages/service/core/train/common/utils.ts`):
   - chunk 质量过滤（长度、重复率、质量分数、目录/页码/元数据过滤）
   - `TRAIN_DATA_SPLIT_RATIO` (默认 0.8) 控制 train/eval 数据分割
   - 确定性 shuffle（train/eval 模式基于 datasetId hash 的 seeded random）
   - 两轮配额分配（比例分配 + 余量再分配）

建议对这些变更做重点回归测试。
