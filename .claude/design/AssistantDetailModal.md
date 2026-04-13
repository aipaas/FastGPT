# AssistantDetailModal 组件逻辑文档

> 文件路径：`projects/app/src/components/core/chat/components/AssistantDetailModal.tsx`

## 概述

`ChatDetailModal` 是一个对话详情弹窗，用于展示 AI 助手在处理用户问题时各阶段的运行细节，包括：问题改写、知识召回、知识重排、最终回答四个核心节点。

支持两种检索模式：
- **普通检索模式**：问题改写 → 知识召回 → 知识重排 → 最终回答
- **Agentic 模式**：问题改写 → 多轮智能检索 → 汇总检索结果 → 最终回答

---

## 常量与类型

### 常量

| 常量名 | 值 | 说明 |
|--------|-----|------|
| `FALLBACK_REPLY_SWITCH_NODE_ID` | `'ekVOtsUJMYWg4col'` | 兜底回复切换节点 ID，用于判断是否走了 LLM 回复分支 |
| `maxCount` | `5` | 知识卡片默认最多展示数量 |

### 扩展类型

```ts
type AssistantDatasetCiteItemWithScore = AssistantDatasetCiteItemType & {
  score?: SearchDataResponseItemType['score'];
  datasetId?: string;
  collectionId?: string;
  sourceName?: string;
  index?: number;
  retrievalRank?: number;
};
```

在 `AssistantDatasetCiteItemType` 基础上追加了 score、来源信息等字段，用于在知识召回/重排卡片中展示。

### Props 类型

```ts
interface ChatDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  dataId: string;      // 当前对话记录 ID
  appId: string;
  chatId?: string;
  outLinkAuthData?: any;
}
```

---

## 工具函数

### `getNodeItemStyle(isOpen: boolean)`

根据节点折叠/展开状态，返回对应的样式对象（左边框、背景色、文字颜色），统一节点 UI 风格。

```ts
// 展开状态：蓝色主题
{ borderLeft: '1px dashed #91BBF2', bg: '#EAF3FF', color: '#1770E6' }

// 折叠状态：灰色
{ borderLeft: 'none', bg: '', color: '#637A99' }
```

---

## 子节点组件

所有节点均采用**可折叠手风琴**交互（默认折叠），点击标题行切换展开/折叠，展开后展示详细内容。

---

### 1. `QuestionRewriteNode` — 问题改写节点

**数据来源**：`datasetSearchNode.queryExtensionResult`

| 字段 | 说明 |
|------|------|
| `query` | 改写后的问题文本 |
| `rewriteTime` | 改写耗时（秒） |

**交互逻辑**：
- 标题行右侧显示耗时
- 标题旁有「复制」图标（点击复制改写后问题，阻止事件冒泡避免触发折叠）
- 展开后用 `Markdown` 渲染改写后问题；若无改写内容则显示「无需改写」提示

---

### 2. `KnowledgeRecallNode` — 知识召回节点

**数据来源**：`datasetSearchNode.retrievalResults`（原始检索结果）+ API `getAssistantRetrievalResults`（富文本数据）

**适用场景**：普通检索模式（非 Agentic）

**核心逻辑**：

1. **合并数据**（`mergedList`）：以 `rawRetrievalResults` 顺序为主，通过 `_id === id` 将 API 返回的富文本数据合并进来，补充 `score`、`datasetId`、`collectionId`、`sourceName`、`index` 等字段。

2. **召回时间**：`retrievalTime + sqlRetrievalTime`

3. **卡片类型判断**：
   - `retrievalType === 'correction' | 'faq'` → 使用 `FaqContentCard`
   - 其他 → 使用 `ChunkInfoCard`，并展示全文检索/向量检索分数

4. **统计文本**（`statsText`）：统计 sql/chunk/faq 各类型数量，生成「共召回 X 条 sql、X 条文本」等汇总说明

5. **分页控制**：默认展示前 `maxCount(5)` 条，超出时显示「查看全部」按钮

