# Dashboard 导航条架构文档

## 📋 概述

FastGPT 的 Dashboard 模块采用**双层导航架构**：
1. **主导航栏**（SfNavBar）：位于页面最左侧，提供一级和二级菜单导航
2. **侧边分类导航**（DashboardContainer）：位于主导航栏右侧，提供当前模块的分类导航

## 🏗️ 导航架构层级

```
┌─────────────────────────────────────────────────────────────┐
│                        主导航栏                              │
│                      (SfNavBar)                             │
│  ┌──────────┐  折叠: 64px  │  展开: 224px                   │
│  │  Logo    │              │                                │
│  ├──────────┤              │  对话                          │
│  │ 对话     │              │  工作台 ▼                      │
│  │ 工作台 ▼ │              │    ├─ 应用管理                │
│  │ 数据集   │              │    ├─ 模板市场                │
│  │ 账户     │              │    ├─ 插件管理                │
│  │          │              │    └─ 评估中心                │
│  │          │              │  数据集                        │
│  │ [折叠]   │              │  账户                          │
│  └──────────┘              │                                │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│                    侧边分类导航                              │
│                 (DashboardContainer)                        │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  团队应用 ▼           (宽度: 220px)                   │  │
│  │    全部                                              │  │
│  │    智能客服                                          │  │
│  │    简单应用                                          │  │
│  │    工作流                                            │  │
│  │    插件                                              │  │
│  ├──────────────────────────────────────────────────────┤  │
│  │  模板市场 ▼                                          │  │
│  │    推荐                                              │  │
│  │    对话类                                            │  │
│  │    ...                                               │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│                      内容区域                                │
│                   (页面内容)                                 │
└─────────────────────────────────────────────────────────────┘
```

## 🎯 主导航栏（SfNavBar）

### 位置
- **文件路径**：`projects/app/src/components/Layout/sfNavBar.tsx`
- **集成位置**：`projects/app/src/components/Layout/index.tsx`

### 导航菜单结构

| 一级菜单 | 二级菜单 | 路由路径 | 说明 |
|---------|---------|---------|------|
| 对话 | - | `/chat` | 对话页面 |
| 工作台 | 应用管理 | `/dashboard/apps` | 团队应用列表 |
| | 模板市场 | `/dashboard/templateMarket` | 应用模板市场 |
| | 插件管理 | `/dashboard/[pluginGroupId]` | 系统插件 |
| | 评估中心 | `/dashboard/evaluation` | 评估任务管理 |
| 数据集 | - | `/dataset/list` | 数据集列表 |
| 账户 | - | `/account/info` | 账户信息 |

### 配置代码

```typescript
// projects/app/src/components/Layout/index.tsx
const navItems: NavItem[] = [
  {
    id: 'chat',
    label: t('common:navbar.Chat'),
    icon: 'core/chat/chatLight',
    activeIcon: 'core/chat/chatFill',
    link: '/chat',
    activeLink: ['/chat']
  },
  {
    id: 'studio',
    label: t('common:navbar.Studio'),
    icon: 'core/app/aiLight',
    activeIcon: 'core/app/aiFill',
    link: '/dashboard/apps',
    activeLink: ['/dashboard/apps', '/app/detail', '/dashboard/templateMarket', ...],
    children: [
      {
        id: 'apps',
        label: t('common:navbar.Apps'),
        icon: 'core/app/aiLight',
        link: '/dashboard/apps',
        activeLink: ['/dashboard/apps']
      },
      {
        id: 'templates',
        label: t('common:navbar.Templates'),
        icon: 'core/app/aiLight',
        link: '/dashboard/templateMarket',
        activeLink: ['/dashboard/templateMarket']
      },
      {
        id: 'plugins',
        label: t('common:navbar.Plugins'),
        icon: 'core/app/aiLight',
        link: '/dashboard/[pluginGroupId]',
        activeLink: ['/dashboard/[pluginGroupId]']
      },
      {
        id: 'evaluation',
        label: t('common:navbar.Evaluation'),
        icon: 'core/app/aiLight',
        link: '/dashboard/evaluation',
        activeLink: ['/dashboard/evaluation']
      }
    ]
  },
  {
    id: 'datasets',
    label: t('common:navbar.Datasets'),
    icon: 'core/dataset/datasetLight',
    activeIcon: 'core/dataset/datasetFill',
    link: '/dataset/list',
    activeLink: ['/dataset/list', '/dataset/detail']
  },
  {
    id: 'account',
    label: t('common:navbar.Account'),
    icon: 'support/user/userLight',
    activeIcon: 'support/user/userFill',
    link: '/account/info',
    activeLink: ['/account/bill', '/account/info', ...]
  }
];
```

