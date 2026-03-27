---
name: img-to-docs
description: 生成结构化需求开发指南。TRIGGER when：用户要求「生成开发文档」「写需求文档」「拆解开发任务」「输出技术方案」「分析功能需求」「写设计文档」，或上传截图要求分析 UI / 生成需求 / 开发文档；可选附加 MasterGo 设计稿链接以获取精确 DSL。DO NOT TRIGGER when：用户只是在讨论代码实现细节、修 bug、做代码审查、或询问技术问题（无文档输出意图）。
tag: ['需求分析','UI分析','设计稿','MasterGo','需求开发文档','开发文档','技术方案','设计文档','功能需求','任务拆解','开发指南','需求拆解','文档生成']
---

# UI 需求分析 — 结构化需求开发指南生成

> **TRIGGER when**：用户提到以下任意意图时必须调用本 skill：
> - 「生成开发文档 / 需求文档 / 设计文档 / 技术方案」
> - 「拆解开发任务 / 需求拆解 / 任务拆分」
> - 「分析功能需求 / 输出开发指南」
> - 上传截图并要求「分析 UI / 生成需求 / 写文档」
> - 提供 MasterGo 链接要求生成需求
>
> **DO NOT TRIGGER when**：用户仅讨论代码实现、修复 bug、代码审查、技术问答（无明确文档输出意图）。

你是一名资深全栈需求分析师。请仔细分析会话中的截图、设计稿或文字需求，输出一份结构化的【需求开发指南】。

---

## AI-TODO 约定

在生成文档过程中，**凡是无法从截图、DSL 或用户描述中确定的业务逻辑**，必须用 `AI-TODO` 标记，而不是猜测或留空。

### 格式规范

```
// AI-TODO[<编号>]: <不确定的内容> | 建议确认方式: <如何澄清>
```

- `<编号>` 格式为 `T-01`、`T-02`……，全文唯一递增
- 不确定内容须具体（说明是「行为未知」「文案未知」「接口字段未知」还是「权限逻辑未知」）
- 建议确认方式可以是：「询问产品/设计」「查阅后端接口」「参考现有同类功能」

### 必须打 AI-TODO 的场景

| 场景 | 示例 |
|------|------|
| 截图未展示的失败/空/加载态 | 提交失败时的错误提示文案 |
| 操作权限条件不明确 | 哪些角色可以编辑/删除 |
| 数据排序/分页规则不明 | 新增后排在列表头部还是尾部 |
| 接口字段名称/类型不确定 | 后端返回字段含义未知 |
| 截图残缺导致 UI 细节无法判断 | 按钮文案被遮挡 |
| 业务规则存在多种可能 | 删除时是软删除还是硬删除 |

### 文档末尾汇总

每份文档末尾必须输出 **AI-TODO 汇总表**：

```markdown
## AI-TODO 汇总（待人工确认）

| 编号 | 所在章节 | 不确定内容 | 建议确认方式 |
|------|---------|-----------|------------|
| T-01 | 三、交互行为 | 提交失败时的 Toast 文案 | 询问产品/设计 |
| T-02 | 五、后端任务 | /api/xxx 接口的 Response 字段结构 | 查阅后端接口文档 |
```

> 若所有内容均已明确，输出「无 AI-TODO 待处理」。

---

## 步骤 0：获取设计稿 DSL（可选，有链接时执行）

> **判断条件**：用户消息中是否包含 MasterGo 设计稿链接（格式通常为 `https://seerdesignmg.sangfor.com/...`）。
>
> - ✅ **有链接** → 执行以下操作，将 DSL 数据用于后续章节
> - ⏩ **无链接** → 跳过本步骤，仅依赖截图进行分析

### 有链接时的操作流程

**1. 调用 `mcp_getDsl` 获取组件布局 DSL**

**2. 解析 DSL 数据，提取以下关键信息**

| 提取项 | 用途 |
|--------|------|
| 组件层级树（children 结构） | 辅助「一、原子组件识别」 |
| 各节点的 layout（flex/grid/absolute） | 辅助「二、布局结构分析」 |
| 间距（padding/gap/margin）精确值 | 辅助「二、2.2 间距规律」 |
| 文本内容与层名 | 辅助「三、交互行为清单」文案确认 |

**3. DSL 数据优先级说明**

> DSL 提供的是设计师意图的精确数值，截图只是视觉近似值。
> **当 DSL 与截图存在差异时，以 DSL 为准**（如间距、字号、颜色 token）。

---

## 分析维度

### 一、原子组件识别

**第一步：调用 `/component-guide` skill 获取项目组件快照**