6. **链接构建**：
   - `faq/chunk` → 跳转到数据集详情页（含 collectionId 和 activeId）
   - `sql` → 跳转到数据集详情页（只含 datasetId）

---

### 3. `AgenticSearchNode` — 多轮智能检索节点

**数据来源**：`datasetSearchNode.agenticSearchResult.reasoningText`

**适用场景**：仅在 `retrievalMode === 'agentic'` 时出现

**逻辑说明**：
- 展示 AI 多轮检索的推理过程文本（`reasoningText`）
- 用 `Markdown` 渲染，无内容时显示「-」
- 右侧显示 `retrievalTime` 耗时

---

### 4. `KnowledgeRerankNode` — 知识重排节点

**数据来源**：`datasetSearchNode.quoteList`（原始重排结果）+ API `getAssistantQuoteList`（富文本数据）

**双模式适配**：

| 场景 | 标题 | 特殊行为 |
|------|------|----------|
| 普通模式 | 「知识重排」 | 不展示时：`!searchUsingReRank && !hasError` 时隐藏节点 |
| Agentic 模式 | 「汇总检索结果」+ 数量 Tag | 始终显示，不显示耗时 |

**核心逻辑**：

1. **重排错误处理**：读取 `data.rerankError`，有错误时在标题右侧显示错误图标，展开后显示红色错误文本

2. **合并数据**（`mergedList`）：与 `KnowledgeRecallNode` 类似，以 `rawQuoteList` 顺序合并，额外追加 `retrievalRank` 字段

3. **卡片内容**：
   - 标题格式：`TOP1`、`TOP2`...（按排名顺序）
   - 描述信息：综合分数（RRF）、重排分数（reRank）、召回排名（普通模式显示，Agentic 不显示）
   - 链接构建：与 `KnowledgeRecallNode` 相同

4. **分页控制**：与 `KnowledgeRecallNode` 相同（最多 5 条，超出显示「查看全部」）

---

### 5. `FinalAnswerNode` — 最终回答节点

**数据来源**：`answerNode`（textOutput）、`chatNode`（historyPreview）、`workflowNodes`（用于判断兜底逻辑）

**耗时计算**：知识库搜索节点之后所有节点的 `runningTime` 总和

**最终回答文本获取逻辑**（优先级从高到低）：

```
if (兜底切换节点存在 && ifElseResult === 'ELSE')  // 走了 LLM 生成回复分支
  → chatNode.errorText（如有）
  → chatNode.historyPreview 最后一条 AI 消息
  → answerNode.textOutput（兜底）

else if (isFallback)  // quoteList 为空，走兜底回复
  → answerNode.textOutput

else  // 正常流程
  → chatNode.errorText（如有，直接返回，不处理引用标记）
  → chatNode.historyPreview 最后一条 AI 消息
  → answerNode.textOutput（兜底）
```

最终文本经 `removeDatasetCiteText` 处理，移除数据集引用标记。

**错误状态判断**：非兜底 && `chatNode.errorText` 存在 && 无 AI 历史消息 → 显示红色错误文本 + 错误图标

**UI 特性**：
- 有复制按钮（非错误状态时显示）
- 兜底回复时额外显示说明文字
- 最终无左边框竖线（表示流程终止）

---

## 主组件 `ChatDetailModal`

### 数据初始化流程

```
isOpen && dataId && appId
    ↓
getChatResData() → workflowNodes[]
    ↓
从 workflowNodes 中找到 datasetSearchNode
    ↓
提取 retrievalResults（原始召回）、quoteList（原始重排）
    ↓
并行请求：
  getAssistantRetrievalResults() → retrievalResultsList（召回富文本）
  getAssistantQuoteList()        → rerankQuoteList（重排富文本）
```

### 关键 computed 状态

