## Why

`Logs/DetailLogsModal.tsx` 与 `ConversationLogs/DetailLogs.tsx` 是同一功能（对话日志详情）的两种入口，但 UI 展示风格不一致：前者的筛选控件放在底部（下拉菜单 + 复选框 + 导航按钮），后者的筛选控件放在 Header 内（FillRowTabs 标签页 + 计数）。统一 UI 风格可以降低用户的认知负担，减少维护两套不同布局的代码成本。

## What Changes

- DetailLogsModal 的筛选控件从底部移至 Header 区域，采用 FillRowTabs 标签页形式
- 筛选选项保持现有逻辑不变：全部 / 包含反馈 / 包含赞 / 包含踩 + 仅看未读
- 移除底部反馈记录导航功能（上一条/下一条/位置指示器）
- 弹窗宽度从动态 600px/1080px 改为固定 960px
- 移除 `feedbackRecordId` 和 `handleRecordChange` 相关 props 及状态
- 移除 `DetailLogsModalFeedbackTypeFilter` 组件（FeedbackTypeFilter.tsx 中的命名导出）
- ChatBox 内容区域保持不变

## Capabilities

### New Capabilities

无。本变更为纯 UI 重构，不引入新功能能力。

### Modified Capabilities

无。筛选逻辑和 API 调用不变，仅改动 UI 展示位置和组件。

## Impact

- `projects/app/src/pageComponents/app/detail/Logs/DetailLogsModal.tsx` — 主要重构
- `projects/app/src/pageComponents/app/detail/Logs/FeedbackTypeFilter.tsx` — 移除 `DetailLogsModalFeedbackTypeFilter` 导出
- `projects/app/src/pageComponents/app/detail/Logs/LogTable.tsx` — 无需改动（调用接口不变）
