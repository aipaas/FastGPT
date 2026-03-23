# UI 界面验证

本文档定义了 UI 界面验证的完整流程，**将任务完成度检查与浏览器界面验证合并执行**，提高验证效率。

## 步骤一 环境准备

### 1.1 读取前置文档

- 需求文档: `{@folder:./task-list.json}`
- 服务启动端口：从 `vite.config.js` 中读取，端口配置为 **3000**

### 1.2 开发服务器管理

#### 启动服务

在后台执行以下命令启动开发服务器：

```bash
npm run dev
```

服务将在 `http://localhost:3000` 启动。

#### 停止服务

```bash
# 查找并终止占用端口的进程
# Windows:
netstat -ano | findstr :3000
taskkill /PID <进程ID> /F

# 或使用 Ctrl+C 停止前台运行的服务
```

### 1.3 用户认证

若访问页面时需要登录，使用以下凭据完成认证：

```bash
# 打开登录页面后，填写账号密码
agent-browser fill @username "{{username}}"
agent-browser fill @password "{{password}}"
agent-browser click @submit
agent-browser wait --text "登录成功" 5000
```

> 账号密码参数来自 `variables.jsonc`，当前配置：username=`{{username}}`，password=`{{password}}`

### 1.4 确认需要验证的功能点

**读取任务的验证流程**：
- 获取 `function_verify_points`字段中的所有信息，仔细阅读其中的要求以及功能点、功能点验证通过方式
```json
{
  "description": "任务描述",
  "steps": [...],
  "function_verify_points": [...], // <- 功能点描述以及验证通过方式
}
```

## 步骤二 合并验证流程（⚠️ 核心流程）

### 2.1 验证策略

**合并原则**：
- ✅ 读取 `task-list.json`，获取所有 `passes: false` 的任务
- ✅ 提取路由信息（从 dependence_context.path 中解析）
- ✅ 从 `function_verify_points` 字段中提取功能点描述和验证方式，提取到`function_verify_points` 之后，因为各个功能之间有关联，所以需要合并验证流程
- ✅ **一次路由访问 = 一次完整验证**（代码检查 + 界面验证 + 控制台检查）
- ✅ 验证通过后立即更新 `task-list.json` 中对应任务的 `passes` 字段为 `true`

### 2.2 执行流程

#### 2.2.1 提取待验证任务

```typescript
// 1. 读取 task-list.json
const taskList = readJsonFile('./task-list.json')

// 2. 筛选未完成的任务
const pendingTasks = taskList.task.filter(t => t.passes === false)

// 3. 提取路由信息（从 dependence_context.path 中解析）
// 例如: "packages/main/views/workspace/[workspaceId]/monitoring/global-observation/index.vue"
// 解析为路由: "/workspace/:workspaceId/monitoring/global-observation"
const routes = extractRoutesFromTasks(pendingTasks)
```

#### 2.2.2 逐个路由验证（合并流程）

**对每个路由执行以下完整流程**：

```bash
# === 阶段 1: 页面加载与初始化 ===
agent-browser set viewport 1920 1080 && agent-browser open "http://localhost:3000/#{route}"
# 导航到目标路由

# 若跳转到登录页，先完成认证
agent-browser fill @username "{{username}}"
agent-browser fill @password "{{password}}"
agent-browser click @submit
agent-browser wait --text "登录成功" 5000

# === 阶段 2: 控制台检查（页面加载后） ===
agent-browser errors
# ⚠️ 必须执行：检查是否有 JavaScript 错误

agent-browser errors --clear
# ⚠️ 必须执行：检查是否有 JavaScript 错误

agent-browser console
# ⚠️ 必须执行：检查是否有 Vue 警告或其他控制台输出

# === 阶段 3: 视觉效果验证 ===
agent-browser screenshot {@folder:./temp}/[pagename]+[function]+[timestamp].png
# 获取页面快照，验证以下内容：
# ✅ 布局结构是否符合 task-list 中的 steps 描述
# ✅ 组件是否正确渲染（sf-title, sf-tabs, sf-select 等）
# ✅ 样式和间距是否符合要求
# ✅ 颜色和字体是否正确

# === 阶段 4: 交互功能验证 ===
# 根据 task-list 中的 function_verify_points 描述，验证交互功能

# 示例：验证时间筛选器
# 先尝试使用 dom-snapshot
agent-browser dom-snapshot
# 如果无法找到对应的元素，则使用
agent-browser snapshot -i
# 获取可交互元素快照，查找时间选择器的 utid

agent-browser click @e1
# 点击时间选择器（@e1 替换为实际 ref）

agent-browser wait --text "确定" 5000
# 等待弹窗打开

# === 阶段 5: 控制台检查（交互后） ===
agent-browser errors
# ⚠️ 必须执行：检查交互后是否产生 JavaScript 错误
agent-browser errors --clear # 获取完错误后，清空错误列表

agent-browser console
# ⚠️ 必须执行：检查交互后是否产生 Vue 警告
agent-browser console --clear # 获取完输出后，清空输出列表

# === 阶段 6: 代码实现验证 ===
# 读取路由对应的 Vue 文件（使用 read_file 工具）
# 验证 task-list 中的 steps 是否在代码中实现

agent-browser reload # 修复代码之后，重新加载页面，确保状态一致
```

