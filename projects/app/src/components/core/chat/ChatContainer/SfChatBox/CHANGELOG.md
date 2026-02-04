# SfChatBox 组件改动日志

## 概述
本文档记录 SfChatBox 组件相对于原始 ChatBox 组件的所有改动点，便于后续维护和追溯。

---

## 改动记录

### 2025-01-XX - 初始版本

#### 1. 移除头像显示
**改动文件：**
- `components/SfChatItem.tsx`

**改动内容：**
- 移除了 `<ChatAvatar>` 组件的引用和渲染
- 删除了头像相关的布局代码
- 简化了对话项的头部结构

**原因：**
根据 UI 设计要求，去掉 AI 和提问者的头像显示，使界面更加简洁。

---

#### 2. 调整操作图标位置
**改动文件：**
- `components/SfChatItem.tsx`

**改动内容：**
- 将操作图标（复制、重新生成、删除等）从对话上方移到对话下方
- 操作图标和时间标签统一放在对话内容卡片的下方
- 使用 Flex 布局确保图标和时间在同一行显示

**改动前：**
```tsx
{/* control icon */}
<Flex w={'100%'} alignItems={'center'} gap={2} justifyContent={styleMap.justifyContent}>
  <ChatController {...props} isLastChild={isLastChild} />
  <ChatAvatar src={avatar} type={type} />
</Flex>
{/* content */}
<Card>...</Card>
```

**改动后：**
```tsx
{/* content */}
<Card>...</Card>

{/* 操作图标和时间显示区域 - 统一放在对话下方 */}
<Flex w={'100%'} alignItems={'center'} gap={2} mt={2}>
  {/* 时间标签 */}
  {/* 操作图标 */}
</Flex>
```

**原因：**
优化用户体验，使操作按钮更易于访问，同时保持界面的整洁性。

---

#### 3. 调整时间显示位置
**改动文件：**
- `components/SfChatItem.tsx`

**改动内容：**
- **用户对话**：时间显示在操作图标的**前面**（左侧）
- **AI 回答**：时间显示在操作图标的**后面**（右侧）
- 保留了 hover 显示时间的功能（通过 `.time-label` 类控制）
- 移除了历史时间显示，只保留记录时间

**改动前：**
```tsx
<Box order={type === ChatRoleEnum.AI ? 2 : 0} className={'time-label'}>
  {time}
</Box>
<ChatController {...props} />
```

**改动后：**
```tsx
{/* 用户对话：时间在操作图标前面 */}
{type === ChatRoleEnum.Human && chat.time && (
  <Box className={'time-label'}>{time}</Box>
)}

{/* 操作图标 */}
<SfChatController {...props} />

{/* AI回答：时间在操作图标后面 */}
{type === ChatRoleEnum.AI && chat.time && (
  <Box className={'time-label'}>{time}</Box>
)}
```

**原因：**
根据不同角色调整时间显示位置，提升信息层次感和可读性。

---

#### 4. 移除语音播报功能
**改动文件：**
- `components/SfChatController.tsx`

**改动内容：**
- 移除了所有语音相关的代码和依赖
- 删除了 `showVoiceIcon`、`hasAudio`、`audioPlaying`、`audioLoading` 等状态
- 移除了语音播放、停止、加载中的图标显示逻辑
- 删除了 `MyImage`、`useTheme`、`setChatRecords`、`setAudioPlayingChatId`、`playAudioByText`、`cancelAudio`、`audioPlayingChatId` 等不再需要的导入和变量

**改动前：**
```tsx
{showVoiceIcon && hasAudio && (() => {
  // 语音播放相关逻辑
})()}
```

**改动后：**
```tsx
// 完全移除语音播报相关代码
```

**原因：**
根据产品需求，简化功能，移除语音播报特性。

---

#### 5. 调整重新生成和删除按钮显示逻辑
**改动文件：**
- `components/SfChatController.tsx`

**改动内容：**
- **重新生成按钮**：只在 AI 回答 (`chat.obj === ChatRoleEnum.AI`) 时显示
- **删除按钮**：只在用户回答 (`chat.obj === ChatRoleEnum.Human`) 时显示

**改动前：**
```tsx
{!!onDelete && !isChatting && chatType !== 'log' && (
  <>
    {onRetry && (
      <MyTooltip label={t('common:core.chat.retry')}>
        <MyIcon {...controlIconStyle} name={'common/retryLight'} onClick={onRetry} />
      </MyTooltip>
    )}
    <MyTooltip label={t('common:Delete')}>
      <MyIcon {...controlIconStyle} name={'delete'} onClick={onDelete} />
    </MyTooltip>
  </>
)}
```

