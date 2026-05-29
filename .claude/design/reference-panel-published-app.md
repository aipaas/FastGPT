# 已发布应用引用全文高亮面板 — 开发方案

## 需求概述

已发布应用（share 模式）中，点击回答内容中的引用标记 [1] 时，从右侧推入原文面板，显示完整文档并高亮被引用段落。调试模式（应用配置右侧预览）保持现有行为不变。

---

## 涉及文件

### 修改（8个）

| 文件 | 改动内容 |
|------|---------|
| `projects/app/src/components/Markdown/A.tsx` | CiteLinkIndex 在 share 模式下触发面板而非 `window.open` |
| `projects/app/src/components/Markdown/index.tsx` | 向下传递 `chatType`、`isShowFullText` |
| `projects/app/src/components/core/chat/components/AIResponseBox.tsx` | 从 context 获取 `chatType`/`isShowFullText` 传入 Markdown |
| `projects/app/src/components/core/chat/ChatContainer/ChatBox/components/SfResponseTags.tsx` | 传递 `onOpenCiteModal`/`isShowFullText` 给 SimpleCitationDisplay |
| `projects/app/src/components/core/chat/ChatContainer/ChatBox/components/assistant/ChatItem.tsx` | SimpleCitationDisplay 在 share 模式打开面板而非新窗口 |
| `projects/app/src/pages/chat/share.tsx` | 布局重构：双拖拽分割线 + ReferencePanel/QuoteReader + 侧边栏联动 |
| `projects/app/src/web/core/chat/context/chatItemContext.tsx` | 新增 `chatType` 上下文字段 |
| `projects/app/src/pages/api/core/dataset/collection/read.ts` | 响应新增 `collectionType`、`isApiDataset`、`apiDatasetBaseUrl` |
| `packages/global/openapi/core/dataset/collection/api.ts` | 响应 Schema 新增可选字段 |
| `projects/app/src/pageComponents/dataset/detail/RefinedDataCard/index.tsx` | 新增「查看原文/下载文件」按钮 |

### 新建（3个）

| 文件 | 说明 |
|------|------|
| `projects/app/src/pageComponents/chat/ChatQuoteList/ReferencePanel/index.tsx` | 原文阅读面板主体（文档级导航） |
| `projects/app/src/pageComponents/chat/ChatQuoteList/ReferencePanel/DocumentViewer.tsx` | 连续文档流视图 + 段落高亮 |
| `projects/app/src/components/common/ResizableDivider.tsx` | 通用可拖拽分割线 |

---

## 架构设计

### 数据流

```
share 模式点击引用 [1]:
  点击 [1] → CiteLinkIndex/A.tsx → chatType === share 且 isShowFullText
    → onOpenCiteModal({ quoteId, collectionId, sourceName, datasetId })
    → setCiteModalData({ rawSearch, metadata })
    → share.tsx 检测 datasetCiteData
      → collectionId 存在 → ReferencePanel（文档级面板）
      → collectionId 不存在 → QuoteReader（旧面板兜底）

非 share 模式:
  点击 [1] → CiteLinkIndex → window.open(/dataset/detail?...) 保持原有行为
```

### 面板状态管理

面板的打开/关闭通过 `ChatItemContext` 中现有的 `datasetCiteData` + `setCiteModalData` 控制：

- **打开**: `CiteLinkIndex` 或 `SimpleCitationDisplay` 调用 `setCiteModalData({ rawSearch, metadata })`
- **关闭**: 调用 `setCiteModalData(undefined)`

### 布局结构（share.tsx PC 端）

```
<Flex h="full">
  {showHistory && (
    <>
      <SideBar w={sidebarWidth}px />     ← 可拖拽调整 (180~350px)
      <ResizableDivider direction="left" />
    </>
  )}
  <ChatArea flex="1 0 0" />              ← 聊天主区域
  {datasetCiteData && (
    <>
      <ResizableDivider />               ← 可拖拽调整 (400~900px, direction="right")
      <Box w={referencePanelWidth}px>
        <ReferencePanel /> | <QuoteReader />   ← 根据 metadata 类型切换
      </Box>
    </>
  )}
</Flex>
```

移动端不使用 ResizableDivider，ReferencePanel/QuoteReader 放在 PageContainer 中固定宽度。

---

## 详细设计

### 1. ReferencePanel — 文档级导航面板

**核心设计决策**：面板顶部序号表示**引用文档数量**而非分块数量。每个 `collectionId` 对应一个文档，同一文档的所有分块合并展示。用户通过 `< 1/N >` 在不同引用文档间切换。

