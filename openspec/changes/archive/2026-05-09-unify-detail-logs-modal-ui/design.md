## Context

当前 FastGPT 的对话日志详情有两种入口，但实现了两套不同的 UI：

- **ConversationLogs/DetailLogs.tsx**：固定宽度 960px，Header 内使用 `FillRowTabs` 展示筛选标签（全部 / 点踩 / 点赞 / 未找到知识），内容区使用 `ChatHistory` 组件。
- **Logs/DetailLogsModal.tsx**：动态宽度 600px/1080px，Header 仅显示标题和关闭按钮，筛选控件放在底部栏（`DetailLogsModalFeedbackTypeFilter`，含下拉菜单 + 复选框 + 上一条/下一条导航），内容区使用 `ChatBox` 组件。

两套 UI 带来不一致的用户体验和维护负担。本次重构以 ConversationLogs/DetailLogs 的 Header 布局为参考模板，统一 DetailLogsModal 的筛选 UI 位置和形式。

关联文件：
- `projects/app/src/pageComponents/app/detail/Logs/DetailLogsModal.tsx` — 待重构
- `projects/app/src/pageComponents/app/detail/Logs/FeedbackTypeFilter.tsx` — 包含待移除的死代码
- `projects/app/src/pageComponents/app/detail/ConversationLogs/Header.tsx` — 参考模板
- 已存在的设计文档：`.claude/design/detail-logs-modal-ui-unify.md`

## Goals / Non-Goals

**Goals:**
- 将 DetailLogsModal 的筛选控件从底部移至 Header 区域
- 筛选 UI 从下拉菜单改为 FillRowTabs 标签页
- 移除反馈记录导航功能（上一条/下一条/位置）
- 宽度统一为 960px

**Non-Goals:**
- 不改变筛选逻辑（feedbackType: all/has_feedback/good/bad + unreadOnly 不变）
- 不改变 ChatBox 组件和其 `feedbackType='admin'` 的使用
- 不改变 Plugin 模式的 Header（保持 LightRowTabs）
- 不改变 LogTable 的调用接口
- 不涉及 API 层改动

## Decisions

### 1. 复用 FillRowTabs 而非自建 tab 组件

**选择**：使用已有的 `FillRowTabs` 组件（与 ConversationLogs Header 一致）。

**理由**：
- 与参考模板 ConversationLogs/Header.tsx 保持视觉一致
- `FillRowTabs` 已支持绝对定位居中，Header 布局可直接复用
- 避免引入新组件增加维护成本

### 2. 筛选标签顺序

**选择**：全部 → 包含反馈 → 包含赞 → 包含踩（对应 feedbackType 的 all → has_feedback → good → bad）。

**理由**：保持与现有 FeedbackTypeFilter 下拉选项的顺序一致。

### 3. unreadOnly 复选框的位置

**选择**：放在 FillRowTabs 右侧，仅当 `feedbackType !== 'all'` 时显示。

**理由**：
- 与现有逻辑一致（`feedbackType !== 'all'` 时才启用复选框）
- 避免在 Header 中引入 Popover/Menu 组件，保持简洁

### 4. 不创建独立 Header 组件

**选择**：直接在 DetailLogsModal 内部内联 tabs 代码，不复用 ConversationLogs/Header.tsx。

**理由**：
- ConversationLogs Header 使用 `ChatLogsFilterEnum` 和不同的计数逻辑（goodTotal/badTotal/notFoundTotal）
- DetailLogsModal 使用 `feedbackType` + `unreadOnly`，筛选选项不同
- 强行复用需要大量条件分支，增加耦合而非减少

### 5. 移除 DetailLogsModalFeedbackTypeFilter 而非重构

**选择**：直接从 FeedbackTypeFilter.tsx 中移除 `DetailLogsModalFeedbackTypeFilter` 导出。

**理由**：
- 该组件唯一调用方是 DetailLogsModal，移除后无其他引用
- 反馈记录导航功能确认不再需要
- `getFeedbackRecordIds` API 和相关逻辑随之成为死代码

## Risks / Trade-offs

- **[低风险] 失去反馈记录导航**：用户无法在弹窗内通过上一条/下一条按钮快速跳转反馈记录。但 ConversationLogs 侧也没有此功能，统一后体验一致。
- **[低风险] ChatBox 的 feedbackType='admin' 与 Header 筛选无关联**：当前 `ChatBox` 的 `feedbackType='admin'` 是硬编码的，Header tab 切换不会改变 ChatBox 的显示内容。如果后续需要 tab 筛选实际过滤 ChatBox 内容，需要额外改动。
- **[无风险] 宽度变化不影响功能**：960px 小于当前的 maxW=1080px，大于 maxW=600px，Cite 侧边栏（460px max）在 960px 宽度下仍有空间。

## Open Questions

- 无。所有设计决策已确认。