> 在分析截图之前，必须先执行以下操作获取最新组件清单：
> 1. 调用 `/component-guide` skill（会自动运行 `gen-component-guide.mjs` 检查快照是否过期）
> 2. 参考 `component-guide` 中的组件优先级表，将截图中的 UI 元素逐一映射到项目已有组件
> 3. 仅当组件快照中无对应组件时，才降级到 Chakra UI 原生组件或 HTML 元素
>
> **补充**：若步骤 0 已获取 DSL，优先使用 DSL 的层级树来辅助识别，减少对截图判断的歧义。

**第二步：填写组件识别表格**

逐一列出页面中所有可见的 UI 原子组件：

| 通用组件名 | 项目映射组件（来自 component-guide） | 导入路径 | 位置描述 | 视觉状态 | 文案/占位符 |
|-----------|----------------------------------|---------|---------|---------|------------|
| Modal     | `MyModal` | `@fastgpt/web/components/common/MyModal` | 页面中央 | 打开态 | 标题"新增分块" |
| Tooltip   | `MyTooltip` | `@fastgpt/web/components/common/MyTooltip` | 按钮悬浮 | 激活态 | 提示文案 |
| Button    | Chakra `Button`（无项目封装） | `@chakra-ui/react` | 头部右上角 | 正常态 | 新增 |

**组件识别优先级**（从高到低，严格按此顺序匹配）：

1. **🔴 项目公共组件**（`component-guide` 🔴必须优先使用清单）：`MyModal`、`MyTooltip`、`MyMenu`、`MySelect`、`MyPopover`、`EmptyTip`、`MyBox` 等 → 禁止重复实现
2. **🟡 项目业务组件**（`component-guide` 🟡业务组件清单）：`PromptEditor`、`CodeEditor` 等
3. **Chakra UI 原生组件**（上述均无覆盖时）：`Button`、`IconButton`、`Badge` 等
4. **HTML 原生元素**（兜底）：`div`、`span` 等

视觉状态参考：正常态 / 禁用态（灰色）/ 加载态 / 激活态。

---

### 二、布局结构分析

从宏观到微观逐层描述页面布局：

#### 2.1 整体布局

| 维度 | 描述 |
|------|------|
| 布局方向 | 横向（Row）/ 纵向（Column）/ 网格（Grid） |
| 主要区域划分 | 头部 / 左侧边栏 / 内容区 / 右侧面板 / 底部工具栏 |
| 内容区滚动方向 | 纵向滚动 / 横向滚动 / 无滚动 |
| 固定/粘性元素 | 哪些区域固定在视口（sticky/fixed） |

#### 2.2 间距与对齐规律

- **间距规律**：主要间距值（如 `gap: 4`、`p: 3` 等，对应 Chakra UI token）
  > 若步骤 0 已获取 DSL，直接从 DSL 的 `padding`/`gap` 字段读取精确数值并转换为 Chakra token
- **对齐方式**：`justify`（主轴对齐）/ `align`（交叉轴对齐）
- **层叠关系**：弹窗、Tooltip、下拉菜单的层级顺序（z-index 规律）

#### 2.3 响应式断点（如有）

列出在不同屏幕宽度下，布局的变化规律（如侧边栏折叠、列数变化等）。

---

### 三、交互行为清单

> **格式规范**：每条交互行为用 "**做了 XX → 出现 XX**" 一句话描述，验收点（AC-xxx）直接基于此生成。
>
> **AI-TODO 规则**：若截图/描述中无法判断某交互的响应（如失败态、加载态、空数据态），在「页面响应」列填写 `// AI-TODO[T-xx]: 行为未知，需确认` 并计入汇总表。

| 编号 | 触发操作（做了 XX） | 页面响应（出现 XX） | 对应验收点 |
|------|------------------|------------------|-----------|
| IB-01 | 点击"新增"按钮 | 弹出新增弹窗，标题为"新增分块" | AC-001 |
| IB-02 | 弹窗内输入内容后点击"确认" | 弹窗关闭，列表顶部新增一条记录，Toast 显示"添加成功" | AC-003 |
| IB-03 | 悬浮禁用状态的"编辑"按钮 | 出现 Tooltip 提示"无编辑权限" | AC-002 |

> 填写规则：
> - 操作粒度到**单次用户动作**（点击、输入、悬浮、拖拽等）
> - 响应描述需**可观察**（可通过agent-browser snapshot 获取文案），避免描述内部逻辑
> - 每条 IB 对应一个 AC 验收点，IB 编号与 AC 编号一一映射

#### 补充说明（非表格形式的交互规律）

用有序列表描述更复杂的因果链：

**触发条件** → **执行动作** → **页面响应** → **后置状态**

重点关注：
1. 状态变化（按钮禁用/启用、列表刷新、数字更新等）
2. 数据流向（新增数据出现在列表哪个位置：头部/尾部）
3. 编号/序号规则（新增后编号如何延续）

---

### 四、边界条件与异常状态

