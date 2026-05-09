# 核心组件 API 速查

> 手动维护。覆盖 `projects/app/src/components/` 全部组件，按目录分组。
> 出码前先搜索此文档，确认项目已有实现后直接使用。

---

## 目录结构总览

```
components/
├── Badge/                          # 通知角标
├── CommunityModal/                 # 社区信息弹窗
├── Layout/                         # 应用布局（导航栏 + 认证 + HelperBot）
├── Markdown/                       # Markdown 渲染引擎
├── MyCard/                         # 应用/资源信息卡片
├── MyImage/                        # 图片组件（懒加载）
├── MyInput/                        # 输入框（带图标）
├── MyTabBar/                       # 标签栏
├── PageContainer/                  # 页面容器（加载态）
├── PromptTemplate/                 # 提示词模板选择弹窗
├── ProTip/                         # 专业版升级提示
├── Select/                         # 各类选择器
├── SF/                             # SF 风格组件
├── SideBar/                        # 可折叠侧边栏
├── SideTabs/                       # 垂直选项卡导航
├── Slider/                         # 滑块组件
├── common/                         # 通用 UI 组件
├── core/                           # 核心业务组件
│   ├── ai/                         # AI/LLM 管理
│   ├── app/                        # 应用配置
│   ├── chat/                       # 聊天/对话
│   └── dataset/                    # 数据集
└── support/                        # 支撑系统
    ├── activity/                   # 活动广告
    ├── apikey/                     # API Key 管理
    ├── laf/                        # Laf 云平台
    ├── permission/                 # 权限管理
    ├── user/                       # 用户账户
    └── wallet/                     # 钱包/支付
```

---

## 一级组件（通用 UI）

| 组件路径 | 用途 | 关键 Props |
|----------|------|-----------|
| `Badge/index` | 通知角标，显示计数或红点 | `count`, `isDot`, `max` |
| `CommunityModal/index` | 社区信息弹窗（Markdown 渲染） | `onClose` |
| `MyCard/index` | 应用/资源信息卡片（头像、标签、操作按钮） | `avatar`, `name`, `intro`, `tags`, `hoverAction` |
| `MyImage/index` | 图片组件（懒加载、错误处理、点击放大） | extends `ImageProps` |
| `MyInput/index` | 带图标的输入框 | `leftIcon`, `rightIcon` |
| `MyTabBar/index` | 可滚动标签栏，支持箭头导航和计数 | `tabs[]`, `activeKey`, `onChange` |
| `PageContainer/index` | 页面容器统一样式，含加载状态 | `isLoading`, `insertProps` |
| `PromptTemplate/index` | 弹窗选择预设提示词模板 | `title`, `templates[]`, `onClose`, `onSuccess` |
| `SideBar/index` | 可折叠侧边栏（带动画） | `externalTrigger`, `w` |
| `SideTabs/index` | 垂直选项卡导航（图标+文字） | `list[]`, `value`, `size`, `onChange` |
| `Slider/index` | 自定义滑块，支持刻度标记 | `value`, `max`, `min`, `step`, `markList` |

---

## Layout（应用布局）

| 组件路径 | 用途 |
|----------|------|
| `Layout/index` | 主布局：套娃认证、导航栏、HelperBot 等 |
| `Layout/auth` | 认证包裹器，未登录重定向 |
| `Layout/navbar` | 桌面端垂直导航栏（通知、用户菜单） |
| `Layout/navbarPhone` | 移动端导航栏 |
| `Layout/HelperBot` | 助手机器人入口 |

---

## Markdown 渲染引擎

