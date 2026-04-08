# WebsiteDataset 数据处理流程

## 概述

`DatasetTypeEnum.websiteDataset`（web 站点知识库）是 FastGPT 中一种特殊的知识库类型，通过配置一个基础 URL 来定期爬取网站内容并生成向量数据。

---

## 架构关键文件

| 文件 | 职责 |
|------|------|
| `packages/global/core/dataset/constants.ts` | 定义 `DatasetTypeEnum.websiteDataset` |
| `packages/service/core/dataset/datasetSync/index.ts` | BullMQ 队列定义（`datasetSync` 队列） |
| `projects/app/src/pages/api/admin/initv494.ts` | BullMQ 队列定义（旧 `websiteSync` 队列，worker 由 Pro 服务注册） |
| `packages/service/core/dataset/collection/utils.ts` | `syncCollection` — 单个链接集合的同步逻辑 |
| `packages/service/core/dataset/collection/controller.ts` | `createCollectionAndInsertData` — 集合创建及入队 |
| `packages/service/common/string/cheerio.ts` | `urlsFetch` — HTTP 抓取 + HTML→Markdown 解析 |
| `packages/service/common/file/read/utils.ts` | `parseByCustomService` — 调用外部自定义解析服务 |
| `packages/service/core/dataset/read.ts` | `readDatasetSourceRawText` — 多数据源读取路由 |
| `projects/app/src/service/core/dataset/queues/datasetParse.ts` | Parse 队列处理器 |
| `projects/app/src/pageComponents/dataset/detail/CollectionCard/Context.tsx` | 前端同步触发 |

---

## 完整数据流（两条路径）

### 路径 A：Pro 服务 websiteDataset 同步（自动/手动触发）

```
用户点击"同步"按钮
    ↓
前端: postDatasetSync({ datasetId })
    ↓
API: POST /proApi/core/dataset/datasetSync
    ↓
[...path].ts → 转发到 FastGPTProUrl（Pro 服务）
    ↓
Pro 服务 BullMQ Worker（websiteSync / datasetSync 队列）
    ↓
Pro 服务：爬取 websiteConfig.url 下的所有页面 URL
    ↓
Pro 服务（旧行为）：
  • 用内置 cheerio/turndown 处理每个 URL HTML
  • 以 rawText=已处理Markdown 调用 createCollectionAndInsertData
    ↓
createCollectionAndInsertData（开源包）
    ↓
[我们的修复] type=link && customPdfParse.url && .key 存在？
  ├─ YES → 丢弃 rawText → pushDatasetToParseQueue → mode=parse 任务入库
  └─ NO  → rawText2Chunks → pushDataListToTrainingQueue（直接进训练队列）
    ↓（YES 分支）
Parse 队列（每分钟 cron 或 MongoDB change stream 触发）
    ↓
readDatasetSourceRawText(type=link, sourceId=url, teamId, tmbId)
    ↓
urlsFetch(url, teamId, tmbId)
    ↓
[我们的修复] teamId && tmbId && customPdfParse.url && .key 存在？
  ├─ YES → parseByCustomService(rawHtml → 自定义服务) → markdown
  └─ NO  → cheerio 清理 + turndown 转换 → markdown
    ↓
rawText2Chunks → pushDataListToTrainingQueue
    ↓
向量化 / 嵌入 → 存入向量数据库
```

### 路径 B：手动 URL 导入（无 Pro 服务依赖）

```
用户在 Import 对话框输入 URL
    ↓
前端: postCreateCustomLinkCollection({ datasetId, link, ... })
    ↓
API: POST /core/dataset/collection/create/custom/link
    ↓
custom/link.ts handler（验证 URL、获取 importMode 配置）
    ↓
createCollectionAndInsertData（无 rawText）
    ↓
[我们的修复] type=link && customPdfParse 配置存在？
  • 原本 rawText=undefined，即使无修复也会进 parse 队列
  ↓
pushDatasetToParseQueue → mode=parse 任务入库
    ↓
Parse 队列处理（同上路径 A 的 parse 部分）
```

---

## 关键代码节点

### 1. 强制 link 集合走 Parse 队列

**文件**: `packages/service/core/dataset/collection/controller.ts`

```typescript
// 如果是 link 类型集合且系统配置了自定义服务，强制走 parse 队列重新抓取
if (
  createCollectionParams.type === DatasetCollectionTypeEnum.link &&
  global.systemEnv?.customPdfParse?.url &&
  global.systemEnv?.customPdfParse?.key
) {
  rawText = undefined;
  imageIds = undefined;
  addLog.info('[createCollectionAndInsertData] Link collection with custom service configured: forcing parse queue');
}
```