**Props**:
```typescript
type Props = {
  rawSearch: SearchDataResponseItemType[];  // 所有引用分块数据
  metadata: GetCollectionQuoteDataProps;     // 包含 collectionId, quoteId 等
  onClose: () => void;
};
```

#### 1.1 文档分组逻辑

```typescript
// 按 collectionId 分组，同文档分块合并并按 chunkIndex 排序
const groupedCollections = useMemo(() => {
  const map = new Map<string, {
    collectionId: string;
    sourceName: string;
    sourceId: string;
    chunks: SearchDataResponseItemType[];
  }>();

  rawSearch.forEach((item) => {
    const existing = map.get(item.collectionId);
    if (existing) {
      existing.chunks.push(item);
    } else {
      map.set(item.collectionId, {
        collectionId: item.collectionId,
        sourceName: item.sourceName || '',
        sourceId: item.sourceId || '',
        chunks: [item]
      });
    }
  });

  // 每个文档内部分块按 chunkIndex 排序
  for (const col of map.values()) {
    col.chunks.sort((a, b) => {
      const diff = (a.chunkIndex || 0) - (b.chunkIndex || 0);
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    });
  }

  return Array.from(map.values());
}, [rawSearch]);
```

#### 1.2 高亮定位逻辑

```typescript
// 初始定位：根据用户点击的 collectionId 定位到对应文档
const initialCollectionIndex = useMemo(() => {
  const idx = groupedCollections.findIndex((c) => c.collectionId === collectionId);
  return idx >= 0 ? idx : 0;
}, [groupedCollections, collectionId]);

// 当前高亮块：
//   1. 如果 metadata.quoteId 在当前文档中 → 高亮该分块
//   2. 否则 → 高亮当前文档第一个分块
const currentQuoteId = useMemo(() => {
  if (!currentCollection?.chunks.length) return undefined;
  if (quoteId) {
    const found = currentCollection.chunks.find((c) => c.id === quoteId);
    if (found) return quoteId;
  }
  return currentCollection.chunks[0].id;
}, [currentCollection, quoteId]);
```

#### 1.3 Header 结构

```
┌──────────────────────────────────────────────────┐
│ < 1/2 > │ 文档名称.md          │  ⋯  │  ×     │
└──────────────────────────────────────────────────┘
  ↑ 文档导航     ↑ 标题(ellipsis)   ↑ 菜单  ↑ 关闭
  始终显示                          查看原文/
  (单文档时箭头 disabled)            下载文件
```

**文档导航**:
- 使用 `common/leftArrow2` 和 `common/rightArrow2` 图标（16x16 chevron 对称设计）
- SVG 图标添加 `display={'block'}` 确保垂直居中
- 单文档时显示 `1/1`，箭头 `opacity: 0.4` + `cursor: not-allowed`

**更多菜单 (MenuButton)**:
- 使用原生 `<button>` 元素（非 `as={Flex}`），设置 `display={'inline-flex'}` + `bg={'transparent'}` + `border={'none'}` + `p={0}` 确保垂直对齐
- `canDownloadSource=false` 或图片类型集合时隐藏整个菜单按钮
- 菜单项文案根据 collection 类型动态切换：
  - API 数据集 → "查看原文"
  - 链接 / .txt 文件 → "查看原文"
  - 其他文件 → "下载文件"
  - 图片集合 → 不显示菜单

#### 1.4 查看/下载原文

通过 `useRequest` 自动获取 collection 信息（依赖 `canDownloadSource` 和 `currentCollectionId`），API 返回新增字段：

```typescript
// API 响应新增字段
{
  type: 'url',
  value: '...',
  collectionType: 'link' | 'file' | 'images' | ...,
  isApiDataset: boolean,
  apiDatasetBaseUrl: 'https://...'
}
```

打开逻辑：
1. API 数据集 → 拼接 `apiDatasetBaseUrl + value`
2. 相对路径（`/` 开头）→ 拼接 `location.origin`
3. 完整 URL → 直接打开

#### 1.5 DocumentViewer 集成

```tsx
{currentCollection && (
  <DocumentViewer
    key={currentCollectionId || collectionId}  // key 强制重新挂载，清空 useLinkedScroll 内部状态
    collectionId={currentCollectionId || collectionId}
    chatItemDataId={chatItemDataId}
    currentQuoteId={currentQuoteId}
    initialQuoteData={initialQuoteData}
    queryParams={{ appId, chatId, chatItemDataId, outLinkAuthData }}
  />
)}
```

