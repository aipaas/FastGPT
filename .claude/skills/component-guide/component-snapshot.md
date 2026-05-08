# 组件快照

> 按使用类型分组，方便按场景查找。由 `gen-component-guide.mjs` 脚本自动维护基础数据。
> 最后更新：2026-05-08

## 表单控件

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `DateRangePicker` | `packages/web/components/common/DateRangePicker/index.tsx` | 日期范围选择器 | `DateRangeType` |
| `DateTimePicker` | `packages/web/components/common/DateTimePicker/index.tsx` | 日期时间选择器 | `DateTimePickerProps` |
| `CronSelector` | `packages/web/components/common/CronSelector.tsx` | Cron 定时表达式选择器 | `-` |
| `TimeInput` | `projects/app/src/components/TimeInput.tsx` | 时间输入框 | `-` |
| `InputTypeSelector` | `packages/web/components/common/InputTypeSelector/index.tsx` | 输入变量类型选择器 | `-` |
| `HttpInput` | `packages/web/components/common/Input/HttpInput/index.tsx` | HTTP 请求地址输入框 | `-` |
| `MyNumberInput` | `packages/web/components/common/Input/MyNumberInput/index.tsx` | 数字输入框 | `-` |
| `SearchInput` | `packages/web/components/common/Input/SearchInput/index.tsx` | 搜索输入框，带搜索图标和清除 | `-` |
| `MyInput` | `projects/app/src/components/MyInput/index.tsx` | 通用输入框 | `-` |
| `HiddenInput` | `projects/app/src/components/HiddenInput/index.tsx` | 隐藏域输入框 | `-` |
| `MyTextarea` | `projects/app/src/components/MyTextarea/index.tsx` | 多行文本输入框 | `-` |
| `TagTextarea` | `projects/app/src/components/TagTextarea/TagTextarea.tsx` | 支持标签的多行文本输入 | `-` |
| `MySelect` | `packages/web/components/common/MySelect/index.tsx` | 通用下拉选择器 | `SelectProps` |
| `MultipleSelect` | `packages/web/components/common/MultipleSelect/MultipleSelect.tsx` | 多选下拉选择器 | `SelectProps` |
| `MultipleRowSelect` | `packages/web/components/common/MultipleRowSelect/MultipleRowSelect.tsx` | 行式多选选择器 | `-` |
| `TimezoneSelect` | `packages/web/components/common/TimezoneSelect/TimezoneSelect.tsx` | 时区选择器 | `-` |
| `MyRadio` | `projects/app/src/components/MyRadio/index.tsx` | 通用单选框 | `-` |
| `RadioGroup` | `packages/web/components/common/RadioGroup/RadioGroup.tsx` | 单选按钮组 | `-` |
| `LeftRadio` | `packages/web/components/common/LeftRadio/LeftRadio.tsx` | 左对齐单选按钮 | `-` |
| `MySlider` | `projects/app/src/components/MySlider/index.tsx` | 滑块输入组件 | `-` |
| `InputSlider` | `packages/web/components/common/InputSlider/InputSlider.tsx` | 带输入框的滑块 | `-` |
| `FormLabel` | `packages/web/components/common/FormLabel.tsx` | 表单标签组件 | `-` |
| `LabelAndFormRender` | `projects/app/src/components/LabelAndForm/LabelAndForm.tsx` | 标签与表单渲染器 | `-` |
| `VariableEdit` | `projects/app/src/components/VariableEdit/VariableEdit.tsx` | 变量编辑组件 | `-` |
| `VariableInputForm` | `projects/app/src/components/VariableInputForm.tsx` | 变量输入表单 | `-` |
| `AIModelSelector` | `projects/app/src/components/AIModelSelector/AIModelSelector.tsx` | AI 模型选择器 | `-` |
| `AppSelect` | `projects/app/src/components/AppSelect/AppSelect.tsx` | 应用选择器 | `-` |
| `TTSSelect` | `projects/app/src/components/TTSSelect/TTSSelect.tsx` | 语音合成服务选择器 | `-` |
| `I18nLngSelector` | `projects/app/src/components/I18nLngSelector.tsx` | 语言选择器 | `-` |
| `FileTypeSelector` | `packages/web/components/core/FileTypeSelector/index.tsx` | 文件类型选择器 | `-` |
| `FilesCascader` | `projects/app/src/components/FilesCascader/FilesCascader.tsx` | 文件级联选择器 | `FileSelection` |
| `SelectMarkCollection` | `projects/app/src/components/SelectMarkCollection/SelectMarkCollection.tsx` | 标注集合选择器 | `AdminMarkType` |
| `EvaluationDatasetSelector` | `projects/app/src/components/EvaluationDatasetSelector/EvaluationDatasetSelector.tsx` | 评测数据集选择器 | `-` |
| `NodeInputSelect` | `packages/web/components/core/NodeInputSelect/NodeInputSelect.tsx` | 工作流节点输入选择器 | `-` |

