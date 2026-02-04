# FastGPT Markdown 渲染样式定义文档

本文档详细说明了项目中 Markdown 渲染的样式定义规范。

## 目录

- [1. 主要样式文件](#1-主要样式文件)
- [2. 基础样式](#2-基础样式)
- [3. 标题样式](#3-标题样式)
- [4. 文本样式](#4-文本样式)
- [5. 列表样式](#5-列表样式)
- [6. 代码样式](#6-代码样式)
- [7. 表格样式](#7-表格样式)
- [8. 引用块样式](#8-引用块样式)
- [9. 链接样式](#9-链接样式)
- [10. 图片样式](#10-图片样式)
- [11. 分隔线样式](#11-分隔线样式)
- [12. 定义列表样式](#12-定义列表样式)
- [13. 动画效果](#13-动画效果)
- [14. 特殊场景样式](#14-特殊场景样式)

---

## 1. 主要样式文件

### 1.1 核心样式文件
- **文件路径**: `projects/app/src/components/Markdown/index.module.scss`
- **作用**: 定义主要的 Markdown 渲染样式

### 1.2 HTML 导出样式
- **文件路径**: `projects/app/src/web/core/chat/constants.ts`
- **作用**: 用于导出聊天记录为 HTML 时的内联样式

### 1.3 悬浮层样式
- **文件路径**: `projects/app/src/pageComponents/app/detail/ConversationLogs/KnowledgeSelect.tsx`
- **作用**: 弹出层等空间受限场景的紧凑样式

---

## 2. 基础样式

### 2.1 容器样式
```scss
.markdown {
  width: 100%;
  font-size: 14px;           // 基础字体大小
  tab-size: 4;               // Tab 键宽度
  word-spacing: normal;       // 单词间距
  
  * {
    word-break: break-word;  // 长单词自动换行
  }
}
```

### 2.2 首尾元素间距
```scss
.markdown > *:first-child {
  margin-top: 0 !important;
}

.markdown > *:last-child {
  margin-bottom: 0 !important;
}
```

---

## 3. 标题样式

### 3.1 通用标题样式
```scss
.markdown h1,
.markdown h2,
.markdown h3,
.markdown h4,
.markdown h5,
.markdown h6 {
  cursor: text;
  font-weight: bold;
  margin: 10px 0;
  padding: 0;
  position: relative;
}
```

### 3.2 各级标题字体大小

| 标题级别 | CSS 变量 | 实际值 | 像素值 (16px 基准) | 说明 |
|---------|---------|--------|------------------|------|
| h1 | `--chakra-fontSizes-2xl` | 1.75rem | 28px | 一级标题，最大 |
| h2 | `--chakra-fontSizes-xl` | 1.5rem | 24px | 二级标题 |
| h3 | `--chakra-fontSizes-lg` | 1.25rem | 20px | 三级标题 |
| h4 | `--chakra-fontSizes-md` | 1rem | 16px | 四级标题 |
| h5 | 固定值 | 14px | 14px | 五级标题 |
| h6 | 固定值 | 12px | 12px | 六级标题，最小 |

> **注意**: 
> - h1-h4 使用 Chakra UI 的 CSS 变量，会随根元素字体大小变化
> - h5-h6 使用固定像素值
> - 默认基准字体大小为 16px (浏览器标准)

### 3.3 标题内代码样式
```scss
.markdown h1 tt,
.markdown h1 code,
.markdown h2 tt,
.markdown h2 code,
.markdown h3 tt,
.markdown h3 code,
.markdown h4 tt,
.markdown h4 code,
.markdown h5 tt,
.markdown h5 code,
.markdown h6 tt,
.markdown h6 code {
  font-size: inherit;  // 继承标题字体大小
}
```

### 3.4 标题锚点链接
```scss
.markdown a.anchor {
  bottom: 0;
  cursor: pointer;
  display: block;
  left: 0;
  margin-left: -30px;
  padding-left: 30px;
  position: absolute;
  top: 0;
}

// 鼠标悬停时显示锚点
.markdown h1:hover a.anchor,
.markdown h2:hover a.anchor,
.markdown h3:hover a.anchor,
.markdown h4:hover a.anchor,
.markdown h5:hover a.anchor,
.markdown h6:hover a.anchor {
  line-height: 1;
  margin-left: -22px;
  padding-left: 0;
  text-decoration: none;
  top: 15%;
}
```

---

## 4. 文本样式

### 4.1 段落样式
```scss
.markdown p {
  margin: 14px 0;
  text-align: justify;      // 两端对齐
  white-space: pre-wrap;     // 保留空白符，自动换行
}
```

### 4.2 缺失链接样式
```scss
.markdown a.absent {
  color: #cc0000;  // 红色表示链接缺失
}
```

---

## 5. 列表样式

### 5.1 无序和有序列表
```scss
.markdown ul,
.markdown ol {
  padding-left: 14px;        // 左侧缩进
  margin: 14px 0;
}

.markdown ul li > *:first-child,
.markdown ol li > *:first-child {
  margin-top: 0;
}
```

### 5.2 无样式列表
```scss
.markdown ul.no-list,
.markdown ol.no-list {
  list-style-type: none;     // 移除列表标记
  padding: 0;
}
```

### 5.3 列表项首段落
```scss
.markdown li p.first {
  display: inline-block;
}
```

---

## 6. 代码样式

### 6.1 行内代码
```scss
.markdown code,
.markdown tt {
  border: 1px solid #dee0e2;
  background-color: #f4f6f8;
  border-radius: 3px;
  margin: 0 2px;
  padding: 0 5px;
  font-size: inherit;
}
```

### 6.2 代码块容器
```scss
.markdown pre {
  display: block;
  width: 100%;
  padding: 15px;
  margin: 0;
  border: none;
  border-radius: 0;
  background-color: #1a202c !important;  // 深色背景
  overflow-x: auto;                      // 横向滚动
  color: #fff;                           // 白色文字
  font-size: max(0.9em, 14px);
  line-height: 19px;
}
```

### 6.3 代码块内代码
```scss
.markdown pre code,
.markdown pre tt {
  background-color: transparent !important;
  border: medium none;
  width: 100%;
}
```

### 6.4 代码高亮样式
```scss
.markdown .highlight pre {
  border: 1px solid #cccccc;
  border-radius: 3px;
  font-size: max(0.9em, 14px);
  line-height: 19px;
  overflow: auto;
  padding: 6px 10px;
}
```

---

## 7. 表格样式

### 7.1 表格容器
```scss
.markdown table {
  width: 100%;
  border-collapse: separate;   // 分离边框模式
  border-spacing: 0px;         // 边框间距
  color: #2d3748;
}
```

### 7.2 表头单元格
```scss
.markdown table th {
  font-weight: bold;
  padding: 6px 13px;
  border-bottom-width: 1px;
  border-left-width: 1px;
  border-top-width: 1px;
  border-color: #ccc;
  background-color: rgba(236, 236, 241, 0.2);
  overflow: hidden;
}

.markdown table thead tr:first-child th:first-child {
  border-top-left-radius: 6px;  // 左上圆角
}

.markdown table thead tr:first-child th:last-child {
  border-right-width: 1px;
  border-top-right-radius: 6px;  // 右上圆角
}
```

### 7.3 表格数据单元格
```scss
.markdown table td {
  padding: 6px 13px;
  border-bottom-width: 1px;
  border-left-width: 1px;
  border-color: #ccc;
}

.markdown table td:last-of-type {
  border-right-width: 1px;
}
```

### 7.4 表格行样式
```scss
.markdown table tr {
  background-color: #ffffff;
}

.markdown table tr:nth-child(2n) {
  background-color: #f0f0f0;  // 斑马纹效果
}

.markdown table tbody tr:last-child td:first-child {
  border-bottom-left-radius: 6px;  // 左下圆角
}

.markdown table tbody tr:last-child td:last-child {
  border-bottom-right-radius: 6px;  // 右下圆角
}
```

---

## 8. 引用块样式

```scss
.markdown blockquote {
  border-left: 4px solid #dddddd;  // 左侧灰色边框
  color: #777777;                   // 灰色文字
  padding: 0 15px;
  margin: 14px 0;
}

.markdown blockquote > *:first-child {
  margin-top: 0;
}

.markdown blockquote > *:last-child {
  margin-bottom: 0;
}
```

---

## 9. 链接样式

```scss
.markdown a {
  text-decoration: underline;       // 下划线
  color: #2b6cb0;                   // 蓝色链接
}
```

---

## 10. 图片样式

### 10.1 基础图片
```scss
.markdown img {
  max-width: 100%;
}
```

### 10.2 图片框架
```scss
.markdown span.frame {
  display: block;
  overflow: hidden;
}

.markdown span.frame > span {
  border: 1px solid #dddddd;
  display: block;
  float: left;
  margin: 13px 0 0;
  overflow: hidden;
  padding: 7px;
  width: auto;
}

.markdown span.frame span img {
  display: block;
  float: left;
}

.markdown span.frame span span {
  clear: both;
  color: #333333;
  display: block;
  padding: 5px 0 0;
}
```

### 10.3 图片对齐

#### 居中对齐
```scss
.markdown span.align-center {
  clear: both;
  display: block;
  overflow: hidden;
}

.markdown span.align-center > span {
  display: block;
  margin: 13px auto 0;
  overflow: hidden;
  text-align: center;
}

.markdown span.align-center span img {
  margin: 0 auto;
  text-align: center;
}
```

#### 右对齐
```scss
.markdown span.align-right {
  clear: both;
  display: block;
  overflow: hidden;
}

.markdown span.align-right > span {
  display: block;
  margin: 13px 0 0;
  overflow: hidden;
  text-align: right;
}

.markdown span.align-right span img {
  margin: 0;
  text-align: right;
}
```

#### 左浮动
```scss
.markdown span.float-left {
  display: block;
  float: left;
  margin-right: 13px;
  overflow: hidden;
}

.markdown span.float-left span {
  margin: 13px 0 0;
}
```

#### 右浮动
```scss
.markdown span.float-right {
  display: block;
  float: right;
  margin-left: 13px;
  overflow: hidden;
}

.markdown span.float-right > span {
  display: block;
  margin: 13px auto 0;
  overflow: hidden;
  text-align: right;
}
```

---

## 11. 分隔线样式

```scss
.markdown hr {
  margin: 10px 0;
  border-color: #e2e8f0;  // 浅灰色
}
```

---

## 12. 定义列表样式

```scss
.markdown dl {
  padding: 0;
  margin: 14px 0;
}

.markdown dl dt {
  font-size: 14px;
  font-style: italic;
  font-weight: bold;
  margin: 15px 0 5px;
  padding: 0;
}

.markdown dl dt:first-child {
  padding: 0;
}

.markdown dl dt > *:first-child {
  margin-top: 0;
}

.markdown dl dt > *:last-child {
  margin-bottom: 0;
}

.markdown dl dd {
  margin: 0 0 15px;
  padding: 0 15px;
}

.markdown dl dd > *:first-child {
  margin-top: 0;
}

.markdown dl dd > *:last-child {
  margin-bottom: 0;
}
```

---

## 13. 动画效果

### 13.1 等待动画（闪烁光标）
```scss
.waitingAnimation > :last-child::after {
  display: inline-block;
  content: '';
  width: 3px;
  height: 14px;
  transform: translate(4px, 2px) scaleY(1.3);
  background-color: #2b6cb0;
  animation: blink 0.6s infinite;
}

.animation {
  height: 20px;
}

.animation::after {
  display: inline-block;
  content: '';
  width: 3px;
  height: 14px;
  transform: translate(4px, 2px) scaleY(1.3);
  background-color: #2b6cb0;
  animation: blink 0.6s infinite;
}
```

### 13.2 闪烁动画关键帧
```scss
@keyframes blink {
  from,
  to {
    opacity: 0;
  }
  50% {
    opacity: 1;
  }
}
```

---

## 14. 特殊场景样式

### 14.1 悬浮层 Markdown 样式

用于弹出层、对话框等空间受限的场景，采用更紧凑的间距和更小的字体。

```typescript
const popoverMarkdownStyles = {
  // 容器
  '& .markdown': { 
    fontSize: '13px' 
  },
  
  // 段落
  '& .markdown p': { 
    fontSize: '13px', 
    lineHeight: '1.5', 
    margin: '6px 0' 
  },
  
  // 标题
  '& .markdown h1, & .markdown h2, & .markdown h3, & .markdown h4, & .markdown h5, & .markdown h6': {
    fontSize: '14px',
    lineHeight: '1.5',
    margin: '8px 0 6px'
  },
  
  // 列表
  '& .markdown ul, & .markdown ol': { 
    fontSize: '13px', 
    paddingLeft: '18px', 
    margin: '6px 0' 
  },
  '& .markdown li': { 
    margin: '3px 0' 
  },
  
  // 行内代码
  '& .markdown code': { 
    fontSize: '12px', 
    padding: '2px 4px' 
  },
  
  // 代码块
  '& .markdown pre': { 
    fontSize: '12px', 
    padding: '8px', 
    margin: '6px 0' 
  },
  
  // 表格
  '& .markdown table': { 
    fontSize: '12px', 
    width: '100%' 
  },
  '& .markdown table th': { 
    fontSize: '12px', 
    padding: '4px 8px' 
  },
  '& .markdown table td': { 
    fontSize: '12px', 
    padding: '4px 8px' 
  },
  
  // 引用块
  '& .markdown blockquote': { 
    fontSize: '13px', 
    padding: '0 10px' 
  },
  
  // 定义列表
  '& .markdown dl': { 
    fontSize: '13px' 
  },
  '& .markdown dl dt': { 
    fontSize: '13px', 
    margin: '10px 0 4px' 
  },
  '& .markdown dl dd': { 
    fontSize: '13px', 
    margin: '0 0 10px', 
    padding: '0 10px' 
  }
}
```

### 14.2 Mermaid 图表样式
```scss
.mermaid {
  overflow-x: auto;  // 横向滚动支持
}
```

---

## 15. 样式对比表

| 样式元素 | 主样式 | 悬浮层样式 | 差异说明 |
|---------|--------|-----------|---------|
| 基础字体 | 14px | 13px | 悬浮层更小 |
| 段落间距 | 14px | 6px | 悬浮层更紧凑 |
| 标题字体 | 12-24px | 14px | 悬浮层统一 |
| 代码字体 | 继承 | 12px | 悬浮层固定 |
| 表格内边距 | 6px 13px | 4px 8px | 悬浮层更小 |
| 列表缩进 | 14px | 18px | 悬浮层更大 |

---

## 16. 颜色规范

| 用途 | 颜色值 | 十六进制 |
|-----|-------|---------|
| 主链接 | #2b6cb0 | 蓝色 |
| 缺失链接 | #cc0000 | 红色 |
| 引用块文字 | #777777 | 中灰 |
| 引用块边框 | #dddddd | 浅灰 |
| 代码背景 | #f4f6f8 | 极浅灰 |
| 代码块背景 | #1a202c | 深色 |
| 表格边框 | #cccccc | 灰色 |
| 表格奇数行 | #ffffff | 白色 |
| 表格偶数行 | #f0f0f0 | 浅灰 |
| 分隔线 | #e2e8f0 | 极浅灰 |

---

## 17. 间距规范

| 元素 | 上边距 | 下边距 | 左右内边距 |
|-----|-------|-------|-----------|
| 标题 | 10px | 10px | 0 |
| 段落 | 14px | 14px | 0 |
| 列表 | 14px | 14px | 左 14px |
| 引用块 | 14px | 14px | 左右 15px |
| 代码块 | 0 | 0 | 15px |
| 表格单元格 | - | - | 6px 13px |
| 分隔线 | 10px | 10px | - |

---

## 18. 最佳实践建议

1. **使用主样式**: 在大多数场景下使用 `index.module.scss` 中定义的样式
2. **空间受限时**: 使用悬浮层样式，如弹出层、侧边栏等
3. **导出场景**: 使用 `constants.ts` 中的 HTML 模板样式
4. **自定义样式**: 通过覆盖 `.markdown` 类名来扩展样式
5. **响应式设计**: 注意移动端的字体大小和间距调整

---

## 19. 版本历史

- **v1.0**: 初始版本，定义基础 Markdown 样式
- **v1.1**: 添加悬浮层紧凑样式
- **v1.2**: 优化表格圆角和斑马纹效果
- **v1.3**: 添加深色代码块背景

---

## 20. 相关文件

- `projects/app/src/components/Markdown/index.module.scss` - 主样式文件
- `projects/app/src/web/core/chat/constants.ts` - HTML 导出模板
- `projects/app/src/pageComponents/app/detail/ConversationLogs/KnowledgeSelect.tsx` - 悬浮层样式示例

---

*最后更新时间: 2024年*
