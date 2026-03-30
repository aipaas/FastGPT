# 知识库搜索节点 - 检索配置功能需求

## 需求概述

在工作流的"知识库搜索"节点中，新增"检索配置"功能，支持"单轮标准检索"和"多轮智能检索"两种检索模式，提升不同场景下的检索效果。

## UI 设计要求

### 1. 检索配置选择器（替换原有的搜索参数设置表单项）

**位置**：知识库选择配置项下方

**样式**：卡片单选形式，参照平台现有单选卡片样式，尺寸适中

**复用组件**：`projects/app/src/components/common/MyRadio/index.tsx`

**选项**：

#### 选项1：单轮标准检索
- **描述**：通过一次的检索、重排找到知识库中相关的内容，响应速度快，适用于简单问答场景。
- **配置按钮**：显性的图形配置按钮（不隐藏）

#### 选项2：多轮智能检索
- **描述**：智能分析、拆解问题，并在每一轮检索、重排后再次过滤和审核所需内容，如不完善，自动发起下一轮分析与检索，提升复杂问题的回答准确性，耗时较长。
- **配置按钮**：显性的图形配置按钮（不隐藏）

### 2. 单轮标准检索配置弹窗

**弹窗标题**：单轮标准检索

**配置内容**：保持当前"搜索参数设置"弹窗的所有配置项

**参考组件**：`projects/app/src/components/core/app/DatasetParamsModal.tsx`

**改动点**：
- 将弹窗标题从"搜索参数设置"改为"单轮标准检索"
- 隐藏节点中原有的"搜索参数设置"展示区域

### 3. 多轮智能检索配置弹窗

**弹窗标题**：多轮智能检索

**弹窗组件**：复用 `@fastgpt/web/components/common/MyModal` 组件

**配置项**：

#### 3.1 AI 模型
- **控件类型**：模型选择器
- **复用组件**：`projects/app/src/components/Select/AIModelSelector.tsx`
- **选项来源**：平台可用的语言模型列表（`llmModelList`）
- **默认值**：平台默认语言模型（`defaultModels.llm?.model`）
- **提示信息**：Label 旁边添加问号图标，鼠标悬浮显示：
  > 用于分析、拆解问题，过滤及判断检索内容是否足够回答问题等。
- **提示组件**：`packages/web/components/common/MyTooltip/QuestionTip.tsx`

#### 3.2 重排模型
- **控件类型**：重排模型选择器
- **复用组件**：`projects/app/src/components/Select/AIModelSelector.tsx`（使用 `reRankModelList`）
- **选项来源**：平台可用的重排模型列表（`reRankModelList`）
- **默认值**：平台设置的默认重排模型（`defaultModels.rerank?.model`）

#### 3.3 输出思考过程
- **控件类型**：开关控件
- **复用组件**：`@chakra-ui/react` 的 `Switch` 组件
- **默认值**：开启（`true`）
- **提示信息**：Label 旁边添加问号图标，鼠标悬浮显示：
  > 开启后在对话中流式输出智能检索的思考过程，包含拆解的问题及每一轮的检索结果数量
- **提示组件**：`packages/web/components/common/MyTooltip/QuestionTip.tsx`

## 技术实现涉及文件

### 核心文件

#### 1. 节点模板定义
- `packages/global/core/workflow/template/system/datasetSearch.ts`
  - 新增检索模式配置参数
  - 新增多轮检索相关参数（AI模型、重排模型、输出思考过程）

#### 2. 后端执行逻辑
- `packages/service/core/workflow/dispatch/dataset/search.ts`
  - 实现多轮智能检索逻辑
  - 处理问题拆解、多轮检索、结果过滤审核

#### 3. 前端 UI 组件
- `projects/app/src/pageComponents/app/detail/WorkflowComponents/Flow/nodes/render/RenderInput/templates/SelectDataset.tsx`
  - 新增检索配置选择器 UI

- `projects/app/src/pageComponents/app/detail/WorkflowComponents/Flow/nodes/render/RenderInput/templates/SelectDatasetParams.tsx`
  - 拆分为两个配置弹窗：单轮标准检索、多轮智能检索
  - 实现多轮智能检索配置表单