| 组件路径 | 用途 |
|----------|------|
| `Markdown/index` | Markdown 主渲染器，支持代码块、数学公式、Mermaid、ECharts、音视频 |
| `Markdown/A` | 自定义链接渲染（外部链接处理） |
| `Markdown/chat/Guide` | Mermaid 引导图渲染 |
| `Markdown/chat/QuestionGuide` | 问答引导 |
| `Markdown/codeBlock/CodeLight` | Prism 代码高亮配置 |
| `Markdown/codeBlock/Audio` | 音频播放器 |
| `Markdown/codeBlock/Video` | 视频播放器 |
| `Markdown/codeBlock/Iframe` | 沙箱 iframe 嵌入 |
| `Markdown/img/Image` | 图片渲染（懒加载+灯箱） |
| `Markdown/img/MermaidCodeBlock` | Mermaid 图表渲染 |
| `Markdown/img/EChartsCodeBlock` | ECharts 图表渲染（JSON5 配置） |

核心 Props：`source`（Markdown 源码），`showAnimation`，`forbidZhFormat`，`citeStyle`

---

## Select（选择器）

| 组件路径 | 用途 | 关键 Props |
|----------|------|-----------|
| `AIModelSelector` | AI 模型下拉选择（含提供商头像、测试模式标识） | `list[]`, `value`, `onChange`, `disableTip` |
| `AppSelect` | 应用选择弹窗（支持文件夹层级） | `value`, `onSelect`, `placeholder` |
| `FileSelectorBox` | 文件拖拽上传区（大小/数量限制、校验） | `fileType`, `selectFiles`, `maxCount`, `maxSize` |
| `FileUploadModal/index` | 多文件上传弹窗（进度、去重、校验） | - |
| `I18nLngSelector` | 语言选择下拉框 | - |

---

## SF 风格组件

| 组件路径 | 用途 | 关键 Props |
|----------|------|-----------|
| `SfRadio` | 横向单选按钮组（带描述和禁用提示） | `list[]`, `value`, `onChange` |
| `SfLeftRadio` | 纵向单选按钮组（带额外内容插槽） | `list[]`, `value`, `onChange`, `isDisabled` |

---

## ProTip（专业版升级提示）

| 组件路径 | 用途 | 关键 Props |
|----------|------|-----------|
| `ProTip/ProModal` | 专业版功能升级弹窗（非 Plus 版本展示） | `isOpen`, `onClose` |
| `ProTip/ProText` | 点击触发升级弹窗的包装器（6 小时冷却） | `children`, `signKey` |
| `ProTip/Tag` | 语言适配的 "Pro" 标签图 | - |

---

## core/ai（AI 模型管理）

### 目录结构

```
core/ai/
├── AISettingModal/          # AI 参数配置弹窗
├── ModelTable/              # 模型管理表格（核心）
│   ├── index                # 模型管理页面入口（含 Tabs、筛选、权限批量操作）
│   ├── types                # 类型定义
│   ├── ModelListTable       # 模型列表表格（可排序、含头像/定价/协作）
│   ├── ModelFilterBar       # 模型筛选栏（提供商/模型类型/搜索）
│   ├── BaseModelTrainModal  # 模型训练发起弹窗
│   ├── DefaultModelModal    # 默认模型设置弹窗
│   ├── TrainDetailDrawer    # 训练详情抽屉
│   ├── TrainExceptionModal  # 训练异常弹窗
│   ├── TrainStatusFilter    # 训练状态筛选器
│   ├── BatchPermissionActionBar  # 批量权限操作栏
│   ├── helpers/modelList    # 模型列表工具函数
│   ├── helpers/trainStatus  # 训练状态常量
│   ├── hooks/useModelTableState  # 表格状态 Hook
│   └── hooks/useTrainTask   # 训练任务 Hook
├── PriceTiersLabel          # 价格阶梯标签（含 tooltip 表格）
├── SettingLLMModel/         # LLM 模型选择和校验
├── TestModeBetaTag          # 测试模式 Beta 标签
└── requestId/               # LLM 请求记录查看器
```

### 关键组件速查

