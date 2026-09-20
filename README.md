# AI Builder ENV

AI 构建环境管理平台，用于统一管理 FastGPT 部署所需的裸金属、模型、HCI、数据库等环境资源，支持一键部署和实时日志。

当前版本：**0.3.1.6**（2026-09-20，新增：Mock 站点 Server —— FastGPT「网页链接」导入验证）

## 功能特性

- **资源管理**：裸金属服务器、AI 模型、HCI 环境、FastGPT 环境、数据库的增删改查
- **模型探测**：模型表每行可一键探测 OpenAI 兼容接口可达性（embedding/rerank/p2t/LLM）
- **FastGPT 模型配置**：自动将 embedding/rerank/p2t/LLM 模型配置到指定 FastGPT 环境
- **权限控制**：3 级角色（root / admin / user），基于 JWT 的认证体系
- **一键部署**：直接调用 HCI REST API 全流程部署 FastGPT 环境虚拟机，SSE 实时日志输出
- **IP 探活**：部署前验证目标主机可达性
- **定时自动更新**：配置定时任务，每天自动查询 Bello 获取最新构建包并更新指定 FastGPT 环境
- **Mock 模型管理**：一键启动/停止 OpenAI 兼容本地 Mock Server，供 FastGPT 脱离真实模型测试（`backend/tools/mock_llm_server.py`，管理详见 [Mock 模型模块重构方案](changelogs/202609/20260905-Mock模型模块重构方案.md)；可模拟 `reasoning_content` / `reasoning` / `<think>` 三种思考段形态，对拍前需在 FastGPT 管理端手工开启模型配置的 `reasoning` 与 `reasoningEffort` 两个开关，见 [思考字段响应](changelogs/202609/20260916-Mock模型支持思考字段响应设计.md)）
- **Mock 工具管理**：一键启动/停止 Mock 工具服务，供 FastGPT 脱离真实 HTTP/MCP 工具验证调用链路
- **Mock 文件库管理**：一键启动/停止实现 FastGPT「API 知识库（自定义 API）」契约的本地 Mock 服务，供 FastGPT 脱离真实文件服务器验证目录拉取、内容获取与权限同步（`backend/tools/mock_file_server.py`，设计见 [Mock 文件库 Server 设计](changelogs/202609/20260910-Mock文件库Server设计.md)）
- **Mock 站点管理**：一键启动/停止本地静态站点服务，供 FastGPT 通用知识库「**网页链接**」导入验证抓取、CSS 选择器、HTML→Markdown 保真度与字符编码（含 GBK 页）四条链路。内置 6 个确定性验证页，正文各嵌一个 `MOCK-WEB-MARKER` 标记可在分块结果里检索；界面直接给出**可复制给 FastGPT 的完整 URL**与建议选择器，并展示服务端**抓取留痕**（User-Agent 用于识别抓取端身份）。**只做契约级验证，真实导入结果需在 FastGPT 侧自行对拍**（`backend/tools/mock_site_server.py`，见 [Mock 站点 Server](changelogs/202609/20260920-Mock站点Server.md)，设计见 [设计文档](changelogs/202609/20260920-Mock站点Server设计.md)）

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Python 3.12 + FastAPI + SQLAlchemy + SQLite |
| 前端 | Vue 3 + TypeScript + Vite + Pinia |
| 部署 | Docker Compose + Nginx |
| 认证 | JWT（python-jose）+ SHA-256 密码加密 |

## 项目结构

```
AI_Builder_ENV/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI 入口
│   │   ├── auth.py          # JWT 认证
│   │   ├── models.py        # ORM 模型（7 张表）
│   │   ├── schemas.py       # Pydantic 数据模型
│   │   ├── database.py      # 数据库连接与初始化
│   │   └── routers/
│   │       ├── auth.py      # 认证路由
│   │       ├── crud.py      # CRUD 路由
│   │       ├── deploy.py    # 部署路由（SSE）
│   │       ├── model_config.py  # 模型探测与配置路由
│   │       └── auto_update.py  # 定时自动更新路由
│   └── tools/
│       ├── fastgpt_deploy.py          # FastGPT SSH 更新工具
│       ├── fastgpt_bello_deploy.py    # HCI 环境部署工具（直调 HCI API）
│       └── scheduler.py               # 定时任务调度器
├── frontend/
│   └── src/
│       ├── api/             # axios 封装（auth/crud/deploy/model_config）
│       ├── stores/          # Pinia 状态（auth/table/theme）
│       ├── components/      # Vue 组件
│       └── types/           # TypeScript 类型定义
├── data/                    # SQLite 数据库文件
├── changelogs/              # 详细版本记录
├── docker-compose.yml
├── Dockerfile.backend
├── Dockerfile.frontend
├── nginx.conf
├── Makefile
└── .env
```

## 快速开始

### 环境要求

- Docker & Docker Compose（推荐生产部署）
- 或：Python 3.12+、Node.js 20+（本地开发）

### 配置环境变量

复制并编辑 `.env` 文件：

```bash
cp .env.example .env  # 如有示例文件
```

