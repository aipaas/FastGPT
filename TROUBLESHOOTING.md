# FastGPT 问题排查记录

## 问题 1: Embedding Token 超限错误

### 问题描述
**时间**: 2026-01-19
**错误信息**:
```
[Error] 2026-01-19 11:50:00 Embedding Error
{
  message: '400 This maximum context length is 8000 tokens. However, your request has 8470 input tokens. Please reduce the length of the input messages.'
}
```

**现象**:
- 在索引数据时报错
- 分片大小最大只有1000多 tokens
- 但请求却有 8470 tokens

### 问题根源

#### 代码位置
1. **`packages/service/core/ai/embedding/index.ts:26-32`**
   - embedding API 的批量处理逻辑
   - 使用 `model.batchSize` 控制每次发送多少个文本

2. **`packages/service/common/vectorDB/controller.ts:63-80`**
   - `insertDatasetDataVector` 函数将所有索引文本一次性传给 embedding API
   - 没有根据总 token 数量进行预检查

3. **`projects/app/src/service/core/dataset/data/controller.ts:374-400`**
   - `insertData2Dataset` 生成多个索引（Q 和 A 都可能被切分成多个 chunk）
   - 所有索引会一起传给 embedding API

#### 原因分析
虽然单个分片只有 1000+ tokens，但是：
1. 一条数据的 Q+A 可能被切分成 **8-10 个索引**
2. 这些索引会根据 `batchSize` 分批发送
3. 如果 `batchSize=8`，每个索引 1000+ tokens，一个批次就是 **8000-10000 tokens**
4. 超过了 embedding 模型的 8000 tokens 上下文限制

#### 关键配置
- **batchSize**: 控制每次 API 调用发送多少个文本（在 `model.json` 的 `vectorModels` 中配置）
- **maxToken**: embedding 模型的最大 token 限制（通常是 8000 或 8192）
- **defaultToken**: 默认分片大小

### 添加的调试日志

#### 1. 数据层日志
**文件**: `projects/app/src/service/core/dataset/data/controller.ts:385-393`

```typescript
// 添加日志：记录索引信息
addLog.info(`[insertData2Dataset] Generated ${newIndexes.length} indexes for data`);
addLog.info(`[insertData2Dataset] Q preview: "${q.slice(0, 100)}..."`);
if (a) {
  addLog.info(`[insertData2Dataset] A preview: "${a.slice(0, 100)}..."`);
}
newIndexes.forEach((index, i) => {
  addLog.info(`[insertData2Dataset] Index[${i}] type: ${index.type}, text length: ${index.text.length}, preview: "${index.text.slice(0, 80)}..."`);
});
```

**输出内容**:
- 生成了多少个索引
- Q（问题）的前100个字符预览
- A（答案）的前100个字符预览
- 每个索引的类型、文本长度和前80个字符预览

#### 2. 向量存储层日志
**文件**: `packages/service/common/vectorDB/controller.ts:71-74`

```typescript
// 添加日志：记录调用信息
addLog.info(`[insertDatasetDataVector] Starting embedding for ${inputs.length} texts`);
addLog.info(`[insertDatasetDataVector] Model: ${model.model}, batchSize: ${model.batchSize || 'default(1)'}, maxToken: ${model.maxToken}`);
addLog.info(`[insertDatasetDataVector] DatasetId: ${props.datasetId}, CollectionId: ${props.collectionId}`);
```

**输出内容**:
- 要处理的文本数量
- 使用的模型名称、batchSize、maxToken
- 数据集ID和集合ID

#### 3. Embedding API 调用层日志
**文件**: `packages/service/core/ai/embedding/index.ts:39-62`

