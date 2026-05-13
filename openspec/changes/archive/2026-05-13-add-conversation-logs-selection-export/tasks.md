## 1. API Schema

- [x] 1.1 `ExportChatLogsBodySchema` 新增可选 `chatIds` 字段 (`packages/global/openapi/core/app/log/api.ts`)

## 2. Backend

- [x] 2.1 `exportLogs.ts` 消费 `chatIds` 参数：当 `chatIds` 不为空时，在 MongoDB `where` 中添加 `chatId: { $in: chatIds }` 条件 (`projects/app/src/pages/api/core/app/logs/exportLogs.ts`)

## 3. Frontend — LogList 选择列

- [x] 3.1 LogList 引入 `useTableMultipleSelect` hook，管理行选择状态 (`projects/app/src/pageComponents/app/detail/ConversationLogs/LogList.tsx`)
- [x] 3.2 Thead 首列新增表头 Checkbox（全选/取消全选）
- [x] 3.3 Tbody 每行首列新增行 Checkbox（单选切换），点击 Checkbox 阻止事件冒泡（不触发行点击打开详情的逻辑）

## 4. Frontend — ConversationLogs 父组件

- [x] 4.1 新增 `selectedItems` state，LogList 通过新 prop `onSelectionChange` 回传选中项 (`projects/app/src/pageComponents/app/detail/ConversationLogs/index.tsx`)
- [x] 4.2 `handleExportLogs` 增加判断：有选中项时 `body` 传入 `chatIds`（从 `selectedItems` 提取 chatId 列表），无选中项时保持现有逻辑
- [x] 4.3 PopoverConfirm 的 total 显示：有选中项时显示选中数量，无选中项时保持 `exportTotal`

## 5. Frontend — Logs 页面（LogTable 已有选择能力，接入导出）

- [x] 5.1 LogsContext 新增 `selectedCount` / `setSelectedCount` (`projects/app/src/pageComponents/app/detail/Logs/context.tsx`)
- [x] 5.2 LogTable：`exportLogs` 有选中项时 body 传入 `chatIds`，useEffect 上报 `selectedCount` (`projects/app/src/pageComponents/app/detail/Logs/LogTable.tsx`)
- [x] 5.3 LogsInner：PopoverConfirm 的 total 改为 `selectedCount > 0 ? selectedCount : total` (`projects/app/src/pageComponents/app/detail/Logs/index.tsx`)

## 6. 验证

- [x] 6.1 `pnpm lint` 检查修改过的文件无 lint 错误
- [ ] 6.2 手动验证：无选中时导出全量 → 有选中时仅导出选中项 → 全选/取消全选交互正常
