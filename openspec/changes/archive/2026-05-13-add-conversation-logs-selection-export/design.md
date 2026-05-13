## Context

ConversationLogs 的 `LogList` 组件使用 `usePagination` 分页展示对话日志，但没有行选择能力。而 Logs 页面的 `LogTable` 已使用 `useTableMultipleSelect` hook 实现了 checkbox 选择列和批量操作栏。本次设计需为 LogList 添加类似的选择机制，并在导出时优先使用选中项。

当前导出 API (`/api/core/app/logs/exportLogs`) 通过 `ExportChatLogsBodySchema` 接收筛选参数，对匹配的全部记录进行 CSV 导出，不支持精确指定对话 ID。

## Goals / Non-Goals

**Goals:**
- LogList 表格支持 Checkbox 单选和全选
- 选中行后显示选中数量和操作提示
- 导出按钮在有选中项时仅导出选中对话，无选中项时保持全量导出
- 后端 API 支持按 `chatIds` 精确导出

**Non-Goals:**
- 不在 ConversationLogs 中实现批量删除功能（LogTable 已有，此处暂不需要）
- 不改变 Logs 页面的任何行为
- 不新增 i18n 词条（复用已有词条）

## Decisions

### Decision 1: 复用 `useTableMultipleSelect` hook

**选择**: 在 LogList 中复用 `packages/web/hooks/useTableMultipleSelect.tsx`，与 LogTable 保持一致。

**方案**: LogList 内调用 `useTableMultipleSelect` 获得 `selectedItems`/`toggleSelect`/`isSelected`/`isSelecteAll`/`selectAllTrigger`。在 `<Thead>` 和 `<Tbody>` 的首列添加 Checkbox。

**替代方案**: 不使用 hook，手动管理选中状态 —— 但会引入重复代码，增加维护成本。

### Decision 2: 导出逻辑——选中优先

**选择**: 在 `ConversationLogs/index.tsx` 的 `handleExportLogs` 中判断选中项。有选中项时，从 `selectedItems` 提取 `chatId` 列表传入 `body.chatIds`；无选中项时保持现有逻辑不变。

**数据流**: LogList → `onSelectionChange` callback → ConversationLogs 父组件 state → `handleExportLogs` 消费。

### Decision 3: 后端 API 新增 `chatIds` 可选参数

**选择**: 在 `ExportChatLogsBodySchema` 中新增可选字段 `chatIds: z.array(z.string()).optional()`。当传入时，在 MongoDB where 中添加 `chatId: { $in: chatIds }` 条件。当不传时，行为完全不变（向后兼容）。

**理由**: `chatIds` 作为附加 AND 条件叠加在已有 where 子句上，能精确限制导出范围。选中的行本身就在当前筛选条件下，叠加 `chatIds` 不会产生冲突。

### Decision 4: 不使用 FloatingActionBar 的批量操作区域

**选择**: 选中行后仅在表头和行内显示 Checkbox，选中数量通过回调传到父组件。不在 LogList 内显示复杂的 FloatingActionBar（LogTable 的 FloatingActionBar 用于批量删除）。

**理由**: 本次需求聚焦"选中 + 导出"，不需要批量删除。选中数量提示在导出确认弹窗中显示即可。

## Risks / Trade-offs

- **分页限制**: `usePagination` 仅加载当前页数据，跨页选中无法实现。用户只能选中当前页的行进行导出 → 可接受，符合 LogTable 的现有行为
- **选中数量显示**: 父组件 `exportTotal` 本是全量总数，有选中时应显示选中数量。需要在 `handleExportLogs` 触发展示时根据是否有选中项动态切换文案 → 通过传入不同的 total 值到 PopoverConfirm 实现