### 状态管理

```typescript
// 通过 Context 共享折叠状态
export const NavBarContext = createContext<{
  isCollapsed: boolean;
  setIsCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
} | null>(null);

// 使用示例
const navBarContext = useContext(NavBarContext);
const isNavBarCollapsed = navBarContext?.isCollapsed ?? false;
```

## 📂 侧边分类导航（DashboardContainer）

### 位置
- **文件路径**：`projects/app/src/pageComponents/dashboard/Container.tsx`
- **使用范围**：所有 Dashboard 页面

### 导航分类结构

#### 1. 团队应用（Apps）
- **路由**：`/dashboard/apps`
- **子分类**：
  - 全部
  - 智能客服（Assistant）
  - 简单应用（Simple）
  - 工作流（Workflow）
  - 插件（Plugin）

#### 2. 模板市场（Template Market）
- **路由**：`/dashboard/templateMarket`
- **子分类**：
  - 推荐（Recommendation）
  - 对话类
  - 工作流类
  - 其他分类（动态加载）

#### 3. 插件管理（Plugins）
- **路由**：`/dashboard/[pluginGroupId]`
- **子分类**：
  - 全部
  - 各插件组分类（动态加载）

#### 4. 评估中心（Evaluation）
- **路由**：`/dashboard/evaluation`
- **子分类**：无（仅作为入口）

#### 5. MCP 服务器（MCP Server）
- **路由**：`/dashboard/mcpServer`
- **子分类**：无（仅作为入口）

### 动态分类生成

```typescript
// projects/app/src/pageComponents/dashboard/Container.tsx
const groupList = useMemo(() => {
  const groups = [
    {
      groupId: TabEnum.apps,
      groupAvatar: 'common/app',
      groupName: t('common:core.module.template.Team app'),
      children: [
        { typeId: 'all', typeName: t('app:type.All') },
        { typeId: AppTypeEnum.assistant, typeName: t('app:type.Smart customer service') },
        { typeId: AppTypeEnum.simple, typeName: t('app:team.menu.app') },
        { typeId: AppTypeEnum.workflow, typeName: t('app:team.menu.workflow') },
        { typeId: AppTypeEnum.plugin, typeName: t('app:team.menu.plugin') }
      ]
    },
    ...pluginGroups.map((group) => ({
      groupId: group.groupId,
      groupAvatar: group.groupAvatar,
      groupName: t(group.groupName),
      children: group.groupTypes.map((type) => ({
        typeId: type.typeId,
        typeName: t(type.typeName)
      }))
    })),
    {
      groupId: TabEnum.app_templates,
      groupAvatar: 'common/templateMarket',
      groupName: t('common:template_market'),
      children: templateTags.map((tag) => ({
        typeId: tag.typeId,
        typeName: t(tag.typeName)
      }))
    }
  ];

  // 根据权限添加评估中心
  if (userInfo?.team?.permission.hasEvaluationCreatePer) {
    groups.push({
      groupId: TabEnum.evaluation,
      groupAvatar: 'kbTest',
      groupName: t('common:app_evaluation'),
      children: []
    });
  }

  return groups;
}, [currentType, pluginGroups, t, templateList, templateTags, userInfo]);
```

## 📄 页面使用模式

### 标准页面结构

所有 Dashboard 页面都使用 `DashboardContainer` 包裹：

```typescript
// 标准模板
import DashboardContainer from '@/pageComponents/dashboard/Container';

function MyPage({ MenuIcon }: { MenuIcon: JSX.Element }) {
  return (
    <Flex flexDirection="column" h="100%">
      {/* PC 端显示标题，移动端显示菜单图标 */}
      {isPc ? (
        <Box fontSize="lg" fontWeight={500}>
          页面标题
        </Box>
      ) : (
        MenuIcon
      )}
      
      {/* 页面内容 */}
      <Box flex={1}>
        {/* ... */}
      </Box>
    </Flex>
  );
}

// 使用 DashboardContainer 包裹
export default function ContextRender() {
  return (
    <DashboardContainer>
      {({ MenuIcon, templateTags, templateList, pluginGroups }) => (
        <MyPage 
          MenuIcon={MenuIcon}
          templateTags={templateTags}
          templateList={templateList}
          pluginGroups={pluginGroups}
        />
      )}
    </DashboardContainer>
  );
}
```

