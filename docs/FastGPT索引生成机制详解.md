# FastGPT 索引生成机制详解

## 目录
1. [索引概述](#索引概述)
2. [索引类型](#索引类型)
3. [索引生成流程](#索引生成流程)
4. [核心队列处理](#核心队列处理)
5. [索引配置](#索引配置)
6. [性能优化](#性能优化)
7. [最佳实践](#最佳实践)

---

## 索引概述

### 🎯 什么是索引？

在 FastGPT 中，**索引（Index）** 是指为每个数据块生成的多个文本片段，每个片段都会被转换为向量存储到向量数据库中。

### 📊 索引的作用

```typescript
// 示例：一个数据块有 3 个索引
{
  q: "FastGPT 是一个基于 LLM 的知识库问答系统",
  indexes: [
    { type: "chunk", text: "FastGPT 是一个基于 LLM 的知识库问答系统" },
    { type: "chunk", text: "FastGPT 是一个基于 LLM 的" },
    { type: "chunk", text: "知识库问答系统" }
  ]
}
```

**核心价值**：
1. **提高召回率**：从不同角度表示同一文本
2. **语义覆盖**：不同索引可能匹配不同的查询意图
3. **粒度灵活**：既有整体视图，也有局部细节
4. **容错性**：某个索引不匹配时，其他索引可能匹配

### 🔧 索引数据结构

```typescript
// packages/global/core/dataset/type.d.ts
type DatasetDataIndexItemType = {
  type: DatasetDataIndexTypeEnum;  // 索引类型
  text: string;                     // 索引文本
  dataId?: string;                  // 向量数据库中的 ID（向量化后填充）
  synId?: number;                   // 同义词 ID（用于 synthesis 索引）
};
```

---

## 索引类型

### 📋 索引类型枚举

```typescript
// packages/global/core/dataset/data/constants.ts
export enum DatasetDataIndexTypeEnum {
  chunk = 'chunk',              // 原始分块索引
  custom = 'custom',            // 自定义索引
  auto = 'auto',                // 自动生成索引
  small2Big = 'small2Big',      // 小块到大块索引
  synthesis = 'synthesis',      // 合成索引
  image = 'image'               // 图像索引
}
```

### 🎨 各类型详解

#### **1. Chunk 索引（chunk）**

**说明**：原始分块文本的索引，是最基础的索引类型。

**生成方式**：
- 自动分块时生成
- 保持原始文本内容
- 支持段落感知分块

**示例**：
```typescript
{
  type: DatasetDataIndexTypeEnum.chunk,
  text: "FastGPT 是一个基于 LLM 的知识库问答系统"
}
```

#### **2. Custom 索引（custom）**

**说明**：用户手动指定的索引，通常通过 CSV 导入或 API 创建。

**生成方式**：
- CSV 导入时指定
- API 调用时传入
- 完全由用户控制

**示例**：
```typescript
// CSV 导入
Q,A,自定义索引
"什么是 FastGPT？","FastGPT 是...","FastGPT 知识库系统"

// 生成的索引
{
  type: DatasetDataIndexTypeEnum.custom,
  text: "FastGPT 知识库系统"
}
```

#### **3. Auto 索引（auto）**

**说明**：使用 LLM 自动生成的索引，通常用于生成问题或摘要。

**生成方式**：
- LLM 根据文本内容生成
- 可以生成问题、摘要等
- 需要消耗 LLM tokens

**示例**：
```typescript
// 原始文本
"FastGPT 是一个基于 LLM 的知识库问答系统，支持多种向量数据库..."

// LLM 生成的 auto 索引
{
  type: DatasetDataIndexTypeEnum.auto,
  text: "FastGPT 支持哪些向量数据库？"
}
```

#### **4. Small2Big 索引（small2Big）**

**说明**：将长文本的答案部分分割成小块，提高检索精度。

**生成方式**：
- 检测答案长度
- 如果超过阈值，自动分块
- 保留原始索引，添加小块索引

**示例**：
```typescript
// 原始数据
{
  q: "什么是 FastGPT？",
  a: "FastGPT 是一个基于 LLM 的知识库问答系统。它支持多种向量数据库，包括 Milvus、PGVector 等。FastGPT 还提供了丰富的 API，方便开发者集成..."
}

// 生成的 small2big 索引
{
  type: DatasetDataIndexTypeEnum.small2Big,
  text: "FastGPT 是一个基于 LLM 的知识库问答系统。它支持多种向量数据库，包括 Milvus、PGVector 等。"
},
{
  type: DatasetDataIndexTypeEnum.small2Big,
  text: "FastGPT 还提供了丰富的 API，方便开发者集成..."
}
```

**配置参数**：
```typescript
{
  chunkSize: 500,           // 子块大小
  maxChildChunks: 10,       // 最大子块数量
  overlapRatio: 0.1,        // 重叠比例
  paragraphChunkDeep: 5,    // 段落深度
  paragraphChunkMinSize: 100 // 段落最小大小
}
```

#### **5. Synthesis 索引（synthesis）**

**说明**：使用 LLM 合成多个问题，提高召回率。

**生成方式**：
- 调用 Diting API
- LLM 生成 10 个相关问题
- 每两个问题为一组（synId）

**示例**：
```typescript
// 原始文本
"FastGPT 是一个基于 LLM 的知识库问答系统"

// LLM 生成的 synthesis 索引
[
  { type: "synthesis", text: "FastGPT 是什么？", synId: 0 },
  { type: "synthesis", text: "如何介绍 FastGPT？", synId: 0 },
  { type: "synthesis", text: "FastGPT 有哪些功能？", synId: 1 },
  { type: "synthesis", text: "FastGPT 的核心功能是什么？", synId: 1 },
  // ... 共 10 个问题
]
```

**synId 的作用**：
- 每两个问题为一组
- 用于后续的索引管理和去重
- 便于追踪同一组合成索引

#### **6. Image 索引（image）**

**说明**：图像描述索引，使用 VLM（视觉语言模型）生成。

**生成方式**：
- VLM 分析图像内容
- 生成图像描述文本
- 描述文本作为索引

**示例**：
```typescript
{
  type: DatasetDataIndexTypeEnum.image,
  text: "一张显示 FastGPT 架构图的照片，包含向量数据库、LLM 和 API 层"
}
```

### 📊 索引类型对比

| 索引类型 | 生成方式 | 成本 | 召回率 | 适用场景 |
|---------|---------|------|--------|---------|
| **chunk** | 自动分块 | 低 | 中 | 通用场景 |
| **custom** | 用户指定 | 低 | 高 | 领域知识库 |
| **auto** | LLM 生成 | 高 | 高 | 高价值内容 |
| **small2Big** | 自动分块 | 低 | 中高 | 长答案 |
| **synthesis** | LLM 生成 | 高 | 很高 | 核心文档 |
| **image** | VLM 生成 | 中 | 中 | 图像文档 |

---

## 索引生成流程

### 🔄 完整流程图

```mermaid
graph TD
    A[文档上传] --> B[文本分块]
    B --> C[推入训练队列]
    C --> D{训练模式}
    
    D -->|chunk| E[generateVector]
    D -->|qa| F[generateQA]
    D -->|small2Big| G[generateSmall2Big]
    D -->|synthesis| H[generateSynthesis]
    
    E --> I[生成基础索引]
    F --> J[LLM 生成 QA]
    J --> I
    
    G --> K[生成 small2big 索引]
    K --> I
    
    H --> L[LLM 生成 synthesis 索引]
    L --> I
    
    I --> M[向量化]
    M --> N[存储到向量数据库]
    N --> O[更新 MongoDB]
    
    style A fill:#e1f5ff
    style O fill:#d4edda
    style F fill:#fff3cd
    style H fill:#fff3cd
```

### 📊 详细步骤

#### **步骤 1：数据入队**

```typescript
// packages/service/core/dataset/training/controller.ts
await pushDataListToTrainingQueue({
  teamId,
  tmbId,
  datasetId,
  collectionId,
  mode: TrainingModeEnum.chunk,
  data: chunks.map((item) => ({
    q: item.q,
    a: item.a,
    indexes: item.indexes || [],  // 初始索引（可能是 custom）
    chunkIndex: item.chunkIndex
  })),
  indexSize: 3  // 目标索引数量
});
```

#### **步骤 2：Worker 消费**

```typescript
// projects/app/src/service/core/dataset/queues/generateVector.ts
const data = await MongoDatasetTraining.findOneAndUpdate(
  {
    mode: TrainingModeEnum.chunk,
    retryCount: { $gt: 0 },
    lockTime: { $lte: addMinutes(new Date(), -3) }
  },
  {
    lockTime: new Date(),
    $inc: { retryCount: -1 }
  }
)
  .populate(['dataset', 'collection', 'data'])
  .lean();
```

#### **步骤 3：索引生成**

根据不同的训练模式，生成不同类型的索引：

**Chunk 模式**：
```typescript
// 直接使用原始文本作为索引
const indexes = [
  { type: 'chunk', text: data.q }
];
```

**QA 模式**：
```typescript
// LLM 生成问答对
const qaArr = await formatSplitText({
  answer: llmResponse,
  rawText: data.q,
  llmModel
});

// 推入向量化队列
await pushDataListToTrainingQueue({
  mode: TrainingModeEnum.chunk,
  data: qaArr.map((item) => ({
    q: item.q,
    a: item.a
  }))
});
```

**Small2Big 模式**：
```typescript
// projects/app/src/service/core/dataset/queues/generateSmall2Big.ts
const childChunks = await chunkAnswerText({
  answerText: data.a,
  small2bigConfig: data.collection?.small2bigConfig
});

const small2bigIndexes = childChunks.map((text) => ({
  type: DatasetDataIndexTypeEnum.small2Big,
  text
}));

const allIndexes = [...originalIndexes, ...small2bigIndexes];
```

**Synthesis 模式**：
```typescript
// projects/app/src/service/core/dataset/queues/generateSynthesis.ts
const response = await fetch(`${ditingUrl}/api/v1/dataset-synthesis/runs`, {
  method: 'POST',
  body: JSON.stringify({
    inputData: { context: [text] },
    llmConfig: { name: agentModel.name }
  })
});

const questions = result.data.questions;
const synthesisIndexes = formatQuestionsToSynthesisIndexes({ questions });
```

#### **步骤 4：向量化**

```typescript
// packages/service/common/vectorDB/controller.ts
const { vectors, tokens, insertIds } = await insertDatasetDataVector({
  inputs: indexes.map(item => item.text),
  model: getEmbeddingModel(embeddingModel),
  teamId,
  datasetId,
  collectionId
});
```

#### **步骤 5：关联向量 ID**

```typescript
indexes.forEach((item, index) => {
  item.dataId = insertIds[index];
});
```

#### **步骤 6：存储到 MongoDB**

```typescript
await MongoDatasetData.create({
  teamId,
  datasetId,
  collectionId,
  q: data.q,
  a: data.a,
  indexes: indexes  // 包含 dataId 的完整索引
});
```

---

## 核心队列处理

### 🎯 队列概览

| 队列函数 | 文件位置 | 处理模式 | 主要作用 |
|---------|---------|---------|---------|
| `generateVector` | `queues/generateVector.ts` | `chunk`, `synonymStandardize`, `synonymRestore` | 向量化处理 |
| `generateQA` | `queues/generateQA.ts` | `qa` | LLM 生成问答对 |
| `generateSmall2Big` | `queues/generateSmall2Big.ts` | `small2Big` | 生成小块索引 |
| `generateSynthesis` | `queues/generateSynthesis.ts` | `synthesis` | 生成合成索引 |
| `datasetParseQueue` | `queues/datasetParse.ts` | `parse` | 文件解析 |
| `generateDatabaseSchemaEmbedding` | `queues/generateDatabaseSchemaVector.ts` | `databaseSchema` | 数据库向量化 |

### 🔧 generateVector（向量化队列）

**处理模式**：`chunk`, `synonymStandardize`, `synonymRestore`

**核心流程**：

```typescript
export async function generateVector(): Promise<any> {
  const max = global.systemEnv?.vectorMaxProcess || 10;
  
  if (global.vectorQueueLen >= max) return;
  global.vectorQueueLen++;

  try {
    while (true) {
      // 1. 查询并锁定任务
      const data = await MongoDatasetTraining.findOneAndUpdate(
        {
          mode: { $in: [TrainingModeEnum.chunk, TrainingModeEnum.synonymStandardize, TrainingModeEnum.synonymRestore] },
          retryCount: { $gt: 0 },
          lockTime: { $lte: addMinutes(new Date(), -3) }
        },
        {
          lockTime: new Date(),
          $inc: { retryCount: -1 }
        }
      )
        .populate(['dataset', 'collection', 'data'])
        .lean();

      if (!data) break;

      // 2. 余额检查
      if (!(await checkTeamAiPointsAndLock(data.teamId))) {
        continue;
      }

      // 3. 根据模式路由
      if (data.mode === TrainingModeEnum.chunk && data.dataId) {
        await rebuildData({ trainingData: data });  // 重建向量
      } else if (data.mode === TrainingModeEnum.chunk) {
        await insertData({ trainingData: data });   // 插入新数据
      }
    }
  } finally {
    global.vectorQueueLen--;
  }
}
```

**insertData 流程**：

```typescript
const insertData = async ({ trainingData }: { trainingData: TrainingDataType }) => {
  return mongoSessionRun(async (session) => {
    // 1. 插入数据到 dataset（包括向量化和存储）
    const { tokens, insertId } = await insertData2Dataset({
      id: trainingData.dataId,
      teamId: trainingData.teamId,
      datasetId: trainingData.datasetId,
      collectionId: trainingData.collectionId,
      q: trainingData.q,
      a: trainingData.a,
      chunkIndex: trainingData.chunkIndex,
      indexSize: trainingData.indexSize || getMaxIndexSize(getEmbeddingModel(trainingData.dataset.vectorModel)),
      indexes: trainingData.indexes,
      embeddingModel: trainingData.dataset.vectorModel,
      session
    });

    // 2. 检查是否需要 Hype 索引增强
    if (trainingData.collection?.hypeIndexes && global.feConfigs?.isPlus) {
      await MongoDatasetTraining.create([{
        teamId: trainingData.teamId,
        datasetId: trainingData.datasetId,
        collectionId: trainingData.collectionId,
        mode: TrainingModeEnum.hype,
        q: trainingData.q,
        a: trainingData.a || '',
        chunkIndex: trainingData.chunkIndex,
        dataId: insertId,
        retryCount: 5,
        billId: trainingData.billId
      }], { session });
    }

    // 3. 删除训练记录
    await MongoDatasetTraining.deleteOne({ _id: trainingData._id }, { session });

    return { tokens };
  });
};
```

### 🔧 generateQA（QA 生成队列）

**处理模式**：`qa`

**核心流程**：

```typescript
export async function generateQA(): Promise<any> {
  const max = global.systemEnv?.qaMaxProcess || 10;
  
  if (global.qaQueueLen >= max) return;
  global.qaQueueLen++;

  try {
    while (true) {
      // 1. 查询任务
      const data = await MongoDatasetTraining.findOneAndUpdate(
        {
          mode: TrainingModeEnum.qa,
          retryCount: { $gt: 0 },
          lockTime: { $lte: addMinutes(new Date(), -10) }
        },
        {
          lockTime: new Date(),
          $inc: { retryCount: -1 }
        }
      )
        .populate(['dataset', 'collection'])
        .lean();

      if (!data) break;

      // 2. 构建 Prompt
      const prompt = `${data.collection.qaPrompt || Prompt_AgentQA.description}
${replaceVariable(Prompt_AgentQA.fixedText, { text: data.q })}`;

      // 3. 调用 LLM
      const { response: chatResponse } = await createChatCompletion({
        body: llmCompletionsBodyFormat({
          model: modelData.model,
          temperature: 0.3,
          messages: await loadRequestMessages({ messages: [{ role: 'user', content: prompt }] }),
          stream: true
        }, modelData)
      });

      const { text: answer, usage } = await formatLLMResponse(chatResponse);

      // 4. 解析 QA 对
      const qaArr = await formatSplitText({
        answer,
        rawText: data.q,
        llmModel: modelData
      });

      // 5. 推入向量化队列
      await pushDataListToTrainingQueue({
        teamId: data.teamId,
        datasetId: data.datasetId,
        collectionId: data.collectionId,
        mode: TrainingModeEnum.chunk,
        data: qaArr.map((item) => ({
          ...item,
          chunkIndex: data.chunkIndex
        })),
        vectorModel: data.dataset.vectorModel,
        agentModel: data.dataset.agentModel
      });

      // 6. 删除 QA 训练记录
      await MongoDatasetTraining.findByIdAndDelete(data._id);

      // 7. 记录使用量
      pushLLMTrainingUsage({
        teamId: data.teamId,
        tmbId: data.tmbId,
        inputTokens: usage?.prompt_tokens || 0,
        outputTokens: usage?.completion_tokens || 0,
        billId: data.billId,
        model: modelData.model,
        mode: 'qa'
      });
    }
  } finally {
    global.qaQueueLen--;
  }
}
```

**formatSplitText 函数**：

```typescript
async function formatSplitText({
  answer,
  rawText,
  llmModel
}: {
  answer: string;
  rawText: string;
  llmModel: LLMModelItemType;
}) {
  // 1. 替换换行符
  answer = answer.replace(/\\n/g, '\n');

  // 2. 匹配 Q&A 格式
  const regex = /Q\d+:(\s*)(.*)(\s*)A\d+:(\s*)([\s\S]*?)(?=Q\d|$)/g;
  const matches = answer.matchAll(regex);

  const result: PushDatasetDataChunkProps[] = [];
  for (const match of matches) {
    const q = match[2] || '';
    const a = match[5] || '';
    if (q) {
      result.push({ q, a });
    }
  }

  // 3. 如果解析失败，直接分块
  if (result.length === 0) {
    const { chunks } = await text2Chunks({
      text: rawText,
      chunkSize: chunkAutoChunkSize,
      maxSize: getLLMMaxChunkSize(llmModel)
    });
    chunks.forEach((chunk) => {
      result.push({ q: chunk, a: '' });
    });
  }

  return result;
}
```

### 🔧 generateSmall2Big（小块到大块队列）

**处理模式**：`small2Big`

**核心流程**：

```typescript
export async function generateSmall2Big(): Promise<any> {
  const max = global.systemEnv?.qaMaxProcess || 10;
  
  if (global.small2bigQueueLen >= max) return;
  global.small2bigQueueLen++;

  try {
    while (true) {
      // 1. 查询任务
      const data = await MongoDatasetTraining.findOneAndUpdate(
        {
          mode: TrainingModeEnum.small2Big,
          retryCount: { $gt: 0 },
          lockTime: { $lte: addMinutes(new Date(), -3) }
        },
        {
          lockTime: new Date(),
          $inc: { retryCount: -1 }
        }
      )
        .populate(['dataset', 'collection'])
        .lean();

      if (!data) break;

      // 2. 处理任务
      await processSmall2BigTask(data);
      await delay(100);
    }
  } finally {
    global.small2bigQueueLen--;
  }
}

const processSmall2BigTask = async (data: TrainingDataType) => {
  const answerText = data.a;

  // 3. 分割答案
  const childChunks = await chunkAnswerText({
    answerText,
    small2bigConfig: data.collection?.small2bigConfig
  });

  // 4. 生成 small2big 索引
  const originalIndexes = data.indexes || [];
  const small2bigIndexes = childChunks.map((text) => ({
    type: DatasetDataIndexTypeEnum.small2Big,
    text
  }));
  const allIndexes = [...originalIndexes, ...small2bigIndexes];

  // 5. 更新到下一阶段
  await mongoSessionRun(async (session) => {
    const nextMode = getTrainingModeByCollection({
      trainingType: DatasetCollectionDataProcessModeEnum.template,
      autoIndexes: data.collection?.autoIndexes,
      imageIndex: false,
      small2bigIndexes: false,
      syntheticIndex: data.collection?.syntheticIndex
    });

    await MongoDatasetTraining.updateOne(
      { _id: data._id },
      {
        $set: {
          mode: nextMode,
          retryCount: 5,
          indexes: allIndexes,
          lockTime: new Date('2000/1/1')
        }
      },
      { session }
    );
  });
};
```

**chunkAnswerText 函数**：

```typescript
const chunkAnswerText = async ({
  answerText,
  small2bigConfig = {
    chunkSize: 500,
    maxChildChunks: 10,
    overlapRatio: 0.1
  }
}: {
  answerText: string;
  small2bigConfig?: small2bigConfigType;
}): Promise<string[]> => {
  // 1. 检查答案长度
  if (!answerText || answerText.length <= small2bigConfig.chunkSize * 1.5) {
    return [];
  }

  // 2. 分块
  const { chunks } = await text2Chunks({
    text: answerText,
    chunkSize: small2bigConfig.chunkSize,
    overlapRatio: small2bigConfig.overlapRatio,
    paragraphChunkDeep: small2bigConfig.paragraphChunkDeep,
    paragraphChunkMinSize: small2bigConfig.paragraphChunkMinSize
  });

  // 3. 限制最大子块数量
  const limitedChunks = chunks.slice(0, small2bigConfig.maxChildChunks);

  return limitedChunks.length > 1 ? limitedChunks : [];
};
```

### 🔧 generateSynthesis（合成索引队列）

**处理模式**：`synthesis`

**核心流程**：

```typescript
export async function generateSynthesis(): Promise<any> {
  const max = global.systemEnv?.qaMaxProcess || 10;
  
  if (global.synthesisQueueLen >= max) return;
  global.synthesisQueueLen++;

  try {
    while (true) {
      // 1. 查询任务
      const data = await MongoDatasetTraining.findOneAndUpdate(
        {
          mode: TrainingModeEnum.synthesis,
          retryCount: { $gte: 0 },
          lockTime: { $lte: addMinutes(new Date(), -10) }
        },
        {
          lockTime: new Date(),
          $inc: { retryCount: -1 }
        }
      )
        .populate(['dataset', 'collection'])
        .lean();

      if (!data) break;

      // 2. 调用 Diting API
      const ditingUrl = process.env.DITING_BASE_URL || 'http://diting:3000';
      const agentModel = getLLMModel(data.dataset.agentModel);

      const response = await fetch(`${ditingUrl}/api/v1/dataset-synthesis/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          synthesizerConfig: {
            synthesizerName: 'question_list_synthesizer'
          },
          inputData: {
            context: [data.q]
          },
          llmConfig: {
            name: agentModel.name,
            base_url: agentModel.requestUrl,
            api_key: agentModel.requestAuth
          }
        })
      });

      const result: DitingResponse = await response.json();
      const questions = result.data.questions;

      // 3. 格式化为 synthesis 索引
      const synthesisIndexes = formatQuestionsToSynthesisIndexes({ questions });
      const allIndexes = [...(data.indexes ?? []), ...synthesisIndexes];

      // 4. 更新到下一阶段
      await mongoSessionRun(async (session) => {
        const nextMode = getTrainingModeByCollection({
          trainingType: data.collection.trainingType,
          autoIndexes: data.collection?.autoIndexes,
          imageIndex: false,
          small2bigIndexes: false,
          syntheticIndex: false
        });

        await MongoDatasetTraining.updateOne(
          { _id: data._id },
          {
            $set: {
              mode: nextMode,
              retryCount: 5,
              indexes: allIndexes,
              lockTime: new Date('2000/1/1')
            }
          },
          { session }
        );
      });

      // 5. 记录使用量
      const usage = result.usages?.[0];
      pushLLMTrainingUsage({
        teamId: data.teamId,
        tmbId: data.tmbId,
        inputTokens: usage?.promptTokens || 0,
        outputTokens: usage?.completionTokens || 0,
        billId: data.billId,
        model: agentModel.model,
        mode: 'synthesis'
      });
    }
  } finally {
    global.synthesisQueueLen--;
  }
}
```

**formatQuestionsToSynthesisIndexes 函数**：

```typescript
export const formatQuestionsToSynthesisIndexes = ({
  questions
}: {
  questions: string[];
}): Omit<DatasetDataIndexItemType, 'dataId'>[] => {
  return questions.map((text, i) => ({
    type: DatasetDataIndexTypeEnum.synthesis,
    text,
    synId: Math.floor(i / 2)  // 每两个问题为一组
  }));
};
```

---

## 索引配置

### 🎯 indexSize 配置

**indexSize** 决定了每个数据块生成多少个向量：

```typescript
// packages/global/core/dataset/training/utils.ts
export const getMaxIndexSize = (model?: EmbeddingModelItemType | string) => {
  if (!model) return 512;
  const modelData = typeof model === 'string' ? getEmbeddingModel(model) : model;
  return modelData?.maxToken || 512;
};