**目的**：拦截 Pro 服务预处理后的 rawText，强制走 parse 队列以调用自定义解析服务。

### 2. urlsFetch 自动使用自定义服务

**文件**: `packages/service/common/string/cheerio.ts`

```typescript
// 当系统配置了自定义服务 URL + key，且有团队上下文时，自动使用自定义服务
const useCustomService =
  teamId &&
  tmbId &&
  global.systemEnv?.customPdfParse?.url &&
  global.systemEnv?.customPdfParse?.key;

if (useCustomService) {
  const htmlBuffer = Buffer.from(rawHtml, 'utf-8');
  const parseResult = await parseByCustomService({ teamId, tmbId, buffer: htmlBuffer, extension: 'html', filename: 'file.html' });
  return { url, title, content: parseResult.rawText, selector: '' };
}
// 降级：cheerio + turndown
```

**关键设计**：不再依赖集合的 `customPdfParse` 字段，只要系统配置了服务且调用方有 teamId/tmbId，就自动使用。

### 3. Parse 队列中的调用链

**文件**: `projects/app/src/service/core/dataset/queues/datasetParse.ts`

```typescript
let { title, rawText } = await readDatasetSourceRawText({
  teamId: data.teamId,
  tmbId: data.tmbId,
  customPdfParse: collection.customPdfParse,
  ...sourceReadType  // type=link, sourceId=collection.rawLink
});
```

---

## 触发时机

| 触发方式 | 代码路径 |
|---------|---------|
| 用户点击"同步"按钮 | `postDatasetSync` → Pro 服务 → BullMQ `websiteSync` worker |
| 定时自动同步 | `upsertWebsiteSyncJobScheduler`（每 24 小时）→ 同上 |
| 手动修改 websiteConfig | `update.ts` → `syncDataset()` → 同上 |
| 手动导入单个 URL | `custom/link.ts` → `createCollectionAndInsertData` |
| 集合手动重同步 | `collection/sync.ts` → `syncCollection` |

---

## Parse 队列触发机制

```typescript
// 每分钟 cron（cron.ts）
setCron('*/1 * * * *', () => startTrainingQueue());

// MongoDB change stream 实时触发（utils.ts）
MongoDatasetTraining.watch().on('change', (change) => {
  if (change.operationType === 'insert' && mode === TrainingModeEnum.parse) {
    datasetParseQueue();
  }
});

// 服务启动时（instrumentation.ts）
startTrainingQueue(true);
```

---

## 配置依赖

```json
// config.json -> systemEnv
{
  "customPdfParse": {
    "url": "http://host:port/v1/pdfparse",  // 自定义解析服务地址
    "key": "your-api-key",                  // 认证密钥
    "timeout": 10                           // 超时分钟数（parse 队列 lockTime 用）
  }
}
```

**注意**：`timeout` 是数字类型（分钟），用于 parse 队列的 `lockTime` 过期判断。若配置为字符串 `"1000"`，则 parse 队列需等待 1000 分钟才会重试（约 16.7 小时），可能导致任务长时间不处理。

---

## 必要的生效条件

1. **`customPdfParse.url`** 和 **`customPdfParse.key`** 必须在 `config.json` 中配置
2. **服务端需完整重新构建**（`pnpm build`），config refresh 不够
3. Pro 服务若运行在同一进程，我们的 `createCollectionAndInsertData` 拦截才生效
4. Pro 服务若为独立进程/容器，需要 Pro 服务也使用更新后的 `@fastgpt/service` 包

---

## 日志验证

重建后触发同步，按顺序应出现以下日志：

```
[ Info] [createCollectionAndInsertData] Link collection with custom service configured: forcing parse queue
[ Info] [Parse Queue] Start
[ Info] [urlsFetch] Checking custom parse conditions {...hasCustomServiceUrl: true, hasCustomServiceKey: true}
[ Info] [urlsFetch] Using custom parse service
[ Info] [urlsFetch] Custom parse service returned {...mdLength: <数字>}
[Debug] [Parse Queue] Finish {...}
```

若只出现到 `[Parse Queue] Start` 但无 `[urlsFetch]` 日志，说明 `readDatasetSourceRawText` 异常。
若 `[createCollectionAndInsertData]` 日志不出现，说明 Pro 服务是独立容器未使用更新后的包。
