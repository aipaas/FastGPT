# 应用市场改造 — 需求开发文档

> 文件路径：`.claude/design/app-market.md`
> 创建日期：2026-04-21
> 负责端：**前端（纯 UI 重写，逻辑不变，无需后端改动）**

---

## 一、原子组件识别

| 通用组件名 | 项目映射组件 | 导入路径 | 位置描述 |
|-----------|------------|---------|---------|
| 搜索框 | `SearchInput` | `@fastgpt/web/components/common/Input/SearchInput` | 页面头部右侧 |
| 空状态 | `EmptyTip` | `@fastgpt/web/components/common/EmptyTip` | 列表为空时 |
| 滚动容器 | `MyBox` | `@fastgpt/web/components/common/MyBox` | 页面根容器（isLoading） |
| 图标 | `MyIcon` | `@fastgpt/web/components/common/Icon` | 卡片类型图标、底部用户图标、箭头图标 |
| 头像 | `Avatar` | `@fastgpt/web/components/common/Avatar` | 卡片左上角应用图标 |
| 网格布局 | Chakra `Grid` | `@chakra-ui/react` | 卡片列表容器 |
| 卡片 | **新组件** `AppMarketCard` | `./AppMarketCard`（新建） | 应用市场卡片（完全重写） |
| Tab 导航 | **新组件** `AppMarketTabBar` | `./AppMarketTabBar`（新建） | 顶部分类 Tab 栏（含横向滚动） |

> **核心原则**：整个页面重写 UI，**业务逻辑保持不变**（`onUseTemplate`、`UseGuideModal`、数据请求等均复用）。

---

## 二、布局结构分析

### 2.1 整体页面布局

```
┌─────────────────────────────────────────────────────┐
│  [页面标题"应用市场"]              [搜索框]              │  py=6, px=4
├─────────────────────────────────────────────────────┤
│  [全部] [精选(4)] [通用(9)] [制造(2)] ... [>]          │  Tab 横向滚动栏, h=36
├─────────────────────────────────────────────────────┤
│                                                     │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐     │
│  │ 卡片  │ │ 卡片  │ │ 卡片  │ │ 卡片  │ │ 卡片  │     │  Grid 响应式
│  └──────┘ └──────┘ └──────┘ └──────┘ └──────┘     │
│  ...（纵向滚动）                                      │
└─────────────────────────────────────────────────────┘
```

| 维度 | 描述 |
|------|------|
| 布局方向 | 纵向（Column）：头部行 → Tab 行 → 内容区 |
| 头部行 | `Flex justify=space-between`：标题（左）+ 搜索框（右）|
| Tab 行 | 横向滚动，超出时显示左/右箭头 |
| 内容区 | Grid 响应式，纵向滚动，`flex 1 0 0` |

---

### 2.2 Tab 导航栏（来自 DSL 2067:03951）

#### 整体容器
- `height: 36px`
- `flexDirection: row`，`alignItems: center`，`gap: 12px`
- `borderRadius: 6px`

#### 选中态 Tab item（"全部"）
| 属性 | 值 | DSL Token |
|------|---|-----------|
| background | `rgba(50, 136, 250, 0.06)` | paint_2031:00035 |
| border | `1px dashed rgba(50, 136, 250, 0.4)` | paint_2031:00038 |
| borderRadius | `6px` | — |
| padding | `6px 12px` | — |
| 字号 | `14px`，`中粗体（semibold）`，lineHeight=24 | font_2031:00043 |
| 字色 | `#1770E6`（Poseidon Blue/主色） | paint_1:394 |

#### 未选中态 Tab item
| 属性 | 值 | DSL Token |
|------|---|-----------|
| background | `#FFFFFF` | paint_60:7913 |
| border | `1px dashed #DCE0E6`（Blue Gray/L10） | paint_1:6792 |
| borderRadius | `6px` | — |
| padding | `6px 12px` | — |
| 字号 | `14px`，`常规体（regular）`，lineHeight=24 | font_2031:00027 |
| 字色 | `#333333`（Gray/D50） | paint_1:298 |

