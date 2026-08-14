# 知识库放开分块配置 · 添加文件/分块设置 设计文档

- IPD：https://ipd.atrust.sangfor.com/ipd/team/8625/issue/1130840
- 日期：2026-08-11（v2 更新：2026-08-12，扩展为三个入口）
- 分支：`14864/ipd-1130840-add-file-chunk-config`
- 范围：本次实现 **三个入口** 的分块配置：
  1. 添加文件弹窗（AddFileModal）最下方「分块方式」
  2. 文件列表行三点菜单 → 「分块设置」弹窗
  3. 文件分块列表页（RefinedDataCard）右上角「分块设置」弹窗
  - 入口 1 走新建集合接口（custom/fileId、custom/website）；入口 2/3 走**同一套**重训接口（reTrainingCollection）。

## 1. 需求背景与来源

IPD 1130840「【AC】知识库放开分块配置」：

- 场景一（水利四局）：公文文档标题层级无法识别，`paragraphChunkAIMode`（段落识别）功能存在但默认关闭且前端不可见，需要手动配置以达到正确 markdown 解析。
- 场景二（特勤局）：固定 1000 字符切分导致语义割裂，希望按章节/一级标题切分，保障召回精确。

方案原文：「在通用知识库的上传文件、读取网页、web站点同步、第三方API文件库的上传文件操作中都增加分块的配置，也支持针对单个文件编辑其分块方式，编辑后重新处理。入口包括添加文件、文件列表的分块配置、文件详情里的分块配置，三个入口，默认分块配置收起，且默认选择智能分块方式。」
- 待定项：索引大小（indexSize）含义，需研发确认（本设计已分析，见 §2.3）。

### 本次任务（三个入口）

1. **添加文件弹窗**最下方增加「分块方式」选择，默认「智能分块」（走现有逻辑）；「自定义」配置与 `CollectionChunkForm` 的 `ChunkSettingModeEnum.custom` 子配置一致（含「索引大小」）。
2. **文件列表行三点菜单**增加「分块设置」，打开分块设置弹窗。
3. **文件分块列表页（RefinedDataCard）右上角**增加「分块设置」按钮，逻辑与 2 一致。
   - 入口 2/3 的分块设置弹窗：回显该文件当前分块配置，点「确认」后二次确认并调 reTraining 接口重新处理。

### 已确认的决策

| 决策项 | 结论 |
|--------|------|
| 弹窗范围 | 入口 1：文件（file）+ 读取网页（web）两种模式；入口 2/3：普通文件 + link 集合（排除 folder / images / apiDataset / structureDocument） |
| 自定义配置内容 | 仅分块方式（段落/大小/字符）及子参数 + 索引大小，不含增强索引、不含训练方式 |
| 索引大小 | 不隐藏；自定义区块含索引大小选择器 |
| 实现方案 | 抽共享受控组件 `ChunkSettingFields`，三个入口复用 |
| 自定义初始值（入口 1） | 对齐现有默认值（`defaultFormData` chunk 一组） |
| 入口 2/3 弹窗初始值 | 回显该文件当前分块配置（与 ReTraining 一致） |
| 入口 2/3 确认行为 | 二次确认（提示将重新处理、已有分块被替换）后调 reTrainingCollection 重训 |
| 旧 DataCard/重新训练 | 当前分块列表页实际渲染 RefinedDataCard，旧 DataCard（含重新训练按钮）已不直接用，无需改动 |
| 分支 | 独立个人分支，命名不含版本号 |

## 2. 现状分析

### 2.1 前端链路

- **入口 1**：AddFileModal（file）→ `postCreateCustomFileIdCollection` → `custom/fileId`；AddFileModal（web）→ `postCreateCustomWebsiteCollection` → `custom/website`。这两条 custom 路由**目前不接受分块参数**，用 `systemEnv.customFileImport` / `customLinkImport` 的 `importMode` 默认配置生成集合（「智能分块」的实质）。
- **入口 2**：文件列表（RefinedCollectionCard/index.tsx）行三点菜单，普通文件目前含 标签/权限/下载文件/移动/重命名/删除，无「分块设置」。
- **入口 3**：文件分块列表页 = RefinedDataCard/index.tsx（pages 里 DataCard 动态指向它）。头部有 分块数/异常数、搜索、新增分块按钮，无「分块设置」。

