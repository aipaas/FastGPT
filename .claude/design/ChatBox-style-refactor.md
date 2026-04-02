# ChatBox 样式渐进式重构设计文档

> 路径：`projects/app/src/components/core/chat/ChatContainer/ChatBox/`
> 创建时间：2026-04-02
> 状态：待确认

---

## 需求概述

对对话区域进行样式重构，分三个改动点：

1. **去掉头像** — 对话区域不再显示用户/AI 头像
2. **AI 回答去掉背景色和边框** — AI 消息卡片呈裸文本样式
3. **操作按钮移至卡片底部** — 调整按钮位置和内容，悬浮按钮区域时显示时间
4. **消息渲染区域最大宽度** — 限制为 720px，居中显示

---

## 当前实现分析

### 涉及文件

| 文件 | 当前作用 |
|------|----------|
| `components/ChatItem.tsx` | 消息项主体，包含头像、控制器、消息卡片的整体布局 |
| `components/ChatController.tsx` | 操作按钮组（复制、重试、删除、赞/踩等） |
| `components/ChatAvatar.tsx` | 头像组件（28~34px，带边框阴影） |
| `constants.ts` | `MessageCardStyle` — 卡片通用样式 |

### 当前布局结构（ChatItem）

```
<Box data-chat-id>
  <!-- 1. 控制区（头像 + 操作按钮横排） -->
  <Flex justifyContent={left|right}>
    <Flex order>
      时间标签（hover 显示）
      <ChatController />   ← 操作按钮在这里
    </Flex>
    <ChatAvatar />         ← 头像在这里
    工作流状态标签
  </Flex>

  <!-- 2. 消息卡片（每段独立一个 Card） -->
  <Box mt={2} className="chat-box-card">
    <Card bg={styleMap.bg}>   ← Human: primary.100 / AI: myGray.50
      内容（HumanContentCard / AIContentCard）
      ResponseTags
      错误信息
    </Card>
  </Box>
</Box>
```

### 当前样式关键值

**Human 消息**
```
bg: 'primary.100'
borderRadius: '8px 0 8px 8px'
justifyContent: 'flex-end'（右对齐）
```

**AI 消息**
```
bg: 'myGray.50'
borderRadius: '0 8px 8px 8px'
justifyContent: 'flex-start'（左对齐）
```

**MessageCardStyle（constants.ts）**
```typescript
{
  px: 4,
  py: 3,
  borderRadius: '0 8px 8px 8px',
  boxShadow: 'none',
  display: 'inline-block',
  maxW: ['calc(100% - 25px)', 'calc(100% - 40px)'],
  color: 'myGray.900'
}
```

---

## 改动方案

### 改动一：去掉头像

**文件**：`components/ChatItem.tsx`

**当前**：`ChatAvatar` 组件始终渲染（Human 和 AI 消息均显示）。

**修改**：注释或删除 `<ChatAvatar>` 的渲染，同时调整 `maxW` 补偿原头像占用的宽度。

**影响范围**：
- `ChatAvatar.tsx` 文件本身可保留（其他场景可能引用），仅在 ChatItem 中移除调用
- `MessageCardStyle.maxW` 中的 `calc(100% - 25px)` / `calc(100% - 40px)` 可改为 `100%`

---

### 改动二：AI 回答去掉背景色和边框

**文件**：`components/ChatItem.tsx`（`styleMap` 部分）

**当前**（AI 分支）：
```typescript
{
  bg: 'myGray.50',
  borderRadius: '0 8px 8px 8px',
  ...
}
```

**修改后**（AI 分支）：
```typescript
{
  bg: 'transparent',    // 去掉背景色
  borderRadius: '0',    // 去掉圆角（无背景后圆角无意义）
  ...
}
```

同时，`Card` 组件自带的 `border` 和 `boxShadow` 需对 AI 消息单独覆盖：
```typescript
// AI 消息额外传入
border: 'none'
boxShadow: 'none'
```

> Human 消息（`primary.100` 背景）保持不变。

---

### 改动三：操作按钮移至卡片底部

#### 3.1 新布局结构

```
<Box data-chat-id>
  <!-- 消息卡片（移除独立的控制区行） -->
  <Box mt={2} className="chat-box-card">
    <Card>
      内容（HumanContentCard / AIContentCard）
      ResponseTags（AI 消息）
      错误信息

      <!-- 新增：卡片底部操作栏 -->
      <Box className="card-actions">
        操作按钮 + 时间（悬浮显示）
      </Box>
    </Card>
  </Box>
</Box>
```