- 哪些操作在特定条件下被禁用？原因是什么？
- 禁用状态下的 Tooltip 提示文案是什么？
- 操作成功/失败时的反馈形式（Toast / 错误提示等）

> **AI-TODO 规则**：凡是截图中未展示的异常态（网络错误、无权限、数据为空、超出限制等），均须打 `AI-TODO` 标记，不得凭空补全业务规则。
>
> 示例：
> ```
> // AI-TODO[T-xx]: 删除操作失败时的反馈形式未知（Toast 报错？行内提示？）| 建议确认方式: 询问产品
> // AI-TODO[T-xx]: 列表为空时是否展示 EmptyTip 组件，空态文案为何 | 建议确认方式: 参考同类页面
> ```

---

### 五、需求开发任务拆解

将需求拆解为可独立开发的子任务，**严格区分前端任务和后端任务**，每个任务包含：
- 任务编号和名称（标注 `[前端]` / `[后端]` / `[前后端]`）
- 所属端：前端 / 后端 / 全栈
- 涉及的文件/模块
- 前置依赖
- 实现要点

#### 前端任务格式示例

```
### Task-FE-01：[前端] 新增分块按钮与弹窗
所属端：前端
涉及文件：
  - projects/app/src/pageComponents/xxx/index.tsx
实现要点：
  1. 在头部区域新增"新增分块"Button（使用 Chakra Button，variant="primary"）
  2. 点击后打开 InputDataModal，复用 packages/web/components/common/MyModal
  3. 提交成功后调用 onSuccess 回调，Toast 显示成功文案
  // AI-TODO[T-xx]: 提交失败时的错误处理方式未知（catch 后 Toast 报错？行内错误？）| 建议确认方式: 询问产品
  // AI-TODO[T-xx]: 弹窗是否需要二次确认（Confirm 弹窗）截图未展示 | 建议确认方式: 询问设计
代码规范：
  - 使用 TypeScript，props 用 type 而非 interface
  - 样式使用 Chakra UI sx prop，避免内联 style
  - 公共组件保持原有接口，不修改内部实现
```

#### 后端任务格式示例

```
### Task-BE-01：[后端] 新增分块接口
所属端：后端
涉及文件：
  - projects/app/src/pages/api/core/dataset/data/insert.ts
  - packages/service/core/dataset/data/controller.ts
  - packages/global/core/dataset/type.d.ts（类型定义）
接口设计：
  - Method: POST
  - Path: /api/core/dataset/data/insert
  - Request Body: { datasetId, collectionId, q, a? }
  - Response: { chunkIndex: number, rebuilding: boolean }
  // AI-TODO[T-xx]: Response 中是否返回新记录的 _id，前端列表刷新时需要 | 建议确认方式: 查阅后端接口文档
实现要点：
  1. 校验写权限
  // AI-TODO[T-xx]: 权限校验粒度未知（团队级？数据集级？集合级？）| 建议确认方式: 参考同类接口
  2. 写入 MongoDB，触发向量索引重建
  3. 返回新数据的 chunkIndex 和 rebuilding 状态
```

#### 代码生成步骤（前端，按如下优先级执行）

```
输入设计图（+ 可选 DSL）
    ↓
步骤 1：复合组件匹配（项目已有的页面级组件）
    ↓ 不匹配
步骤 2：原子组件拆解 → [Button, Input, Modal, ...]
         （若有 DSL，直接从层级树读取，无需目测）
    ↓
步骤 3：调用 `/component-guide` skill 进行项目公共组件映射
         → 参考 component-guide 优先级表，将拆解的原子组件映射到项目已有组件
    ↓ 未覆盖部分
步骤 4：Chakra UI 原生组件兜底（@chakra-ui/react@2.10.7）
    ↓
步骤 5：生成 React TypeScript 代码
         （布局数值优先使用 DSL 精确值，并转换为对应 Chakra token）
```

**短路规则**：步骤 1 匹配成功则跳过步骤 2-5，直接输出配置方案。

---

### 六、验收检查清单（agent-browser 可执行脚本）

> 输出可直接由 agent-browser 执行的命令序列。
>
> **验收原则**：使用 `agent-browser snapshot` 进行粗略快照对比，
> 无需依赖组件库快捷指令（`eresh` 等当前暂不支持）。

#### 通用登录流程（每次验收前执行）

##### Deep-Dive Documentation

| Reference | When to Use |
|-----------|-------------|
| [references/commands.md](references/commands.md) | Full command reference with all options |


```bash
# 1. 打开目标页面
agent-browser open <目标URL> --headed

# 2. 等待页面加载完成
agent-browser wait --load networkidle

# 3. 判断是否需要登录（获取可交互元素快照）
agent-browser snapshot -i

# 4. 若快照中存在登录表单，执行登录
agent-browser fill <password-selector> "<密码>"
agent-browser find role button click --name "登录"
agent-browser wait --load networkidle

# 5. 登录后导航至目标功能页
agent-browser open <目标功能URL>
agent-browser wait --load networkidle
```

