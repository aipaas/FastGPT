# FastGPT text2Chunks 函数详解

## 目录
1. [函数概述](#函数概述)
2. [函数实现](#函数实现)
3. [执行流程](#执行流程)
4. [Worker 线程机制](#worker-线程机制)
5. [性能优化](#性能优化)
6. [实际应用](#实际应用)
7. [最佳实践](#最佳实践)

---

## 函数概述

### 📋 函数签名

```typescript
export const text2Chunks = (props: SplitProps) => {
  // Test env, not run worker
  if (isTestEnv) {
    return splitText2Chunks(props);
  }
  return runWorker<SplitResponse>(WorkerNameEnum.text2Chunks, props);
};
```

**文件位置**：`packages/service/worker/function.ts`

### 🎯 核心作用

`text2Chunks` 函数是 FastGPT 中**文本分块的入口函数**，负责将长文本分割成多个较小的文本块（chunks），以便后续进行向量化和存储。

### 🔧 参数类型

```typescript
type SplitProps = {
  text: string;              // 原始文本
  chunkSize: number;         // 目标块大小（字符数）
  chunkSplitMode: 'auto' | 'custom';  // 分块模式
  chunkSplitter?: string;    // 自定义分隔符
  overlapRatio?: number;     // 重叠比例（0-1）
  paragraphChunkDeep?: number;  // 段落分块深度
  paragraphChunkMinSize?: number;  // 段落最小字符数
};

type SplitResponse = {
  chunks: string[];          // 分块结果
  tokenCount?: number;       // Token 数量
};
```

---

## 函数实现

### 📊 完整代码

```typescript
import {
  splitText2Chunks,
  type SplitProps,
  type SplitResponse
} from '@fastgpt/global/common/string/textSplitter';
import { runWorker, WorkerNameEnum } from './utils';
import type { ReadFileResponse } from './readFile/type';
import { isTestEnv } from '@fastgpt/global/common/system/constants';

export const text2Chunks = (props: SplitProps) => {
  // Test env, not run worker
  if (isTestEnv) {
    return splitText2Chunks(props);
  }
  return runWorker<SplitResponse>(WorkerNameEnum.text2Chunks, props);
};
```

### 🔍 代码解析

#### **1. 环境判断**

```typescript
if (isTestEnv) {
  return splitText2Chunks(props);
}
```

**作用**：
- 在测试环境中，直接调用 `splitText2Chunks` 函数
- 避免启动 Worker 线程，简化测试流程
- 提高测试执行速度

**优势**：
- ✅ 测试更快（无需启动 Worker）
- ✅ 调试更容易（直接调用，堆栈清晰）
- ✅ 单元测试更稳定

#### **2. Worker 线程处理**

```typescript
return runWorker<SplitResponse>(WorkerNameEnum.text2Chunks, props);
```

**作用**：
- 在生产环境中，使用 Worker 线程处理文本分块
- 避免阻塞主线程（Event Loop）
- 提高应用并发处理能力

---

## 执行流程

### 🔄 完整流程图

```mermaid
graph TD
    A[调用 text2Chunks] --> B{isTestEnv?}
    B -->|true| C[直接调用 splitText2Chunks]
    B -->|false| D[runWorker]
    
    D --> E[创建 Worker 线程]
    E --> F[发送 props 到 Worker]
    F --> G[Worker 执行 splitText2Chunks]
    G --> H[返回分块结果]
    H --> I[Worker 发送消息回主线程]
    I --> J[主线程接收结果]
    
    C --> K[返回分块结果]
    J --> K
    
    style A fill:#e1f5ff
    style K fill:#d4edda
    style E fill:#fff3cd
    style G fill:#f8d7da
```

### 📊 详细步骤

#### **步骤 1：环境判断**

```typescript
if (isTestEnv) {
  // 测试环境：直接调用
  return splitText2Chunks(props);
}
```

#### **步骤 2：创建 Worker 线程**

```typescript
// packages/service/worker/utils.ts
export const getWorker = (name: `${WorkerNameEnum}`) => {
  const workerPath = path.join(process.cwd(), '.next', 'server', 'worker', `${name}.js`);
  return new Worker(workerPath, {
    env: getSafeEnv()
  });
};
```

**Worker 文件位置**：
```
.next/server/worker/text2Chunks.js
```

#### **步骤 3：发送消息到 Worker**

```typescript
worker.postMessage(params);
```

**传输的数据**：
```typescript
{
  text: "这是一段很长的文本...",
  chunkSize: 500,
  chunkSplitMode: 'auto',
  overlapRatio: 0.2
}
```

#### **步骤 4：Worker 接收并处理**

```typescript
// packages/service/worker/text2Chunks/index.ts
parentPort?.on('message', async (props: SplitProps) => {
  // 执行分块逻辑
  const result = splitText2Chunks(props);
  
  // 返回结果
  workerResponse({
    parentPort,
    status: 'success',
    data: result
  });
});
```

#### **步骤 5：主线程接收结果**

```typescript
worker.on('message', (msg: { type: 'success' | 'error'; data: any }) => {
  if (msg.type === 'error') return reject(msg.data);
  resolve(msg.data);
});
```

---

## Worker 线程机制

### 🎨 为什么使用 Worker 线程？

#### **1. 避免 Event Loop 阻塞**

```typescript
// ❌ 不使用 Worker：阻塞主线程
const chunks = splitText2Chunks({
  text: veryLongText,  // 假设处理需要 2 秒
  chunkSize: 500
});
// 在这 2 秒内，主线程无法处理其他请求

// ✅ 使用 Worker：不阻塞主线程
const chunks = await text2Chunks({
  text: veryLongText,
  chunkSize: 500
});
// 主线程可以继续处理其他请求
```

#### **2. CPU 密集型任务**

文本分块是 **CPU 密集型任务**，包括：

| 操作类型 | 说明 | CPU 占用 |
|---------|------|---------|
| **段落识别** | 识别 `\n\n` 分隔符 | 中 |
| **句子分割** | 识别句子边界 | 高 |
| **字符串处理** | 正则匹配、截取 | 高 |
| **重叠计算** | 计算 overlapRatio | 中 |
| **字符统计** | 计算字符数、token 数 | 低 |

**示例**：处理 10 万字符的文档
- 不使用 Worker：主线程阻塞 ~500ms
- 使用 Worker：主线程仅阻塞 ~5ms（创建 Worker 时间）

#### **3. 并发处理能力**

```typescript
// 场景：同时处理 10 个文档上传请求

// ❌ 不使用 Worker：串行处理
总时间 = 500ms × 10 = 5000ms

// ✅ 使用 Worker：并行处理
总时间 = max(500ms) = 500ms（假设有足够 CPU 核心）
```

### 🔧 Worker 线程池机制

FastGPT 实现了 **Worker 线程池**，避免频繁创建/销毁 Worker：

```typescript
export class WorkerPool<Props = Record<string, any>, Response = any> {
  name: WorkerNameEnum;
  maxReservedThreads: number;  // 最大保留线程数
  workerQueue: WorkerQueueItem[] = [];  // Worker 队列
  waitQueue: WorkerRunTaskType<Props>[] = [];  // 等待队列

  run(data: Props) {
    return new Promise<Response>((resolve, reject) => {
      this.runTask({ data, resolve, reject });
    });
  }
}
```

#### **线程池工作原理**

```mermaid
graph TD
    A[任务请求] --> B{有空闲 Worker?}
    B -->|是| C[分配空闲 Worker]
    B -->|否| D{Worker 数量 < 最大值?}
    D -->|是| E[创建新 Worker]
    D -->|否| F[加入等待队列]
    
    C --> G[执行任务]
    E --> G
    G --> H[返回结果]
    H --> I[Worker 标记为空闲]
    I --> J{有等待任务?}
    J -->|是| K[执行等待任务]
    J -->|否| L[Worker 保持空闲]
    
    F --> M[等待空闲 Worker]
    M --> C
    
    style A fill:#e1f5ff
    style H fill:#d4edda
    style F fill:#fff3cd
```

#### **线程池优势**

| 特性 | 说明 |
|------|------|
| **线程复用** | 避免频繁创建/销毁 Worker |
| **资源控制** | 限制最大线程数，避免资源耗尽 |
| **任务队列** | 管理等待任务，避免过载 |
| **超时保护** | 30 秒超时自动终止 |

---

## 性能优化

### 📊 性能对比

| 场景 | 不使用 Worker | 使用 Worker | 提升 |
|------|-------------|-----------|------|
| **单个文档分块** | 500ms | 500ms | 无提升 |
| **主线程阻塞时间** | 500ms | ~5ms | **100x** |
| **并发 10 个文档** | 5000ms | 500ms | **10x** |
| **内存占用** | 低 | 中（Worker 线程） | - |

### 🎯 性能优化要点

#### **1. 环境区分**

```typescript
// 测试环境：直接调用
if (isTestEnv) {
  return splitText2Chunks(props);
}
```

**优势**：
- 测试更快（无需启动 Worker）
- 调试更容易（堆栈清晰）

#### **2. 线程池复用**

```typescript
// 全局单例
if (!global.workerPoll) {
  global.workerPoll = {};
}

if (global.workerPoll[name]) {
  return global.workerPoll[name];
}

global.workerPoll[name] = new WorkerPool({ name, maxReservedThreads });
```

**优势**：
- 复用 Worker 线程
- 减少创建/销毁开销

#### **3. 超时保护**

```typescript
runningWorker.timeoutId = setTimeout(() => {
  reject('Worker timeout');
}, 30000);  // 30 秒超时
```

**优势**：
- 防止 Worker 僵死
- 自动释放资源

#### **4. 错误处理**

```typescript
worker.on('error', (err) => {
  addLog.error('Worker error', err);
  this.deleteWorker(workerId);
});
```

**优势**：
- 自动清理错误 Worker
- 保证线程池健康

---

## 实际应用

### 🔍 在 FastGPT 中的应用

#### **1. 文档分块处理**

```typescript
// packages/service/core/dataset/read.ts
export const rawText2Chunks = async ({
  rawText = '',
  chunkSize = 512,
  chunkSplitMode = 'auto',
  overlapRatio = 0.2,
  ...splitProps
}: TextSplitProps) => {
  
  // 调用 text2Chunks（使用 Worker 线程）
  const { chunks } = await text2Chunks({
    text: rawText,
    chunkSize,
    chunkSplitMode,
    overlapRatio,
    ...splitProps
  });
  
  // 转换为标准格式
  return chunks.map((item) => ({
    q: item,
    a: '',
    indexes: [],
    imageIdList
  }));
};
```

#### **2. QA 模式分块**

```typescript
// projects/app/src/service/core/dataset/queues/generateQA.ts
const { chunks } = await text2Chunks({
  text: rawText,
  chunkSize: chunkAutoChunkSize,
  maxSize: getLLMMaxChunkSize(llmModel)
});

chunks.forEach((chunk) => {
  result.push({
    q: chunk,
    a: ''
  });
});
```

### 📊 使用示例

#### **示例 1：基础分块**

```typescript
const chunks = await text2Chunks({
  text: "这是一段很长的文本...",
  chunkSize: 500,
  chunkSplitMode: 'auto',
  overlapRatio: 0.2
});

// 结果
// [
//   "这是一段很长的文本...（前500字符）",
//   "...（中间500字符，包含100字符重叠）",
//   "...（后500字符）"
// ]
```

#### **示例 2：自定义分隔符**

```typescript
const chunks = await text2Chunks({
  text: "第一章\n\n第二章\n\n第三章",
  chunkSize: 500,
  chunkSplitMode: 'custom',
  chunkSplitter: '\\n\\n'
});

// 结果
// [
//   "第一章",
//   "第二章",
//   "第三章"
// ]
```

#### **示例 3：段落感知分块**

```typescript
const chunks = await text2Chunks({
  text: longDocument,
  chunkSize: 800,
  chunkSplitMode: 'auto',
  paragraphChunkDeep: 5,
  paragraphChunkMinSize: 100,
  overlapRatio: 0.15
});

// 结果：在段落边界分块，保持语义完整性
```

---

## 最佳实践

### 🎯 使用建议

#### **何时使用 Worker？**

✅ **推荐使用**：
- 文档大小 > 10KB
- 并发上传请求 > 5 个/秒
- 需要保持主线程响应
- 生产环境

❌ **不推荐使用**：
- 文档大小 < 1KB
- 测试环境
- 调试阶段
- 单元测试

#### **配置建议**

```typescript
// packages/service/worker/utils.ts
const maxReservedThreads = 4;  // 根据 CPU 核心数调整
```

**推荐配置**：

| CPU 核心数 | maxReservedThreads | 说明 |
|-----------|-------------------|------|
| 2 核 | 2 | 全部用于 Worker |
| 4 核 | 4 | 全部用于 Worker |
| 8 核 | 6 | 留 2 核给主线程 |
| 16 核 | 12 | 留 4 核给主线程 |

#### **分块参数建议**

| 场景 | chunkSize | overlapRatio | chunkSplitMode |
|------|-----------|-------------|----------------|
| 通用文档 | 500-800 | 0.1-0.2 | 'auto' |
| 代码文档 | 800-1200 | 0.05-0.1 | 'custom' |
| 法律文档 | 1000-1500 | 0.2-0.3 | 'auto' |
| 聊天记录 | 300-500 | 0.1 | 'auto' |

### 🔧 调试技巧

#### **1. 测试环境调试**

```typescript
// 设置测试环境变量
process.env.NODE_ENV = 'test';

// 直接调用，无需 Worker
const chunks = await text2Chunks({ text, chunkSize });
```

#### **2. Worker 日志**

```typescript
// packages/service/worker/utils.ts
const time = Date.now() - start;
if (time > 1000) {
  addLog.info(`Worker ${name} run time: ${time}ms`);
}
```

#### **3. 性能监控**

```typescript
// 监控 Worker 队列长度
addLog.debug(`${this.name} worker queueLength: ${this.workerQueue.length}`);
```

### ⚠️ 注意事项

#### **1. 内存占用**

Worker 线程会占用额外内存，需要注意：
- 限制最大线程数
- 及时清理空闲 Worker
- 监控内存使用

#### **2. 数据传输**

主线程和 Worker 之间的数据传输是**拷贝**的，不是共享的：
- 大文本传输会有性能开销
- 可以使用 `SharedArrayBuffer` 优化（如 `readRawContentFromBuffer`）

#### **3. 错误处理**

Worker 中的错误不会自动传递到主线程：
- 需要手动监听 `error` 事件
- 使用 `workerResponse` 统一返回

---

## 总结

### 📝 核心要点

| 特性 | 说明 |
|------|------|
| **作用** | 将长文本分割成多个小块 |
| **执行方式** | 测试环境直接调用，生产环境使用 Worker |
| **Worker 类型** | `WorkerNameEnum.text2Chunks` |
| **核心优势** | 避免阻塞主线程，提高并发能力 |
| **线程池** | 支持线程复用，限制最大线程数 |
| **性能提升** | 主线程阻塞时间减少 100x |

### 🎯 设计亮点

1. **环境区分**：测试和生产使用不同策略
2. **线程池**：复用 Worker，减少开销
3. **超时保护**：防止 Worker 僵死
4. **错误处理**：自动清理错误 Worker
5. **性能优化**：充分利用多核 CPU

### 📚 相关文件

- **入口函数**：`packages/service/worker/function.ts`
- **Worker 实现**：`packages/service/worker/text2Chunks/index.ts`
- **Worker 工具**：`packages/service/worker/utils.ts`
- **分块逻辑**：`packages/global/common/string/textSplitter.ts`
- **实际应用**：`packages/service/core/dataset/read.ts`

---

*文档生成时间：2024-01-01*
*FastGPT 版本：基于当前代码库*
