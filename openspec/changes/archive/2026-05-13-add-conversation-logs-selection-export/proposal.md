## Why

ConversationLogs 页面的列表导出功能在上一个变更中已添加，但仅支持批量全量导出（基于筛选条件）。用户在实际使用中需要导出特定的某几条对话记录，而非每次都导出全部匹配结果。Logs 页面（LogTable）已有行选择（checkbox）机制用于批量删除，但 ConversationLogs 的 LogList 表格缺少选择能力，导致无法实现"选中即导出"的交互模式。

## What Changes

- **LogList 表格新增选择列**：在 ConversationLogs 的 `LogList` 表格首列添加 Checkbox，复用项目已有的 `useTableMultipleSelect` hook，与 Logs 页面的 `LogTable` 组件保持一致的选择交互
- **支持按选中项导出**：当用户选中了表格中的某些行时，导出行为仅导出选中的记录；未选中任何行时，保持原有全量导出逻辑不变
- **后端新增 `chatIds` 参数**：`/api/core/app/logs/exportLogs` 接口新增可选 `chatIds` 参数，当传入时在 MongoDB 查询中增加 `chatId: { $in: chatIds }` 条件，精确导出指定对话
- **Schema 同步更新**：`ExportChatLogsBodySchema` 新增 `chatIds` 可选字段

## Capabilities

### New Capabilities
- `conversation-logs-selection`: ConversationLogs 的 LogList 表格支持行选择（checkbox），提供全选/单选交互
- `export-selected-logs`: 支持按选中的对话记录精确导出，选中时仅导出选中项，未选中时全量导出

### Modified Capabilities
- `conversation-logs-export`: 导出行为增加选中优先逻辑——有选中项时导出选中项，否则保持原有全量导出行为

## Impact

- **前端文件**:
  - `projects/app/src/pageComponents/app/detail/ConversationLogs/LogList.tsx` — 新增 `useTableMultipleSelect` 选择列和 FloatingActionBar，新增 `onSelectionChange` prop 回传选中项
  - `projects/app/src/pageComponents/app/detail/ConversationLogs/index.tsx` — `handleExportLogs` 增加选中项判断逻辑，传递 `chatIds` 参数
- **后端文件**:
  - `projects/app/src/pages/api/core/app/logs/exportLogs.ts` — 消费新增的 `chatIds` 参数，添加到 MongoDB where 条件
- **API Schema**:
  - `packages/global/openapi/core/app/log/api.ts` — `ExportChatLogsBodySchema` 新增可选 `chatIds` 字段
- **依赖**: 无新增依赖，复用已有 `useTableMultipleSelect` hook 和 `downloadFetch` 工具函数