## 弹窗与抽屉

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `MyModal` | `packages/web/components/common/MyModal/index.tsx` | 通用模态弹窗，支持图标标题、居中、加载态 | `MyModalProps` |
| `ProModal` | `projects/app/src/components/ProModal/ProModal.tsx` | 高级模态弹窗 | `-` |
| `PopoverConfirm` | `packages/web/components/common/MyModal/PopoverConfirm.tsx` | 气泡确认框，用于危险操作二次确认 | `-` |
| `MyPopover` | `packages/web/components/common/MyPopover/index.tsx` | 通用气泡弹出层 | `-` |
| `MyRightDrawer` | `packages/web/components/common/MyRightDrawer.tsx` | 右侧抽屉面板 | `-` |
| `CustomRightDrawer` | `packages/web/components/common/CustomRightDrawer.tsx` | 自定义右侧抽屉 | `-` |
| `EditFolderModal` | `packages/web/components/common/EditFolderModal.tsx` | 文件夹编辑弹窗 | `EditFolderFormType` |
| `CommunityModal` | `projects/app/src/components/CommunityModal/index.tsx` | 社区相关信息弹窗 | `-` |
| `EditResourceModal` | `projects/app/src/components/EditResourceModal/EditResourceModal.tsx` | 资源编辑弹窗 | `EditResourceInfoFormType` |
| `UseGuideModal` | `projects/app/src/components/UseGuideModal.tsx` | 使用引导弹窗 | `-` |
| `OptimizerPopover` | `projects/app/src/components/OptimizerPopover/index.tsx` | 提示词优化弹出层 | `OptimizerPromptProps, OnOptimizePromptProps` |
| `MoveModal` | `projects/app/src/components/MoveModal/MoveModal.tsx` | 移动目标弹窗 | `-` |
| `FolderSlideCard` | `projects/app/src/components/Folder/SlideCard.tsx` | 文件夹滑出卡片 | `-` |
| `VariableEditModal` | `projects/app/src/components/VariableEditModal/index.tsx` | 变量编辑弹窗 | `-` |
| `AIChatSettingsModal` | `projects/app/src/components/AIChatSettingsModal/index.tsx` | AI 聊天设置弹窗 | `AIChatSettingsModalProps` |
| `DatasetParamsModal` | `projects/app/src/components/DatasetParamsModal.tsx` | 数据集参数配置弹窗 | `-` |
| `DatasetSelectModal` | `projects/app/src/components/DatasetSelectModal.tsx` | 数据集选择弹窗 | `-` |
| `DatasetSelectContainer` | `projects/app/src/components/DatasetSelectContainer/SelectModal.tsx` | 数据集选择容器弹窗 | `-` |
| `SfDatasetSelectModal` | `projects/app/src/components/sfDatasetSelectModal.tsx` | 知识库数据集选择弹窗 | `-` |
| `FileUploadModal` | `projects/app/src/components/MyFile/FileUploadModal/index.tsx` | 文件上传弹窗 | `FileUploadModalProps` |
| `ContextModal` | `projects/app/src/components/ContextModal.tsx` | 对话上下文查看弹窗 | `-` |
| `FeedbackModal` | `projects/app/src/components/FeedbackModal.tsx` | 用户反馈弹窗 | `-` |
| `ChatDetailModal` | `projects/app/src/components/AssistantDetailModal.tsx` | 聊天详情弹窗 | `-` |
| `StandaloneResponseModal` | `projects/app/src/components/StandaloneResponseModal.tsx` | 独立查看回复弹窗 | `-` |
| `WholeResponseModal` | `projects/app/src/components/WholeResponseModal.tsx` | 完整回复查看弹窗 | `-` |
| `VariablePopover` | `projects/app/src/components/VariablePopover.tsx` | 变量选择弹出层 | `-` |
| `BatchUpdateDrawer` | `packages/web/components/core/BatchUpdateDrawer/BatchUpdateDrawer.tsx` | 批量更新抽屉 | `-` |
| `ToolDetailDrawer` | `packages/web/components/core/ToolDetail/ToolDetailDrawer.tsx` | 工具详情抽屉 | `-` |
| `ChangeOwnerModal` | `projects/app/src/components/ChangeOwnerModal/index.tsx` | 变更所有者弹窗 | `ChangeOwnerModalProps` |
| `ConfigPerModal` | `projects/app/src/components/ConfigPerModal/index.tsx` | 权限配置弹窗 | `ConfigPerModalProps` |
| `MemberModal` | `projects/app/src/components/MemberModal/MemberModal.tsx` | 成员管理弹窗 | `-` |
| `SystemMsgModal` | `projects/app/src/components/SystemMsgModal.tsx` | 系统消息弹窗 | `-` |
| `UpdateContactModal` | `projects/app/src/components/UpdateContactModal.tsx` | 更新联系方式弹窗 | `-` |
| `ResetPswModal` | `projects/app/src/components/ResetExpiredPswModal.tsx` | 重置密码弹窗 | `-` |
| `SendCodeAuthModal` | `projects/app/src/components/SendCodeAuthModal.tsx` | 验证码认证弹窗 | `-` |
| `NotSufficientModal` | `projects/app/src/components/NotSufficientModal/index.tsx` | 余额不足提示弹窗 | `-` |
| `QRCodePayModal` | `projects/app/src/components/QRCodePayModal.tsx` | 二维码支付弹窗 | `QRPayProps` |
| `ActivityAdModal` | `projects/app/src/components/ActivityAdModal.tsx` | 活动广告弹窗 | `-` |
| `LafAccountModal` | `projects/app/src/components/LafAccountModal.tsx` | Laf 账户关联弹窗 | `-` |