export const getAutoIndexSize = (model?: EmbeddingModelItemType | string) => {
  if (!model) return 512;
  const modelData = typeof model === 'string' ? getEmbeddingModel(model) : model;
  return modelData?.defaultToken || 512;
};
```

**indexSize 选择列表**：

```typescript
const indexSizeSelectList = [
  { label: '64', value: 64 },
  { label: '128', value: 128 },
  { label: '256', value: 256 },
  { label: '512', value: 512 },
  { label: '768', value: 768 },
  { label: '1024', value: 1024 },
  { label: '1536', value: 1536 },
  { label: '2048', value: 2048 },
  { label: '3072', value: 3072 },
  { label: '4096', value: 4096 },
  { label: '5120', value: 5120 },
  { label: '6144', value: 6144 },
  { label: '7168', value: 7168 },
  { label: '8192', value: 8192 }
];
```

### 📊 配置建议

| 场景 | indexSize | 说明 |
|------|-----------|------|
| **通用知识库** | 3-5 | 平衡召回率和存储成本 |
| **高精度检索** | 5-8 | 提高召回率，增加存储成本 |
| **大规模数据** | 1-3 | 降低存储成本 |
| **核心文档** | 8-15 | 最大化召回率 |

### 🔧 Small2Big 配置

```typescript
type small2bigConfigType = {
  chunkSize: number;           // 子块大小（默认 500）
  maxChildChunks: number;       // 最大子块数量（默认 10）
  overlapRatio: number;         // 重叠比例（默认 0.1）
  paragraphChunkDeep?: number;  // 段落深度
  paragraphChunkMinSize?: number; // 段落最小大小
  maxSize?: number;             // 最大大小
  customReg?: string;           // 自定义正则
};
```

**配置建议**：

| 参数 | 推荐值 | 说明 |
|------|--------|------|
| `chunkSize` | 300-500 | 子块大小 |
| `maxChildChunks` | 5-10 | 限制子块数量 |
| `overlapRatio` | 0.1-0.2 | 保持上下文连续性 |

---

## 性能优化

### 📊 性能指标

| 指标 | 说明 | 优化建议 |
|------|------|---------|
| **索引生成速度** | 取决于索引类型 | chunk 最快，synthesis 最慢 |
| **存储成本** | 与 indexSize 成正比 | 合理设置 indexSize |
| **检索召回率** | 与索引数量正相关 | 使用多种索引类型 |
| **LLM 成本** | auto/synthesis 消耗 tokens | 仅对高价值内容使用 |

### 🎯 优化策略

#### **1. 分阶段索引生成**

```typescript
// 阶段 1：基础索引（chunk）
mode: TrainingModeEnum.chunk