| 组件 | 用途 |
|------|------|
| `AISettingModal` | 弹窗配置 AI 聊天参数（模型、温度、top_p 等） |
| `SettingLLMModel` | LLM 模型选择+校验，无效模型自动回退默认值 |
| `ModelTable/index` | 完整的模型管理页面：选项卡、筛选、批量权限、训练管理 |
| `PriceTiersLabel` | 显示最小/最大价格区间，悬浮展示定价表 |
| `requestId/index` | 弹窗查看 LLM 请求/响应的 JSON 记录 |

---

## core/app（应用配置）

### 目录结构

```
core/app/
├── AccordionSection         # 可折叠手风琴区块（可嵌套）
├── AutoExecConfig           # 自动执行开关+提示词配置
├── DatasetParamsModal       # 数据集搜索参数配置弹窗
├── DatasetSelect            # 数据集浏览+多选组件（支持文件夹）
├── DatasetSelectModal       # DatasetSelect 的弹窗包装器
├── EntryPointEdit           # 应用入口点管理（图标+元数据）
├── ExportSkillModal         # 应用导出为技能弹窗
├── FileSelect               # 文件上传/选择配置弹窗
├── FileSelector/            # 文件选择器
├── InputGuideConfig         # 输入引导示例 CRUD（含分页）
├── QGConfig                 # 问答生成配置
├── ScheduledTriggerConfig   # Cron 定时触发配置
├── sfDatasetSelectModal     # SF 风格的数据集选择弹窗
├── Tip                      # 多功能提示组件（含图标/标题/描述/图片）
├── TTSSelect                # TTS 语音模型选择+试听
├── VariableEdit             # 应用变量表格（拖拽排序）
├── VariableEditModal/       # 变量编辑弹窗
├── WelcomeTextConfig        # 欢迎语配置
├── WhisperConfig            # 语音转文字配置
├── assistant/QGConfig       # 助手问答生成配置
├── formRender/              # 动态表单渲染器
│   ├── index                # 支持 12+ 输入类型的动态表单
│   ├── type                 # 类型定义
│   ├── LabelAndForm         # Label + 表单字段包装器（React Hook Form）
│   ├── TimeInput            # 日期时间选择器
│   └── utils                # 属性工具函数
├── tool/CostTooltip         # 费用提示标签
└── utils/formValidation     # 表单校验工具函数
```

### 关键组件速查

| 组件 | 用途 | 关键 Props |
|------|------|-----------|
| `AccordionSection` | 可折叠区块容器 | `title`, `children`, `nested`, `collapsible` |
| `DatasetSelect` | 数据集多选（文件夹浏览） | `paths`, `datasets`, `selectedDatasets` |
| `formRender/index` | **动态表单**支持 text/select/json/model/file/date 等 12+ 类型 | `InputRenderProps` |
| `formRender/LabelAndForm` | Label + 表单字段 + Controller + 错误展示 | - |
| `VariableEdit` | 应用变量表格编辑（拖拽排序+弹窗编辑） | - |
| `Tip` | 多用途提示组件（根据功能类型映射图标/文案） | - |

---

## core/chat（聊天/对话）

### 目录结构