#### Tab 数量文案格式
- `全部`（无数量）
- `精选(4)`、`通用(9)`、`制造(2)` ...（数量紧跟文字，无空格）

---

### 2.3 Tab 超出一行时的滚动交互

**触发条件**：所有 Tab 总宽度超出容器宽度时。

**行为**：
1. 初始状态：仅在右侧显示 `>` 箭头按钮
2. 点击 `>` → Tab 列表滚动到末尾，右侧箭头消失，左侧出现 `<` 箭头
3. 点击 `<` → Tab 列表滚动到开头，左侧箭头消失，右侧出现 `>`
4. 处于中间位置时：左右箭头均显示

**实现方案**：使用 `useRef` 绑定容器的 `scrollLeft`，监听 `scroll` 事件控制箭头显示。

```tsx
// 伪代码
const scrollRef = useRef<HTMLDivElement>(null);
const [showLeft, setShowLeft] = useState(false);
const [showRight, setShowRight] = useState(false);

const updateArrows = () => {
  const el = scrollRef.current;
  if (!el) return;
  setShowLeft(el.scrollLeft > 0);
  setShowRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
};

const scrollToEnd = () => {
  scrollRef.current?.scrollTo({ left: scrollRef.current.scrollWidth, behavior: 'smooth' });
};
const scrollToStart = () => {
  scrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
};
```

**箭头按钮样式**：圆形、白色背景、阴影，绝对定位在 Tab 容器左/右侧。

---

### 2.4 新版卡片布局（来自 DSL 精确数值）

```
┌──────────────────────────────────────────┐  h=152px
│  ← padding-top: 20px →                  │
│  ┌────────────────────────────────────┐  │
│  │ [avatar 24px] [type-icon 16px]     │[通用][精选]│  h=24px
│  │  gap=8px, padding-left=20px        │   gap=12px, pr=20px
│  └────────────────────────────────────┘  │
│  ← gap: 12px →                          │
│  ┌─────────────────── padding=0 20px ──┐ │
│  │ 应用名称（14px bold）                 │  h=24px
│  │                                    │  │
│  │ ← gap: 24px →                      │  │
│  │                                    │  │
│  │ [分类标签1][分类标签2] [icon][作者名] │  h=20px
│  └────────────────────────────────────┘  │
└──────────────────────────────────────────┘
```

> **注意**：原 TemplateCard 中的描述文字（intro）**不在**卡片正常态显示，仅在精选 Hover Overlay 中展示完整版。

---

### 2.5 卡片状态样式（来自 DSL Token）

| 状态 | 背景 | 边框颜色 | 边框类型 |
|------|------|---------|---------|
| 正常 | `#FFFFFF`（`HJ/color/light/fastgpt/primary/primary-container`） | `#EBEDF0`（`Blue Gray/L30`） | `1px dashed` |
| Hover（普通） | `#FFFFFF` | `#91BBF2` | `1px dashed` |
| Hover（精选） | `#FFFFFF` | `#91BBF2` + overlay | `1px dashed` |

---

### 2.6 精选 Hover Overlay

精选卡片（`isPromoted=true`）hover 时，在卡片上层叠加一个白色半透明遮罩，展示：

```
┌──────────────────────────────────────────┐
│  可免费体验，如需购买搭建同款应用，          │
│  请联系销售人员                            │
│                                          │
│  （若 intro 有内容，在此处显示完整介绍）     │
└──────────────────────────────────────────┘
```

- 提示文案（固定）：`可免费体验，如需购买搭建同款应用，请联系销售人员`
- intro 展示（条件）：`item.intro` 有值时在提示文案下方展示，不截断

---

### 2.7 精选标签（Badge）样式

来自现有代码，保留：
- 渐变边框：`linear(201deg, #E6B3FF 13.74%, #006AFF 89.76%)`
- 内部背景：`myGray.25`，字色：`myGray.900`，字号：`10px`
- `borderRadius: full`，外层 `p="1px"` 形成渐变边框效果

---

### 2.8 Grid 响应式列数（保持原有）