### DashboardContainer 提供的数据

```typescript
type DashboardContainerData = {
  templateTags: TemplateTypeSchemaType[];    // 模板标签列表
  templateList: AppTemplateSchemaType[];     // 模板列表
  pluginGroups: PluginGroupSchemaType[];     // 插件组列表
  MenuIcon: JSX.Element;                     // 菜单图标（移动端使用）
};
```

## 🎨 布局响应式

### PC 端布局

```
┌─────────┬──────────────┬────────────────────────────────┐
│         │              │                                │
│ SfNavBar│  Dashboard   │          内容区域              │
│         │  Container   │                                │
│ (224px) │   (220px)    │          (剩余宽度)            │
│         │              │                                │
│         │              │                                │
└─────────┴──────────────┴────────────────────────────────┘
```

### 移动端布局

```
┌─────────────────────────────────────────────────────────┐
│                                                         │
│                    内容区域                              │
│                   (全屏宽度)                             │
│                                                         │
│                                                         │
├─────────────────────────────────────────────────────────┤
│  底部导航栏 (NavbarPhone)                               │
└─────────────────────────────────────────────────────────┘
```

### 动态宽度计算

```typescript
// 主导航栏宽度
const sfNavBarWidth = isNavBarCollapsed ? '64px' : '224px';

// DashboardContainer 定位
left: isPc ? sfNavBarWidth : 0

// 内容区域左边距
paddingLeft: isPc ? `calc(${sfNavBarWidth} + 220px)` : 0
```

## 🔄 路由与导航映射

### 完整路由表

| 路由路径 | 主导航激活 | 侧边导航激活 | 页面组件 |
|---------|-----------|-------------|---------|
| `/dashboard/apps` | 工作台 | 团队应用 | apps/index.tsx |
| `/dashboard/apps?type=assistant` | 工作台 | 团队应用 > 智能客服 | apps/index.tsx |
| `/dashboard/templateMarket` | 工作台 | 模板市场 | templateMarket/index.tsx |
| `/dashboard/templateMarket?type=xxx` | 工作台 | 模板市场 > xxx | templateMarket/index.tsx |
| `/dashboard/[pluginGroupId]` | 工作台 | 插件管理 | [pluginGroupId]/index.tsx |
| `/dashboard/[pluginGroupId]?type=xxx` | 工作台 | 插件管理 > xxx | [pluginGroupId]/index.tsx |
| `/dashboard/evaluation` | 工作台 | 评估中心 | evaluation/index.tsx |
| `/dashboard/mcpServer` | 工作台 | MCP 服务器 | mcpServer/index.tsx |
| `/dataset/list` | 数据集 | - | dataset/list |
| `/account/info` | 账户 | - | account/info |

### 导航激活逻辑

```typescript
// 主导航栏激活判断
const isActive = (item: NavItem): boolean => {
  if (item.activeLink) {
    return item.activeLink.includes(router.pathname);
  }
  return router.pathname === item.link;
};

// 侧边导航激活判断
const currentTab = useMemo(() => {
  const path = router.asPath.split('?')[0];
  const segments = path.split('/').filter(Boolean);
  return segments.pop() as TabEnumType;
}, [router.asPath]);

// 子分类激活判断
const { type: currentType } = router.query;
const isActive = child.typeId === currentType;
```

## 🐛 常见问题排查

### 问题 1：侧边导航不显示

**可能原因**：
1. 页面未使用 `DashboardContainer` 包裹
2. `isPc` 判断为 false（移动端模式）
3. 侧边导航被隐藏

**排查步骤**：
```typescript
// 检查是否使用了 DashboardContainer
<DashboardContainer>
  {({ MenuIcon }) => <MyPage />}
</DashboardContainer>

// 检查 isPc 状态
const { isPc } = useSystem();
console.log('isPc:', isPc);

// 检查侧边导航渲染条件
{(isPc || isOpenSidebar) && (
  <MyBox position="fixed" left={...}>
    {/* 侧边导航内容 */}
  </MyBox>
)}
```

### 问题 2：主导航栏宽度不正确