## 布局

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `MyBox` | `packages/web/components/common/MyBox/index.tsx` | 通用容器，支持加载态 | `-` |
| `MyDivider` | `packages/web/components/common/MyDivider/index.tsx` | 分割线组件 | `-` |
| `PageContainer` | `projects/app/src/components/PageContainer/index.tsx` | 页面容器组件 | `-` |
| `Layout` | `projects/app/src/components/Layout/index.tsx` | 全局布局组件 | `-` |
| `SideBar` | `projects/app/src/components/SideBar/index.tsx` | 侧边栏组件 | `-` |
| `SideTabs` | `projects/app/src/components/SideTabs/index.tsx` | 侧边标签页 | `Props` |
| `NextHead` | `projects/app/src/components/NextHead/index.tsx` | HTML Head 配置组件 | `-` |

## 导航

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `MyMenu` | `packages/web/components/common/MyMenu/index.tsx` | 通用下拉菜单 | `MenuItemType, MenuSizeType, MenuItemData` |
| `MultipleMenu` | `packages/web/components/common/MyMenu/Multiple.tsx` | 多级菜单 | `MenuItemType, MenuSizeType, MenuItemData` |
| `FillRowTabs` | `packages/web/components/common/FillRowTabs.tsx` | 填充式标签页 | `-` |
| `LightRowTabs` | `packages/web/components/common/LightRowTabs.tsx` | 轻量标签页 | `-` |
| `Navbar` | `projects/app/src/components/Layout/navbar.tsx` | 桌面端导航栏 | `-` |
| `NavbarPhone` | `projects/app/src/components/Layout/navbarPhone.tsx` | 移动端导航栏 | `-` |
| `Guide` | `projects/app/src/components/Guide.tsx` | 功能引导组件 | `-` |
| `QuestionGuide` | `projects/app/src/components/QuestionGuide.tsx` | 问题引导组件 | `-` |
| `FolderPath` | `projects/app/src/components/Folder/Path.tsx` | 文件夹路径面包屑 | `-` |
| `A` | `projects/app/src/components/A.tsx` | 链接跳转组件 | `AProps` |