**关键设计**：`key` 属性确保切换文档时 `DocumentViewer` 完全重新挂载，清空 `useLinkedScroll` 内部的 `dataList`、`anchorRef`、`isInit` 等状态，避免新旧文档数据错乱。

### 2. DocumentViewer — 文档原文 + 高亮

**依赖**: 复用 `useLinkedScroll` + `getCollectionQuote` API（与现有 CollectionQuoteReader 相同数据链路）

**Props**:
```typescript
type Props = {
  collectionId: string;
  chatItemDataId: string;
  currentQuoteId?: string;                           // 当前高亮的 chunk id
  initialQuoteData?: { id: string; anchor: number };  // useLinkedScroll 初始锚点数据
  queryParams: GetQuoteDataBasicProps;                 // API 鉴权参数
};
```

**高亮样式**:
- 背景色: `#FFF5E6`
- 左侧竖线: `3px solid #FF9500`
- 过渡动画: `transition: background 0.2s ease, border-color 0.2s ease`

**自动滚动定位**:
```typescript
useEffect(() => {
  if (currentQuoteId && !isLoading) {
    const timer = setTimeout(() => {
      const el = itemRefs.current.get(currentQuoteId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 150);  // 延迟确保 DOM 渲染完成
    return () => clearTimeout(timer);
  }
}, [currentQuoteId, isLoading]);
```

### 3. ResizableDivider — 可拖拽分割线

**Props**:
```typescript
interface Props {
  minWidth?: number;       // 默认 300
  maxWidth?: number;       // 默认 900
  defaultWidth?: number;   // 默认 580
  onResize?: (width: number) => void;
  direction?: 'left' | 'right';  // 默认 'right'
}
```

**拖拽方向公式**:
- `direction="left"`: `delta = e.clientX - startX`（侧边栏用，右拖增大宽度）
- `direction="right"`: `delta = startX - e.clientX`（右侧面板用，右拖减小宽度）

**实现细节**:
- 使用 `currentWidth` 内部状态追踪宽度，`handleMouseDown` 中以 `currentWidth`（非 `defaultWidth`）为拖拽起点
- 拖拽中背景 `primary.300`，hover `primary.200`，默认 `myGray.150`
- `flexShrink={0}` + `userSelect="none"` 防止布局挤压和文本选中

### 4. share.tsx — 布局重构

**关键变更**:

1. **移除外层 `gap={4}`**：避免双分割线时出现多余间距
2. **侧边栏独立渲染**：从 `RenderHistoryList` 中提取 `historySidebarChildren`，PC 端在 Flex 外层直接渲染 `SideBar` + `ResizableDivider`
3. **双面板模式**：`datasetCiteData` 存在时根据 `metadata` 类型切换：
   - 有 `collectionId` → `ReferencePanel`（文档级全文面板）
   - 无 `collectionId` → `QuoteReader`（旧引用阅读面板兜底）
4. **移动端**：不使用 ResizableDivider，ReferencePanel/QuoteReader 固定宽度 `maxW={'560px'}`

**新增状态**:
```typescript
const [referencePanelWidth, setReferencePanelWidth] = useState(580);
const [sidebarWidth, setSidebarWidth] = useState(250);
```

**ChatItemContextProvider 传入**:
```typescript
<ChatItemContextProvider
  // ... 其他 props
  chatType={ChatTypeEnum.share}  // 新增
>
```

### 5. 引用点击链路改造

#### 5.1 Markdown 中引用链接（A.tsx）

```
ChatBox → AIResponseBox → Markdown/index.tsx → A.tsx → CiteLinkIndex
```

- `AIResponseBox` 从 `ChatItemContext` 获取 `chatType`、`isShowFullText`
- 通过 Markdown props 传递给 `CiteLinkIndex`
- share + isShowFullText 模式下调 `onOpenCiteModal`，其他模式保持 `window.open`

#### 5.2 回复底部引用标签（ChatItem.tsx SimpleCitationDisplay）

- 新增 props: `onOpenCiteModal`、`isShowFullText`
- share 模式点击引用标签 → `onOpenCiteModal` 打开 ReferencePanel
- `SfResponseTags` 从 context 获取 `isShowFullText` 并向下传递

#### 5.3 chatItemContext 新增字段

```typescript
type ContextProps = {
  // ... 现有字段
  chatType?: ChatTypeEnum;  // 新增
};
```
share.tsx 传入 `ChatTypeEnum.share`，调试模式不传（默认 undefined）。