| 状态 | 逻辑 |
|------|------|
| `userQuestion` | `datasetSearchNode.query` |
| `retrievalResults` | `datasetSearchNode.retrievalResults` |
| `quoteList` | `datasetSearchNode.quoteList` |
| `isCorrectionOrFaq` | `retrievalType === 'correction' \| 'faq'` |
| `isAgenticMode` | `retrievalMode === 'agentic' && agenticSearchResult 存在` |
| `finalAnswerTotalRunningTime` | datasetSearchNode 之后所有节点的 `runningTime` 之和 |

### 渲染结构

```
MyModal (标题：对话详情)
  └── ModalBody
       ├── 用户问题区域（蓝色背景）
       └── 工作流节点列表
            ├── QuestionRewriteNode（始终显示）
            ├── [Agentic 模式]
            │    ├── AgenticSearchNode
            │    └── KnowledgeRerankNode (isAgenticMode=true)
            ├── [普通模式]
            │    ├── KnowledgeRecallNode
            │    │    └── isCorrectionOrFaq 时使用 rerankQuoteList 代替 retrievalResultsList
            │    └── KnowledgeRerankNode（isCorrectionOrFaq 时隐藏）
            └── FinalAnswerNode
                 └── isFallback = quoteList.length === 0
```

### isCorrectionOrFaq 特殊处理

当检索类型为 `correction` 或 `faq` 时：
- `KnowledgeRecallNode` 使用 `rerankQuoteList`（重排数据）而非 `retrievalResultsList`，原始数据也用 `quoteList`
- 隐藏 `KnowledgeRerankNode`（纠错/FAQ 场景无重排流程）

---

## API 调用汇总

| 函数 | 触发条件 | 返回数据 |
|------|----------|----------|
| `getChatResData` | 弹窗打开时 | 完整工作流节点列表 |
| `getAssistantRetrievalResults` | `retrievalDatasetDataIdList.length > 0` | 召回数据富文本（含 q、a） |
| `getAssistantQuoteList` | `quoteDatasetDataIdList.length > 0` | 重排数据富文本（含 q、a） |

---

## 改动方案：节点标题 Tag + 无数据禁止展开

### 改动概述

1. 各节点标题行右侧（耗时左边）新增状态 Tag，直观展示该节点的处理结果摘要
2. 无可展示数据时，禁止节点展开（移除箭头图标、鼠标样式改为 `default`、点击不触发 toggle）

---

### 1. `QuestionRewriteNode` — 问题改写节点

#### Tag 规则

| 条件 | Tag | 样式 |
|------|-----|------|
| `!rewrittenQuery`（无改写内容） | 「无需改写」 | `MyTag` 默认样式 |
| `rewrittenQuery` 存在 | 无 Tag | — |

#### 禁止展开规则

- `!rewrittenQuery` 时：`cursor: 'default'`，不渲染箭头图标，点击不触发 `onToggle`

#### 现有逻辑变更点

- 现有：无数据时展开后显示「无需改写」提示文本
- 改后：直接在标题行显示 Tag，不再允许展开（无需显示展开内容）

---

### 2. `KnowledgeRecallNode` — 知识召回节点

#### Tag 规则（加载完成后生效，`!isLoading`）

标题后**只显示一个 Tag**，内容按优先级决定：

| 优先级 | 条件 | Tag 内容 |
|--------|------|----------|
| 1 | `retrievalType === 'faq'` | 「匹配到可直接回答的 FAQ」 |
| 2 | `retrievalType === 'correction'` | 「匹配到人工优化记录」 |
| 3 | `mergedList.length === 0` | 「未召回知识」 |
| 4 | 普通模式有数据 | 将各类型统计用逗号拼成一段文本，如：「1 个数据库查询内容，18 个分块，2 个 FAQ」（仅将数量不为 0 的类型拼入，顺序固定为 sql → chunk → faq） |

> 优先级 1/2/3 互斥单独显示；优先级 4 为普通模式有数据时的拼接文本，整体放入同一个 `MyTag` 中。

#### 禁止展开规则

- `mergedList.length === 0 && !isLoading` 时：禁止展开

#### 现有逻辑变更点