### 关联改动文件

#### 常量和类型
- `packages/global/core/workflow/constants.ts` - 新增检索模式相关常量
- `packages/global/core/dataset/constants.ts` - 新增检索模式枚举
- `packages/global/core/workflow/type/io.d.ts` - 新增类型定义

#### 数据搜索相关
- `packages/service/core/dataset/search/controller.ts` - 支持多轮检索
- `packages/service/core/dataset/search/utils.ts` - 新增多轮检索工具函数

#### API 路由
- `projects/app/src/pages/api/core/dataset/searchTest.ts` - 支持新检索模式测试

## 平台已有组件清单

### UI 组件
- **卡片单选组件**：`projects/app/src/components/common/MyRadio/index.tsx`
- **问号提示组件**：`packages/web/components/common/MyTooltip/QuestionTip.tsx`
- **开关组件**：`@chakra-ui/react` 的 `Switch`
- **弹窗组件**：`@fastgpt/web/components/common/MyModal`
- **表单标签组件**：`@fastgpt/web/components/common/MyBox/FormLabel`

### 选择器组件
- **AI 模型选择器**：`projects/app/src/components/Select/AIModelSelector.tsx`
- **通用下拉选择器**：`@fastgpt/web/components/common/MySelect`

### 参考实现
- **数据集参数配置弹窗**：`projects/app/src/components/core/app/DatasetParamsModal.tsx`
- **知识库选择器 UI**：`projects/app/src/pageComponents/app/detail/WorkflowComponents/Flow/nodes/render/RenderInput/templates/SelectDataset.tsx`
- **搜索参数配置 UI**：`projects/app/src/pageComponents/app/detail/WorkflowComponents/Flow/nodes/render/RenderInput/templates/SelectDatasetParams.tsx`

## 默认值说明

- **检索模式**：默认选中"单轮标准检索"
- **AI 模型**：平台默认语言模型（`defaultModels.llm?.model`）
- **重排模型**：平台默认重排模型（`defaultModels.rerank?.model`）
- **输出思考过程**：默认开启（`true`）

## 实现进度

### 已完成（前端部分）

1. **常量定义**
   - ✅ 在 `packages/global/core/workflow/constants.ts` 中添加了检索模式相关字段
   - ✅ 在 `packages/global/core/dataset/constants.ts` 中添加了 `DatasetRetrievalModeEnum` 枚举

2. **节点模板**
   - ✅ 在 `packages/global/core/workflow/template/system/datasetSearch.ts` 中添加了新的输入字段

3. **UI 组件（工作流节点）**
   - ✅ 创建了 `RetrievalModeSelector.tsx` - 检索配置选择器组件
   - ✅ 创建了 `MultipleRetrievalModal.tsx` - 多轮智能检索配置弹窗（支持 `hideAiModel` prop）
   - ✅ 创建了 `SfRadio.tsx` - 卡片单选组件
   - ✅ 修改了 `DatasetParamsModal.tsx` - 将标题改为"单轮标准检索"
   - ✅ 修改了 `SelectDatasetParams.tsx` - 集成检索配置选择器

4. **UI 组件（智能问答应用配置页）**
   - ✅ 修改了 `packages/global/core/app/type.d.ts` - `AppDatasetSearchParamsType` 新增 `retrievalMode`、`multipleRetrievalRerankModel`、`multipleRetrievalShowThinking` 字段
   - ✅ 修改了 `projects/app/src/pageComponents/app/detail/SmartCustomerService/EditForm.tsx`：
     - 关联知识库下方新增"检索配置"折叠面板（默认收起，无图标）
     - 复用 `RetrievalModeSelector` 选择检索模式
     - 单轮标准检索齿轮图标点击：打开 `DatasetParamsModal`，读写 `appForm.dataset` 中的单轮参数
     - 多轮智能检索齿轮图标点击：打开 `MultipleRetrievalModal`（`hideAiModel=true`，去掉 AI 模型配置项），读写 `appForm.dataset.multipleRetrievalRerankModel`、`multipleRetrievalShowThinking`
     - 去掉"关联知识库"、"问答配置"、"AI 配置"标题前的图标

