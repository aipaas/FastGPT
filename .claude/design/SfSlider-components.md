# SfSlider 组件设计文档

> 路径：`projects/app/src/pageComponents/chat/SfSlider/`
> 更新时间：2026-04-02

## 概述

SfSlider 是聊天页面的侧边栏模块，负责应用导航和聊天历史管理。根据设备类型分为 PC 端和移动端两套布局，共享同一批子组件。

---

## 目录结构

```
SfSlider/
├── index.tsx                  # PC 端主侧边栏（应用导航）
├── ChatSliderSidebar.tsx      # PC 端历史记录侧边栏容器
├── ChatSliderMobileDrawer.tsx # 移动端抽屉侧边栏
├── ChatSliderHeader.tsx       # 头部（PC/移动端双形态）
├── ChatSliderMenu.tsx         # 操作菜单（新建聊天、清空历史）
├── ChatSliderList.tsx         # 聊天历史列表
└── ChatSliderFooter.tsx       # 移动端底部用户信息
```

---

## 组件详情

### index.tsx — `ChatSlider`

**职责**：PC 端左侧主导航栏，展示应用级导航和最近使用的应用列表。

**Props**

| 参数 | 类型 | 说明 |
|------|------|------|
| `activeAppId` | `string` | 当前激活的应用 ID |

**内部子组件**

| 子组件 | 说明 |
|--------|------|
| `LogoSection` | Logo 区域，展开时显示宽 Logo（135×33px），折叠时显示方形 Logo（33×33px），含折叠触发按钮 |
| `NavigationSection` | 导航菜单，包含 Home / 收藏应用 / 团队应用三个入口（Home 和收藏仅 Plus 版本显示） |
| `AnimatedSection` | 通用动画容器，基于 framer-motion，支持 `content` / `text` / `icon` 三种动画变体 |
| `AnimatedText` | 文字淡入/滑入动画组件 |
| `ActionButton` | 导航按钮，折叠时仅显示图标，展开时显示图标+文字 |
| `BottomSection` | 底部用户区，显示头像和用户名，管理员（Plus）可访问设置面板 |

**关键特性**
- 使用 `framer-motion` 实现展开/折叠动画，时长 150ms
- 折叠状态由 `ChatPageContext.collapse === 1` 控制
- 最近使用应用列表仅在展开状态下显示（`AnimatedSection show={!isCollapsed}`）
- 用 `React.memo` 包装，避免不必要的重渲染

---

### ChatSliderSidebar.tsx — `ChatHistorySidebar`

**职责**：PC 端聊天历史侧边栏容器，组合 Header + Menu + List。

**Props**

| 参数 | 类型 | 说明 |
|------|------|------|
| `title` | `string?` | 自定义标题（覆盖应用名） |
| `banner` | `string?` | 移动端 Banner 图片 URL |
| `menuConfirmButtonText` | `string?` | 清空历史确认按钮文字 |

**组成结构**

```
ChatHistorySidebar
├── ChatSliderHeader
├── ChatSliderMenu
└── ChatSliderList
```

---

### ChatSliderMobileDrawer.tsx — `ChatSliderMobileDrawer`

**职责**：移动端从左侧滑出的抽屉侧边栏，各子组件可按需显示/隐藏。

**Props**

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `title` | `string?` | — | 自定义标题 |
| `banner` | `string?` | — | Banner 图片 URL |
| `menuConfirmButtonText` | `string?` | — | 清空历史确认文字 |
| `showHeader` | `boolean` | `true` | 是否显示 Header |
| `showFooter` | `boolean` | `true` | 是否显示 Footer |
| `showList` | `boolean` | `true` | 是否显示历史列表 |
| `showMenu` | `boolean` | `true` | 是否显示操作菜单 |

**关键特性**
- 使用 Chakra UI `Drawer`，`placement="left"`，宽度 `75vw`
- 开关状态由 `ChatContext.isOpenSlider` / `onCloseSlider` 控制
- 背景遮罩：`rgba(255,255,255,0.5)`

---

### ChatSliderHeader.tsx — `ChatSliderHeader`

**职责**：侧边栏头部，PC 端和移动端呈现完全不同的 UI。

**Props**

| 参数 | 类型 | 说明 |
|------|------|------|
| `title` | `string?` | 自定义标题（PC 端覆盖应用名） |
| `banner` | `string?` | 移动端 Banner 图片 URL |