```tsx
gridTemplateColumns={['1fr', 'repeat(2,1fr)', 'repeat(3,1fr)', 'repeat(3,1fr)', 'repeat(4,1fr)', 'repeat(5,1fr)']}
gridGap={4}
```

---

## 三、交互行为清单

| 编号 | 触发操作（做了 XX） | 页面响应（出现 XX） | 对应验收点 |
|------|------------------|------------------|-----------|
| IB-01 | 进入应用市场页面 | 页面标题显示"应用市场"，侧边栏菜单显示"应用市场" | AC-001 |
| IB-02 | 点击"精选"Tab | 列表过滤为 `isPromoted=true` 的应用，Tab 高亮选中 | AC-002 |
| IB-03 | 点击"通用/制造/..."分类 Tab | 列表过滤为该 tag 下的应用，Tab 高亮选中 | AC-003 |
| IB-04 | 点击"全部"Tab | 显示全量应用列表 | AC-003 |
| IB-05 | Tab 总宽超出容器 | 右侧出现 `>` 箭头按钮 | AC-004 |
| IB-06 | 点击 `>` 箭头 | Tab 列表滚动到末尾，右侧箭头消失，左侧出现 `<` 箭头 | AC-004 |
| IB-07 | 点击 `<` 箭头 | Tab 列表滚动到开头，左侧箭头消失，右侧出现 `>` 箭头 | AC-004 |
| IB-08 | 搜索框输入关键词 | 实时过滤匹配 `name` 或 `intro` 的卡片 | AC-005 |
| IB-09 | hover 普通应用卡片 | 卡片边框变为 `#91BBF2` 蓝色虚线 | AC-006 |
| IB-10 | hover 精选应用卡片 | 边框变蓝 + overlay 出现，显示提示文案及完整 intro | AC-007 |
| IB-11 | 点击卡片 | **AI-TODO[T-01]**：待确认 | — |
| IB-12 | 搜索/Tab 过滤后无结果 | 显示 `EmptyTip` | AC-008 |

---

## 四、边界条件与异常状态

| 场景 | 处理方式 |
|------|---------|
| 列表加载中 | `MyBox isLoading={true}` |
| 数据为空 | `EmptyTip`，文案 `t('app:template_market_empty_data')` |
| 搜索无结果 | `EmptyTip` |
| Tab 分类数量为 0 | Tab 显示 `分类名(0)`，点击后显示 `EmptyTip` |
| `intro` 为空 | Overlay 中不渲染 intro 区域（条件渲染） |
| `author` 为空 | 底部作者区域显示默认文案 `t('common:unknown_author')` |

---

## 五、前端开发任务拆解

### Task-FE-01：页面及侧边栏改名（新增 i18n key）

**涉及文件**：
- `projects/app/src/pageComponents/dashboard/Container.tsx`
- `packages/web/i18n/zh/common.json`、`en/common.json`、`ja/common.json`

**实现要点**：
1. `Container.tsx` 侧边栏 NavItem label 从 `t('common:template_market')` 改为 `t('common:app_market')`
2. `index.tsx` 页面标题从 `t('app:template_market')` 改为 `t('common:app_market')`
3. 三语 i18n **新增** key（不修改旧 key，保留兼容）：

```json
// zh/common.json
{ "app_market": "应用市场" }

// en/common.json
{ "app_market": "App Market" }

// ja/common.json
{ "app_market": "アプリマーケット" }

// zh/common.json（author 为空时）
{ "unknown_author": "未知作者" }
// en: { "unknown_author": "Unknown" }
// ja: { "unknown_author": "不明" }
```

---

### Task-FE-02：Tab 导航栏组件（新建 AppMarketTabBar）

**涉及文件**：
- 新建：`projects/app/src/pageComponents/dashboard/templateMarket/AppMarketTabBar.tsx`
- 修改：`projects/app/src/pages/dashboard/templateMarket/index.tsx`

**组件 Props**：
```ts
type AppMarketTabBarProps = {
  tabs: { key: string; label: string; count: number }[];
  activeKey: string;
  onChange: (key: string) => void;
};
```