**可能原因**：
1. `NavBarContext` 未正确传递
2. 折叠状态未同步
3. CSS 过渡效果未生效

**排查步骤**：
```typescript
// 检查 Context
const navBarContext = useContext(NavBarContext);
console.log('isCollapsed:', navBarContext?.isCollapsed);

// 检查宽度计算
const width = isNavBarCollapsed ? sfNavBarCollapsedWidth : sfNavBarExpandedWidth;
console.log('navbar width:', width);

// 检查过渡效果
<Box transition="width 0.3s ease" w={width}>
```

### 问题 3：导航高亮不正确

**可能原因**：
1. `activeLink` 配置不完整
2. 路由匹配逻辑错误
3. 动态路由参数未处理

**排查步骤**：
```typescript
// 检查 activeLink 配置
activeLink: ['/dashboard/apps', '/app/detail', '/dashboard/templateMarket']

// 检查当前路由
console.log('pathname:', router.pathname);
console.log('asPath:', router.asPath);

// 检查激活判断
const isActive = item.activeLink?.includes(router.pathname);
console.log('isActive:', isActive);
```

## 📊 导航数据流

```
用户交互
   │
   ▼
┌─────────────┐
│  点击导航项  │
└─────────────┘
   │
   ▼
┌─────────────┐     ┌──────────────┐
│ router.push │────▶│  路由变化     │
└─────────────┘     └──────────────┘
                         │
                         ▼
                  ┌──────────────┐
                  │  pathname 更新 │
                  └──────────────┘
                         │
                         ▼
                  ┌──────────────┐
                  │  导航高亮更新 │
                  │  (isActive)   │
                  └──────────────┘
                         │
                         ▼
                  ┌──────────────┐
                  │  页面内容渲染 │
                  └──────────────┘
```

## 🎯 最佳实践

### 1. 添加新的 Dashboard 页面

```typescript
// 1. 在 projects/app/src/pages/dashboard/ 下创建页面
// 2. 使用 DashboardContainer 包裹
import DashboardContainer from '@/pageComponents/dashboard/Container';

export default function NewPage() {
  return (
    <DashboardContainer>
      {({ MenuIcon }) => (
        <Box>
          {isPc ? <Title /> : MenuIcon}
          {/* 页面内容 */}
        </Box>
      )}
    </DashboardContainer>
  );
}
```

### 2. 添加新的侧边分类

```typescript
// 在 Container.tsx 的 groupList 中添加
{
  groupId: 'newCategory',
  groupAvatar: 'iconName',
  groupName: t('common:new_category'),
  children: [
    { typeId: 'all', typeName: t('common:all') },
    // 更多子分类
  ]
}
```

### 3. 添加新的主导航项

```typescript
// 在 Layout/index.tsx 的 navItems 中添加
{
  id: 'newNav',
  label: t('common:new_nav'),
  icon: 'iconName',
  link: '/newRoute',
  activeLink: ['/newRoute', '/newRoute/detail']
}
```

## 📚 相关文件清单

### 主导航相关
- `projects/app/src/components/Layout/sfNavBar.tsx` - 主导航栏组件
- `projects/app/src/components/Layout/index.tsx` - 布局容器和导航配置
- `projects/app/src/components/Layout/sfNavBar.example.tsx` - 使用示例

### 侧边导航相关
- `projects/app/src/pageComponents/dashboard/Container.tsx` - 侧边导航容器

### 页面组件
- `projects/app/src/pages/dashboard/apps/index.tsx` - 应用管理
- `projects/app/src/pages/dashboard/templateMarket/index.tsx` - 模板市场
- `projects/app/src/pages/dashboard/[pluginGroupId]/index.tsx` - 插件管理
- `projects/app/src/pages/dashboard/evaluation/index.tsx` - 评估中心
- `projects/app/src/pages/dashboard/mcpServer/index.tsx` - MCP 服务器

### 文档
- `docs/sfNavBar设计文档.md` - sfNavBar 设计文档
- `docs/Dashboard导航条架构文档.md` - 本文档

## 🔄 更新日志

### 2025-01-XX
- ✅ 创建 sfNavBar 组件，支持二级菜单
- ✅ 实现折叠/展开功能
- ✅ 创建 NavBarContext 共享状态
- ✅ 更新 DashboardContainer 支持动态宽度
- ✅ 完善导航架构文档