主要配置项：

```env
DATABASE_PATH=./data/env.db
JWT_SECRET=your-secret-key
JWT_EXPIRE_MINUTES=1440
BACKEND_PORT=21554
DEFAULT_SSH_PORT=22345
DEFAULT_SSH_USER=root
DEFAULT_SSH_PASS=your-ssh-password
```

### systemd 部署（推荐）

应用以宿主服务方式运行，使用系统 Python 3.10+ 创建 venv：

```bash
python3 -m venv backend/.venv
uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
# 或使用内部镜像: UV_INDEX_URL=http://mirrors.sangfor.org/pypi/simple/ uv pip install ...
cd frontend && npm install && npm run build   # 构建前端到 frontend/dist
sudo cp deploy/ai-builder-env.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-builder-env
```

> 当前 10.109.96.128 实例使用 **systemd --user** 服务 `ai-builder-env.service`
> （单元文件 `~/.config/systemd/user/ai-builder-env.service`，已 `enable-linger` 开机自启）：
> ```bash
> systemctl --user status ai-builder-env.service     # 状态
> systemctl --user restart ai-builder-env.service    # 重启
> journalctl --user -u ai-builder-env.service -f     # 实时日志
> ```

> ⚠️ 该单元需配 **`KillMode=process`**（`~/.config/systemd/user/ai-builder-env.service.d/killmode.conf`，
> 改完 `systemctl --user daemon-reload`）。平台托管的 Mock 实例（模型 / 工具 / 文件库）都是后端
> `subprocess.Popen` 的孩子，与后端同属该单元的 cgroup；systemd 默认的 `KillMode=control-group`
> 会在重启时向整个 cgroup 发 SIGTERM，**每次重启后端就把所有 Mock 实例一并杀掉**，
> 而 `keep_running` 默认 0、界面上也没有这一项，起不回来。Mock 实例按设计要跨重启独立存活
> （由 `reconcile_mock_servers` 收养），故只杀主进程：
> ```bash
> mkdir -p ~/.config/systemd/user/ai-builder-env.service.d
> printf '[Service]\nKillMode=process\n' > ~/.config/systemd/user/ai-builder-env.service.d/killmode.conf
> systemctl --user daemon-reload && systemctl --user restart ai-builder-env.service
> ```

访问 `http://<host>:21554`。

### Docker 部署（备选）

```bash
make docker-up    # 构建并启动
make docker-down  # 停止
```

服务启动后访问 `http://localhost`。

### 本地开发

```bash
# 安装依赖
make install-backend
make install-frontend

# 分别启动
make dev-backend   # http://localhost:21554
make dev-frontend  # http://localhost:5173（代理到 21554）
```

## API 概览

| 模块 | 路径 | 说明 |
|------|------|------|
| 认证 | `POST /api/auth/login` | 登录，返回 JWT |
| 认证 | `GET /api/auth/status` | 获取当前用户信息 |
| 认证 | `POST /api/auth/change-password` | 修改密码 |
| CRUD | `GET/POST /api/<table>` | 查询列表 / 新增记录 |
| CRUD | `PUT/DELETE /api/<table>/<id>` | 编辑 / 删除记录 |
| 部署 | `POST /api/fastgpt-deploy` | FastGPT 更新（SSH，SSE 流） |
| 部署 | `POST /api/fastgpt-bello-deploy` | HCI 环境部署（SSE 流） |
| 模型 | `POST /api/model-probe` | 模型接口探测（curl） |
| 模型 | `POST /api/fastgpt-model-config` | 将模型配置到 FastGPT 环境 |
| 自动更新 | `POST /api/fastgpt_auto_update_configs/{id}/toggle` | 启用/禁用定时任务 |
| 自动更新 | `POST /api/fastgpt_auto_update_configs/{id}/run-now` | 手动触发立即更新 |
| 自动更新 | `GET /api/fastgpt_auto_update_configs/jobs` | 查询调度器任务列表 |
| 工具 | `GET /api/ping/<ip>` | IP 探活检测 |

| 工具 | `GET /api/models/options` | 模型列表（按类型分组） |

数据表：`bare_metals` / `models` / `hci` / `fastgpt_envs` / `databases` / `mock_models` / `users` / `fastgpt_auto_update_configs`

## 权限说明

| 角色 | 权限 |
|------|------|
| root | 全部权限，可编辑 creator/maintainer 字段 |
| admin | 可编辑所有记录 |
| user | 仅编辑自己创建或维护的记录 |

系统预置 20 个用户，密码为工号。

## 版本记录

