# sfNavBar 组件设计文档

## 📋 概述

sfNavBar 是一个支持二级菜单、可折叠/展开的侧边导航栏组件，基于 Chakra UI v2.x 和 Next.js 开发。

### 设计目标

- ✅ 支持顶部平台 logo + 文字配置
- ✅ 支持二级菜单展开/收起
- ✅ 支持折叠（64px）/ 展开（224px）状态切换
- ✅ 折叠状态下只高亮最顶层菜单
- ✅ 平滑的过渡动画效果
- ✅ 符合 Next.js 和 React 最佳实践

## 🎨 UI 设计规范

### 尺寸规范

| 状态 | 宽度 | 说明 |
|------|------|------|
| 折叠 | 64px | 仅显示图标 |
| 展开 | 224px | 显示图标 + 文字 |

### 导航项尺寸

| 属性 | 值 | 说明 |
|------|------|------|
| 高度 | 40px | 单个导航项高度 |
| Padding | 12px 8px | 上下 12px，左右 8px |
| 子菜单缩进 | 12px | 左侧缩进距离 |

### Logo 区域

| 属性 | 值 | 说明 |
|------|------|------|
| 高度 | 64px | 固定高度 |
| 图标尺寸 | 32px × 32px | Logo 图标大小 |
| 字体大小 | 18px | Logo 文字大小 |
| 字重 | 600 | Logo 文字粗细 |

### 底部折叠按钮

| 属性 | 值 | 说明 |
|------|------|------|
| 高度 | 48px | 固定高度 |
| 图标尺寸 | 20px × 20px | 折叠/展开图标大小 |

## 🎯 功能特性

### 1. 顶部 Logo 配置

支持三种配置方式：

```typescript
logo?: {
  src?: string;    // 图片地址（优先级最高）
  icon?: string;   // 图标名称（当没有 src 时使用）
  text?: string;   // 文字（展开时显示）
}
```

**使用示例：**

```typescript
// 方式1：使用图片
<SfNavBar logo={{ src: '/logo.png', text: 'FastGPT' }} />

// 方式2：使用图标
<SfNavBar logo={{ icon: 'core/app/aiLight', text: 'FastGPT' }} />

// 方式3：仅图标
<SfNavBar logo={{ icon: 'core/app/aiLight' }} />
```

### 2. 二级菜单

通过 `children` 属性配置子菜单：

```typescript
{
  id: 'studio',
  label: '工作台',
  icon: 'core/app/aiLight',
  link: '/dashboard/apps',
  children: [
    {
      id: 'apps',
      label: '应用管理',
      icon: 'core/app/aiLight',
      link: '/dashboard/apps'
    },
    {
      id: 'templates',
      label: '模板市场',
      icon: 'core/app/aiLight',
      link: '/dashboard/templateMarket'
    }
  ]
}
```

**交互逻辑：**
- 点击父菜单展开/收起子菜单
- 子菜单带平滑的展开/收起动画（使用 Chakra UI Collapse 组件）
- 子菜单项有左侧缩进（12px）
- 折叠状态下点击父菜单直接跳转，不展开子菜单

### 3. 折叠/展开状态

**状态切换：**
- 通过底部按钮切换
- 初始状态可通过 `defaultCollapsed` 属性配置
- 切换时有平滑的宽度过渡动画（0.3s）

**折叠状态特点：**
- 宽度缩小至 64px
- 仅显示图标，隐藏文字
- 子菜单自动收起
- 激活项显示左侧蓝色指示条（3px × 24px）

**展开状态特点：**
- 宽度扩展至 224px
- 显示图标 + 文字
- 支持子菜单展开
- 激活项显示背景色（primary.50）

### 4. 高亮逻辑

**激活判断：**

```typescript
// 单路由匹配
activeLink: ['/chat']

// 多路由匹配
activeLink: ['/dashboard/apps', '/app/detail', '/dashboard/templateMarket']
```

**高亮规则：**

| 状态 | 一级菜单 | 二级菜单 |
|------|----------|----------|
| 展开 | 背景色 + 文字高亮 | 背景色 + 文字高亮 |
| 折叠 | 左侧蓝色指示条 | 不显示 |

**特殊情况：**
- 子菜单激活时，父菜单也会高亮
- 折叠状态下，即使子菜单激活，也只高亮最顶层父菜单

### 5. 过渡动画

| 交互 | 动画效果 | 时长 |
|------|----------|------|
| 折叠/展开 | 宽度变化 | 0.3s |
| 子菜单展开/收起 | 高度 + 透明度 | 0.2s |
| 箭头旋转 | 旋转 90° | 0.2s |
| Hover 效果 | 背景色 + 文字颜色 | 0.2s |

## 📐 组件 API

### SfNavBarProps

```typescript
export interface SfNavBarProps {
  // 顶部 logo 配置
  logo?: {
    src?: string;    // logo 图片地址
    text?: string;   // logo 文字
    icon?: string;   // logo 图标名称
  };
  
  // 导航菜单数据
  navItems: NavItem[];
  
  // 初始折叠状态（默认 false）
  defaultCollapsed?: boolean;
  
  // 未读消息数量（预留功能）
  unread?: number;
}
```

### NavItem

```typescript
export interface NavItem {
  id: string;              // 唯一标识
  label: string;           // 显示文本（支持 i18n key）
  icon: string;            // 未激活状态图标
  activeIcon?: string;     // 激活状态图标（可选）
  link: string;            // 路由链接
  activeLink?: string[];   // 激活路由列表（可选）
  children?: NavItem[];    // 子菜单（可选）
}
```