### 6. API 扩展 — collection read

**文件**: `projects/app/src/pages/api/core/dataset/collection/read.ts`

响应新增三个可选字段，支持前端判断集合类型：

```typescript
return {
  type: 'url',
  value: sourceUrl,
  collectionType: collection.type,                                    // 新增
  isApiDataset: !!collection.dataset?.apiDatasetServer,               // 新增
  apiDatasetBaseUrl: collection.dataset?.apiDatasetServer?.apiServer?.baseUrl || ''  // 新增
};
```

对应的 OpenAPI Schema 同步更新 (`packages/global/openapi/core/dataset/collection/api.ts`)。

### 7. 数据集详情页 — 查看原文按钮（附加改动）

**文件**: `projects/app/src/pageComponents/dataset/detail/RefinedDataCard/index.tsx`

在 collection 路径旁新增按钮，点击可查看/下载原文。逻辑与 ReferencePanel 的 handleRead 类似但更简化的实现。

---

## 开发过程中解决的问题

1. **分块 vs 文档计数**：最初面板按分块（chunk）计数导致序号偏大，改为按 `collectionId` 分组统计文档数
2. **拖拽方向反转**：ResizableDivider 引入 `direction` 属性区分左右面板的 delta 计算公式
3. **切换文档内容不加载**：`{currentQuoteId && <DocumentViewer />}` 导致 quoteId 不在当前文档时条件为 false → 改为 `{currentCollection && <DocumentViewer />}`
4. **切换文档内容错乱**：`useLinkedScroll` 内部状态残留 → 添加 `key={currentCollectionId}` 强制重新挂载
5. **高亮跟随切换**：`currentQuoteId` 计算逻辑始终优先 `quoteId`，不在当前文档时回退到第一个分块
6. **图标不对称**：`leftArrowLight` 和 `rightArrowLight` 是不同 SVG 设计 → 替换为对称的 `leftArrow2` / `rightArrow2`
7. **按钮垂直未对齐**：MenuButton 使用 `as={Flex}` 渲染为 `<div>` 导致偏移 → 改为原生 button + `display={'inline-flex'}`
8. **SVG 未垂直居中**：SVG inline 元素基线对齐 → 所有 MyIcon 添加 `display={'block'}`
9. **乱码问题分析**：S3 `externalClient` 预签名 URL 缺少 `response-content-type` 参数，与 `createPreviewUrl`（internal client）行为不一致

---

## TODO List

### 已完成

- [x] ChatItemContext — 新增 `chatType` 字段
- [x] ResizableDivider 通用拖拽分割线组件
- [x] DocumentViewer 文档原文视图组件（useLinkedScroll + 高亮 + 自动滚动）
- [x] ReferencePanel 面板主体组件（文档级导航 + 下拉菜单 + 查看原文）
- [x] Markdown/A.tsx — CiteLinkIndex 模式判断（share vs 其他）
- [x] Markdown/index.tsx — 向下传递 chatType/isShowFullText
- [x] AIResponseBox — 获取并传递 chatType/isShowFullText
- [x] SfResponseTags + ChatItem.tsx — SimpleCitationDisplay share 模式适配
- [x] share.tsx — 布局重构（双 ResizableDivider + ReferencePanel/QuoteReader 切换 + 侧边栏联动）
- [x] API collection read — 扩展响应字段（collectionType/isApiDataset/apiDatasetBaseUrl）
- [x] OpenAPI Schema 同步更新
- [x] RefinedDataCard — 新增查看原文按钮

### 待测试

- [ ] 已发布应用点击引用链接 → ReferencePanel 打开，文档定位正确，分块高亮
- [ ] 点击 SimpleCitationDisplay 引用标签 → 同上
- [ ] `< 1/N >` 文档导航切换，内容+高亮跟随更新
- [ ] 仅 1 个文档时导航显示但箭头不可点击
- [ ] 侧边栏分隔条拖拽 (180~350px)
- [ ] 引用面板分隔条拖拽 (400~900px)，方向正确
- [ ] 查看原文/下载文件：不同 collection 类型显示正确文案和行为
- [ ] 图片类型集合不显示下载菜单
- [ ] 关闭按钮正常关闭面板
- [ ] 移动端 fallback 布局正常
- [ ] 非 share 模式引用链接行为不变（新窗口打开）
- [ ] API 数据集 baseUrl 拼接正确
- [ ] 侧边栏面板打开时自动折叠/关闭时展开
