## ADDED Requirements

### Requirement: DetailLogsModal 筛选控件在 Header 中展示

DetailLogsModal 的筛选控件 SHALL 从底部栏移至 Header 区域，使用 FillRowTabs 标签页形式展示。

筛选选项 SHALL 为：全部(app:logs_all_records)、包含赞(app:logs_has_good_feedback)、包含踩(app:logs_has_bad_feedback)，对应 ChatLogsFilterEnum 的 all / good / bad。

筛选 SHALL 通过 ChatRecordContext 的 chatLogsFilter / setChatLogsFilter 传递，实现实际数据过滤。

#### Scenario: 用户点击筛选标签

- **WHEN** 用户在 Header 中点击"包含赞"
- **THEN** setChatLogsFilter 被调用，chatLogsFilter 更新为 ChatLogsFilterEnum.good
- **AND** ChatBox 显示过滤后的记录

#### Scenario: 用户切换回"全部"

- **WHEN** 用户点击"全部"标签
- **THEN** setChatLogsFilter 被调用，chatLogsFilter 更新为 ChatLogsFilterEnum.all
- **AND** ChatBox 显示全部记录

### Requirement: DetailLogsModal 使用固定宽度

DetailLogsModal 弹窗 SHALL 使用固定宽度 960px，不再根据 datasetCiteData 动态调整。

#### Scenario: 弹窗打开

- **WHEN** DetailLogsModal 弹窗打开
- **THEN** 弹窗宽度为 960px
- **AND** 不受 datasetCiteData 是否存在的影响

## REMOVED Requirements

### Requirement: 底部筛选栏

**Reason**: 筛选控件已移至 Header 区域，底部栏不再需要。
**Migration**: 用户直接使用 Header 中的 FillRowTabs 标签页进行筛选。

### Requirement: 反馈记录导航

**Reason**: 与 ConversationLogs DetailLogs 保持一致，移除上一条/下一条/位置指示器。
**Migration**: 用户可在 LogTable 中通过列表选择不同的记录。

### Requirement: 仅看未读复选框

**Reason**: 简化筛选 UI，与 ConversationLogs DetailLogs 保持一致的标签页体验。
**Migration**: 无，功能已移除。

### Requirement: 包含反馈筛选选项

**Reason**: 筛选选项简化为全部/包含赞/包含踩三项，移除"包含反馈（有任意反馈）"选项。
**Migration**: 使用包含赞或包含踩分别查看对应类型的反馈。