## 反馈与提示

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `Loading` | `packages/web/components/common/Loading/index.tsx` | 加载中组件 | `-` |
| `EmptyTip` | `packages/web/components/common/EmptyTip/index.tsx` | 空状态提示 | `-` |
| `LightTip` | `packages/web/components/common/LightTip/index.tsx` | 轻量提示文本 | `-` |
| `MyTooltip` | `packages/web/components/common/MyTooltip/index.tsx` | 通用气泡提示 | `-` |
| `IconTip` | `packages/web/components/common/IconTip/IconTip.tsx` | 带图标的气泡提示 | `-` |
| `QuestionTip` | `packages/web/components/common/QuestionTip/QuestionTip.tsx` | 带问号图标的提示 | `-` |
| `MyTag` | `packages/web/components/common/MyTag/index.tsx` | 通用标签组件 | `TagProps` |
| `ProTag` | `projects/app/src/components/ProTag/Tag.tsx` | 增强标签组件 | `-` |
| `Badge` | `projects/app/src/components/Badge/index.tsx` | 徽标组件 | `-` |
| `ProText` | `projects/app/src/components/ProText.tsx` | 格式化文本展示 | `-` |
| `HighlightText` | `packages/web/components/common/HighlightText.tsx` | 高亮文本组件 | `-` |
| `CopyBox` | `packages/web/components/common/CopyBox.tsx` | 可复制内容块 | `-` |
| `ChatTip` | `projects/app/src/components/ChatTip/index.tsx` | 聊天页提示信息 | `-` |
| `ChatFunctionTip` | `projects/app/src/components/Chat/Tip.tsx` | 聊天功能提示 | `-` |
| `VariableTip` | `projects/app/src/components/VariableTip.tsx` | 变量提示信息 | `-` |
| `CostTooltip` | `projects/app/src/components/CostTooltip.tsx` | 费用气泡提示 | `-` |
| `SearchParamsTip` | `projects/app/src/components/SearchParamsTip.tsx` | 检索参数提示 | `-` |
| `ImportantInform` | `projects/app/src/components/ImportantInform.tsx` | 重要通知组件 | `-` |