**PC 端**：显示应用头像（`ChatItemContext.chatBoxData.app.avatar`）+ 应用名/自定义标题。

**移动端**：
- 顶部显示 Banner 图片（默认 `DEFAULT_LOGO_BANNER_URL`，宽度 60%）
- 下方显示导航菜单：Home / 收藏应用 / 团队应用
- 点击导航项后调用 `handlePaneChange` 并关闭抽屉（`onCloseSlider`）

---

### ChatSliderMenu.tsx — `ChatSliderMenu`

**职责**：操作菜单栏，提供新建聊天和清空历史功能。

**Props**

| 参数 | 类型 | 说明 |
|------|------|------|
| `menuConfirmButtonText` | `string?` | 清空历史确认按钮文字（默认"删除"） |

**功能项**

| 功能 | 设备 | 说明 |
|------|------|------|
| 历史记录标题 | 仅移动端 | 显示"历史记录"文字和图标 |
| 新建聊天按钮 | 全端 | 调用 `onChangeChatId()` 创建新会话，同时清空引用弹窗 |
| 清空历史按钮 | 仅 PC 端 | 有历史记录时显示，带 `PopoverConfirm` 二次确认 |

---

### ChatSliderList.tsx — `ChatSliderList`

**职责**：聊天历史记录列表，支持切换、置顶、重命名、删除。

**数据来源**：`ChatContext.histories`

**列表逻辑**
- 若当前 `chatId` 不在历史记录中，则在列表头部插入一条"新建聊天"占位项
- 置顶的历史项背景色为 `#E6F6F6`
- 当前激活项背景色为 `primary.50`，文字色为 `primary.600`

**每条历史项操作（通过 `MyMenu`）**

| 操作 | 说明 |
|------|------|
| 置顶 / 取消置顶 | 调用 `onUpdateHistory({ chatId, top })` |
| 自定义标题 | 弹出 `EditTitleModal`，调用 `onUpdateHistory({ chatId, customTitle })` |
| 删除 | 调用 `onDelHistory(chatId)`，若删除当前会话则同时重置 chatId |

**滚动**：使用 `ChatContext.ScrollData` 实现虚拟滚动容器。

---

### ChatSliderFooter.tsx — `ChatSliderFooter`

**职责**：移动端专用底部用户信息区。

**显示内容**
- 用户头像 + 用户名（通过 `UserAvatarPopover` 包装，支持弹出用户操作菜单）
- 设置按钮（仅 Plus 版本 + 管理员可见）：点击后跳转设置面板并关闭抽屉

---

## 组件关系图

```
PC 端布局
├── ChatSlider（应用导航侧边栏）
│   ├── LogoSection
│   ├── NavigationSection
│   ├── 最近使用应用列表
│   └── BottomSection
│
└── ChatHistorySidebar（历史记录侧边栏）
    ├── ChatSliderHeader（PC 形态）
    ├── ChatSliderMenu
    └── ChatSliderList

移动端布局
└── ChatSliderMobileDrawer
    ├── ChatSliderHeader（移动端形态）
    ├── ChatSliderMenu
    ├── ChatSliderList
    └── ChatSliderFooter
```

---

## 上下文依赖

| Context | 使用组件 | 主要字段 |
|---------|----------|----------|
| `ChatContext` | 全部 | `histories`, `isOpenSlider`, `onCloseSlider`, `onChangeChatId`, `onDelHistory`, `onUpdateHistory`, `onClearHistories`, `ScrollData` |
| `ChatPageContext` | index, Header, Footer | `collapse`, `pane`, `myApps`, `logos`, `chatSettings`, `handlePaneChange`, `onTriggerCollapse` |
| `ChatItemContext` | Header, List, Menu | `chatBoxData.app`, `setCiteModalData` |
| `useUserStore` | index, Footer | `userInfo` |
| `useSystemStore` | index, Footer | `feConfigs.isPlus` |

---

## 权限控制

| 功能 | 条件 |
|------|------|
| Home 导航入口 | `feConfigs.isPlus && chatSettings.enableHome` |
| 收藏应用导航入口 | `feConfigs.isPlus` |
| 设置按钮 | `feConfigs.isPlus && userInfo.team.permission.hasManagePer && 非分享页` |