| 版本 | 日期 | 说明 |
|------|------|------|
| [0.3.1.6](changelogs/202609/20260920-Mock站点Server.md) | 2026-09-20 | Mock 站点 Server：第 4 类 Mock 服务，6 个确定性验证页供 FastGPT「网页链接」导入验证抓取/选择器/Markdown 保真/字符编码；界面给可复制 URL + 抓取留痕（UA 识别抓取端） |
| [0.3.1.5](changelogs/202609/20260916-Mock模型支持思考字段响应设计.md) | 2026-09-16 | Mock 模型支持三种思考段形态（`reasoning_content` / `reasoning` / `<think>` 内联），表单可选、运行中保存即热更新 |
| [0.3.1.4](changelogs/202609/20260917-备注列支持多行显示.md) | 2026-09-17 | 备注列支持多行：列级 `multiline` 开关 + 单元格 `pre-wrap` 保留换行（长行仍自动折行），表单备注改 `textarea` |
| [0.3.1.3](changelogs/202609/20260914-监控注入支持多节点集群方案.md) | 2026-09-14 | 监控注入支持多节点集群：单/多节点模式（默认单节点）、每节点独立端口/用户名/密码、凭据改经 stdin 不再进 argv、AI 助手 nodeSelector 钉入口节点 |
| [0.3.1.2](changelogs/202609/20260914-模型表新增备注列.md) | 2026-09-14 | 模型表新增「备注」列，形态与 HCI 表一致；老库启动时自动幂等补列 |
| [0.3.0.1](changelogs/202609/20260905-P2T-mock对齐真实MinerU服务.md) | 2026-09-05 | 补丁：Mock P2T 对齐真实 MinerU（真实页数 + 多页拼排 + 422 语义），全量上线 8080/8082/18081 |
| [0.3.0.0](changelogs/202609/20260905-Mock模型模块重构方案.md) | 2026-09-05 | 里程碑：版本进入 0.3 系列（Mock 重构 + 服务托管 + DB 治理）|
| [0.2.4.11](changelogs/histories/v0.2.4.11.md) | 2026-05-12 | Mock 大模型服务：OpenAI 兼容本地 Mock Server + 平台一键启动/停止管理 |
| [0.2.4.10](changelogs/histories/v0.2.4.10.md) | 2026-04-29 | FastGPT定时自动更新：每天自动查询Bello获取最新构建包并更新指定环境 |
| [0.2.4.9](changelogs/histories/v0.2.4.9.md) | 2026-04-28 | VMA下载目录从内存改为磁盘 + 部署后自动清理残留文件 |
| [0.2.4.8](changelogs/histories/v0.2.4.8.md) | 2026-04-20 | FastGPT模型配置工具：下拉选项中备注模型创建人 |
| [0.2.4.7](changelogs/histories/v0.2.4.7.md) | 2026-04-09 | FastGPT更新工具修复：HTTP下载镜像tar后自动import到containerd，导入失败阻断helm upgrade |
| [0.2.4.6](changelogs/histories/v0.2.4.6.md) | 2026-04-08 | 初始化进程稳定性修复：setsid隔离 + k8s就绪检测 + 镜像导入等待后自动重试 |
| [0.2.4.5](changelogs/histories/v0.2.4.5.md) | 2026-04-08 | 等待倒计时动态显示 + 分组等待120s + 去掉初始化日志 + 部署成功自动写入环境信息表 |
| [0.2.4.4](changelogs/histories/v0.2.4.4.md) | 2026-04-07 | 等待时间300s + 初始化后执行ssh-acl.sh及清理Completed Pod + 关闭弹窗不再询问直接提示手动删VM |
| [0.2.4.3](changelogs/histories/v0.2.4.3.md) | 2026-04-07 | MongoDB镜像预拉取 + SSH可达后60s等待 + 还原nohup命令 + 部署中断清理VM + 弹窗支持中途关闭 |
| [0.2.4.2](changelogs/histories/v0.2.4.2.md) | 2026-04-07 | FastGPT表维护人筛选 + Bello部署成功后自动写入并刷新环境信息表 |
| [0.2.4.1](changelogs/histories/v0.2.4.1.md) | 2026-04-03 | 部署流程优化：磁盘规格调整、初始化改nohup后台+tail实时日志、CRD修复 |
| [0.2.4](changelogs/histories/v0.2.4.md) | 2026-04-03 | 环境部署重构：移除Bello依赖，直接调HCI API，新增网关/子网掩码字段 |
| [0.2.3.1](changelogs/histories/v0.2.3.1.md) | 2026-04-02 | 模型配置 Token 鉴权修复 + 后端重构 |
| [0.2.3](changelogs/histories/v0.2.3.md) | 2026-04-02 | 模型探测 + FastGPT 模型配置 + 弹窗关闭行为优化 |
| [0.2.2.4](changelogs/histories/v0.2.2.4.md) | 2026-04-01 | 工具图标替换 + 图标尺寸统一 |
| [0.2.2.1](changelogs/histories/v0.2.2.1.md) | 2026-03-31 | HCI 链接超链接 + 样式优化 + 部署优化 |
| [0.2.2](changelogs/histories/v0.2.2.md) | 2026-03-31 | FastGPT 环境部署 + 用户列表更新 |
| [0.2.1](changelogs/histories/v0.2.1.md) | 2026-03-31 | 用户权限系统 + 字段调整 |
| [0.2.0](changelogs/histories/v0.2.0.md) | 2026-03-31 | 架构重构：前后端分离 |

完整记录见 [CHANGELOG.md](CHANGELOG.md)。