## 数据展示

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `Avatar` | `packages/web/components/common/Avatar/index.tsx` | 用户头像组件 | `-` |
| `AvatarGroup` | `packages/web/components/common/AvatarGroup.tsx` | 头像组展示 | `-` |
| `MyImage` | `packages/web/components/common/MyImage.tsx` | 图片展示组件 | `-` |
| `MyImage` | `projects/app/src/components/MyImage/index.tsx` | 图片展示组件（app） | `-` |
| `MyPhotoView` | `packages/web/components/common/PhotoView.tsx` | 图片查看器 | `-` |
| `Markdown` | `packages/web/components/common/Markdown/index.tsx` | Markdown 渲染组件 | `-` |
| `MarkdownTable` | `packages/web/components/common/MarkdownTable.tsx` | Markdown 表格渲染 | `-` |
| `Markdown` | `projects/app/src/components/Markdown/index.tsx` | Markdown 内容块渲染 | `-` |
| `AudioBlock` | `projects/app/src/components/Markdown/Audio.tsx` | 音频内容块 | `-` |
| `CodeLight` | `projects/app/src/components/Markdown/CodeLight.tsx` | 代码高亮块 | `-` |
| `IframeBlock` | `projects/app/src/components/Markdown/Iframe.tsx` | Iframe 内容块 | `-` |
| `VideoBlock` | `projects/app/src/components/Markdown/Video.tsx` | 视频内容块 | `-` |
| `IframeHtmlCodeBlock` | `projects/app/src/components/Markdown/iframe-html.tsx` | Iframe HTML 代码块 | `-` |
| `MdImage` | `projects/app/src/components/Markdown/Image.tsx` | Markdown 图片块 | `-` |
| `MermaidBlock` | `projects/app/src/components/MermaidCodeBlock.tsx` | Mermaid 图表块 | `-` |
| `UserBox` | `packages/web/components/common/UserBox/index.tsx` | 用户信息展示框 | `UserBoxProps` |
| `ToolCard` | `packages/web/components/core/ToolCard/ToolCard.tsx` | 工具卡片展示 | `ToolCardItemType` |
| `QuoteItem` | `projects/app/src/components/QuoteItem/QuoteItem.tsx` | 引用条目展示 | `ScoreItemType` |
| `QuoteList` | `projects/app/src/components/QuoteList.tsx` | 引用列表展示 | `-` |
| `ResponseTags` | `projects/app/src/components/ResponseTags.tsx` | 回复标签展示 | `CitationRenderItem` |
| `TimeBox` | `projects/app/src/components/TimeBox.tsx` | 时间展示框 | `-` |
| `ChunkInfoCard` | `projects/app/src/components/ChunkInfoCard.tsx` | 分块信息卡片 | `-` |
| `FaqContentCard` | `projects/app/src/components/FaqContentCard.tsx` | FAQ 内容卡片 | `-` |
| `DatasetTypeTag` | `projects/app/src/components/DatasetTypeTag.tsx` | 数据集类型标签 | `-` |
| `RawSourceBox` | `projects/app/src/components/RawSourceBox.tsx` | 原始来源展示框 | `-` |
| `ApiKeyTable` | `projects/app/src/components/ApiKeyTable/Table.tsx` | API Key 表格 | `-` |
| `StandardPlanContentList` | `projects/app/src/components/StandardPlanContentList.tsx` | 标准计划内容列表 | `-` |
| `DeletedItemsCollapse` | `projects/app/src/components/DeletedItemsCollapse.tsx` | 已删除项折叠面板 | `DeletedItemsCollapseProps` |

## 编辑器

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `MyEditor` | `packages/web/components/common/Textarea/Editor.tsx` | 富文本编辑器，支持变量插入 | `Props` |
| `CodeEditor` | `packages/web/components/common/Textarea/CodeEditor/index.tsx` | 代码编辑器 | `-` |
| `JSONEditor` | `packages/web/components/common/Textarea/JSONEditor/index.tsx` | JSON 编辑器 | `-` |
| `PromptEditor` | `packages/web/components/common/Textarea/PromptEditor/index.tsx` | 提示词编辑器，支持变量插入 | `-` |
| `CustomPromptEditor` | `packages/web/components/common/Textarea/CustomPromptEditor/index.tsx` | 自定义提示词编辑器 | `-` |
| `PromptTemplate` | `projects/app/src/components/PromptTemplate/index.tsx` | 提示词模板编辑器 | `-` |

## 图表

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `AreaChartComponent` | `packages/web/components/common/AreaChartComponent.tsx` | 面积图组件 | `-` |
| `BarChartComponent` | `packages/web/components/common/BarChartComponent.tsx` | 柱状图组件 | `-` |
| `LineChartComponent` | `packages/web/components/common/LineChartComponent.tsx` | 折线图组件 | `-` |
| `EChartsCodeBlock` | `projects/app/src/components/Markdown/EChartsCodeBlock.tsx` | ECharts 代码块渲染 | `-` |