```typescript
// === 阶段 7: 更新任务状态 ===
if (stepsImplemented && noConsoleErrors) {
  // 更新 task-list.json 中对应任务的 passes 字段为 true
  updateTaskStatus(task.id, true)
}
```

#### 2.2.3 控制台检查规范（⚠️ 关键）

**执行时机**：
- ✅ 页面导航后（必须）
- ✅ 每次点击操作后（必须）
- ✅ 每次表单填写后（必须）
- ✅ 弹窗打开/关闭后（必须）
- ✅ 任何可能触发页面更新的操作后（必须）

**检查命令**：
```bash
agent-browser errors    # 检查 JavaScript 错误
agent-browser console   # 检查控制台所有输出（包含 Vue 警告）

agent-browser errors --clear # 获取完错误后，清空错误列表
agent-browser console --clear # 获取完输出后，清空输出列表
```

**检查内容**：
- ✅ 无 JavaScript 错误（errors）
- ✅ 无 Vue 警告（console）
- ✅ 无资源加载失败（404等）
- ✅ 无网络请求失败

**错误处理**：
- 如果发现错误，记录错误信息
- 根据错误类型判断是否影响任务完成度
- 如果是阻塞性错误，标记任务为未完成并记录原因

### 2.3 验证检查清单

**每个路由验证时，对照 task-list 中的 steps 逐项检查**：

#### 检查项示例（以服务稳定性监控为例）

| 步骤描述 | 检查方法 | 验证结果 |
|---------|---------|---------|
| 使用 flex 布局，垂直方向排列 | `agent-browser snapshot` + 检查 DOM 结构 | ☐ 通过 ☐ 未通过 |
| 标题区域显示 '服务稳定性' | `agent-browser snapshot` + 检查文本内容 | ☐ 通过 ☐ 未通过 |
| 统计数值区域使用 flex 布局，水平排列 | `agent-browser snapshot` + 检查 DOM 结构 | ☐ 通过 ☐ 未通过 |
| 第一个统计卡片显示 '99.5%' 和 '均值' | `agent-browser snapshot` + 检查文本内容 | ☐ 通过 ☐ 未通过 |
| 折线图使用 echarts 实现 | `agent-browser dom-snapshot` + 检查图表渲染 | ☐ 通过 ☐ 未通过 |
| 创建 fetchServiceAvailability 方法 | read_file + 检查代码实现 | ☐ 通过 ☐ 未通过 |
| 在 mounted 生命周期中调用数据获取 | read_file + 检查代码实现 | ☐ 通过 ☐ 未通过 |
| 监听窗口 resize 事件 | read_file + 检查代码实现 | ☐ 通过 ☐ 未通过 |

### 2.4 交互功能验证流程

**基本操作流程**：

| 操作类型 | 完整流程 |
|---------|---------|
| 导航跳转 | `agent-browser set viewport 1920 1080 && agent-browser open <url>` → `agent-browser wait --text <text>` → **控制台检查** → `agent-browser snapshot` → `agent-browser screenshot` |
| 点击操作 | `agent-browser snapshot -i` → 查找 @ref → `agent-browser click @ref` → `agent-browser wait --text <text>` → **控制台检查** → `agent-browser snapshot` |
| 表单填写 | `agent-browser snapshot -i` → 查找 @ref → `agent-browser fill @ref "value"` → **控制台检查** → `agent-browser snapshot` |
| 搜索操作 | `agent-browser snapshot -i` → `agent-browser fill @ref "keyword"` → 触发搜索 → `agent-browser wait --load networkidle` → `agent-browser wait --text <result>` → **控制台检查** → `agent-browser snapshot` → `agent-browser screenshot` |

**搜索操作详细流程**：
```bash
# 1. 获取可交互元素快照，识别搜索框和搜索按钮
agent-browser snapshot -i

# 2. 填写搜索框
agent-browser fill @e1 "搜索关键词"

# 3. 验证输入内容
agent-browser snapshot -i

# 4. 触发搜索（Enter 键或点击搜索按钮）
agent-browser press Enter
# 或
agent-browser click @e2

# 5. 等待网络请求完成（最多 10 秒）
agent-browser wait --load networkidle

# 6. 等待 DOM 更新（最多 5 秒）
agent-browser wait --text "搜索结果关键词" 5000

# 7. 控制台检查 ← 必须执行
agent-browser errors
agent-browser console

agent-browser errors --clear # 获取完错误后，清空错误列表
agent-browser console --clear # 获取完输出后，清空输出列表

# 8. 确认搜索结果并截图
agent-browser snapshot
```

## 步骤三 验证结果处理

### 3.1 更新 task-list.json

**验证通过的条件**：
- ✅ 所有 steps 在代码中已实现
- ✅ 界面渲染符合设计要求
- ✅ 交互功能正常工作
- ✅ 控制台无错误或警告

**更新操作**：
```typescript
// 将对应任务的 passes 字段修改为 true
{
  "description": "任务描述",
  "steps": [...],
  "passes": true  // ← 修改为 true
}
```