#### 3.2 按钮区域 DSL 规范（来源：设计稿 layer_id=61:30741）

##### 按钮容器（外层 Flex 行）

```
节点：61:30753 Frame 20643
width: auto（根据内容自适应）
height: 24px
flexDirection: row
alignItems: center
gap: 8px          ← 按钮组与时间标签之间的间距
```

##### 按钮组容器

```
节点：61:30754 Frame 20644
height: 24px
fill: #FFFFFF
flexDirection: row
alignItems: center
gap: 4px          ← 按钮之间的间距
```

##### 单个按钮规格（Size=xs, Icon-only）

```
width: 24px
height: 24px
borderRadius: 4px
fill: #FFFFFF                  ← 默认白色背景
stroke: #E8EBF0（dashed, outside）← 边框色 Blue Gray/L40
icon size: 12×12px             ← 图标居中，四边 padding=6px
icon color: #637A99            ← Graphite Black/L70
```

##### 时间标签规格

```
font: PingFangSC-Regular 12px
lineHeight: 17px
color: #AAAAAA                 ← Gray/D20
```

---

#### 3.3 各消息类型的按钮定义

**AI 消息底部按钮**（从左到右）：

| 顺序 | 按钮 | 图标 | 条件 | 说明 |
|------|------|------|------|------|
| 1 | 复制 | `fastgpt/icon/line/copy` | 始终显示 | 复制纯文本内容 |
| 2 | 重新生成 | `icon/line/refresh` | `onRetry` 存在 且 非对话中 | 重新生成 AI 回复（从用户消息底部移至此处） |
| 3 | 查看详情 | ResponseTags 入口图标 | 有引用或响应数据时 | 点击打开 ResponseTags 弹框 |
| 4 | 赞 | `icon/line/thumbs-up` | `onAddUserLike` 存在 | 正向反馈 |
| 5 | 踩 | `icon/line/thumbs-down` | `onAddUserDislike` 存在 | 负向反馈，触发 FeedbackModal |

> 语音播放（TTS）、标记（Mark）、删除按钮暂不在此次重构范围内，保持现有逻辑。

**用户消息底部按钮**（从左到右）：

| 顺序 | 按钮 | 图标 | 条件 | 说明 |
|------|------|------|------|------|
| 1 | 复制 | `fastgpt/icon/line/copy` | 始终显示 | 复制文本内容 |

> 重新生成按钮已移至 AI 消息底部，用户消息底部仅保留复制。

#### 3.4 时间显示逻辑

**当前**：时间标签 `.time-label` 在控制区行内，`display: none`，父级 hover 时 `display: block`。

**新方案**：
- 时间悬浮显示改为绑定在**卡片底部操作栏**（`.card-actions`）的 hover 事件
- 鼠标悬浮到按钮区域时，时间文本出现在按钮组旁边（Human 消息靠左，AI 消息靠右）
- 格式保持不变：使用 `formatTimeToChatItemTime` 格式化

```
鼠标 hover 按钮区 → 显示时间
鼠标离开 → 隐藏时间
```

#### 3.5 操作栏样式规范（基于设计稿 DSL）

```typescript
// 卡片底部操作栏容器
{
  display: 'flex',
  flexDirection: 'row',
  alignItems: 'center',
  mt: 2,
  gap: '8px',           // 按钮组与时间标签之间的间距（DSL: gap=8px）
  // Human 消息：右对齐；AI 消息：左对齐
  justifyContent: type === ChatRoleEnum.Human ? 'flex-end' : 'flex-start',
}

// 按钮组容器
{
  display: 'flex',
  flexDirection: 'row',
  alignItems: 'center',
  gap: '4px',           // 按钮之间的间距（DSL: gap=4px）
}

// 单个操作按钮（Size=xs Icon-only）
{
  w: '24px',            // DSL: 24×24px
  h: '24px',
  borderRadius: '4px',  // DSL: borderRadius=4px
  bg: 'white',
  border: '1px dashed',
  borderColor: '#E8EBF0',  // token: Blue Gray/L40
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  _hover: { borderColor: 'primary.300', color: 'primary.600' }
}

// 按钮内图标
{
  w: '12px',            // DSL: 12×12px，padding=6px
  h: '12px',
  color: '#637A99',     // token: Graphite Black/L70
}

// 时间文本（hover 显示）
{
  fontSize: '12px',     // DSL: PingFangSC-Regular 12px
  lineHeight: '17px',
  color: '#AAAAAA',     // token: Gray/D20
  display: 'none',      // 默认隐藏
  // 父级 hover 时 display: block
}
```