// 阶段 2：small2big 索引
mode: TrainingModeEnum.small2Big

// 阶段 3：synthesis 索引
mode: TrainingModeEnum.synthesis
```

**优势**：
- 避免一次性生成所有索引
- 可以根据需要选择性启用
- 降低峰值负载

#### **2. 并发控制**

```typescript
// 全局并发计数
global.vectorQueueLen = 0;
global.qaQueueLen = 0;
global.small2bigQueueLen = 0;
global.synthesisQueueLen = 0;

// 最大并发数
const max = global.systemEnv?.qaMaxProcess || 10;
```

**优势**：
- 避免资源耗尽
- 保证系统稳定性
- 可根据负载调整

#### **3. 任务锁定**

```typescript
// 查询并锁定任务
const data = await MongoDatasetTraining.findOneAndUpdate(
  {
    mode: TrainingModeEnum.chunk,
    retryCount: { $gt: 0 },
    lockTime: { $lte: addMinutes(new Date(), -3) }  // 锁定超时
  },
  {
    lockTime: new Date(),  // 锁定当前任务
    $inc: { retryCount: -1 }
  }
);
```

**优势**：
- 防止重复处理
- 自动释放超时任务
- 提高可靠性

#### **4. 重试机制**

```typescript
retryCount: 5  // 默认重试 5 次
```

**优势**：
- 提高成功率
- 容错能力强
- 自动恢复

---

## 最佳实践

### 🎯 使用建议

#### **何时使用不同索引类型？**

| 索引类型 | 适用场景 | 不适用场景 |
|---------|---------|-----------|
| **chunk** | 所有场景 | - |
| **custom** | 领域知识库、FAQ | 通用文档 |
| **auto** | 高价值内容、核心文档 | 大规模数据 |
| **small2Big** | 长答案、详细说明 | 短答案 |
| **synthesis** | 核心文档、重要内容 | 临时文档 |
| **image** | 图像文档 | 纯文本文档 |

#### **索引组合策略**

**策略 1：基础组合**
```typescript
{
  indexSize: 3,
  autoIndexes: false,
  small2bigIndexes: false,
  syntheticIndex: false
}
```
- 适用：通用知识库
- 成本：低
- 召回率：中

**策略 2：增强组合**
```typescript
{
  indexSize: 5,
  autoIndexes: true,
  small2bigIndexes: true,
  syntheticIndex: false
}
```
- 适用：高价值内容
- 成本：中
- 召回率：高

**策略 3：最大化组合**
```typescript
{
  indexSize: 8,
  autoIndexes: true,
  small2bigIndexes: true,
  syntheticIndex: true
}
```
- 适用：核心文档
- 成本：高
- 召回率：很高

### 🔧 调试技巧

#### **1. 监控队列状态**

```typescript
addLog.debug(`[Vector Queue] Queue size: ${global.vectorQueueLen}`);
addLog.debug(`[QA Queue] Queue size: ${global.qaQueueLen}`);
addLog.debug(`[Small2Big Queue] Queue size: ${global.small2bigQueueLen}`);
addLog.debug(`[Synthesis Queue] Queue size: ${global.synthesisQueueLen}`);
```

#### **2. 查看索引生成结果**

```typescript
// MongoDB 查询
db.dataset_data.find({
  datasetId: "dataset_123"
}).pretty();

