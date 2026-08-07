# MySelect / MultipleSelect 面板内搜索框在"向上展开"时偏移失焦问题分析

## 背景

commit `18989a2fc`（feat: 表单输入节点单选/多选下拉框支持纯前端搜索）新增了：

- 单选 `MySelect` 的 `searchInPanel` 形态：搜索框渲染在下拉面板顶部（`SearchInput`）
- 多选 `MultipleSelect` 沿用已有 `searchable`，搜索框同样在面板顶部
- 触发入口：`formRender/InputRender` 传 `searchInPanel={isSearchable}` / `searchable={isSearchable}`，`InteractiveComponents` 的 `FormInputComponent` 传 `isSearchable`

关键事实：**单选与多选共用同一套定位逻辑 `getDropdownPosition()` 和同一段 `onMouseLeave` 失焦处理**，因此问题同时影响两者。

## 问题描述

当触发框下方可用高度不足时，下拉面板展开在触发框**上方**。此时在面板顶部的搜索框输入文字，搜索框位置会随输入**下移**，导致鼠标"够不到"搜索框、搜索框失焦，整个搜索过程被打断，体验很差。

## 根因分析

### 1. 面板定位方式（`position: fixed` + bottom 锚定）

`getDropdownPosition()`（MySelect `index.tsx` 与 MultipleSelect.tsx 完全相同）：

```ts
if (spaceBelow >= estimatedDropdownH || spaceBelow >= spaceAbove) {
  // 展开在下方：top 锚定（顶边固定）
  return { top: rect.bottom + 4, ... };
} else {
  // 展开在上方：bottom 锚定（底边固定，底边紧贴触发框上方 4px）
  return { bottom: viewportHeight - rect.top + 4, ... };
}
```

面板 Box：`position: fixed`、`maxH`（45vh / 40vh）、`overflowY: auto`，**高度随内容自适应**。

### 2. 高度收缩 → 顶边下移

- 展开在**上方**时，面板由 `bottom` 锚定：`底边 = rect.top - 4`（固定），`顶边 = 底边 - 面板高度`（随高度变化）。
- 用户在搜索框输入 → `filterList` 收缩 → 面板内容高度缩小 → 面板高度缩小 → **顶边（即搜索框所在位置）向下移动**。
- 展开在**下方**时，面板由 `top` 锚定，顶边（搜索框）固定不动，内容从底部收缩 —— **所以下方展开没有此问题**，问题只在"向上展开"时出现。

### 3. 鼠标失焦的两条路径

面板 Box 上有：

```tsx
onMouseLeave={() => {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();   // 强制 blur 当前聚焦元素
  }
}}
```

路径 A（geometry 触发）：搜索框随面板顶边下移后，静止的鼠标光标可能位于新面板外（顶边已下移），浏览器因元素移出光标命中区域触发 `mouseleave` → `onMouseLeave` 执行 `blur()` → 搜索框失焦，输入中断。

路径 B（命中错位）：即使不失焦，搜索框已偏移，鼠标点击落点错位——点到列表项会触发"选中并关闭"，点到面板外会触发外部点击关闭（`mousedown` 处理器）。

### 4. 其他受影响点

- `MultipleSelect` 的 `searchable` 与单选 `searchInPanel` 完全相同的代码路径，同样受影响。
- `MySelect` 的 `isSearch`（触发器内输入）不受影响：输入框在触发按钮内，位置稳定。
- `onMouseLeave` blur 引入自 be54d1c48（重构为 Portal 渲染的提交）。提交注释提到"与 DateTimePicker 模式一致"，但实际 DateTimePicker 并无该 `onMouseLeave` blur，此为 MySelect 独有逻辑。它会 blur 任何聚焦元素，包括面板内搜索框。
- 即使在"向下展开"场景，若鼠标悬停在某个被过滤掉的列表项上，面板底部收缩也可能让光标移出面板触发 `mouseleave` → blur（次要路径）。

## 修复方案

### 方案一（推荐）：稳定面板高度 —— 向上展开时固定面板高度

- 当"向上展开 + 启用面板内搜索"时，在面板渲染完成（搜索已重置为空）后，测量 `DropdownRef.offsetHeight` 作为面板**固定高度**（钳制不超过上方可用空间，避免超出视口顶部）。
- 效果：搜索时面板高度不变 → 搜索框位置稳定 → 不触发 geometry 变化 → 鼠标不丢焦；短列表仍紧凑（面板高度 = 内容自然高度），底边仍紧贴触发框。
- 工作量：约 10~15 行（`useLayoutEffect` + 状态 + 渲染传 `h`/`maxH`）。

### 方案二（备选，最简）：向上展开时面板固定高度 = min(45vh, 上方可用空间)

- 一两行改动，无需测量。
- 缺点：短列表时面板内会出现较多空白区域。

### 方案三（备选）：向上展开改为 top 锚定（与下方展开对称）

- `top = max(0, rect.top - 4 - estimatedH)` + `maxH` 钳制到上方可用空间。
- 无需测量，顺带修复"面板高度超过上方空间时溢出视口顶部"的潜在问题。
- 缺点：短列表时面板底边不再紧贴触发框，两者之间会出现空隙（视觉变化）。

### 共同配套：修复 `onMouseLeave` 失焦

- 仅当聚焦元素**不在面板内**时才执行 `blur()`（`DropdownRef.contains(activeElement)` 判断），保护面板内搜索框不被误 blur。
- 防御性修复：解决"向下展开时悬停在被过滤项上导致失焦"的次要路径，也消除鼠标稍微移出面板就打断输入的问题。

## 已确认方案与实施

**最终采用：方案一（固定展开时面板高度）+ `onMouseLeave` 配套修复。**

### 实施要点

- 采用 **`min-height`（minH）** 而非固定 `height`：检查发现 `MultipleSelect` 的 `searchable` 与 `ScrollData` 在 `projects/app/src/pages/account/usage/index.tsx` 中**同时使用**。`min-height` 只阻止面板收缩（保持搜索框稳定），仍允许 ScrollData 分页加载时面板继续长高；固定 `height` 则会阻止长高，造成分页选择回归。
- 测量时机：面板首次渲染、且搜索已重置为空（完整列表已显示）后，读取 `DropdownRef.offsetHeight` 作为 `min-height`。MySelect 在打开时通过既有 effect 将 `search` 重置为 `''`，MultipleSelect 在关闭时重置搜索，因此测量均基于完整列表。
- 范围：仅"面板内搜索"形态生效——MySelect 的 `searchInPanel`、MultipleSelect 的 `searchable`（即本需求报告的场景）。`isSearch`/`canInput`（触发器内输入）形态保持不变，避免影响 ScrollData 分页选择。

### 改动文件

- `packages/web/components/common/MySelect/index.tsx`：新增 `panelHeight` 状态 + 测量 effect + 面板 `minH` + `onMouseLeave` 守卫
- `packages/web/components/common/MySelect/MultipleSelect.tsx`：同上（`searchable` 形态）

### 验证

- `pnpm exec eslint` 通过（exit 0）
- `cd projects/app && pnpm exec tsc --noEmit` 通过（exit 0）
- 无针对该组件的单元测试（定位类 UI bug，需浏览器人工验证）