---

## 文件修改清单

### `components/ChatItem.tsx`

1. **移除** `<ChatAvatar>` 渲染
2. **修改** AI 分支 `styleMap.bg` 为 `'transparent'`，`borderRadius` 为 `'0'`
3. **修改** AI 消息 `<Card>` 额外传入 `border="none"` `boxShadow="none"`
4. **移除** 原有的控制区行（`<Flex>` 包含 `ChatController` + `ChatAvatar` 的那一行）
5. **移除** `.time-label` 的现有实现
6. **在每个 Card 内部底部**新增 `CardActionsBar` 区块（见下方）
7. **保留** 工作流状态标签（`.statusBoxData`），可移至卡片顶部或保留原位

### `components/ChatController.tsx`

1. **拆分**现有按钮组，仅保留日志模式（Log）下赞/踩状态展示、反馈已读等**非常规聊天**逻辑
2. **新增** `CardActionsBar` 子组件（或在 ChatItem 内内联实现），包含：
   - AI 消息：复制、查看详情、赞、踩
   - Human 消息：复制、重新生成
   - 时间（hover 显示）

### `constants.ts`

1. **修改** `MessageCardStyle.maxW`：移除头像宽度补偿，改为 `100%`
2. 可视情况为 AI 消息新增 `AIMessageCardStyle` 常量（透明背景、无边框）

---

### 改动四：消息渲染区域最大宽度

**文件**：`index.tsx`（ChatBox 主容器的消息列表区域）

**修改**：为消息列表容器（滚动区域内层）新增宽度约束：

```typescript
{
  maxW: '720px',
  mx: 'auto',   // 水平居中
  w: '100%'
}
```

**影响范围**：仅限消息内容区域（不含顶部工具栏、输入框等），适配窄屏时自动收缩为 `100%`。

---

## 不修改范围

以下功能本次**不涉及**改动，保持现有逻辑：

- 日志模式（`chatType === 'log'`）下的赞/踩状态展示
- 反馈已读 / 反馈内容展开（`onToggleFeedbackReadStatus`、`onToggleFeedbackContent`）
- 管理员标记（`onMark`）
- 语音播放（TTS，`showVoiceIcon`）
- 删除按钮（`onDelete`）
- 工作流运行状态标签（`statusBoxData`）
- `FeedbackModal`、`SelectMarkCollection` 等弹框
- 助手模式（`assistant/` 目录下的组件）

---

## 视觉效果对比（示意）

### 当前布局

```
[Avatar] [操作按钮 复制|重试|删除|赞|踩]       ← Human 行（右对齐）
                          [消息气泡 primary.100]

[Avatar] [操作按钮 复制|语音|标记|赞|踩]       ← AI 行（左对齐）
[消息卡片 bg:myGray.50 rounded]
[ResponseTags]
```

### 重构后布局

```
┌─────────────── max-width: 720px (居中) ───────────────┐
│                                                        │
│                       [消息气泡 bg:primary.100]  ← Human
│                               [复制]  时间↗           │
│                                                        │
│  [AI 消息内容（无背景/无边框）]             ← AI       │
│  [ResponseTags]                                        │
│  [复制][重新生成][查看详情][赞][踩]  时间↗            │
│                                                        │
└────────────────────────────────────────────────────────┘
```

> `时间↗` 表示鼠标悬浮按钮区域后浮现。
> 按钮尺寸均为 24×24px，按钮间距 4px，按钮组与时间间距 8px。

---

## 风险与注意事项

| 风险点 | 说明 | 处理建议 |
|--------|------|----------|
| AI 消息无背景后文字与页面背景对比度 | 如页面背景非白色，内容可能难以辨认 | 确认页面背景色，必要时保留轻微背景 |
| `ResponseTags` 位置 | 原在 Card 内部最后，新布局需确认与按钮栏的层级 | ResponseTags 继续放在内容之后，按钮栏在其下方 |
| 日志模式特殊显示 | `chatType === 'log'` 时赞/踩为不可点击状态，应保持 | 按钮栏需根据 `isLogMode` 做条件渲染 |
| 移动端适配 | 当前部分按钮移动端隐藏，新方案需确认移动端展示策略 | 建议移动端按钮栏默认显示（不依赖 hover） |
| `ChatController` 重构影响助手模式 | `assistant/ChatItemController.tsx` 独立实现，不受影响 | 无需改动 |