```
core/chat/
├── ChatContainer/                    # 聊天容器
│   ├── ChatBox/                      # **核心聊天组件**
│   │   ├── index                     # ChatBox 主组件
│   │   ├── type                      # 类型定义
│   │   ├── constants                 # 常量
│   │   ├── utils                     # 工具函数
│   │   ├── Provider                  # ChatBox 上下文（音频/TTS/Whisper/文件上传）
│   │   ├── Input/
│   │   │   ├── ChatInput             # 用户输入框（文件上传+语音+引导）
│   │   │   ├── InputGuideBox         # 输入引导建议
│   │   │   └── VoiceInput            # 语音输入组件
│   │   ├── components/
│   │   │   ├── ChatAvatar            # 聊天头像
│   │   │   ├── ChatController        # 消息操作（复制/重试/删除/标记/反馈）
│   │   │   ├── ChatItem              # 单条消息渲染
│   │   │   ├── ChunkCardList          # 引用块列表
│   │   │   ├── EntryPointBar          # 入口点提示条
│   │   │   ├── FeedbackModal         # 反馈弹窗
│   │   │   ├── FilesBox              # 文件展示网格
│   │   │   ├── FilesCascader         # 文件级联选择
│   │   │   ├── QuoteList             # 引用列表
│   │   │   ├── ResponseTags          # 响应标签
│   │   │   ├── SfChatController      # SF 风格消息操作（增强版）
│   │   │   ├── SfChatItem            # SF 风格消息渲染
│   │   │   ├── SfResponseTags        # SF 风格响应标签
│   │   │   ├── TimeBox              # 时间标记
│   │   │   ├── VariableInputForm     # 变量输入表单
│   │   │   ├── WelcomeBox            # 欢迎消息
│   │   │   ├── AppChatEmptyBox       # 空聊天状态
│   │   │   ├── EvaluationDatasetSelector  # 评估数据集选择器
│   │   │   ├── SelectMarkCollection  # 标记集合选择
│   │   │   └── assistant/
│   │   │       ├── ChatHistory       # 对话历史
│   │   │       ├── ChatItem          # 助手消息
│   │   │       └── ChatItemController # 助手消息操作
│   │   │   └── home/
│   │   │       ├── ChatHomeVariablesForm  # 首页变量表单
│   │   │       ├── QuickApps         # 快捷应用
│   │   │       └── WelcomeHomeBox    # 首页欢迎区域
│   │   └── hooks/
│   │       ├── useChatBox            # ChatBox 核心状态 Hook
│   │       └── useFileUpload         # 文件上传 Hook
│   ├── PluginRunBox/                 # 插件/工作流执行展示
│   │   ├── index                     # 插件运行容器（输入/输出/详情 Tab）
│   │   ├── context                   # 运行状态上下文
│   │   ├── type                      # 类型定义
│   │   ├── constants                 # 常量
│   │   └── components/
│   │       ├── RenderInput           # 插件输入渲染
│   │       ├── RenderOutput          # 插件输出渲染
│   │       └── RenderResponseDetail  # 响应详情
│   ├── components/
│   │   └── VariablePopover           # 变量悬浮提示
│   └── context/
│       └── workflowRuntimeContext     # 工作流运行时上下文
│   ├── DeletedItemsCollapse          # 已删除消息折叠面板
│   └── type                          # 容器类型定义
├── components/                       # 聊天通用组件
│   ├── AIResponseBox                 # AI 回复展示（含工具调用信息）
│   ├── AssistantDetailModal          # 助手详情弹窗
│   ├── ChunkInfoCard                 # 知识库引用信息卡
│   ├── FaqContentCard               # FAQ 内容卡片
│   ├── Interactive/
│   │   └── InteractiveComponents     # 交互式工作流组件（用户输入/选择/支付暂停）
│   ├── StandaloneResponseModal       # 独立响应查看弹窗
│   └── WholeResponseModal            # 完整响应弹窗（含引用/指标/数据源）
├── Divider/                          # 聊天分割线（带图标和文字）
└── HelperBot/                        # 应用内助手机器人
    ├── index                         # 助手聊天界面（含滚动分页、流式输出）
    ├── context                       # 助手上下文
    ├── Chatinput                     # 助手输入框
    ├── type                          # 类型定义
    ├── api                           # API 调用
    └── components/
        ├── AIItem                    # AI 消息展示
        └── HumanItem                 # 用户消息展示
```

### 关键组件速查