### 2.2 后台切分引擎与重训接口

- `createCollectionAndInsertData`（[collection/controller.ts](FastGPT/packages/service/core/dataset/collection/controller.ts)）内部调 `computedCollectionChunkSettings`（[training/utils.ts:104](FastGPT/packages/global/core/dataset/training/utils.ts#L104)）：
  - `chunkSettingMode=auto` → 强制 `paragraph + forbid + deep5 + minSize100 + chunkSize1000 + indexSize=模型默认`。
  - `chunkSettingMode=custom` → **保留前端传入的切分参数**，仅 chunkSize 做 `Math.min(chunkSize, getLLMMaxChunkSize(llmModel))` 约束。
- **重训接口** `POST /core/dataset/collection/create/reTrainingCollection`（[reTrainingCollection.ts](FastGPT/projects/app/src/pages/api/core/dataset/collection/create/reTrainingCollection.ts)）：删除旧集合（含数据/训练记录）→ 用 `...collection, ...data` 重建并重新入队切块。请求体 `ReTrainingCollectionBodySchema` 继承 `ChunkSettingsSchema`，**已天然接受全部分块参数（含 indexSize）**，入口 2/3 **后台无需改动**。

### 2.3 索引大小（indexSize）语义

- i18n：`index_size_tips` = "向量化时内容的长度，系统会自动按该大小对分块进行进一步的分割。"
- 作用点：`insertDataVector`（[data/controller.ts:168](FastGPT/projects/app/src/service/core/dataset/data/controller.ts#L168)）→ `formatIndexes → getDefaultIndex`，用 `text2Chunks({ chunkSize: indexSize })` 把 chunk 的 q/a 再切成多个 embedding 索引。
- 影响：indexSize 越大 → 向量数越少、召回粒度越粗、成本越低；越小 → 向量越多越细、成本越高。
- 隐藏与否后台改动几乎无差别；本次选择**不隐藏**（与 CollectionChunkForm 一致，允许客户调召回粒度）。

## 3. 方案设计

### 3.1 共享组件 `ChunkSettingFields.tsx`（三个入口复用）

目录：`projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingFields.tsx`。

**受控组件**，`value + onChange`：

```ts
type ChunkSettingFieldsValue = {
  chunkSettingMode: ChunkSettingModeEnum;            // auto | custom
  chunkSplitMode: DataChunkSplitModeEnum;            // paragraph | size | char
  paragraphChunkAIMode: ParagraphChunkAIModeEnum;    // auto | forbid | force
  paragraphChunkDeep: number;
  paragraphChunkMinSize: number;
  chunkSize: number;
  chunkSplitter: string;
  indexSize: number;
};
```

**UI**（复用 CollectionChunkForm 组件与文案，已对照 demo https://ui.sangfor.com.cn/s/G4B3xFA0YV/ 核对）：
- 区块标题「分块方式」+ `LeftRadio` 两个单选卡片：
  - **智能分块**（`auto`，默认）desc：根据文档结构、标题层级、段落语义、表格形态、图片说明、模型窗口等因素综合处理，保障语义、结构、上下文尽量完整
  - **自定义**（`custom`）desc：自定义设置数据处理规则，选中后展开：
    - `RadioGroup` 分块方式：按段落分块 / 按长度分块 / 按指定分割符分块
    - 段落：模型识别段落 `MySelect`(自动/禁用/强制处理)、最大段落深度 `MyNumberInput`(1-8)、最大分块大小 `MyNumberInput`(min 64 / max 按 agentModel)
    - 长度：最大分块大小 `MyNumberInput`
    - 字符：分隔符 `MySelect`(预置列表 + 自定义输入)
    - 索引大小 `MySelect`（`getIndexSizeSelectList(maxIndexSize)`，maxIndexSize = `getMaxIndexSize(vectorModel)`）
- 模型能力：`useContextSelector(DatasetPageContext, v => v.datasetDetail)` 取 `vectorModel / agentModel` 计算 `maxChunkSize / minChunkSize(64) / maxIndexSize`。

### 3.2 分块设置弹窗 `ChunkSettingModal.tsx`（入口 2/3 共用）

目录：`projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingModal.tsx`。

- Props：`{ isOpen, onClose, collection, onSuccess }`（collection 由入口传入，已含当前分块配置）。
- 打开时以 `collection` 当前配置初始化 value（回显；各字段 `collection.xxx ?? defaultFormData.xxx`，与 ReTraining.tsx 的 reset 逻辑一致）。
- 内部渲染 `ChunkSettingFields`（受控）。
- 底部 取消 / 确认。
- 确认 → **二次确认**（文案：将重新处理该文件分块，已有分块数据会被替换）→ 调 `postReTrainingDatasetFileCollection({ datasetId, collectionId, ...value })`（即 reTrainingCollection 接口）→ loading → 成功后 onSuccess 关闭弹窗并刷新。

### 3.3 三个入口接入

**入口 1 · AddFileModal.tsx**
- 顶层新增 state：`chunkSettingValue`（默认：`chunkSettingMode=auto` + custom 一组对齐 `defaultFormData`，indexSize=`getAutoIndexSize(vectorModel)`）。
- file / web 两种模式的字段区（tagSection 之后）渲染 `ChunkSettingFields`。
- **五个提交路径**（`handleConfirm` / `handleMd5Confirm` / `handleSkipDuplicates` / `handleContinueUpload` / `handleReplaceFiles`）带上分块参数：
  - file → `postCreateCustomFileIdCollection` 增加 `chunkSettingMode` 及 custom 字段
  - web → `postCreateCustomWebsiteCollection` 增加同样字段
  - 传参策略：无条件传全量，后台 auto 模式忽略多余字段。

**入口 2 · RefinedCollectionCard/index.tsx（文件行菜单）**
- 普通文件（`type===file`）与 link 集合（`type===link`）的菜单组增加「分块设置」项（folder / images / apiDataset / structureDocument 不显示），点击 `setChunkSettingCollection(collection)` 打开 `ChunkSettingModal`。
- 完成后 `refreshList` 刷新文件列表（重训会生成新 collectionId，列表重新拉取）。

**入口 3 · RefinedDataCard/index.tsx（分块列表页头部）**
- 在头部操作区（搜索/新增分块左侧）增加「分块设置」按钮，`setChunkSettingCollection(collection)` 打开同一 `ChunkSettingModal`。
- 完成后：重训生成新 collectionId，`router.replace` 回到文件列表（collectionCard）并刷新；与现有导入重训流程行为一致。

### 3.4 后台

**入口 1（需改动，向后兼容）**：

- `custom/fileId.ts`：`CustomFileIdImportBody` 扩展可选字段 `chunkSettingMode / chunkSplitMode / paragraphChunkAIMode / paragraphChunkDeep / paragraphChunkMinSize / chunkSize / chunkSplitter / indexSize`。组装 `createCollectionParams` 时 `chunkSettingMode==='custom'` 用前端值覆盖 importMode 对应项，`auto`/未传完全走现有 importMode 逻辑。
- `custom/website.ts`：同样扩展（配置源 `getLinkImportMode()`），per-URL 循环复用同一份参数。
- 共享合并函数 `resolveCustomChunkConfig({ body, modeChunkConfig, vectorModel })`（新增于 `@fastgpt/service/core/dataset/collection/` 下，与 `adaptiveConfig.ts` 并列）：

  ```
  const isCustom = body.chunkSettingMode === ChunkSettingModeEnum.custom;
  chunkSettingMode      : isCustom ? 'custom' : (modeChunkConfig 原值)
  chunkSplitMode        : isCustom ? (body.chunkSplitMode ?? paragraph) : (modeChunkConfig 原值)
  paragraphChunkAIMode  : isCustom ? (body.paragraphChunkAIMode ?? forbid) : (modeChunkConfig 原值)
  paragraphChunkDeep    : isCustom ? (body.paragraphChunkDeep ?? 5) : (modeChunkConfig 原值)
  paragraphChunkMinSize : isCustom ? (body.paragraphChunkMinSize ?? 100) : (modeChunkConfig 原值)
  chunkSize             : isCustom ? (body.chunkSize ?? chunkAutoChunkSize) : (modeChunkConfig 原值)
  chunkSplitter         : isCustom ? (body.chunkSplitter ?? '') : (modeChunkConfig 原值)
  indexSize             : isCustom ? (body.indexSize ?? getAutoIndexSize(vectorModel)) : (modeChunkConfig 原值 || 1024)
  ```

**入口 2/3（无需改动）**：复用现有 `reTrainingCollection` 接口，其请求体已接受全部分块参数。

**接口一致性**：入口 1 两个路由新增字段均为可选，兜底默认与前端初始值一致；直接调用 API 的客户不传这些字段时行为不变。

### 3.5 i18n

新增键（zh-CN / en / zh-Hant 同步）：

- `chunk_setting_mode`：分块方式 / Chunk method（区块标题）
- `smart_chunk`：智能分块 / Smart chunking
- `smart_chunk_desc`：根据文档结构、标题层级、段落语义、表格形态、图片说明、模型窗口等因素综合处理，保障语义、结构、上下文尽量完整 / Comprehensive processing based on document structure, heading levels, paragraph semantics, table forms, image captions, model window and other factors, preserving semantics, structure and context as completely as possible

其余复用现有键：
- 「自定义」label/desc 复用 `custom_data_process_params` / `custom_data_process_params_desc`
- 子配置复用已有键且已核对与 demo 一致：`paragraph_split` / `split_chunk_size` / `split_chunk_char` / `llm_paragraph_mode` / `llm_paragraph_mode_auto` / `llm_paragraph_mode_forbid` / `llm_paragraph_mode_force` / `paragraph_max_deep` / `max_chunk_size` / `index_size` / `index_size_tips` 等
- 入口 2/3 菜单/按钮：新增 `chunk_setting`（分块设置 / Chunk Settings）键
- 入口 2/3 二次确认：新增 `chunk_setting_reconfirm`（将重新处理该文件分块，已有分块数据会被替换，是否继续？）

## 4. 改动清单

| 文件 | 改动 |
|------|------|
| `RefinedCollectionCard/ChunkSettingFields.tsx` | **新增**共享受控组件（智能分块/自定义 + 分块方式及子参数 + 索引大小） |
| `RefinedCollectionCard/ChunkSettingModal.tsx` | **新增**分块设置弹窗（回显 + 二次确认 + 调 reTraining） |
| `RefinedCollectionCard/AddFileModal.tsx` | 增加分块 state、渲染 ChunkSettingFields（file/web）、五个提交路径传参 |
| `RefinedCollectionCard/index.tsx` | 文件行菜单增加「分块设置」项 + 挂 ChunkSettingModal |
| `RefinedDataCard/index.tsx` | 头部增加「分块设置」按钮 + 挂 ChunkSettingModal |
| `projects/app/src/web/core/dataset/api.ts` | `postCreateCustomFileIdCollection` / `postCreateCustomWebsiteCollection` 类型扩展 |
| `pages/api/core/dataset/collection/create/custom/fileId.ts` | `CustomFileIdImportBody` 扩展 + 合并逻辑 |
| `pages/api/core/dataset/collection/create/custom/website.ts` | `CustomWebsiteImportBody` 扩展 + 合并逻辑 |
| `packages/service/core/dataset/collection/resolveCustomChunkConfig.ts` | **新增**共享合并函数 |
| `packages/web/i18n/zh-CN(dataset.json 等)` | 新增 i18n 键 |

## 5. 测试与验证

- 后台：单测覆盖 `resolveCustomChunkConfig`——custom 覆盖、auto 回退、indexSize 默认取 `getAutoIndexSize`。
- 入口 1：手工验证 file/web 两模式、智能/自定义切换、五个提交路径参数正确、api.ts 类型与后台 body 一致。
- 入口 2/3：手工验证弹窗回显当前配置、改配置后确认→二次确认→重训→列表/分块刷新、新 collectionId 处理。
- 回归：现有 AddFileModal 智能分块（importMode 路径）与现有 reTraining 流程不受影响；GeneralImportModal 等调用方不受影响。

## 6. 后续事项（不在本次范围）

- web 站点同步、第三方 API 文件库入口
- 分块列表页「下载文件」等其它入口优化
- 届时评估是否将 ChunkSettingFields 直接替换 CollectionChunkForm 的 custom 区块
