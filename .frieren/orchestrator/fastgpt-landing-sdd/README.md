## 工作流程

### 1. variables.jsonc 文件，定义任务中的全局变量

- `assets_url`: 静态资源路径，如：`src/assets`

### 2. task-list.json 文件，编写任务文档（需求文档）

- `description`: 任务描述
- `steps`: 任务实现的具体步骤
- `passes`: 任务实现标识（完成后改为 `true`）

### 3. 执行任务

确认所有内容无误后，鼠标右键执行 agent 任务编排

### 4. 验证流程（按顺序执行）

#### 4.1 国际化词条检查（01-i18n.md）

扫描当前代码改动，找出所有硬编码的中英文文案，迁移至 `src/i18n/index.js` 并替换为 `t()` 调用。

**验证标准**：
- ✅ `zh` 和 `en` 的新增 key 结构完全对称
- ✅ 组件模板中无残留中英文硬编码文案

#### 4.2 静态资源本地化（02-verfify-asset.md）

扫描当前代码改动，找出所有引用 `ccode.uedc.sangfor.com.cn` 外链的图片资源，下载至 `{{assets_url}}/imgs/` 并更新引用路径。

```bash
# 快速搜索是否存在 ccode 外链
grep -r "ccode.uedc.sangfor.com.cn" src/
```

**验证标准**：
- ✅ 无残留 ccode 外链
- ✅ 所有图片使用 `import` 引入并以 `:src="变量名"` 动态绑定

#### 4.3 验证 UI 界面（03-check-ui.md）

启动开发服务器，通过浏览器验证所有 `passes: false` 的任务。

```bash
npm run dev
# 服务启动在 http://localhost:3000
```

**验证通过条件**：
- ✅ 所有 steps 在代码中已实现
- ✅ 界面渲染符合设计要求
- ✅ 交互功能正常工作
- ✅ 控制台无错误或警告

## 文件结构

```
fastgpt-landing-sdd/
├── scripts/
│   ├── generate-task.ts       # 单任务文档生成脚本
│   └── generate-tasks.ts      # 批量任务文档生成脚本
├── 01-i18n.md                 # 国际化词条检查与补全
├── 02-verfify-asset.md        # 静态资源检查与本地化
├── 03-check-ui.md             # UI 界面验证
├── deps.jsonc                 # 任务依赖关系配置
├── README.md                  # 说明文档（本文件）
├── task-list.json             # 任务列表文件（手动编写）
├── task-list.schema.json      # 任务列表 JSON Schema 验证文件
├── variables.jsonc            # 变量配置文件
└── task*.md                   # 自动生成的任务文档
```