**Tab 数据构造（在 index.tsx 中用 useMemo 计算）**：
```ts
const tabs = useMemo(() => {
  const promotedCount = templateList.filter(t => t.isPromoted).length;
  const tagCounts = templateTags.map(tag => ({
    key: tag.typeId,
    label: tag.typeName,
    count: templateList.filter(t => t.tags.includes(tag.typeId)).length
  }));
  return [
    { key: 'all', label: t('common:all'), count: templateList.length },
    { key: 'promoted', label: t('app:templateMarket.templateTags.Recommendation'), count: promotedCount },
    ...tagCounts
  ];
}, [templateList, templateTags, t]);
```

**Tab 过滤逻辑（在 index.tsx 中）**：
```ts
const filteredList = useMemo(() => {
  let list = templateList;
  if (activeTab === 'promoted') list = list.filter(t => t.isPromoted);
  else if (activeTab !== 'all') list = list.filter(t => t.tags.includes(activeTab));
  if (searchKey) list = list.filter(t => `${t.name}${t.intro}`.includes(searchKey));
  return list;
}, [templateList, activeTab, searchKey]);
```

**Tab 样式实现（来自 DSL）**：
```tsx
// 选中态
bg="rgba(50, 136, 250, 0.06)"          // DSL: paint_2031:00035
border="1px dashed rgba(50, 136, 250, 0.4)"  // DSL: paint_2031:00038
color="#1770E6"                         // DSL: Poseidon Blue/主色
fontWeight="semibold"                   // DSL: 中粗体
borderRadius="6px"
px="12px" py="6px"
fontSize="14px"
lineHeight="24px"

// 未选中态
bg="#FFFFFF"                            // DSL: paint_60:7913
border="1px dashed #DCE0E6"            // DSL: Blue Gray/L10
color="#333333"                         // DSL: Gray/D50
fontWeight="normal"                     // DSL: 常规体
borderRadius="6px"
px="12px" py="6px"
fontSize="14px"
lineHeight="24px"
```

**横向滚动 + 箭头逻辑**：
```tsx
const tabScrollRef = useRef<HTMLDivElement>(null);
const [showLeftArrow, setShowLeftArrow] = useState(false);
const [showRightArrow, setShowRightArrow] = useState(false);

const updateArrowVisibility = useCallback(() => {
  const el = tabScrollRef.current;
  if (!el) return;
  setShowLeftArrow(el.scrollLeft > 4);
  setShowRightArrow(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
}, []);

// 初始化 + resize 监听
useEffect(() => {
  updateArrowVisibility();
  const el = tabScrollRef.current;
  el?.addEventListener('scroll', updateArrowVisibility);
  window.addEventListener('resize', updateArrowVisibility);
  return () => {
    el?.removeEventListener('scroll', updateArrowVisibility);
    window.removeEventListener('resize', updateArrowVisibility);
  };
}, [updateArrowVisibility, tabs]);  // tabs 变化时重算

// 容器结构
<Box position="relative">
  {showLeftArrow && (
    <IconButton
      position="absolute" left={0} top="50%" transform="translateY(-50%)" zIndex={1}
      icon={<ChevronLeftIcon />}
      onClick={() => tabScrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' })}
    />
  )}
  <Flex
    ref={tabScrollRef}
    overflowX="auto"
    gap="12px"
    h="36px"
    alignItems="center"
    // 隐藏滚动条
    sx={{ '&::-webkit-scrollbar': { display: 'none' }, scrollbarWidth: 'none' }}
    px={showLeftArrow ? '36px' : 0}
    pr={showRightArrow ? '36px' : 0}
  >
    {tabs.map(tab => <TabItem key={tab.key} ... />)}
  </Flex>
  {showRightArrow && (
    <IconButton
      position="absolute" right={0} top="50%" transform="translateY(-50%)" zIndex={1}
      icon={<ChevronRightIcon />}
      onClick={() => tabScrollRef.current?.scrollTo({ left: tabScrollRef.current.scrollWidth, behavior: 'smooth' })}
    />
  )}
</Box>
```

---

### Task-FE-03：新版卡片组件（新建 AppMarketCard，完全重写）