// 查看索引数量
db.dataset_data.aggregate([
  { $match: { datasetId: "dataset_123" } },
  { $project: { indexCount: { $size: "$indexes" } } }
]);
```

#### **3. 性能分析**

```typescript
// 记录处理时间
const start = Date.now();
// ... 处理逻辑
addLog.info(`[Queue] Process time: ${Date.now() - start}ms`);
```

### ⚠️ 注意事项

#### **1. LLM 成本控制**

- auto 和 synthesis 索引会消耗大量 tokens
- 建议仅对高价值内容使用
- 设置合理的预算限制

#### **2. 存储成本**

- indexSize 越大，存储成本越高
- 向量数据库存储成本与索引数量成正比
- 建议根据实际需求调整

#### **3. 处理时间**

- synthesis 索引生成时间最长（需要调用 LLM）
- small2big 索引生成时间中等（需要分块）
- chunk 索引生成时间最短（直接使用）

#### **4. 并发限制**

- 不同队列有独立的并发限制
- 建议根据服务器配置调整
- 监控系统负载

---

## 总结

### 📝 核心要点

| 特性 | 说明 |
|------|------|
| **索引类型** | 6 种：chunk, custom, auto, small2Big, synthesis, image |
| **生成方式** | 自动分块、用户指定、LLM 生成 |
| **存储位置** | MongoDB 存储文本，向量数据库存储向量 |
| **队列机制** | 使用 MongoDB 作为队列，Worker 轮询消费 |
| **并发控制** | 全局计数 + 任务锁定 + 重试机制 |
| **性能优化** | 分阶段生成、并发控制、任务复用 |

### 🎯 设计亮点

1. **多种索引类型**：满足不同场景需求
2. **分阶段生成**：避免峰值负载
3. **队列机制**：可靠的任务调度
4. **并发控制**：保证系统稳定性
5. **灵活配置**：可根据需求调整

### 📚 相关文件

- **向量化队列**：`projects/app/src/service/core/dataset/queues/generateVector.ts`
- **QA 生成队列**：`projects/app/src/service/core/dataset/queues/generateQA.ts`
- **Small2Big 队列**：`projects/app/src/service/core/dataset/queues/generateSmall2Big.ts`
- **Synthesis 队列**：`projects/app/src/service/core/dataset/queues/generateSynthesis.ts`
- **训练工具**：`projects/app/src/service/core/dataset/queues/utils.ts`
- **索引配置**：`packages/global/core/dataset/training/utils.ts`
- **索引类型**：`packages/global/core/dataset/data/constants.ts`

---

*文档生成时间：2024-01-01*
*FastGPT 版本：基于当前代码库*
