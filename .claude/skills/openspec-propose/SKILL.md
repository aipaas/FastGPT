---
name: openspec-propose
description: 一站式创建新变更提案，生成设计方案和任务清单，准备进入实施阶段。当用户快速描述想要构建的内容时使用。
license: MIT
compatibility: 需要安装 openspec CLI。
metadata:
  author: openspec
  version: "1.0"
  generatedBy: "1.3.1"
---

提出一个新变更 - 一键创建变更并生成所有产物。

我将创建如下产物：
- proposal.md（做什么 & 为什么）
- design.md（怎么做）
- tasks.md（实施步骤）

准备实施时，运行 `/opsx:apply`

---

**输入**：用户的请求应包含变更名称（kebab-case 格式）或他们想要构建的内容描述。

**步骤**

1. **如果没有明确输入，询问用户想构建什么**

   使用 **AskUserQuestion 工具**（开放式，无预设选项）询问：
   > "你想做什么变更？描述一下你想构建或修复的内容。"

   从描述中推导出 kebab-case 格式的名称（例如："添加用户登录" → `add-user-auth`）。

   **重要**：在理解用户想构建什么之前，不要继续。

2. **创建变更目录**
   ```bash
   openspec new change "<名称>"
   ```
   这会在 `openspec/changes/<名称>/` 创建脚手架变更目录，包含 `.openspec.yaml`。

3. **获取产物构建顺序**
   ```bash
   openspec status --change "<名称>" --json
   ```
   解析 JSON 获取：
   - `applyRequires`：实施前需要的产物 ID 数组（例如 `["tasks"]`）
   - `artifacts`：所有产物列表及其状态和依赖关系

4. **按顺序创建产物，直到可实施状态**

   使用 **TodoWrite 工具** 跟踪产物进度。

   按依赖顺序循环处理产物（优先处理无待办依赖的产物）：

   a. **对于每个状态为 `ready`（依赖已满足）的产物**：
      - 获取指令：
        ```bash
        openspec instructions <产物-id> --change "<名称>" --json
        ```
      - 指令 JSON 包含：
        - `context`：项目背景（对你的约束 - 不要包含在输出中）
        - `rules`：产物特定的规则（对你的约束 - 不要包含在输出中）
        - `template`：输出文件的结构
        - `instruction`：该产物类型的模式特定指导
        - `outputPath`：产物的写入路径
        - `dependencies`：已完成的产物，供阅读上下文
      - 阅读已完成的依赖文件以获取上下文
      - 使用 `template` 作为结构创建产物文件
      - 应用 `context` 和 `rules` 作为约束 - 但不要将它们复制到文件中
      - 显示简要进度："已创建 <产物-id>"

   b. **继续直到所有 `applyRequires` 产物完成**
      - 创建每个产物后，重新运行 `openspec status --change "<名称>" --json`
      - 检查 `applyRequires` 中的每个产物 ID 在产物数组中是否都有 `status: "done"`
      - 当所有 `applyRequires` 产物都完成时停止

   c. **如果产物需要用户输入**（上下文不明确）：
      - 使用 **AskUserQuestion 工具** 澄清
      - 然后继续创建

5. **显示最终状态**
   ```bash
   openspec status --change "<名称>"
   ```

**输出**

完成所有产物后，总结：
- 变更名称和位置
- 已创建的产物列表及简要描述
- 就绪状态："所有产物已创建！准备实施。"
- 提示："运行 `/opsx:apply` 或让我实施，开始处理任务。"

**产物创建指南**

- 遵循 `openspec instructions` 中各产物类型的 `instruction` 字段
- 模式定义了每个产物应包含的内容 - 请遵循
- 在创建新产物前，阅读依赖产物以获取上下文
- 使用 `template` 作为输出文件的结构 - 填入各章节内容
- **重要**：`context` 和 `rules` 是对**你**的约束，不是文件内容
  - 不要将 `<context>`、`<rules>`、`<project_context>` 块复制到产物中
  - 它们指导你写什么，但绝不应出现在输出中

**护栏规则**
- 创建实施所需的**所有**产物（由模式的 `apply.requires` 定义）
- 在创建新产物前，务必阅读依赖产物
- 如果上下文严重不明确，询问用户 - 但更倾向于做出合理决策以保持进度
- 如果同名变更已存在，询问用户是继续还是创建新变更
- 写入后验证每个产物文件是否存在，然后再继续下一个