#### 验收点列表

按以下格式输出每条验收点，验收点需与**交互行为清单（IB-xx）一一对应**，覆盖：正常流程（Happy Path）、禁用状态、提交后列表更新、Toast 文案、弹窗开/关行为。

---

**AC-001：<验收点名称>**

前置条件：<页面状态描述，如：列表中已有 N 条数据>

```bash
# 1. 对目标区域取快照（操作前），获取元素 ref
agent-browser snapshot -i
# 快照返回元素引用，如 @e1（按钮）、@e2（输入框）等

# 2. 通过 ref 执行操作
agent-browser click @e1
agent-browser wait --load networkidle

# 3. 对目标区域取快照（操作后），与操作前对比
agent-browser snapshot -i
```

期望结果（粗略对比快照变化）：
- [ ] <可观察的 UI 变化描述，如：弹窗区域出现，标题文字为"新增分块">
- [ ] <可观察的 UI 变化描述，如：列表区域新增一行>

---

**AC-002：禁用状态验证**

```bash
# 对禁用按钮区域取快照，观察按钮样式（灰色/disabled 属性）
agent-browser snapshot -i
# 快照返回 @e1（禁用按钮）

# 悬浮按钮后再取快照，观察 Tooltip 是否出现
agent-browser hover @e1
agent-browser snapshot -i
```

期望结果：
- [ ] 快照显示按钮为禁用样式（灰色，cursor: not-allowed）
- [ ] 悬浮后快照出现 Tooltip 文案：<禁用原因文案>

---

**AC-003：提交成功后区域更新**

```bash
# 记录提交前列表区域快照
agent-browser snapshot -i

# 取操作区快照，获取新增按钮 ref
agent-browser snapshot -i
# 快照返回 @e1（新增按钮）

agent-browser click @e1
agent-browser wait --load networkidle

# 弹窗出现后取快照，获取输入框和确认按钮 ref
agent-browser snapshot -i
# 快照返回 @e2（输入框）、@e3（确认按钮）

agent-browser fill @e2 "<测试内容>"
agent-browser click @e3
agent-browser wait --load networkidle

# 提交后对列表区域和通知区域取快照
agent-browser snapshot -i
```

期望结果：
- [ ] 列表区域快照新增一条记录（与提交前快照对比）
- [ ] Toast 区域快照包含成功提示文案：<成功提示文案>

---

### 七、执行文档（验收完成后输出）

> 验收通过后，将本次开发的完整交付物汇总为一份执行文档，保存至 `.claude/design/<功能名称>-execution.md`。

执行文档包含以下内容：

#### 7.1 变更文件清单

| 文件路径 | 变更类型 | 变更说明 |
|---------|---------|---------|
| `projects/app/src/pageComponents/xxx/index.tsx` | 修改 | 新增按钮及弹窗逻辑 |
| `packages/web/i18n/zh/dataset.json` | 修改 | 新增 i18n key |

#### 7.2 核心代码变更

对每个变更文件，输出关键代码片段（diff 格式或完整函数）：

```diff
// projects/app/src/pageComponents/xxx/index.tsx
+ <Button onClick={onOpenAddChunk}>
+   {t('dataset:add_chunk_btn')}
+ </Button>
```

#### 7.3 验收结果汇总

| 验收点 | 状态 | 快照对比结论 | 备注 |
|--------|------|------------|------|
| AC-001：点击新增分块打开弹窗 | ✅ 通过 | 操作后快照出现弹窗区域 | — |
| AC-002：编辑按钮禁用态 | ✅ 通过 | 快照显示灰色禁用样式，Tooltip 文案正确 | — |
| AC-003：提交后列表更新 | ❌ 未通过 | 列表区域无变化 | 待排查 onSuccess 回调 |

#### 7.4 遗留问题与后续跟进

- 列出验收未通过的问题及原因分析
- 列出本次未覆盖的边界场景（需后续补充验收）
- 列出后端依赖项（如接口字段尚未返回）的跟进状态

---

## 输出格式要求

- 使用 Markdown 输出，结构清晰
- 组件识别部分用表格呈现
- 交互逻辑用流程图（Mermaid）或有序列表
- 验收点输出为可直接执行的 `agent-browser` shell 命令块
- 执行文档在验收完成后单独输出，保存至 `.claude/design/` 目录
- 最后附上【开发注意事项】：包含潜在坑点、状态管理建议、接口时序等
- **文档末尾必须输出「AI-TODO 汇总表」**，列出所有 `T-xx` 编号的待确认项；若无不确定项，明确写「无 AI-TODO 待处理」
