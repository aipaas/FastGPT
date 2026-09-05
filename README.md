# AI Builder ENV

AI 构建环境管理平台，用于统一管理 FastGPT 部署所需的裸金属、模型、HCI、数据库等环境资源，支持一键部署和实时日志。

当前版本：**0.3.0.1**（2026-09-05，补丁：Mock P2T 对齐真实 MinerU）

## 功能特性

- **资源管理**：裸金属服务器、AI 模型、HCI 环境、FastGPT 环境、数据库的增删改查
- **模型探测**：模型表每行可一键探测 OpenAI 兼容接口可达性（embedding/rerank/p2t/LLM）
- **FastGPT 模型配置**：自动将 embedding/rerank/p2t/LLM 模型配置到指定 FastGPT 环境
- **权限控制**：3 级角色（root / admin / user），基于 JWT 的认证体系
- **一键部署**：直接调用 HCI REST API 全流程部署 FastGPT 环境虚拟机，SSE 实时日志输出
- **IP 探活**：部署前验证目标主机可达性
- **远程桌面**：webtop 桌面容器管理（创建/启停/删除/执行命令/SSH 密钥导入），支持多提供方（本地 docker / SSH 远程主机），创建桌面时选择提供方
- **定时自动更新**：配置定时任务，每天自动查询 Bello 获取最新构建包并更新指定 FastGPT 环境
- **Mock 模型管理**：一键启动/停止 OpenAI 兼容本地 Mock Server，供 FastGPT 脱离真实模型测试（`backend/tools/mock_llm_server.py`，管理详见 [Mock 模型模块重构方案](changelogs/202609/20260905-Mock模型模块重构方案.md)）

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Python 3.10+ + FastAPI + SQLAlchemy + SQLite |
| 前端 | Vue 3 + TypeScript + Vite + Pinia |
| 部署 | 宿主 systemd（推荐）/ Docker Compose + Nginx（备选） |
| 认证 | JWT（python-jose）+ SHA-256 密码加密 |
| 桌面 | docker / docker-compose / paramiko（SSH 执行器） |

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

# 桌面（webtop）配置
DESKTOP_PORT_SCAN_START=45000
DESKTOP_PORT_SCAN_END=60000
DESKTOP_RESERVED_BASES=43000,44000
DESKTOP_DEFAULT_IMAGE=mirrors.sangfor.com/linuxserver/webtop:ubuntu-xfce
DESKTOP_COMPOSE_BIN=/usr/local/bin/docker-compose
DESKTOP_HOST_IP=            # 访问 URL 主机 IP（空 → 自动探测）
```

### systemd 部署（推荐，桌面功能需要宿主 docker 访问）

桌面容器由本地 provider 直接调用宿主 docker / docker-compose / ss 管理，因此
**应用需运行在宿主上**（非容器内），使用系统 Python 3.10+ 创建 venv：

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

访问 `http://<host>:21554`。

### Docker 部署（备选）

```bash
make docker-up    # 构建并启动
make docker-down  # 停止
```

注意：容器化部署下 **local 类型桌面 provider 不可用**（容器内无宿主 docker 访问），
只能使用 SSH provider 指向安装了 docker 的远程主机。服务启动后访问 `http://localhost`。

### 本地开发

```bash
# 安装依赖
make install-backend
make install-frontend

# 分别启动
make dev-backend   # http://localhost:21554
make dev-frontend  # http://localhost:5173（代理到 21554）
```

## 桌面功能说明

### 桌面提供方（provider）

桌面创建在「提供方」上，提供方决定了 docker 命令在哪里执行：

| kind | 说明 | 前置条件 |
|------|------|----------|
| `local` | 应用所在宿主直接执行 docker | 宿主装 docker + docker-compose |
| `ssh` | 通过 SSH（paramiko）远程执行 docker | 远程主机装 docker + docker-compose，SSH 用户有 docker 权限 |

提供方由 **root/admin 管理**（含 SSH 凭据，响应永不返回密码）；普通用户创建桌面时选择已有提供方。
每个提供方有独立的数据目录（compose 文件存放处）、端口扫描区间、保留端口块、访问 URL 主机覆盖。

### 桌面

每个桌面 = 一个 `linuxserver/webtop` 容器（浏览器访问的 Ubuntu XFCE 桌面），占用 21 端口块：
- `base`：HTTP 桌面访问地址
- `base+1`：HTTPS
- `base+2`：WebSocket

支持：创建（自动分配无冲突端口块）、启动/停止/重启、删除（可 purge 连卷）、
容器内执行命令（一次性 + 流式实时输出）、SSH 密钥导入（写入容器 `/config/.ssh`）。

### 权限

| 角色 | 桌面 | 提供方 |
|------|------|--------|
| root | 全部 | 全部（CRUD + 测试） |
| admin | 全部 | 全部（CRUD + 测试） |
| user | 仅自己创建的桌面 | 可选已有提供方 |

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
| 提供方 | `GET/POST /api/desktop-providers` | 提供方列表 / 新建（admin） |
| 提供方 | `PUT/DELETE /api/desktop-providers/<id>` | 编辑 / 删除（admin） |
| 提供方 | `POST /api/desktop-providers/<id>/test` | 连通性测试（admin） |
| 提供方 | `GET /api/desktop-providers/options` | 可选提供方下拉 |
| 桌面 | `GET/POST /api/desktops` | 桌面列表 / 新建 |
| 桌面 | `GET /api/desktops/<id>` | 详情（含 compose 配置） |
| 桌面 | `POST /api/desktops/<id>/start\|stop\|restart` | 生命周期 |
| 桌面 | `DELETE /api/desktops/<id>?purge=` | 删除（purge 连卷） |
| 桌面 | `POST /api/desktops/<id>/exec` | 执行命令（一次性/流式） |
| 桌面 | `GET /api/desktops/exec/<run_id>/stream` | 流式输出（chunked text/plain） |
| 桌面 | `POST /api/desktops/exec/<run_id>/stop` | 中止执行 |
| 桌面 | `GET/POST /api/desktops/<id>/ssh-keys` | SSH 密钥列表 / 导入 |

数据表：`bare_metals` / `models` / `hci` / `fastgpt_envs` / `databases` / `users` / `desktop_providers` / `desktops`
| 工具 | `GET /api/models/options` | 模型列表（按类型分组） |

数据表：`bare_metals` / `models` / `hci` / `fastgpt_envs` / `databases` / `users` / `fastgpt_auto_update_configs`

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