| 组件 | 用途 |
|------|------|
| `ChatBox/index` | 聊天核心组件：编排输入框 + 消息历史 + 反馈处理 |
| `ChatBox/Provider` | ChatBox 全局状态上下文（音频/TTS/Whisper/文件上传） |
| `ChatBox/Input/ChatInput` | 用户输入框（含文件上传、语音、输入引导） |
| `ChatBox/Input/VoiceInput` | 语音录制和转写（支持 `useImperativeHandle`） |
| `ChatBox/components/ChatItem` | 单条消息渲染（角色样式/Markdown/响应标签/复制） |
| `ChatBox/components/ChatController` | 消息操作按钮（复制/重试/删除/标记/反馈） |
| `ChatBox/components/SfChatController` | SF 风格的增强消息操作（额外有全响应查看/助手详情） |
| `ChatBox/components/WelcomeBox` | 初始欢迎消息渲染 |
| `PluginRunBox/index` | 插件执行结果展示（Tab：输入/输出/详情） |
| `PluginRunBox/context` | 插件运行状态管理 |
| `components/AIResponseBox` | AI 回复带工具/技能/步骤信息 |
| `components/WholeResponseModal` | 完整响应弹窗（引用/指标/数据源） |
| `components/Interactive/InteractiveComponents` | 交互式工作流组件（用户输入/选择/支付暂停） |
| `Divider/index` | 聊天分割线 `ChatBoxDivider`（图标+文字） |
| `HelperBot/index` | 应用内助手机器人聊天界面 |

---

## core/dataset（数据集）

| 组件 | 用途 | 路径 |
|------|------|------|
| `DatasetTypeTag` | 数据集类型标签（dataset/knowledge-base/doc） | `DatasetTypeTag` |
| `QuoteItem` | 搜索结果项展示（Markdown 内容+相关度分数+原始来源） | `QuoteItem` |
| `RawSourceBox` | 可折叠的原始来源元数据展示 | `RawSourceBox` |
| `SearchParamsTip` | 搜索参数说明信息表 | `SearchParamsTip` |
| `SelectModal` | 数据集选择 Modal 容器（含文件夹面包屑导航） | `SelectModal` |

---

## support/permission（权限管理）

| 组件 | 用途 | 路径 |
|------|------|------|
| `ChangeOwnerModal/index` | 资源所有者变更弹窗（含团队成员搜索） | `ChangeOwnerModal` |
| `ConfigPerModal/index` | 完整的权限配置弹窗（协作者/继承/所有者变更） | `ConfigPerModal` |
| `DefaultPerList/index` | 默认权限列表展示 | `DefaultPerList` |
| `Group/GroupTags` | 用户组标签展示 | `Group/GroupTags` |
| `IconText/index` | 带图标的权限文本 | `IconText` |
| `MemberManager/MemberListCard` | 团队成员列表卡片 | `MemberManager/MemberListCard` |
| `MemberManager/MemberItemCard` | 单个成员信息卡片 | `MemberManager/MemberItemCard` |
| `MemberManager/MemberModal` | 成员添加/管理弹窗（含组织/组选择） | `MemberManager/MemberModal` |
| `MemberManager/RoleSelect` | 角色选择下拉 | `MemberManager/RoleSelect` |
| `MemberManager/RoleTags` | 角色标签展示 | `MemberManager/RoleTags` |
| `PermissionTags/index` | 权限徽章展示 | `PermissionTags` |
| `Radio/index` | 权限级别单选（private/read-only/read-write 等） | `Radio` |
| `ResumeInheritText/index` | 权限继承状态提示文字 | `ResumeInheritText` |

---

## support/user（用户账户）

| 组件 | 用途 | 路径 |
|------|------|------|
| `inform/SystemMsgModal` | 系统通知消息弹窗（Markdown） | `user/inform/SystemMsgModal` |
| `inform/ImportantInform` | 重要通知展示（可标记已读） | `user/inform/ImportantInform` |
| `inform/UpdateContactModal` | 联系信息更新弹窗 | `user/inform/UpdateContactModal` |
| `safe/ResetExpiredPswModal` | 过期密码重置弹窗 | `user/safe/ResetExpiredPswModal` |
| `safe/SendCodeAuthModal` | 验证码认证弹窗（2FA） | `user/safe/SendCodeAuthModal` |
| `team/Info/MemberTag` | 团队成员头像+名称标签 | `user/team/Info/MemberTag` |
| `team/OrgTags/index` | 组织归属标签（含 tooltip） | `user/team/OrgTags` |
| `team/TeamTagModal/index` | 团队标签管理弹窗 | `user/team/TeamTagModal` |