## 文件处理

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `FileSelector` | `projects/app/src/components/File/FileSelectorBox.tsx` | 文件选择器 | `SelectFileItemType` |
| `FileSelector` | `projects/app/src/components/File/FileSelector/index.tsx` | 文件选择器（通用） | `-` |
| `FileItemComponent` | `projects/app/src/components/File/FileItem.tsx` | 文件条目展示 | `-` |
| `FileList` | `projects/app/src/components/File/FileList.tsx` | 文件列表展示 | `-` |
| `FileUploadModal` | `projects/app/src/components/MyFile/FileUploadModal/index.tsx` | 文件上传弹窗（同上） | `FileUploadModalProps` |
| `FileSelect` | `projects/app/src/components/File/FileSelect.tsx` | 文件选择输入 | `-` |
| `FilesBlock` | `projects/app/src/components/Chat/FilesBox.tsx` | 聊天文件块展示 | `-` |
| `RenderFilePreview` | `projects/app/src/components/PluginRunBox/FilePreview.tsx` | 文件预览渲染 | `-` |
| `SelectOneResource` | `projects/app/src/components/SelectOneResource.tsx` | 单选资源选择器 | `-` |

## 聊天

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `ChatInput` | `projects/app/src/components/ChatInput/ChatInput.tsx` | 聊天输入框 | `-` |
| `VoiceInput` | `projects/app/src/components/ChatInput/VoiceInput.tsx` | 语音输入组件 | `VoiceInputComponentRef` |
| `ChatBoxContainer` | `projects/app/src/components/ChatBoxContainer/index.tsx` | 聊天框容器 | `-` |
| `ChatController` | `projects/app/src/components/ChatController/ChatController.tsx` | 聊天控制器 | `ChatControllerProps` |
| `ChatItem` | `projects/app/src/components/ChatItem/ChatItem.tsx` | 聊天消息条目 | `-` |
| `ChatItemController` | `projects/app/src/components/ChatItem/ChatItemController.tsx` | 聊天消息控制器 | `ChatItemControllerProps` |
| `ChatHistory` | `projects/app/src/components/ChatHistory/ChatHistory.tsx` | 聊天历史记录 | `-` |
| `ChatAvatar` | `projects/app/src/components/ChatAvatar/ChatAvatar.tsx` | 聊天头像组件 | `-` |
| `WelcomeBox` | `projects/app/src/components/WelcomeBox.tsx` | 欢迎页输入框 | `-` |
| `WelcomeHomeBox` | `projects/app/src/components/WelcomeHomeBox.tsx` | 首页欢迎框 | `-` |
| `ChatHomeVariablesForm` | `projects/app/src/components/ChatHomeVariablesForm.tsx` | 首页变量表单 | `-` |
| `QuickApps` | `projects/app/src/components/QuickApps.tsx` | 快捷应用入口 | `-` |
| `AIResponseBox` | `projects/app/src/components/AIResponseBox.tsx` | AI 回复内容框 | `-` |
| `ChatBoxDivider` | `projects/app/src/components/ChatBoxDivider/index.tsx` | 聊天框分割线 | `-` |
| `InteractiveComponents` | `projects/app/src/components/InteractiveComponents.tsx` | 交互式组件 | `-` |
| `HelperBot` | `projects/app/src/components/HelperBot/HelperBot.tsx` | 智能助手入口 | `-` |

## 工作流

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `PluginRunBox` | `projects/app/src/components/PluginRunBox/index.tsx` | 插件运行框 | `-` |
| `PluginRunContextProvider` | `projects/app/src/components/PluginRunBox/context.tsx` | 插件运行上下文 | `-` |
| `RenderInput` | `projects/app/src/components/PluginRunBox/RenderInput.tsx` | 插件输入渲染 | `-` |
| `RenderOutput` | `projects/app/src/components/PluginRunBox/RenderOutput.tsx` | 插件输出渲染 | `-` |
| `RenderResponseDetail` | `projects/app/src/components/PluginRunBox/RenderResponseDetail.tsx` | 插件响应详情渲染 | `-` |
| `InputRender` | `projects/app/src/components/InputRender/index.tsx` | 工作流输入渲染 | `-` |
| `workflowRuntimeContext` | `projects/app/src/components/PluginRunBox/workflowRuntimeContext.tsx` | 工作流运行时上下文 | `-` |