### 待完成（后端部分 - TODO-lyx）

1. **后端执行逻辑**
   - ⏳ `packages/service/core/workflow/dispatch/dataset/search.ts`
     - 根据 `retrievalMode` 判断执行单轮或多轮检索
     - 实现多轮检索的问题拆解逻辑
     - 实现多轮搜索和结果过滤审核
     - 实现思考过程的流式输出

2. **类型定义**
   - ⏳ `packages/global/core/workflow/type/io.d.ts`
     - 添加检索模式相关的类型定义

## 数据传参链路分析

### 整体数据流向

```
节点模板定义（datasetSearch.ts）
    ↓ inputs[] 初始值
前端 UI 组件（SelectDatasetParams.tsx）
    ↓ useEffect 同步 inputs → 本地 state
用户操作（弹窗配置）
    ↓ onChangeNode({ type: 'updateInput', key, value })
工作流节点 inputs 持久化（MongoDB 存储）
    ↓ 工作流执行时 params 注入
后端 dispatch（search.ts → dispatchDatasetSearch）
    ↓ 执行检索逻辑
返回 quoteQA 结果
```

---

### 第一层：节点模板定义

**文件**：`packages/global/core/workflow/template/system/datasetSearch.ts`

节点模板的 `inputs[]` 数组定义了所有输入字段，每个字段包含：
- `key`：字段标识（来自 `NodeInputKeyEnum` 枚举，映射到实际字符串 key）
- `renderTypeList`：渲染类型（`hidden` 表示不直接渲染，由弹窗配置；`selectDatasetParamsModal` 表示有专属 UI）
- `value`：默认值
- `valueType`：字段类型（`WorkflowIOValueTypeEnum`）

**当前字段清单（按功能分组）**：

| `NodeInputKeyEnum` | 实际 key 字符串 | 默认值 | 说明 |
|---|---|---|---|
| `datasetSelectList` | `datasets` | `[]` | 选择的知识库列表 |
| `datasetSimilarity` | `similarity` | `0.4` | 最低相似度，触发配置弹窗 UI |
| `datasetMaxTokens` | `limit` | `5000` | 最大引用 token 数 |
| `datasetSearchMode` | `searchMode` | `embedding` | 搜索模式（向量/全文/混合） |
| `datasetSearchEmbeddingWeight` | `embeddingWeight` | `0.5` | 混合检索时向量权重 |
| `datasetSearchUsingReRank` | `usingReRank` | `false` | 是否启用重排 |
| `datasetSearchRerankModel` | `rerankModel` | `undefined` | 重排模型 |
| `datasetSearchRerankMethod` | `rerankMethod` | `content` | 重排方式（q2a/q2q） |
| `datasetSearchRerankWeight` | `rerankWeight` | `0.5` | 重排权重 |
| `datasetSearchUsingExtensionQuery` | `datasetSearchUsingExtensionQuery` | `true` | 是否启用问题优化 |
| `datasetSearchExtensionModel` | `datasetSearchExtensionModel` | `undefined` | 问题优化模型 |
| `datasetSearchExtensionBg` | `datasetSearchExtensionBg` | `''` | 问题优化背景 |
| `authTmbId` | `authTmbId` | `false` | 权限校验 |
| `generateSqlModel` | `generateSqlModel` | `''` | 数据库知识库 SQL 生成模型 |
| `datasetRetrievalMode` *(新增)* | `retrievalMode` | `'single'` | 检索模式 |
| `datasetMultipleRetrievalAiModel` *(新增)* | `multipleRetrievalAiModel` | `''` | 多轮检索 AI 模型 |
| `datasetMultipleRetrievalRerankModel` *(新增)* | `multipleRetrievalRerankModel` | `''` | 多轮检索重排模型 |
| `datasetMultipleRetrievalShowThinking` *(新增)* | `multipleRetrievalShowThinking` | `true` | 多轮检索是否输出思考过程 |

---

### 第二层：前端 UI 组件

**文件**：`projects/app/src/pageComponents/app/detail/WorkflowComponents/Flow/nodes/render/RenderInput/templates/SelectDatasetParams.tsx`