---

## support/wallet（钱包/支付）

| 组件 | 用途 | 路径 |
|------|------|------|
| `NotSufficientModal/index` | 余额不足提醒弹窗（含升级套餐入口） | `wallet/NotSufficientModal` |
| `QRCodePayModal` | 二维码支付弹窗 | `wallet/QRCodePayModal` |
| `StandardPlanContentList` | 标准套餐定价和功能列表 | `wallet/StandardPlanContentList` |

---

## 其他 support 组件

| 组件 | 用途 | 路径 |
|------|------|------|
| `ActivityAdModal` | 活动广告弹窗 | `support/activity/ActivityAdModal` |
| `Table` | API Key 管理表格（增删改查） | `support/apikey/Table` |
| `LafAccountModal` | Laf 云平台账号配置弹窗 | `support/laf/LafAccountModal` |

---

## common（通用组件）

| 组件 | 用途 |
|------|------|
| `ComplianceTip/index` | 合规警告提示（聊天/数据集功能） |
| `HiddenInput/index` | 密码输入框（可切换显隐） |
| `Modal/EditResourceModal` | 资源元数据编辑弹窗（名称/头像/描述） |
| `Modal/UseGuideModal` | 使用引导弹窗（Markdown 内容） |
| `MyRadio/index` | 自定义单选按钮（图标/标题/描述/禁用） |
| `NextHead/index` | Next.js Head 包装器（标题/图标/元数据） |
| `PromptEditor/OptimizerPopover` | AI 提示词优化弹窗（模型选择+文本编辑） |
| `Textarea/MyTextarea/index` | 可展开文本域（支持字符上限+模态展开） |
| `Textarea/TagTextarea` | 标签输入组件（逗号分隔，标签芯片展示） |
| `folder/MoveModal` | 文件夹移动弹窗 |
| `folder/Path` | 面包屑路径导航 |
| `folder/SelectOneResource` | 单选资源（文件夹浏览） |
| `folder/SlideCard` | 资源详情滑卡（文件夹管理+权限） |
| `folder/useFolderDrag` | 文件夹拖拽 Hook |
| `secret/HeaderAuthConfig` | HTTP Header 认证配置（Bearer/Basic/Custom） |

---

## MyModal — 弹窗

```tsx
import MyModal from '@fastgpt/web/components/common/MyModal';
import { ModalBody, ModalFooter, Button } from '@chakra-ui/react';

<MyModal
  isOpen={isOpen}
  onClose={onClose}
  title="弹窗标题"
  iconSrc="/imgs/modal/xxx.svg"   // 可选，标题旁图标
  isCentered                       // 垂直居中
  maxW={['90vw', '600px']}        // 可覆盖
  isLoading={loading}              // 展示加载蒙层
>
  <ModalBody>...</ModalBody>
  <ModalFooter gap={2}>
    <Button variant="whiteBase" onClick={onClose}>取消</Button>
    <Button onClick={onConfirm}>确认</Button>
  </ModalFooter>
</MyModal>
```

**Props**: `isOpen` `onClose` `title` `iconSrc` `iconColor` `isCentered` `isLoading` `size('md'|'lg')` `showCloseButton` `closeOnOverlayClick` `closeOnEsc`

---

## MySelect — 下拉选择

```tsx
import MySelect from '@fastgpt/web/components/common/MySelect';

<MySelect
  value={selected}
  onChange={(val) => setSelected(val)}
  list={[
    { label: '选项A', value: 'a' },
    { label: '选项B', value: 'b', icon: 'edit' }
  ]}
  placeholder="请选择"
  isLoading={false}
/>
```

**`list` 每项**: `{ label, value, icon?, avatar?, description?, isDisabled? }`

---