## 权限管理

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `PermissionTag` | `projects/app/src/components/PermissionTag/index.tsx` | 权限标签组件 | `-` |
| `PermissionRadio` | `projects/app/src/components/PermissionRadio/index.tsx` | 权限单选组件 | `-` |
| `PermissionIconText` | `projects/app/src/components/PermissionIconText/index.tsx` | 权限图标文本展示 | `-` |
| `DefaultPermissionList` | `projects/app/src/components/DefaultPermissionList/index.tsx` | 默认权限列表 | `-` |
| `ResumeInherit` | `projects/app/src/components/ResumeInherit/index.tsx` | 权限继承恢复 | `-` |
| `RoleSelect` | `projects/app/src/components/RoleSelect.tsx` | 角色选择器 | `PermissionSelectProps` |
| `RoleTags` | `projects/app/src/components/RoleTags.tsx` | 角色标签展示 | `PermissionTagsProp` |
| `GroupTags` | `projects/app/src/components/GroupTags.tsx` | 用户组标签 | `-` |
| `MemberItemCard` | `projects/app/src/components/MemberItemCard.tsx` | 成员条目卡片 | `-` |
| `MemberListCard` | `projects/app/src/components/MemberListCard.tsx` | 成员列表卡片 | `MemberListCardProps` |
| `MemberTag` | `projects/app/src/components/MemberTag.tsx` | 成员标签组件 | `-` |
| `OrgTags` | `projects/app/src/components/OrgTags/index.tsx` | 组织标签展示 | `-` |
| `TeamTagsAsync` | `projects/app/src/components/TeamTagsAsync/index.tsx` | 团队标签异步加载 | `-` |
| `Auth` | `projects/app/src/components/auth/auth.tsx` | 认证组件 | `-` |
| `HeaderAuthConfig` | `projects/app/src/components/HeaderAuthConfig.tsx` | 请求头认证配置 | `HeaderSecretConfigType` |
| `HeaderAuthForm` | `projects/app/src/components/HeaderAuthForm.tsx` | 请求头认证表单 | `-` |
| `CollaboratorContextProvider` | `projects/app/src/components/CollaboratorContextProvider/context.tsx` | 协作者上下文 | `MemberManagerInputPropsType, CollaboratorContextType, ChildrenProps` |

## 配置

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `SettingLLMModel` | `projects/app/src/components/SettingLLMModel/index.tsx` | LLM 模型配置 | `-` |
| `ModelTable` | `projects/app/src/components/ModelTable/index.tsx` | 模型配置表格 | `-` |
| `AutoExecConfig` | `projects/app/src/components/AutoExecConfig.tsx` | 自动执行配置 | `-` |
| `InputGuideConfig` | `projects/app/src/components/InputGuideConfig.tsx` | 输入引导配置 | `-` |
| `QGConfig` | `projects/app/src/components/QGConfig.tsx` | 问题生成配置 | `-` |
| `ScheduledTriggerConfig` | `projects/app/src/components/ScheduledTriggerConfig.tsx` | 定时触发配置 | `-` |
| `WelcomeTextConfig` | `projects/app/src/components/WelcomeTextConfig.tsx` | 欢迎语配置 | `-` |
| `WhisperConfig` | `projects/app/src/components/WhisperConfig.tsx` | 语音识别配置 | `-` |
| `ToolTagFilterBox` | `packages/web/components/core/ToolDetail/TagFilterBox.tsx` | 工具标签筛选 | `-` |
| `ToolDetail` | `packages/web/components/core/ToolDetail/index.ts` | 工具详情模块 | `-` |
| `DatasetSelect` | `projects/app/src/components/DatasetSelect.tsx` | 数据集选择配置 | `-` |
| `ChatProvider` | `projects/app/src/components/ChatProvider/Provider.tsx` | 聊天上下文提供者 | `ChatProviderProps` |