**涉及文件**：
- 新建：`projects/app/src/pageComponents/dashboard/templateMarket/AppMarketCard.tsx`
- 修改：`projects/app/src/pages/dashboard/templateMarket/index.tsx`（引用新卡片）

**组件 Props**：
```ts
type AppMarketCardProps = {
  item: AppTemplateSchemaType;
  templateTags: TemplateTypeSchemaType[];  // 用于反查 tagName
  onClick: (item: AppTemplateSchemaType) => void;
};
```

**实现结构（按 DSL 还原）**：
```tsx
<Box
  role="group"                          // 用于 _groupHover
  w="100%"
  h="152px"
  bg="#FFFFFF"
  border="1px dashed"
  borderColor="#EBEDF0"                 // DSL: Blue Gray/L30
  borderRadius="lg"
  position="relative"
  overflow="hidden"
  cursor="pointer"
  transition="border-color 0.15s"
  _hover={{ borderColor: '#91BBF2' }}
  onClick={() => onClick(item)}
>
  {/* 顶部行：icon + 类型图标 | badges */}
  <Flex pt="20px" px="20px" align="center" justify="space-between">
    <Flex align="center" gap="8px">
      <Avatar src={item.avatar} w="24px" h="24px" borderRadius="4px" flexShrink={0} />
      {typeIcon && <MyIcon name={typeIcon} w="16px" color="myGray.500" />}
    </Flex>
    <Flex gap="12px" align="center">
      {/* 应用类型 Badge（通用/工作流等） */}
      {typeBadgeLabel && (
        <Box px={1.5} py="1px" fontSize="10px" bg="myGray.100" color="myGray.500"
          borderRadius="4px" fontWeight="normal">
          {typeBadgeLabel}
        </Box>
      )}
      {/* 精选 Badge */}
      {item.isPromoted && (
        <Box p="1px" bgGradient="linear(201deg, #E6B3FF 13.74%, #006AFF 89.76%)"
          borderRadius="full" flexShrink={0}>
          <Box px={1.5} fontSize="10px" bg="myGray.25" borderRadius="full" color="myGray.900">
            {t('app:template.recommended')}
          </Box>
        </Box>
      )}
    </Flex>
  </Flex>

  {/* 内容区：名称 + 底部信息 */}
  <Flex direction="column" px="20px" mt="12px" gap="24px">
    {/* 名称行 */}
    <Box fontSize="14px" fontWeight="semibold" color="myGray.900"
      overflow="hidden" textOverflow="ellipsis" whiteSpace="nowrap">
      {item.name}
    </Box>

    {/* 底部行：分类标签 + 作者 */}
    <Flex justify="space-between" align="center">
      {/* 分类标签（从 templateTags 反查 typeName） */}
      <Flex gap="16px" overflow="hidden">
        {visibleTags.map(tagName => (
          <Box key={tagName} fontSize="12px" color="myGray.500" whiteSpace="nowrap">
            {tagName}
          </Box>
        ))}
      </Flex>
      {/* 作者信息 */}
      <Flex align="center" gap="4px" flexShrink={0}>
        <MyIcon name="user" w="14px" color="myGray.400" />
        <Box fontSize="12px" color="myGray.500" whiteSpace="nowrap">
          {item.author || t('common:unknown_author')}
        </Box>
      </Flex>
    </Flex>
  </Flex>

  {/* 精选 Hover Overlay（仅 isPromoted 时渲染） */}
  {item.isPromoted && (
    <Box
      position="absolute" inset={0}
      bg="rgba(255,255,255,0.93)"
      opacity={0}
      transition="opacity 0.2s"
      _groupHover={{ opacity: 1 }}
      display="flex" flexDirection="column"
      justifyContent="center" alignItems="center"
      px={5} gap={2}
      borderRadius="inherit"
    >
      <Box fontSize="12px" color="myGray.700" textAlign="center" lineHeight="1.7">
        可免费体验，如需购买搭建同款应用，请联系销售人员
      </Box>
      {item.intro && (
        <Box fontSize="12px" color="myGray.500" textAlign="center" lineHeight="1.7">
          {item.intro}
        </Box>
      )}
    </Box>
  )}
</Box>
```

