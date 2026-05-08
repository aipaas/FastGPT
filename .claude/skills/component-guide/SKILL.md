---
name: component-guide
description: FastGPT 前端组件使用指南。出码时优先复用项目已有组件，避免重复造轮子。每次出码前检查组件快照是否过期（运行脚本更新），然后参考本指南选择合适的组件。用户上传了图片（UI 设计稿、截图、原型图等）时，必须优先激活此 Skill，分析图片中的 UI 元素并映射到项目已有组件后再出码。
---

# FastGPT 前端组件使用指南

> 出码时必须优先使用已有组件，禁止重复实现相同功能。

## 配套文件

| 文件 | 说明 | 维护方式 |
|------|------|----------|
| [component-api.md](./component-api.md) | 核心组件 API 速查 + 代码规范 | 手动维护 |
| [component-snapshot.md](./component-snapshot.md) | 按使用类型分组的全量组件清单（含完整文件路径和中文描述） | 脚本生成基础数据 |
| [gen-component-guide.mjs](./gen-component-guide.mjs) | 快照生成脚本 | — |

## 何时使用此技能

- **用户上传了图片**（UI 设计稿、截图、原型图、线框图等）时，**必须优先激活此 Skill**
- 编写任何前端页面或组件时
- 需要弹窗、下拉、菜单、表格、输入框等通用 UI 时
- 审查前端代码，检查是否存在重复造轮子的情况时

## 图片触发流程

当用户上传图片时：
1. 分析图片中出现的 UI 元素（弹窗、按钮、输入框、列表等）
2. 对照 [component-snapshot.md](./component-snapshot.md) 按使用类型分类查找已有组件（如弹窗→「弹窗与抽屉」分组、输入框→「表单控件」分组）
3. 确认无可复用组件后，再考虑自行实现

## 按使用类型查找组件

[component-snapshot.md](./component-snapshot.md) 按使用类型分为 14 个分组，在实现特定功能时直接到对应分组查找：

| 功能场景 | 查找分组 |
|----------|----------|
| 输入框、选择器、开关、日期/时间选择 | 表单控件 |
| 模态弹窗、抽屉、气泡确认 | 弹窗与抽屉 |
| 页面容器、侧边栏、分割线 | 布局 |
| 菜单、标签页、导航栏、面包屑 | 导航 |
| 加载态、空状态、气泡提示、标签 | 反馈与提示 |
| 头像、图片、Markdown、卡片、表格 | 数据展示 |
| 代码编辑器、提示词编辑器 | 编辑器 |
| 面积图、柱状图、折线图 | 图表 |
| 文件选择、上传、预览 | 文件处理 |
| 聊天输入、消息条目、对话历史 | 聊天 |
| 工作流节点、插件运行 | 工作流 |
| 权限标签、角色选择、成员管理 | 权限管理 |
| 模型配置、数据集配置、工具配置 | 配置 |
| hooks、constants、utils、图标 | 工具函数与 Hooks |

> 每个组件均附有完整文件路径和中文描述，可直接作为导入路径使用。

## 快照检查流程

```bash
# 每次出码前，先运行以下命令检查组件库是否有更新
node .claude/skills/component-guide/gen-component-guide.mjs

# 输出 "组件库无变化" → 直接参考 component-api.md 或 component-snapshot.md 出码
# 输出 "检测到变更"   → 等更新完成，检查是否有新增分组或组件
```

> 注意：运行脚本后会生成基础数据，需按使用类型重新分组。日常出码直接查阅 component-snapshot.md 按分类查找即可。

## 组件优先级规则

### 🔴 必须优先使用（禁止重复实现）

| 场景 | 组件 | 导入路径 |
|------|------|----------|
| 弹窗/对话框 | `MyModal` | `@fastgpt/web/components/common/MyModal` |
| 下拉选择 | `MySelect` | `@fastgpt/web/components/common/MySelect` |
| 右键/操作菜单 | `MyMenu` | `@fastgpt/web/components/common/MyMenu` |
| 气泡提示 | `MyTooltip` | `@fastgpt/web/components/common/MyTooltip` |
| 气泡卡片 | `MyPopover` | `@fastgpt/web/components/common/MyPopover` |
| 加载状态 | `Loading` | `@fastgpt/web/components/common/Loading` |
| 空状态提示 | `EmptyTip` | `@fastgpt/web/components/common/EmptyTip` |
| 带加载态容器 | `MyBox` | `@fastgpt/web/components/common/MyBox` |
| 图标 | `MyIcon` | `@fastgpt/web/components/common/Icon` |
| 头像 | `Avatar` | `@fastgpt/web/components/common/Avatar` |
| 分割线 | `MyDivider` | `@fastgpt/web/components/common/MyDivider` |
| 标签 | `MyTag` | `@fastgpt/web/components/common/MyTag` |
| 搜索输入框 | `SearchInput` | `@fastgpt/web/components/common/Input/SearchInput` |
| 数字输入框 | `MyNumberInput` | `@fastgpt/web/components/common/Input/MyNumberInput` |
| 日期选择 | `DateTimePicker` | `@fastgpt/web/components/common/DateTimePicker` |
| 日期范围选择 | `DateRangePicker` | `@fastgpt/web/components/common/DateRangePicker` |
| Markdown 渲染 | `Markdown` | `@fastgpt/web/components/common/Markdown` |
| 拖拽排序 | `DndDrag` | `@fastgpt/web/components/common/DndDrag` |
| 折叠提示 | `LightTip` | `@fastgpt/web/components/common/LightTip` |
| 高亮文本 | `HighlightText` | `@fastgpt/web/components/common/HighlightText` |
| 可复制内容 | `CopyBox` | `@fastgpt/web/components/common/CopyBox` |

### 🟡 业务组件（优先使用）

| 场景 | 组件 | 导入路径 |
|------|------|----------|
| 文件选择器 | `FileSelector` | `@/components/File/FileSelectorBox` |
| 文件上传弹窗 | `FileUploadModal` | `@/components/MyFile/FileUploadModal` |
| 数据集选择 | `DatasetSelect` | `@/components/DatasetSelect` |
| 数据集选择弹窗 | `DatasetSelectModal` | `@/components/DatasetSelectModal` |
| 变量编辑 | `VariableEdit` | `@/components/VariableEdit/VariableEdit` |
| 变量编辑弹窗 | `VariableEditModal` | `@/components/VariableEditModal` |
| 提示词编辑器 | `PromptEditor` | `@fastgpt/web/components/common/Textarea/PromptEditor` |
| 代码编辑器 | `CodeEditor` | `@fastgpt/web/components/common/Textarea/CodeEditor` |
| JSON 编辑器 | `JSONEditor` | `@fastgpt/web/components/common/Textarea/JSONEditor` |
| 目录移动 | `MoveModal` | `@/components/MoveModal/MoveModal` |
| 路径面包屑 | `FolderPath` | `@/components/Folder/Path` |
| AI 模型选择 | `AIModelSelector` | `@/components/AIModelSelector/AIModelSelector` |
| AI 聊天气泡 | `AIResponseBox` | `@/components/AIResponseBox` |
| 权限标签 | `PermissionTag` | `@/components/PermissionTag` |
| 成员卡片 | `MemberItemCard` | `@/components/MemberItemCard` |
| 工具卡片 | `ToolCard` | `@fastgpt/web/components/core/ToolCard/ToolCard` |

---

> 详细 API 示例见 [component-api.md](./component-api.md)
> 完整组件清单见 [component-snapshot.md](./component-snapshot.md)