## 工具函数与 Hooks

| 组件 | 文件路径 | 描述 | 导出类型 |
|------|----------|------|----------|
| `MyIcon` | `packages/web/components/common/Icon/index.tsx` | 项目统一图标组件 | `-` |
| `MyIconButton` | `packages/web/components/common/button.tsx` | 图标按钮 | `-` |
| `CloseIcon` | `packages/web/components/common/close.tsx` | 关闭图标 | `-` |
| `DeleteIcon` | `packages/web/components/common/delete.tsx` | 删除图标 | `-` |
| `DragIcon` | `packages/web/components/common/DragIcon.tsx` | 拖拽图标 | `-` |
| `DndDrag` | `packages/web/components/common/DndDrag/index.tsx` | 拖拽排序容器 | `-` |
| `usePythonCompletion` | `packages/web/components/common/Textarea/CodeEditor/usePythonCompletion.ts` | Python 代码补全 hook | `-` |
| `useFileUpload` | `projects/app/src/components/MyFile/useFileUpload.ts` | 文件上传 hook | `FileItem, UploadConfig` |
| `useFileUpload` | `projects/app/src/components/ChatBoxContainer/useFileUpload.tsx` | 聊天文件上传 hook | `-` |
| `useChatBox` | `projects/app/src/components/ChatBoxContainer/useChatBox.tsx` | 聊天框 hook | `-` |
| `useFolderDrag` | `projects/app/src/components/Folder/useFolderDrag.tsx` | 文件夹拖拽 hook | `-` |
| `useCheckCoupon` | `projects/app/src/components/checkCoupon.ts` | 优惠券检查 hook | `-` |
| `hooks` | `projects/app/src/components/Markdown/hooks.ts` | Markdown 处理 hooks | `-` |
| `hooks` | `packages/web/components/core/ToolDetail/hooks.ts` | 工具详情 hooks | `UseToolDetailProps` |
| `configs` | `packages/web/components/common/InputTypeSelector/configs.ts` | 输入类型配置常量 | `InputTypeConfigItem, PluginInputTypeConfigItem` |
| `constants` | `packages/web/components/common/Icon/constants.ts` | 图标名称常量 | `-` |
| `constants` | `packages/web/components/common/Textarea/PromptEditor/constants.ts` | 编辑器常量 | `-` |
| `constants` | `projects/app/src/components/ChatBoxContainer/constants.ts` | 聊天框常量 | `-` |
| `constants` | `projects/app/src/components/PluginRunBox/constants.ts` | 插件运行常量 | `-` |
| `constant` | `projects/app/src/components/InputRender/constant.ts` | 输入渲染常量 | `-` |
| `types` | `packages/web/components/core/ToolDetail/types.ts` | 工具详情类型定义 | `ToolDetailExtendedType, ToolDetailResponseType` |
| `styles` | `packages/web/components/core/ToolDetail/styles.ts` | 工具详情样式 | `-` |
| `utils` | `packages/web/components/common/Markdown/utils.ts` | 表格导出 CSV 工具函数 | `-` |
| `utils` | `projects/app/src/components/Markdown/utils.ts` | Markdown 工具函数 | `-` |
| `utils` | `projects/app/src/components/ChatBoxContainer/utils.ts` | 聊天框工具函数 | `-` |
| `utils` | `projects/app/src/components/InputRender/utils.ts` | 输入渲染工具函数 | `-` |
| `formValidation` | `projects/app/src/components/ChatInput/formValidation.ts` | 表单验证工具 | `-` |
| `MarkdownTransformers` | `packages/web/components/common/Textarea/PromptEditor/plugins/index.ts` | Markdown 转换器插件 | `-` |
| `MaxLengthPlugin` | `packages/web/components/common/Textarea/PromptEditor/plugins/MaxLengthPlugin/index.tsx` | 最大长度限制插件 | `-` |
| `SingleLinePlugin` | `packages/web/components/common/Textarea/PromptEditor/plugins/SingleLinePlugin/index.tsx` | 单行输入插件 | `-` |
