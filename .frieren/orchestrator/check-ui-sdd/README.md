# check-ui-sdd — 交互检视 UI 问题自动修复智能体

## 功能说明

该智能体用于自动化处理**交互检视（SDD）阶段**产生的 UI 问题。它按顺序完成以下三个阶段：

| 阶段 | 任务文件 | 描述 |
|------|----------|------|
| 1 | `read-wiki.md` | 访问 Wiki 页面，抓取指定责任人的所有**未完成**问题，含截图，保存到本地 JSON |
| 2 | `know-bug.md` | 读取截图，对每条问题的描述进行补充完善（明确当前问题与预期效果） |
| 3 | `fix-bug.md` | 逐条定位代码、修复问题，并通过浏览器截图验证修复结果 |

三个阶段严格串行执行（由 `deps.jsonc` 定义依赖链），中间产物统一存放在本目录的 `ui-check-bug.json` 和 `pics/` 子目录中。

---

## 前置条件

### 1. 启动本地开发服务器

`fix-bug.md` 阶段需要打开浏览器验证修复效果，**请在运行智能体前确保项目已在本地启动**：

```bash
pnpm dev
```

默认验证地址为 `http://localhost:3000`。如果你的项目运行在其他端口，请在 `fix-bug.md` 中全局替换端口号后再运行。

### 2. 安装 agent-browser

`fix-bug.md` 阶段使用 `agent-browser` 工具进行浏览器自动化。确保已全局安装：

```bash
npm install -g @sxf/agent-browser
# 或
npx @sxf/agent-browser --version
```

---

## 参数配置

运行前，打开 `variables.jsonc`，填写以下四个参数：

```jsonc
{
  // Wiki 交互检视页面的完整 URL
  "wiki_url": "https://wiki.sangfor.com/pages/viewpage.action?pageId=253856451",

  // 责任人姓名（用于在 Wiki 表格中筛选属于你的问题）
  "user": "",

  // 登录账号（用于登录本地开发环境进行浏览器验证）
  "user_name": "",

  // 登录密码
  "pwd": ""
}
```

| 参数 | 是否必填 | 说明 |
|------|----------|------|
| `wiki_url` | 否（已有默认值） | Wiki 交互检视页面地址，如指向其他页面请修改 |
| `user` | **必填** | 你在 Wiki 表格"修改人/责任人"列中显示的姓名，用于筛选属于自己的问题 |
| `user_name` | **必填** | 本地开发环境的登录账号，供浏览器自动登录使用 |
| `pwd` | **必填** | 本地开发环境的登录密码 |

> **安全提示**：`variables.jsonc` 包含明文密码，请勿提交到版本控制系统。

---

## 运行方式

在 Frieren 编排器中选择本目录（`check-ui-sdd`）并启动，智能体将自动按 `read-wiki → know-bug → fix-bug` 顺序执行所有任务。

也可以单独执行某一阶段：直接将对应的 `.md` 文件作为提示词输入给 Claude，并确保 `ui-check-bug.json` 已存在（跳过第一阶段时需手动准备该文件）。

---

## 目录结构

```
check-ui-sdd/
├── README.md            # 本文档
├── deps.jsonc           # 任务依赖链定义（read-wiki → know-bug → fix-bug）
├── variables.jsonc      # 用户参数配置（运行前必须填写）
├── read-wiki.md         # 阶段一：从 Wiki 收集问题
├── know-bug.md          # 阶段二：丰富问题描述
├── fix-bug.md           # 阶段三：修复问题并浏览器验证
├── ui-check-bug.json    # 中间产物：问题列表（运行后自动生成）
└── pics/                # 中间产物：从 Wiki 下载的截图（运行后自动生成）
```

---

## 常见问题

**Q：Wiki 页面需要登录，怎么办？**
智能体在 `read-wiki.md` 阶段会尝试访问 Wiki 页面。若页面要求登录，请提前在浏览器中完成 SSO/LDAP 登录，或在 agent-browser 中配置认证状态后再运行。

**Q：本地服务不在 3000 端口怎么办？**
打开 `fix-bug.md`，将文件中所有 `http://localhost:3000` 替换为实际地址（如 `http://localhost:3001`）。

**Q：只想修复已有问题，不想重新抓取 Wiki？**
手动编辑或保留已有的 `ui-check-bug.json`，然后直接以 `fix-bug.md` 作为提示词执行，跳过前两个阶段即可。