---

### Task-FE-04：页面主体重写（index.tsx）

**涉及文件**：
- `projects/app/src/pages/dashboard/templateMarket/index.tsx`（整体重写）

**保留的业务逻辑**（不改动）：
- `onUseTemplate`（创建应用函数，含 loading 状态）
- `UseGuideModal`（使用指南弹窗）
- `getServerSideProps`（保持原样）

**新增的 UI 状态**：
```ts
const [activeTab, setActiveTab] = useState('all');
```

**URL 同步**（可选，与现有 `appType` query 逻辑对齐）：
```ts
// 读取：从 router.query.tab 初始化 activeTab
// 写入：切换 Tab 时 router.push({ query: { ...router.query, tab: key } })
```

**整体结构**：
```tsx
<MyBox ref={containerRef} h="100%" isLoading={isCreating}>
  <Flex flexDirection="column" h="100%" py={6}>
    {/* 头部：标题 + 搜索框 */}
    <Flex alignItems="center" px={4} mb={4}>
      {isPc ? (
        <Box fontSize="lg" color="myGray.900" fontWeight="medium">
          {t('common:app_market')}
        </Box>
      ) : MenuIcon}
      <Box flex={1} />
      <SearchInput ... />
    </Flex>

    {/* Tab 过滤栏 */}
    <Box px={4} mb={4}>
      <AppMarketTabBar tabs={tabs} activeKey={activeTab} onChange={setActiveTab} />
    </Box>

    {/* 卡片网格 */}
    <Box flex="1 0 0" px={4} overflow="auto">
      {filteredList.length > 0 ? (
        <Grid gridTemplateColumns={[...]} gridGap={4}>
          {filteredList.map(item => (
            <AppMarketCard
              key={item.templateId}
              item={item}
              templateTags={templateTags}
              onClick={onUseTemplate}
            />
          ))}
        </Grid>
      ) : (
        <EmptyTip text={t('app:template_market_empty_data')} />
      )}
    </Box>
  </Flex>
</MyBox>
```

---

### Task-FE-05：侧边栏改名（Container.tsx）

**涉及文件**：
- `projects/app/src/pageComponents/dashboard/Container.tsx`

**改动点**：
```tsx
// 修改前
<NavItem
  icon="core/importTemplateIcon"
  label={t('common:template_market')}
  ...
/>

// 修改后
<NavItem
  icon="core/importTemplateIcon"
  label={t('common:app_market')}
  ...
/>
```

---

## 六、验收检查清单（直接跳过）

```bash
# === 前置：启动开发服务并登录 ===
agent-browser open http://localhost:3000/dashboard/templateMarket --headed
agent-browser wait --load networkidle

# AC-001：页面标题与侧边栏改名
agent-browser snapshot -i -c
# ▼ [✅] 页面顶部文字包含"应用市场"
# ▼ [✅] 侧边栏菜单文字包含"应用市场"
# ▼ [❌] 仍显示"模板市场" → 检查 i18n key 是否更新

# AC-002：精选 Tab 过滤
agent-browser find text "精选" click
agent-browser wait --ms 300
agent-browser snapshot -i -c
# ▼ [✅] "精选" Tab 呈现高亮背景（rgba(50,136,250,0.06)）
# ▼ [✅] 列表中所有卡片均含精选标签

# AC-003：分类 Tab 过滤（以"通用"为例）
agent-browser find text "通用" click
agent-browser wait --ms 300
agent-browser snapshot -i -c
# ▼ [✅] 列表过滤为通用分类下的应用
# ▼ [✅] 点击"全部" → 恢复全量列表

# AC-004：Tab 横向滚动箭头（需足够多分类）
agent-browser snapshot -i -c
# ▼ [✅] 分类超出时右侧出现 > 箭头
agent-browser find role button name ">" click
agent-browser wait --ms 500
agent-browser snapshot -i -c
# ▼ [✅] 滚动到末尾，左侧出现 < 箭头，右侧 > 消失

# AC-005：搜索过滤
agent-browser fill input[placeholder*="搜索"] "合同"
agent-browser wait --ms 400
agent-browser snapshot -i -c
# ▼ [✅] 仅显示 name/intro 含"合同"的卡片
agent-browser fill input[placeholder*="搜索"] "不存在的关键词xyz"
agent-browser wait --ms 400
agent-browser snapshot -i -c
# ▼ [✅] 显示空状态提示

# AC-006：普通卡片 hover 边框
agent-browser hover ".app-market-card:not([data-promoted='true']):first-child"
agent-browser snapshot -i -c
# ▼ [✅] 卡片边框色为 #91BBF2

# AC-007：精选卡片 hover overlay
agent-browser hover ".app-market-card[data-promoted='true']:first-child"
agent-browser snapshot -i -c
# ▼ [✅] 出现"可免费体验，如需购买搭建同款应用，请联系销售人员"
# ▼ [✅] 若 intro 有值，完整 intro 显示在提示文案下方

# AC-008：无数据 EmptyTip
agent-browser find text "科技" click
agent-browser wait --ms 300
agent-browser snapshot -i -c
# ▼ [✅] 若科技分类无数据，显示空状态组件
```