## 🎨 颜色规范

使用 Chakra UI 颜色系统：

| 用途 | 颜色 | 说明 |
|------|------|------|
| 激活背景 | `primary.50` | 浅蓝色背景 |
| 激活文字 | `primary.600` | 深蓝色文字 |
| 激活指示条 | `primary.600` | 深蓝色指示条 |
| 默认文字 | `myGray.600` | 灰色文字 |
| Hover 背景 | `myGray.50` | 浅灰色背景 |
| 边框 | `myGray.200` | 浅灰色边框 |
| Logo 文字 | `myGray.800` | 深灰色文字 |

## 🚀 使用示例

### 基础用法

```tsx
import SfNavBar from '@/components/Layout/sfNavBar';

const navItems = [
  {
    id: 'chat',
    label: '对话',
    icon: 'core/chat/chatLight',
    activeIcon: 'core/chat/chatFill',
    link: '/chat',
    activeLink: ['/chat']
  }
];

<SfNavBar
  logo={{ icon: 'core/app/aiLight', text: 'FastGPT' }}
  navItems={navItems}
/>
```

### 带二级菜单

```tsx
const navItems = [
  {
    id: 'studio',
    label: '工作台',
    icon: 'core/app/aiLight',
    link: '/dashboard/apps',
    children: [
      {
        id: 'apps',
        label: '应用管理',
        icon: 'core/app/aiLight',
        link: '/dashboard/apps'
      },
      {
        id: 'templates',
        label: '模板市场',
        icon: 'core/app/aiLight',
        link: '/dashboard/templateMarket'
      }
    ]
  }
];

<SfNavBar navItems={navItems} />
```

### 默认折叠状态

```tsx
<SfNavBar
  logo={{ icon: 'core/app/aiLight', text: 'FastGPT' }}
  navItems={navItems}
  defaultCollapsed={true}
/>
```

### 国际化支持

```tsx
const navItems = [
  {
    id: 'chat',
    label: 'common:navbar.Chat',  // i18n key
    icon: 'core/chat/chatLight',
    link: '/chat'
  }
];

<SfNavBar navItems={navItems} />
```

## 🔧 技术实现

### 核心技术栈

- **React 18.3.1** - 组件开发
- **Next.js 14.2.28** - 路由管理
- **Chakra UI 2.10.7** - UI 组件库
- **next-i18next** - 国际化

### 状态管理

```typescript
// 折叠状态
const [collapsed, setCollapsed] = useState(defaultCollapsed);

// 展开的子菜单集合
const [expandedMenus, setExpandedMenus] = useState<Set<string>>(new Set());
```

### 路由激活判断

```typescript
const isActive = (item: NavItem): boolean => {
  if (item.activeLink) {
    return item.activeLink.includes(router.pathname);
  }
  return router.pathname === item.link;
};
```

### 性能优化

- 使用 `useState` 管理局部状态，避免不必要的重渲染
- 使用 Chakra UI 的 `Collapse` 组件实现平滑动画
- 过渡效果使用 CSS `transition`，性能更好

## 📸 视觉参考

### 折叠状态
- 宽度：64px
- 仅显示图标
- 激活项左侧蓝色指示条

### 展开状态
- 宽度：224px
- 显示图标 + 文字
- 激活项背景色高亮
- 支持子菜单展开

## 🎯 最佳实践

### 1. 图标命名规范

```typescript
// 推荐：使用语义化的图标名称
icon: 'core/chat/chatLight'
activeIcon: 'core/chat/chatFill'

// 避免使用不相关的图标
```

### 2. 路由配置

```typescript
// 推荐：明确配置所有激活路由
activeLink: ['/dashboard/apps', '/app/detail', '/dashboard/templateMarket']

// 避免遗漏相关路由
```

### 3. 国际化

```typescript
// 推荐：使用 i18n key
label: 'common:navbar.Chat'

// 避免硬编码文本
label: '对话'
```

### 4. 子菜单层级

```typescript
// 推荐：最多 2 层菜单
{
  children: [
    // 二级菜单
  ]
}

// 避免：超过 2 层的嵌套
```

## 🔍 与原 navbar 的区别

| 特性 | navbar | sfNavBar |
|------|--------|----------|
| 二级菜单 | ❌ 不支持 | ✅ 支持 |
| 折叠/展开 | ❌ 不支持 | ✅ 支持 |
| Logo 配置 | 固定头像 | 灵活配置 |
| 宽度 | 固定 | 可变（64px/224px） |
| 高亮方式 | 背景色 | 背景色 + 指示条 |
| 动画效果 | 基础 | 丰富过渡动画 |

## 📝 更新日志

### v1.0.0 (2025-01-XX)

- ✅ 初始版本发布
- ✅ 支持顶部 logo 配置
- ✅ 支持二级菜单
- ✅ 支持折叠/展开
- ✅ 完整的过渡动画
- ✅ 符合项目规范

## 🤝 贡献指南

如需修改或扩展功能，请遵循以下原则：

1. **保持 API 一致性**：新增功能不应破坏现有 API
2. **遵循设计规范**：严格按照本文档的尺寸和颜色规范
3. **性能优先**：避免不必要的重渲染
4. **代码质量**：通过 ESLint 检查，遵循 TypeScript 规范
5. **文档更新**：修改功能时同步更新本文档

## 📚 相关文件

- 组件源码：`projects/app/src/components/Layout/sfNavBar.tsx`
- 使用示例：`projects/app/src/components/Layout/sfNavBar.example.tsx`
- 设计文档：`docs/sfNavBar设计文档.md`