- 现有：`statsText` 是在展开区域内顶部显示的文字汇总
- 改后：将统计信息改为标题行 Tag（**移除展开区域内的 `statsText` 段落**，改为标题行多 Tag 渲染）
- `correction`/`faq` 类型 Tag 为新增逻辑

---

### 3. `KnowledgeRerankNode` — 知识重排节点（普通模式）

#### Tag 规则

| 条件 | Tag |
|------|-----|
| `mergedList.length > 0` | 「X 个知识」（`mergedList.length` 的数量） |
| `hasError` | 不显示数量 Tag（已有错误图标） |
| `mergedList.length === 0 && !hasError` | 无 Tag（节点整体已被隐藏，无需处理） |

#### 禁止展开规则

- 当前 `!searchUsingReRank && !hasError` 时节点直接不渲染（return null），无需额外处理
- 节点显示时（`searchUsingReRank` 或 `hasError`），若 `mergedList.length === 0 && !isLoading && !hasError`：禁止展开

#### 现有逻辑变更点

- Agentic 模式下已有 `MyTag` 显示数量（`summarize_retrieval_results_count`），**该逻辑保持不变**
- 新增：普通模式下的数量 Tag

---

### 4. `AgenticSearchNode` — 多轮智能检索节点

#### Tag 规则

无新增 Tag（本节点无汇总数据概念）

#### 禁止展开规则

- `!reasoningText`（无推理文本）时：禁止展开

---

### 禁止展开的统一实现方式

在各节点中提取 `canExpand` 布尔值，统一控制标题行交互：

```tsx
// 示例（以 KnowledgeRecallNode 为例）
const canExpand = isLoading || mergedList.length > 0;

// 标题行
<Flex
  cursor={canExpand ? 'pointer' : 'default'}
  onClick={canExpand ? onToggle : undefined}
>
  <Flex w="20px" h="20px" ...>
    {/* 无数据时不渲染箭头图标 */}
    {canExpand && (
      <MyIcon
        name={isOpen ? 'core/chat/chevronDown' : 'core/chat/chevronRight'}
        ...
      />
    )}
  </Flex>
  ...
</Flex>
```

---

### Tag 样式规范

所有新增 Tag 统一使用 `MyTag` 组件，置于节点标题文字右侧（`ml={2}`），耗时数字左侧。

```tsx
// 标题行结构示意
<Flex alignItems="center" flex={1}>
  {/* 展开/折叠图标 */}
  <Flex w="20px" h="20px" ...>
    {canExpand && <MyIcon ... />}
  </Flex>

  {/* 节点标题 */}
  <Box fontSize="sm" fontWeight="medium" color="myGray.900">
    {t('chat:knowledge_recall')}
  </Box>

  {/* 新增 Tag 区域（只有一个 Tag） */}
  {recallTag && (
    <MyTag ml={2}>{recallTag}</MyTag>
  )}
</Flex>

{/* 耗时 */}
<Box fontSize="xs" color="myGray.500">{recallTime}s</Box>
```

---

### 国际化新增词条

以下词条需新增到 `zh-CN` 语言文件中（英文需要翻译）：

| key | 中文值 |
|-----|--------|
| `chat:tag_no_rewrite` | 无需改写 |
| `chat:tag_faq_direct` | 匹配到可直接回答的 FAQ |
| `chat:tag_correction` | 匹配到人工优化记录 |
| `chat:tag_no_recall` | 未召回知识 |
| `chat:tag_sql_count` | `{{count}} 个数据库查询内容` |
| `chat:tag_chunk_count` | `{{count}} 个分块` |
| `chat:tag_faq_count` | `{{count}} 个 FAQ` |
| `chat:tag_knowledge_count` | `{{count}} 个知识` |

> `chat:tag_sql_count`、`chat:tag_chunk_count`、`chat:tag_faq_count` 三项用于拼接成单个 Tag 的文本内容，拼接分隔符复用已有的 `common:list_separator`（即「，」）。
