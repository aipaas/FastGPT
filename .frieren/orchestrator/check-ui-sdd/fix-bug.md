# 修复交互检视 UI 问题

## 任务目标

读取 `.frieren/orchestrator/check-ui-sdd/ui-check-bug.json` 中记录的所有待修复 UI 问题，逐条分析截图、定位代码、修复问题，并通过浏览器验证修复效果，直到所有问题均修复完毕。

---

## 执行步骤

### 第零步：阅读 agent-browser skill 文档

使用 `Read` 工具阅读以下文件，了解 `agent-browser` 工具的完整用法，再执行后续步骤：

- `.claude/design/skills/agent-browser/SKILL.md` — 核心工作流、必备命令与常用模式
- `.claude/design/skills/agent-browser/references/commands.md` — 完整命令参考
- `.claude/design/skills/agent-browser/references/authentication.md` — 登录流程与状态复用

---

### 第一步：读取问题列表

使用 `Read` 工具读取 `.frieren/orchestrator/check-ui-sdd/ui-check-bug.json`，获取所有待修复问题的数组。每条问题包含以下字段：

- `id`：问题编号
- `desc`：问题描述
- `pic`：截图路径列表（相对路径）

将问题列表记录下来，准备逐条处理。

---

### 第二步：逐条修复问题

对 JSON 数组中的每一条问题，依次执行以下子步骤：

#### 2.1 理解问题

1. 使用 `Read` 工具读取该问题的所有截图（`pic` 列表中的每一张），逐图分析视觉缺陷。
2. 结合 `desc` 字段的文字描述，明确需要修复的内容（如：间距、宽度、对齐、校验逻辑、文案位置等）。

#### 2.2 定位代码

根据问题描述和截图中的 UI 元素（如弹窗标题、按钮文案、表单字段名称等），使用以下工具定位相关源文件：

- 使用 `Grep` 搜索关键文案或组件名（如弹窗标题、按钮 label、字段名）。
- 使用 `Glob` 查找对应的 `.tsx` / `.vue` / `.ts` 等组件文件。
- 使用 `Read` 阅读定位到的文件，理解当前实现后再规划修改方案。

**原则**：在理解现有代码之前，不提出修改方案；不创建不必要的新文件。

#### 2.3 实施修复

根据问题类型，选择对应的修复策略：

| 问题类型 | 修复策略 |
|----------|----------|
| 弹窗宽度/间距 | 修改组件的 `width`、`padding`、`gap`、`spacing` 等样式属性 |
| 按钮大小不一致 | 统一按钮的 `size` prop，或对齐 Chakra UI 的 `<Button>` 尺寸规范 |
| 悬浮提示位置 | 调整 `<Tooltip>` 的 `placement` prop，或修正 `hasArrow`、`offset` 等属性 |
| 输入框前端校验 | 在表单 `schema` 或 `onChange`/`onBlur` 回调中添加正则校验逻辑，并展示错误提示 |
| 提示文案位置 | 调整文案所在元素的布局（`position`、`mt`、`mb`、`FormHelperText` 的位置） |
| 表单间距 | 将 `<Stack>` / `<VStack>` / `<FormControl>` 的 `spacing`/`gap` 统一设为 `4`（即 16px） |
| 垂直居中 | 在父容器添加 `alignItems="center"` 或对子元素使用 `display="flex" alignItems="center"` |

使用 `Edit` 工具进行精确的字符串替换修改，保持最小改动原则。

#### 2.4 检查 Lint 错误

修改文件后，使用 `mcp__frieren__check_file_problems` 工具检查修改文件是否存在 lint / 类型错误，若有则立即修复。

#### 2.5 浏览器验证

1. 确认本地开发服务器已启动（通常为 `http://localhost:3000`）；若未启动，提示用户执行 `pnpm dev`。
2. 使用 `agent-browser open <url> --headed` 打开对应页面（`--headed` 参数使浏览器以有界面模式运行），等待页面加载完成：
   ```bash
   agent-browser open http://localhost:3000 --headed && agent-browser wait --load networkidle
   ```
3. **登录检查**：使用 `agent-browser snapshot -i` 获取当前页面交互元素，判断是否处于已登录状态。若页面跳转到登录页或存在登录表单，则执行以下登录步骤：
   1. 在快照中找到账号输入框的 ref，填入 `{{user_name}}`；
   2. 找到密码输入框的 ref，填入 `{{pwd}}`；
   3. 点击登录按钮，等待页面跳转完成；
      ```bash
      agent-browser fill @e1 "{{user_name}}"
      agent-browser fill @e2 "{{pwd}}"
      agent-browser click @e3
      agent-browser wait --url "**/dashboard"
      ```
   4. 确认已成功登录后，再 `agent-browser open <target-url> --headed` 导航到目标验证页面。
4. 使用 `agent-browser screenshot --annotate` 截取当前页面状态（带标注的截图便于和原始截图对比）：
   ```bash
   agent-browser screenshot --annotate
   ```
5. 将截图与原始问题截图（`pic` 字段）进行对比，确认以下修复要点均已满足：
   - 样式/间距/宽度等数值符合预期
   - 元素对齐方式正确
   - 校验逻辑可正常触发并显示错误信息
6. 若效果不符合预期，返回 **2.2** 重新分析并再次修改，直到验证通过。完成后执行 `agent-browser close` 关闭浏览器会话。

---

### 第三步：处理所有问题后的汇总

在所有问题均修复并通过浏览器验证后，输出修复汇总报告，格式如下：

```
## 修复汇总

| 问题 ID | 描述 | 修改文件 | 状态 |
|---------|------|----------|------|
| 12      | 弹窗样式 | path/to/Component.tsx | ✅ 已修复 |
| 14      | 悬浮提示位置不对，输入框要做前端校验 | path/to/Component.tsx | ✅ 已修复 |
| 16      | 提示文案位置改一下，表单间距保持16 | path/to/Component.tsx | ✅ 已修复 |
| 17      | 垂直居中对齐 | path/to/Component.tsx | ✅ 已修复 |
```

---

## 成功标准

- [ ] 已读取并解析 `ui-check-bug.json` 中所有问题条目
- [ ] 每条问题均已查看截图，并理解具体视觉缺陷
- [ ] 每条问题均已定位到对应源文件并完成代码修改
- [ ] 修改后无 lint / TypeScript 类型错误
- [ ] 每条问题均已通过浏览器截图验证，确认视觉效果符合预期
- [ ] 输出了完整的修复汇总报告

---

## 注意事项

- **先读后改**：在修改任何文件之前，必须先使用 `Read` 工具阅读该文件，理解现有实现。
- **最小改动**：只修改与问题直接相关的代码，不进行额外的重构或"优化"。
- **不新增文件**：优先修改现有文件，除非必要否则不创建新组件。
- **Chakra UI 规范**：样式属性遵循 Chakra UI 的 prop 命名（如 `spacing`、`gap`、`px`、`py`、`w` 等），数值单位对应 `theme` 中的 spacing scale（`4` = 16px）。
- **逐条处理**：严格按顺序逐条处理，当前问题验证通过后再处理下一条。
- **浏览器前置确认**：在执行浏览器验证前，先用 `agent-browser open <url> --headed` 打开目标页面，再用 `agent-browser snapshot -i` 查看当前可用元素，不要省略 `--headed` 参数。
- **热更新依赖**：NextJS 开发模式支持热更新，修改文件后稍等片刻即可在浏览器中看到效果，无需重启服务。