---

## 七、执行文档（直接跳过）

### 7.1 变更文件清单（预期）

| 文件路径 | 变更类型 | 变更说明 |
|---------|---------|---------|
| `projects/app/src/pages/dashboard/templateMarket/index.tsx` | **重写** | UI 整体重写，业务逻辑保留 |
| `projects/app/src/pageComponents/dashboard/templateMarket/AppMarketCard.tsx` | **新建** | 新版应用市场卡片组件 |
| `projects/app/src/pageComponents/dashboard/templateMarket/AppMarketTabBar.tsx` | **新建** | Tab 导航栏组件（含横向滚动箭头） |
| `projects/app/src/pageComponents/dashboard/Container.tsx` | 修改 | 侧边栏 label 改用 `app_market` key |
| `packages/web/i18n/zh/common.json` | 修改 | 新增 `app_market`、`unknown_author` |
| `packages/web/i18n/en/common.json` | 修改 | 同上 |
| `packages/web/i18n/ja/common.json` | 修改 | 同上 |

---

## 开发注意事项

1. **逻辑保留**：`onUseTemplate`、`UseGuideModal`、数据请求、`getServerSideProps` 保持不变，只重写 JSX 结构。
2. **不复用旧卡片**：`AppMarketCard` 全新实现，禁止引用 `TemplateCard` 任何代码。
3. **_groupHover 方案**：卡片根元素加 `role="group"`，overlay 用 `_groupHover={{ opacity: 1 }}` 控制，无需 JS 状态。
4. **Tab 数量计算**：全在前端 `useMemo` 中基于 `templateList` 统计，不请求后端。
5. **路由 URL 不变**：保持 `/dashboard/templateMarket`，避免破坏已有书签/跳转链接。
6. **tag 反查**：卡片底部分类标签通过 `templateTags.find(t => t.typeId === tagId)?.typeName` 转换显示名。
7. **箭头滚动防抖**：`scroll` 事件高频触发，如性能有问题可在 `updateArrowVisibility` 中加 `requestAnimationFrame`。

---

## AI-TODO 汇总（待人工确认）

| 编号 | 所在章节 | 不确定内容 | 状态 |
|------|---------|-----------|------|
| T-01 | 三、IB-11 | 点击卡片的完整交互（直接创建应用？还是先展示详情？） | ⏳ 待确认 |
| T-02 | 四、边界条件 | author 为空时的处理方式 | ✅ 已确认：显示默认文案 `unknown_author` |
| T-03 | 五、Task-FE-01 | i18n key 是新增还是复用旧 key | ✅ 已确认：新增 `app_market` key |
| T-04 | 五、Task-FE-03 | 精选 overlay 是否展示完整 intro | ✅ 已确认：需要展示 |
| T-05 | 五、Task-FE-05 | 侧边栏 key 名称 | ✅ 已确认：使用新 `app_market` key |