#### 本地状态管理

组件维护两个独立的本地 state：

```typescript
// 单轮检索参数（对应 DatasetParamsModal 所有字段）
const [data, setData] = useState<AppDatasetSearchParamsType>({ ... });

// 检索模式（新增）
const [retrievalMode, setRetrievalMode] = useState<'single' | 'multiple'>('single');

// 多轮检索配置（新增）
const [multipleRetrievalConfig, setMultipleRetrievalConfig] = useState({
  aiModel: defaultModels.llm?.model || '',
  rerankModel: defaultModels.rerank?.model || '',
  showThinkingProcess: true
});
```

#### 初始化（inputs → state）

`useEffect` 监听 `inputs` 变化，将节点存储的值同步回本地 state：

```typescript
useEffect(() => {
  inputs.forEach((input) => {
    // 单轮参数：通过 key 匹配 data 对象字段名
    if (data[input.key] !== undefined) {
      setData((state) => ({ ...state, [input.key]: input.value ?? state[input.key] }));
    }
    // 新增检索模式字段：独立处理
    if (input.key === NodeInputKeyEnum.datasetRetrievalMode) {
      setRetrievalMode(input.value || 'single');
    }
    if (input.key === NodeInputKeyEnum.datasetMultipleRetrievalAiModel) { ... }
    if (input.key === NodeInputKeyEnum.datasetMultipleRetrievalRerankModel) { ... }
    if (input.key === NodeInputKeyEnum.datasetMultipleRetrievalShowThinking) { ... }
  });
}, [inputs]);
```

**注意**：单轮参数的同步依赖 `data[input.key]` 字段名与 `NodeInputKeyEnum` 实际 key 字符串一致（如 `similarity`、`limit` 等）。新增字段因不在 `AppDatasetSearchParamsType` 中，需单独 if 判断。

#### 写回节点（state → inputs）

用户在弹窗确认后，通过 `onChangeNode` 逐字段更新节点 inputs：

**单轮检索**（`DatasetParamsModal.onSuccess`）：
```typescript
for (let key in e) {
  const item = inputs.find((input) => input.key === key);
  if (!item) continue;
  onChangeNode({ nodeId, type: 'updateInput', key, value: { ...item, value: e[key] } });
}
```

**多轮检索**（`MultipleRetrievalModal.onSuccess`）：逐个字段查找并更新：
```typescript
onChangeNode({ nodeId, type: 'updateInput',
  key: NodeInputKeyEnum.datasetMultipleRetrievalAiModel,
  value: { ...aiModelInput, value: config.aiModel }
});
// rerankModel、showThinkingProcess 同理
```

**检索模式切换**（`RetrievalModeSelector.onChange`）：
```typescript
onChangeNode({ nodeId, type: 'updateInput',
  key: NodeInputKeyEnum.datasetRetrievalMode,
  value: { ...item, value: mode }
});
```

---

### 第三层：后端 dispatch 接收

**文件**：`packages/service/core/workflow/dispatch/dataset/search.ts`

#### 参数类型声明（`DatasetSearchProps`）

通过 `ModuleDispatchProps<{...}>` 泛型声明接收的字段，key 使用 `NodeInputKeyEnum` 枚举（编译后为实际字符串）：

```typescript
type DatasetSearchProps = ModuleDispatchProps<{
  [NodeInputKeyEnum.datasetSelectList]: SelectedDatasetType[];
  [NodeInputKeyEnum.datasetSimilarity]: number;
  [NodeInputKeyEnum.datasetMaxTokens]: number;
  [NodeInputKeyEnum.datasetSearchMode]: `${DatasetSearchModeEnum}`;
  [NodeInputKeyEnum.datasetSearchUsingReRank]: boolean;
  [NodeInputKeyEnum.datasetSearchRerankModel]?: string;
  [NodeInputKeyEnum.datasetSearchRerankMethod]: RerankMethodEnum;
  [NodeInputKeyEnum.datasetSearchRerankWeight]?: number;
  [NodeInputKeyEnum.datasetSearchUsingExtensionQuery]: boolean;
  [NodeInputKeyEnum.datasetSearchExtensionModel]: string;
  [NodeInputKeyEnum.datasetSearchExtensionBg]: string;
  [NodeInputKeyEnum.generateSqlModel]?: string;
  // TODO-lyx: 以下三个新字段尚未添加
  // [NodeInputKeyEnum.datasetRetrievalMode]?: string;
  // [NodeInputKeyEnum.datasetMultipleRetrievalAiModel]?: string;
  // [NodeInputKeyEnum.datasetMultipleRetrievalRerankModel]?: string;
  // [NodeInputKeyEnum.datasetMultipleRetrievalShowThinking]?: boolean;
}>;
```