## MyMenu — 操作菜单

```tsx
import MyMenu from '@fastgpt/web/components/common/MyMenu';

<MyMenu
  Button={<IconButton aria-label="" icon={<MyIcon name="more" />} />}
  trigger="click"        // 'hover' | 'click'
  placement="bottom-end"
  menuList={[
    {
      children: [
        { label: '编辑', icon: 'edit', onClick: handleEdit },
        { label: '删除', icon: 'delete', type: 'danger', onClick: handleDelete }
      ]
    }
  ]}
/>
```

**菜单项 `type`**: `'primary' | 'danger' | 'gray' | 'grayBg'`

---

## MyBox — 带加载态容器

```tsx
import MyBox from '@fastgpt/web/components/common/MyBox';

// 继承全部 BoxProps，额外支持 isLoading / text / size
<MyBox isLoading={loading} text="加载中..." flex="1" p={4}>
  {children}
</MyBox>
```

---

## EmptyTip — 空状态

```tsx
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';

<EmptyTip text="暂无数据" iconSize="48px" py="10vh" />
```

---

## MyIcon — 图标

```tsx
import MyIcon from '@fastgpt/web/components/common/Icon';

<MyIcon name="edit" w="16px" h="16px" color="primary.500" />
```

图标名见 `packages/web/components/common/Icon/constants.ts`

---

## MyTooltip — 气泡提示

```tsx
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

<MyTooltip label="提示文字" placement="top">
  <Button>hover me</Button>
</MyTooltip>
```

---

## SearchInput — 搜索框

```tsx
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';

<SearchInput
  value={keyword}
  onChange={(e) => setKeyword(e.target.value)}
  placeholder="搜索..."
  w="200px"
/>
```

---

## PromptEditor — 提示词编辑器（支持变量插入）

```tsx
import PromptEditor from '@fastgpt/web/components/common/Textarea/PromptEditor';

<PromptEditor
  value={prompt}
  onChange={setPrompt}
  variables={[{ key: 'name', label: '用户名' }]}
  placeholder="输入提示词，用 {{ }} 插入变量"
/>
```

---

## MyMenu + Confirm — 带确认的危险操作

```tsx
// 推荐用 PopoverConfirm 替代 window.confirm
import PopoverConfirm from '@fastgpt/web/components/common/MyModal/PopoverConfirm';

<PopoverConfirm
  content="确定删除？此操作不可恢复"
  type="delete"
  onConfirm={handleDelete}
>
  <Button colorScheme="red">删除</Button>
</PopoverConfirm>
```

---

## 代码规范

### ✅ 正确

```tsx
import MyModal from '@fastgpt/web/components/common/MyModal';

const MyFeatureModal = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
  <MyModal isOpen={isOpen} onClose={onClose} title="功能标题" isCentered>
    <ModalBody>内容</ModalBody>
  </MyModal>
);
```

### ❌ 禁止

```tsx
// 禁止绕过封装组件，直接使用 Chakra 原始 Modal
import { Modal, ModalOverlay, ModalContent, ModalHeader } from '@chakra-ui/react';

// 禁止重新实现 Select、Menu 等已有组件
const MySelect = () => <select>...</select>;
```

---

## 使用规则

1. **优先使用已有组件**：实现 UI 前先查此文档，确认是否有现成组件
2. **common/ 是通用组件**：多处复用；`core/` 是业务组件，单域使用；`support/` 是支撑系统
3. **SF 前缀 = SF 设计风格**：`SfRadio`, `SfChatController`, `sfDatasetSelectModal` 等
4. **formRender 处理动态表单**：需要渲染不同类型输入时，用 `formRender/index` 而非手动写 switch-case
5. **chat/ 体系复杂**：ChatBox 需要 Provider 包裹，PluginRunBox 需要 PluginRunContextProvider
6. **Markdown 多格式支持**：代码块（Prism）、Mermaid、ECharts、音频、视频、iframe 均有独立渲染器