```typescript
// 添加日志：记录传入的文本信息
addLog.info(`[Embedding] Total inputs: ${formatInput.length}, batchSize: ${chunkSize}, chunks: ${chunks.length}`);

// 计算每个文本的 token 数量
const inputTokenCounts = await Promise.all(
  formatInput.map(async (text) => {
    const tokens = await countPromptTokens(text);
    return { tokens, preview: text.slice(0, 100) };
  })
);

// 记录每个文本的详细信息
inputTokenCounts.forEach((item, index) => {
  addLog.info(`[Embedding] Input[${index}]: ${item.tokens} tokens, preview: "${item.preview}..."`);
});

const totalInputTokens = inputTokenCounts.reduce((sum, item) => sum + item.tokens, 0);
addLog.info(`[Embedding] Total input tokens: ${totalInputTokens}`);

for (const chunk of chunks) {
  // 记录当前批次信息
  const chunkTokens = await Promise.all(chunk.map((text) => countPromptTokens(text)));
  const chunkTotalTokens = chunkTokens.reduce((sum, t) => sum + t, 0);
  addLog.info(`[Embedding] Processing chunk with ${chunk.length} texts, total tokens: ${chunkTotalTokens}`);
  // ...
}
```

**输出内容**:
- 总输入数量、batchSize、分成多少个批次
- **每个输入文本的 token 数量和前100字符预览**
- **所有输入的总 token 数量**
- **每个批次的文本数量和总 token 数量**

### 日志输出示例

```
[INFO] [insertData2Dataset] Generated 10 indexes for data
[INFO] [insertData2Dataset] Q preview: "这是一个很长的问题文本..."
[INFO] [insertData2Dataset] A preview: "这是一个很长的答案文本..."
[INFO] [insertData2Dataset] Index[0] type: default, text length: 1200, preview: "# 知识库名称\n这是第一个索引的内容..."
[INFO] [insertData2Dataset] Index[1] type: default, text length: 1150, preview: "# 知识库名称\n这是第二个索引的内容..."
...
[INFO] [insertDatasetDataVector] Starting embedding for 10 texts
[INFO] [insertDatasetDataVector] Model: text-embedding-ada-002, batchSize: 8, maxToken: 3000
[INFO] [insertDatasetDataVector] DatasetId: xxx, CollectionId: yyy
[INFO] [Embedding] Total inputs: 10, batchSize: 8, chunks: 2
[INFO] [Embedding] Input[0]: 1200 tokens, preview: "# 知识库名称\n这是第一个索引的内容..."
[INFO] [Embedding] Input[1]: 1150 tokens, preview: "# 知识库名称\n这是第二个索引的内容..."
...
[INFO] [Embedding] Total input tokens: 11500
[INFO] [Embedding] Processing chunk with 8 texts, total tokens: 9200
[ERROR] Embedding Error: 400 This maximum context length is 8000 tokens...
```

### 可能的解决方案

#### 方案 1: 调整 batchSize（推荐）
在 `projects/app/data/model.json` 中为 embedding 模型配置合适的 `batchSize`：

```json
{
  "provider": "OpenAI",
  "model": "text-embedding-ada-002",
  "name": "Embedding-2",
  "charsPointsPrice": 0,
  "defaultToken": 700,
  "maxToken": 3000,
  "weight": 100,
  "batchSize": 5,  // 根据实际情况调整
  "defaultConfig": {},
  "dbConfig": {},
  "queryConfig": {}
}
```

**计算公式**:
```
batchSize ≤ (模型最大context - 安全余量) / 单个文本平均tokens
```

**示例**:
- 模型最大 context: 8000 tokens
- 单个文本平均: 1000 tokens
- 安全余量: 1000 tokens
- **建议 batchSize = (8000 - 1000) / 1000 = 7**

可以设置为 5 或 6 更保守。

#### 方案 2: 减小分片大小
调整 embedding 模型的 `defaultToken` 配置：
- 当前: 700
- 建议: 500 或更小

#### 方案 3: 在代码层面添加 token 预检查
在 `insertDatasetDataVector` 函数中添加逻辑，根据总 token 数动态调整批次大小。

### 实际解决方案
**状态**: 待更新

（用户解决问题后会更新此部分）

---

## 问题模板

### 问题描述
**时间**: YYYY-MM-DD
**错误信息**:
```
错误信息
```

**现象**:
- 现象描述

### 问题根源

#### 代码位置
1. **文件路径:行号**
   - 说明

#### 原因分析
详细分析

### 添加的调试日志

#### 日志位置
**文件**: 文件路径

```typescript
// 代码
```

**输出内容**:
- 说明

### 日志输出示例
```
日志示例
```

### 可能的解决方案

#### 方案 1: 标题
说明

### 实际解决方案
**状态**: 待更新

---