#### 参数解构

```typescript
export async function dispatchDatasetSearch(props: DatasetSearchProps) {
  const { params: {
    datasets, similarity, limit, userChatInput,
    searchMode, embeddingWeight,
    usingReRank, rerankModel, rerankMethod, rerankWeight,
    datasetSearchUsingExtensionQuery, datasetSearchExtensionModel, datasetSearchExtensionBg,
    generateSqlModel,
    // TODO-lyx: 需新增
    // retrievalMode, multipleRetrievalAiModel, multipleRetrievalRerankModel, multipleRetrievalShowThinking
  }} = props;
}
```

---

### 关键约束与注意事项

1. **key 字符串一致性**：`NodeInputKeyEnum` 的枚举值（实际字符串）必须与后端解构的变量名一致，否则参数无法正确注入。例如 `datasetRetrievalMode = 'retrievalMode'` 意味着后端解构应用 `retrievalMode`。

2. **单轮参数的 state 同步**：`data` 对象的字段名与 `input.key`（即 `NodeInputKeyEnum` 的字符串值）直接匹配，因此 `AppDatasetSearchParamsType` 的字段命名必须与枚举值保持一致。

3. **新增字段不在 `AppDatasetSearchParamsType` 中**：`retrievalMode`、`multipleRetrievalAiModel` 等新字段不属于 `AppDatasetSearchParamsType`，故 `useEffect` 中无法通过通用逻辑同步，需单独 if 判断处理。

4. **弹窗写回与节点字段的对应**：`MultipleRetrievalModal` 返回的 `{ aiModel, rerankModel, showThinkingProcess }` 需手动映射到对应的 `NodeInputKeyEnum` 字段名，与单轮检索的自动遍历方式不同。

---

## 后端字段定义（TODO-lyx）

### 节点输入参数新增字段

```typescript
// 检索模式枚举
enum DatasetRetrievalModeEnum {
  single = 'single',      // 单轮标准检索
  multiple = 'multiple'   // 多轮智能检索
}

// 新增输入字段
{
  // 检索模式选择
  retrievalMode: DatasetRetrievalModeEnum;  // TODO-lyx: 新增字段

  // 多轮智能检索配置
  multipleRetrievalConfig: {  // TODO-lyx: 新增字段
    aiModel: string;           // AI 模型
    rerankModel: string;       // 重排模型
    showThinkingProcess: boolean;  // 是否输出思考过程
  }
}
```

### 字段说明

1. **retrievalMode** (TODO-lyx)
   - 类型：`string`
   - 枚举值：`'single'` | `'multiple'`
   - 默认值：`'single'`
   - 说明：检索模式选择

2. **multipleRetrievalConfig** (TODO-lyx)
   - 类型：`object`
   - 说明：多轮智能检索配置对象
   - 子字段：
     - `aiModel`: AI 模型标识
     - `rerankModel`: 重排模型标识
     - `showThinkingProcess`: 是否输出思考过程

### 后端接口改动点（TODO-lyx）

1. **节点执行逻辑**
   - 文件：`packages/service/core/workflow/dispatch/dataset/search.ts`
   - 需要支持：
     - 根据 `retrievalMode` 判断执行单轮或多轮检索
     - 多轮检索时使用 `multipleRetrievalConfig` 中的配置
     - 多轮检索的问题拆解、多轮搜索、结果过滤逻辑
     - 思考过程的流式输出

2. **类型定义**
   - 文件：`packages/global/core/workflow/type/io.d.ts`
   - 需要新增上述字段的类型定义