**改动后：**
```tsx
{/* 重新生成按钮 - 只在AI回答时显示 */}
{chat.obj === ChatRoleEnum.AI && onRetry && !isChatting && chatType !== 'log' && (
  <MyTooltip label={t('common:core.chat.retry')}>
    <MyIcon {...controlIconStyle} name={'common/retryLight'} onClick={onRetry} />
  </MyTooltip>
)}

{/* 删除按钮 - 只在用户回答时显示 */}
{chat.obj === ChatRoleEnum.Human && !!onDelete && !isChatting && chatType !== 'log' && (
  <MyTooltip label={t('common:Delete')}>
    <MyIcon {...controlIconStyle} name={'delete'} onClick={onDelete} />
  </MyTooltip>
)}
```

**原因：**
优化用户交互逻辑，重新生成功能应该针对 AI 回答，删除功能应该针对用户提问。

---

## 文件结构

```
SfChatBox/
├── index.tsx                          # 主组件文件
├── components/
│   ├── SfChatItem.tsx                 # 对话项组件（修改自 ChatItem.tsx）
│   └── SfChatController.tsx           # 操作控制器组件（修改自 ChatController.tsx）
└── CHANGELOG.md                       # 本文档
```

---

## 组件对比

### SfChatItem vs ChatItem
| 特性 | ChatItem | SfChatItem |
|------|----------|------------|
| 头像显示 | ✅ 显示 | ❌ 不显示 |
| 操作图标位置 | 对话上方 | 对话下方 |
| 时间显示位置 | 统一在图标前 | 用户在图标前，AI在图标后 |
| 语音播报 | ✅ 支持 | ❌ 不支持 |

### SfChatController vs ChatController
| 特性 | ChatController | SfChatController |
|------|----------------|-------------------|
| 复制按钮 | ✅ | ✅ |
| 重新生成按钮 | 用户和AI都显示 | 仅AI显示 |
| 删除按钮 | 用户和AI都显示 | 仅用户显示 |
| 语音播报 | ✅ 支持 | ❌ 不支持 |
| 点赞/点踩 | ✅ | ✅ |
| 标记功能 | ✅ | ✅ |

---

## 使用说明

### 引入组件
```tsx
import SfChatBox from '@/components/core/chat/ChatContainer/SfChatBox';

<SfChatBox
  isReady={true}
  chatType="chat"
  onStartChat={handleStartChat}
  // ... 其他 props
/>
```

### 主要特性
1. ✅ 无头像显示，界面更简洁
2. ✅ 操作按钮统一在对话下方
3. ✅ 时间显示位置根据角色智能调整
4. ✅ 重新生成按钮仅在 AI 回答时显示
5. ✅ 删除按钮仅在用户提问时显示
6. ✅ 移除语音播报功能

---

#### 6. 调整聊天框背景颜色
**改动文件：**
- `packages/web/styles/theme.ts`
- `components/SfChatItem.tsx`

**改动内容：**
- 在 `theme.ts` 中新增 `sfBlue.l60` 颜色定义：`#E6F1FF`
- **用户对话**：背景颜色改为 `sfBlue.l60` (#E6F1FF)
- **AI 回答**：背景颜色改为 `transparent`（透明，无背景色）

**改动前：**
```tsx
// 用户对话
bg: 'primary.100'

// AI 回答
bg: 'myGray.50'
```

**改动后：**
```tsx
// 用户对话
bg: 'sfBlue.l60'

// AI 回答
bg: 'transparent'
```

**原因：**
根据 UI 设计要求，优化聊天界面的视觉效果，用户提问使用浅蓝色背景，AI 回答不使用背景色。

---

## 注意事项

1. **命名规范**：所有 Sf 前缀的组件都是定制化版本，不会影响原始 ChatBox 组件
2. **功能差异**：SfChatBox 不支持语音播报功能
3. **布局差异**：操作按钮和时间显示位置与原始版本不同
4. **兼容性**：保持了与原始 ChatBox 相同的 props 接口，可以直接替换使用

---

## 后续改动记录

<!-- 请在下方添加新的改动记录 -->

---

## 维护者
- 开发团队
- 最后更新：2025-01-XX
