# FastGPT AI 流式返回 Markdown 渲染实现原理

## 目录
- [整体架构](#整体架构)
- [数据流处理](#数据流处理)
- [状态管理](#状态管理)
- [Markdown 渲染](#markdown-渲染)
- [关键优化](#关键优化)
- [完整流程图](#完整流程图)

---

## 整体架构

FastGPT 的 AI 流式返回 Markdown 渲染采用 **SSE（Server-Sent Events）** + **React 状态管理** + **react-markdown 容错解析** 的方案。

```
┌─────────────┐      ┌──────────────┐      ┌─────────────┐      ┌─────────────┐
│   后端 API   │ ───> │  SSE 数据流   │ ───> │  队列缓冲    │ ───> │  UI 渲染     │
│ (流式返回)   │      │ (fetchEventSource) │   (动画队列)  │      │ (Markdown)   │
└─────────────┘      └──────────────┘      └─────────────┘      └─────────────┘
```

---

## 数据流处理

### 1. SSE 连接建立

**文件**: `projects/app/src/web/common/api/fetch.ts`

```typescript
export const streamFetch = ({
  url = '/api/v2/chat/completions',
  data,
  onMessage,
  abortCtrl
}: StreamFetchProps) => {
  // 使用 fetchEventSource 建立 SSE 连接
  await fetchEventSource(getWebReqUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, stream: true }),
    
    onmessage: ({ event, data }) => {
      // 处理不同类型的 SSE 事件
      if (event === SseResponseEventEnum.answer) {
        const text = parseJson.choices?.[0]?.delta?.content || '';
        // 逐字符推入队列
        for (const item of text) {
          pushDataToQueue({ event, text: item });
        }
      }
    }
  });
};
```

**关键点**:
- 使用 `@fortaine/fetch-event-source` 库处理 SSE
- 支持自动重连和错误处理
- 60 秒超时保护

### 2. 动画队列机制

**文件**: `projects/app/src/web/common/api/fetch.ts`

```typescript
// 响应队列
let responseQueue: ResponseQueueItemType[] = [];

// 动画响应函数 - 实现平滑打字机效果
function animateResponseText() {
  // 中止检测
  if (abortCtrl.signal.aborted) {
    responseQueue.forEach((item) => onMessage(item));
    return finish();
  }

  // 每次处理约 1/30 的队列，实现平滑效果
  if (responseQueue.length > 0) {
    const fetchCount = Math.max(1, Math.round(responseQueue.length / 30));
    for (let i = 0; i < fetchCount; i++) {
      const item = responseQueue[i];
      onMessage(item); // 触发 UI 更新
      if (isAnswerEvent(item.event) && item.text) {
        responseText += item.text;
      }
    }
    responseQueue = responseQueue.slice(fetchCount);
  }

  if (finished && responseQueue.length === 0) {
    return finish();
  }

  // 使用 requestAnimationFrame 实现流畅动画
  requestAnimationFrame(animateResponseText);
}

// 启动动画
animateResponseText();
```

**关键点**:
- **队列缓冲**: 避免频繁的 UI 更新
- **分批处理**: 每帧处理约 1/30 的数据
- **RAF 驱动**: 使用 `requestAnimationFrame` 保证流畅度
- **后台优化**: 当页面隐藏时直接处理所有数据

---

## 状态管理

### 1. ChatBox Context

**文件**: `projects/app/src/components/core/chat/ChatContainer/ChatBox/index.tsx`

```typescript
// 使用 Context 管理聊天状态
const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
const setChatRecords = useContextSelector(ChatRecordContext, (v) => v.setChatRecords);
```

### 2. 流式消息处理

**文件**: `projects/app/src/components/core/chat/ChatContainer/ChatBox/index.tsx:218-350`

```typescript
const generatingMessage = useMemoizedFn(({
  event,
  text = '',
  reasoningText,
  // ...其他参数
}: generatingMessageProps) => {
  setChatRecords((state) =>
    state.map((item, index) => {
      if (index !== state.length - 1) return item;
      if (item.obj !== ChatRoleEnum.AI) return item;

      const lastValue = item.value[item.value.length - 1];

      // 处理文本内容
      if (event === SseResponseEventEnum.answer && text) {
        if (!lastValue?.text) {
          // 创建新的文本值
          const newValue: AIChatItemValueItemType = {
            type: ChatItemValueTypeEnum.text,
            text: { content: text }
          };
          return {
            ...item,
            value: item.value.concat(newValue)
          };
        } else {
          // 追加文本（关键！）
          lastValue.text.content += text;
          return {
            ...item,
            value: item.value.slice(0, -1).concat(lastValue)
          };
        }
      }
      
      // 处理推理内容
      if (reasoningText) {
        if (lastValue?.type === ChatItemValueTypeEnum.reasoning) {
          lastValue.reasoning.content += reasoningText;
          return { ...item, value: item.value.slice(0, -1).concat(lastValue) };
        }
      }

      return item;
    })
  );
});
```

**关键点**:
- **不可变更新**: 使用 `slice` 和 `concat` 保证不可变性
- **增量追加**: `content += text` 逐步构建内容
- **类型区分**: 支持文本、推理、工具调用等多种类型

---

## Markdown 渲染

### 1. Markdown 组件

**文件**: `projects/app/src/components/Markdown/index.tsx`

```typescript
const Markdown = ({ source, showAnimation, isDisabled, forbidZhFormat }: Props) => {
  // 性能优化：大文本降级处理
  if (source.length < 200000) {
    return <MarkdownRender {...props} />;
  }
  return <Box whiteSpace={'pre-wrap'}>{source}</Box>;
};

const MarkdownRender = ({ source, showAnimation, forbidZhFormat }: Props) => {
  // 关键：流式时跳过格式化
  const formatSource = useMemo(() => {
    if (showAnimation || forbidZhFormat) return source;
    return mdTextFormat(source); // 非流式时才格式化
  }, [forbidZhFormat, showAnimation, source]);

  return (
    <Box position={'relative'}>
      <ReactMarkdown
        className={`markdown ${showAnimation ? styles.animation : ''}`}
        remarkPlugins={[
          RemarkMath,      // 数学公式
          [RemarkGfm, { singleTilde: false }], // GFM
          RemarkBreaks     // 换行处理
        ]}
        rehypePlugins={[
          RehypeKatex,     // KaTeX 渲染
          [RehypeExternalLinks, { target: '_blank' }],
          RehypeRaw        // 原始 HTML
        ]}
        components={components}
      >
        {formatSource}
      </ReactMarkdown>
    </Box>
  );
};
```

### 2. AIResponseBox 组件

**文件**: `projects/app/src/components/core/chat/components/AIResponseBox.tsx`

```typescript
const RenderText = React.memo(function RenderText({
  showAnimation,
  text,
  chatItemDataId,
  onOpenCiteModal
}: {
  showAnimation: boolean;
  text: string;
  // ...
}) {
  const source = useMemo(() => {
    if (!text) return '';
    return text; // 直接返回，不做额外处理
  }, [text]);

  return (
    <Markdown
      source={source}
      showAnimation={showAnimation} // 控制动画效果
      chatAuthData={chatAuthData}
      onOpenCiteModal={onOpenCiteModal}
    />
  );
});
```

### 3. 光标动画效果

**文件**: `projects/app/src/components/Markdown/index.module.scss`

```scss
// 流式渲染时的光标动画
.animation {
  height: 20px;

  &::after {
    display: inline-block;
    content: '';
    width: 3px;
    height: 14px;
    transform: translate(4px, 2px) scaleY(1.3);
    background-color: var(--chakra-colors-primary-700);
    animation: blink 0.6s infinite;
  }
}

// 闪烁动画
@keyframes blink {
  from, to { opacity: 0; }
  50% { opacity: 1; }
}

// 等待动画（有内容时）
.waitingAnimation > :last-child::after {
  display: inline-block;
  content: '';
  width: 3px;
  height: 14px;
  transform: translate(4px, 2px) scaleY(1.3);
  background-color: var(--chakra-colors-primary-700);
  animation: blink 0.6s infinite;
}
```

---

## 关键优化

### 1. 性能优化

#### 大文本降级
```typescript
// 超过 200KB 时降级为纯文本
if (source.length < 200000) {
  return <MarkdownRender {...props} />;
}
return <Box whiteSpace={'pre-wrap'}>{source}</Box>;
```

#### React.memo 避免重渲染
```typescript
export default React.memo(Markdown);
```

#### 动态导入减少初始加载
```typescript
const CodeLight = dynamic(() => import('./codeBlock/CodeLight'), { ssr: false });
const MermaidCodeBlock = dynamic(() => import('./img/MermaidCodeBlock'), { ssr: false });
```

### 2. 容错处理

#### 流式时跳过格式化
```typescript
// mdTextFormat 会处理 LaTeX、引用等，但流式时可能不完整
if (showAnimation || forbidZhFormat) return source;
return mdTextFormat(source);
```

#### react-markdown 的容错性
```markdown
# 未闭合的语法示例

**粗体           → 显示为普通文本 "**粗体"
**粗体**         → 显示为粗体

```javascript      → 显示为普通文本 "```javascript"
```javascript
console.log       → 显示为代码块
```

1. 第一项         → 显示为列表项
2. 第二项         → 继续显示列表
```

### 3. 用户体验优化

#### 平滑打字机效果
```typescript
// 每帧处理 1/30 的数据
const fetchCount = Math.max(1, Math.round(responseQueue.length / 30));
```

#### 光标闪烁反馈
```scss
animation: blink 0.6s infinite;
```

#### 后台优化
```typescript
// 页面隐藏时直接处理所有数据
if (document.hidden) {
  animateResponseText();
}
```

---

## 完整流程图

```
┌─────────────────────────────────────────────────────────────────┐
│                        1. 用户发送消息                            │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│              2. 后端开始流式返回 (SSE)                            │
│  POST /api/v2/chat/completions                                   │
│  stream: true                                                    │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│           3. fetchEventSource 接收数据                            │
│  onmessage: ({ event, data }) => {                               │
│    const text = parseJson.choices[0].delta.content;             │
│    for (char of text) {                                         │
│      responseQueue.push({ event, text: char });                 │
│    }                                                            │
│  }                                                              │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│              4. 动画队列处理 (animateResponseText)                │
│  - 每帧处理 1/30 的数据                                          │
│  - 使用 requestAnimationFrame                                    │
│  - 调用 onMessage 触发更新                                       │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│           5. generatingMessage 更新状态                           │
│  setChatRecords(state =>                                        │
│    state.map(item => {                                          │
│      lastValue.text.content += text;  // 追加文本                │
│      return item;                                               │
│    })                                                           │
│  )                                                              │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│              6. ChatItem 组件重新渲染                             │
│  <ChatItem chatValue={value} />                                 │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│           7. AIResponseBox 渲染文本                               │
│  <RenderText showAnimation={true} text={text} />                │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│            8. Markdown 组件解析并渲染                             │
│  <ReactMarkdown>                                                 │
│    remarkPlugins={[RemarkMath, RemarkGfm, RemarkBreaks]}        │
│    rehypePlugins={[RehypeKatex, RehypeRaw]}                    │
│  >                                                               │
│    {text}  // 完整重解析，不是增量解析                           │
│  </ReactMarkdown>                                                │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│              9. 用户看到实时渲染的 Markdown                        │
│  - 带光标闪烁动画                                                │
│  - 平滑的打字机效果                                              │
│  - 容错处理不完整的语法                                          │
└─────────────────────────────────────────────────────────────────┘
```

---

## 核心要点总结

### ✅ react-markdown 不支持流式渲染
- 每次都是完整解析整个文本
- 不是增量解析或流式解析

### ✅ 通过 React 状态更新模拟流式效果
- 逐字符追加: `content += text`
- 触发重渲染: React 自动处理
- 完整重解析: react-markdown 每次解析新内容

### ✅ 容错性是关键
- Markdown 解析器能处理不完整语法
- 未闭合的标签显示为普通文本
- 不会因为语法不完整而报错

### ✅ 性能优化很重要
- 队列缓冲避免频繁更新
- RAF 实现流畅动画
- 大文本降级处理
- React.memo 减少重渲染

### ✅ 用户体验细节
- 光标闪烁提供视觉反馈
- 打字机效果更自然
- 后台优化节省资源

---

## 相关文件清单

| 文件路径 | 作用 |
|---------|------|
| `projects/app/src/web/common/api/fetch.ts` | SSE 连接和动画队列 |
| `projects/app/src/components/core/chat/ChatContainer/ChatBox/index.tsx` | 状态管理和消息处理 |
| `projects/app/src/components/core/chat/components/AIResponseBox.tsx` | AI 响应渲染组件 |
| `projects/app/src/components/Markdown/index.tsx` | Markdown 渲染核心 |
| `projects/app/src/components/Markdown/index.module.scss` | 动画样式 |
| `projects/app/src/components/Markdown/utils.ts` | 文本格式化工具 |

---

## 测试验证

可以使用 `test-markdown-streaming.html` 文件测试 react-markdown 对不完整语法的处理：

```bash
# 在浏览器中打开
open test-markdown-streaming.html
```

测试场景包括：
- 未闭合的代码块
- 未闭合的粗体/斜体
- 未闭合的列表
- 未闭合的标题

---

## 参考资料

- [react-markdown 官方文档](https://github.com/remarkjs/react-markdown)
- [remark 插件生态](https://github.com/remarkjs/remark)
- [fetch-event-source](https://github.com/ChatGPTNextWeb/ChatGPT-Next-Web)
- [Server-Sent Events (SSE)](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events)
