## 1. DetailLogsModal Internal Component 重构

- [x] 1.1 新增 import：FillRowTabs、Checkbox、Text，移除 DetailLogsModalFeedbackTypeFilter 和 PcHeader import
- [x] 1.2 简化 Props：移除 `feedbackRecordId` 和 `handleRecordChange`
- [x] 1.3 保留 `feedbackType` 和 `unreadOnly` 本地状态不变
- [x] 1.4 替换非 plugin 模式 Header：左侧标题(max 240px)、中间 FillRowTabs(全部/包含反馈/包含赞/包含踩) + 仅看未读复选框(非 all 时显示)、右侧 Sandbox + 关闭按钮
- [x] 1.5 底部筛选栏（DetailLogsModalFeedbackTypeFilter）整段移除
- [x] 1.6 Chat container Flex 从 `flexDirection={'column'}` 简化为默认 row 布局（移除底部栏后不再需要 column）
- [x] 1.7 宽度改为固定 `w={'960px'}`，移除 `maxW` 动态逻辑

## 2. DetailLogsModal Render Component 简化

- [x] 2.1 移除 `feedbackRecordId` state 和 `handleRecordChange` callback
- [x] 2.2 ChatRecordContextProvider 移除 `feedbackRecordId` prop
- [x] 2.3 DetailLogsModal 调用移除 `feedbackRecordId` 和 `handleRecordChange` props

## 3. FeedbackTypeFilter 清理

- [x] 3.1 移除 `DetailLogsModalFeedbackTypeFilter` 导出及其完整函数体
- [x] 3.2 确认无其他文件引用该导出

## 4. 验证

- [x] 4.1 非 plugin 模式：Header 显示 FillRowTabs 筛选标签，点击切换正常，仅看未读复选框在非"全部"标签时显示
- [x] 4.2 底部筛选栏已移除，无视觉残留
- [x] 4.3 弹窗宽度为 960px
- [x] 4.4 plugin 模式 Header 不受影响，仍显示 LightRowTabs
- [x] 4.5 ChatBox 内容区正常显示
- [x] 4.6 关闭弹窗后 LogTable 正确刷新
