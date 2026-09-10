---
name: 20260910-Mock文件库Server设计
description: Mock 文件库 Server（FastGPT API 知识库自定义接口验证）微型设计说明书
phase: design
type: design
stage: TR3
status: draft
version: 1.0.0
updated: 2026-09-10
---

# AI Builder ENV v0.3.x Mock 文件库 Server 微型设计说明书

> **[AI读取引导]** 本文档描述「Mock 文件库 Server」这一单个模块的新增改动设计，是辅助编码和代码评审的核心参考文档。AI 读取本文档可获取：改动目的与方案、修改位置与方法、接口/数据结构变更、异常处理策略、关联影响分析、关键测试点。**本文档不包含**完整子系统架构设计（见子系统级设计文档）和跨子系统交互设计（见系统级设计文档）。

---

## 高密度摘要

> **[抗上下文衰减]** 本节是全文关键信息的前置索引。

**改动类型：** ☐ 补丁/移植型 / ☑ **功能型**（小功能新增）

> **[选型说明]** 功能型 → 填写 §3.2，§3.1 写"不涉及（功能型改动）"。

**改动一句话描述：** 新增「Mock 文件库 Server」——平台托管一个实现 FastGPT API 知识库（自定义 API）接口契约的本地 Mock 服务，供 FastGPT 脱离真实文件服务器验证「自定义接口知识库」的目录拉取、文件内容获取与权限同步。

**涉及模块/文件：**

| 层 | 文件 |
|---|---|
| 服务 | `backend/tools/mock_file_server.py`（新） |
| 托管 | `backend/app/mock_manager.py`（改，新增 kind=files） |
| 模型/Schema | `backend/app/models.py`、`backend/app/schemas.py`（改） |
| DB 迁移 | `backend/app/database.py`（改） |
| CRUD | `backend/app/routers/crud.py`（改） |
| 路由 | `backend/app/routers/mock_files.py`（新） |
| 入口 | `backend/app/main.py`（改） |
| 前端 | `frontend/src/api/mock_files.ts`（新）、`frontend/src/components/MockFilesModal.vue`（新）、`frontend/src/components/ToolsPanel.vue`、`frontend/src/App.vue`（改） |

**全局强约束（必须遵守）：**
- **必须**：所有章节不得为空；如不涉及须说明原因
- **必须**：§4 关联分析不得省略，即使认为"无影响"也须显式说明分析过程
- **必须**：验证点/验证案例须客观可执行（可用 ✅/❌ 判定）
- **禁止**：用本文档替代需要做概要设计的较大功能改动

---

# 1. 介绍

## 1.1 目的

AI Builder ENV 已提供两类平台托管的 Mock 能力：

- **Mock 模型**（`mock_llm_server.py`）：给 FastGPT 一个 `OPENAI_BASE_URL`，脱离真实模型可测；
- **Mock 工具**（`mock_tool_server.py`）：给 FastGPT 一个 MCP / HTTP 工具服务，验证工具接入与参数传递。

FastGPT 的**「API 知识库」（自定义 API）**是第三类需要"连一个外部服务"的能力：用户在知识库中配置 `baseUrl` / `authorization` / `basePath`，FastGPT 按固定契约拉取目录树、读取文件内容、同步权限。该能力同样需要一个**可被 FastGPT 连过来、可观测、可复现**的本地服务，才能在没有真实文件服务器的开发/联调期验证：

1. FastGPT 能否正确接入（填了 baseUrl + authorization 后能拉到目录树）；
2. 目录树/分页/搜索的 `id` 与 `parentId` 语义是否符合 FastGPT 预期；
3. 文件内容与 `previewUrl` 两条路径能否被 FastGPT 正确消费；
4. 权限字段（`permissions`）是否被 FastGPT 正确读取与同步。

本文档面向开发人员与评审人员：开发据此编码，评审据此核对改动边界与验证点。

## 1.2 定义和缩写

| 缩写/术语 | 定义 | 备注 |
|---|---|---|
| Mock 文件库 Server | 本功能新增的、实现 FastGPT API 知识库自定义接口契约的本地 Mock 服务 | 单进程独立 uvicorn，由平台托管 |
| API 知识库 / apiDataset | FastGPT 中「以外部 API 为数据源」的知识库类型 | 对应 `APIFileServerSchema` |
| kind | `mock_manager.py` 中区分被托管 Mock 服务的标识（`llm` / `tools` / 本功能新增 `files`） | 决定脚本路径、pidfile 前缀、argv 识别串 |
| pidfile | 记录被托管进程 pid 与绑定地址的落盘文件，是运行状态的唯一真相源 | `data/runtime/mock/mkfile-<id>.json` |
| 演示文件树 | 服务启动时用确定性算法生成的目录+文件集合（7 个顶级目录、125 个文件） | 每次启动重建，内容可复现。注：参考脚本 README 的"114"仅统计其最初 5 个目录，另有 `test-file-permission`（8）与 `previewURL`（3） |
| basePath | FastGPT `APIFileServerSchema.basePath`，作为目录树顶层挂载点传给 `/v1/file/list` 的 `parentId` | 平台字段 `base_path` |
| authorization | FastGPT `APIFileServerSchema.authorization`，以 `Authorization: Bearer <值>` 发送 | 平台字段 `auth_token` |
| previewUrl | `/v1/file/content` 返回的替代内容形态：不返回文本，返回一个供 FastGPT 自行下载解析的 URL | 由 `preview_url_base` 拼接 |

## 1.3 参考和引用

1. 《Mock 工具 Server（HTTP/MCP 工具调用验证）设计》— `changelogs/202609/20260908-Mock工具Server-HTTP与MCP工具验证功能设计.md`（本功能对标体例与集成路径）
2. 《Mock 模型模块重构方案》— `changelogs/202609/20260905-Mock模型模块重构方案.md`（`mock_manager.py` kind 泛化来源）
3. FastGPT `packages/global/core/dataset/apiDataset/type.ts` — `APIFileServerSchema` / `APIFileItemSchema`
4. FastGPT `packages/service/core/dataset/apiDataset/custom/api.ts` — 自定义 API 客户端契约（端点、请求方法、响应解包、`Authorization` 头构造）
5. 参考实现：`D:\Users\hlf\code\fastgpt-pro\scripts\mock-api-fileserver\server.py`（及其 `README.md`）

---

# 2. 模块方案概述

> **[本章要点]** 说清楚"改什么、为什么改、怎么改"。

## 2.1 改动背景与目标

**问题描述：** 平台已有「一键启停 + 可观测」的 Mock 模型与 Mock 工具，但缺少 FastGPT **API 知识库**场景的 Mock 服务。现有一个可用的独立脚本（见 §1.3-5），但它是裸 FastAPI 服务 + Docker 部署，不具备平台侧的多实例配置、一键启停、运行状态反查与调用留痕能力，与平台现有 Mock 能力的体验不统一。

**改动目标：**

| 目标项 | 描述（量化） |
|---|---|
| 功能目标 | 平台可创建 N 个 Mock 文件库实例，一键启动/停止，运行状态可反查（跨后端重启仍准确） |
| 功能目标 | 实现 FastGPT 自定义 API 知识库全部 4 个端点，真实 FastGPT 能拉出目录树并同步文件 |
| 功能目标 | 每个实例可配 `auth_token` / `base_path` / `preview_url_base`，前端展示可直接复制的 FastGPT 侧配置 |
| 观测目标 | 提供「最近调用日志」（最近 200 条），可在平台内看到 FastGPT 的真实请求与参数 |
| 一致性目标 | 集成路径与 `mock_manager` kind 泛化完全同构；`mock_llm` 与 `mock_tools` 既有行为零回归 |
| 可复现目标 | 演示文件树每次启动重建，同样配置下内容确定可复现（便于反复验证） |

## 2.2 方案设计

**方案描述：** 复用 `mock_manager.py` 既有的 **kind** 泛化机制，新增第三个 kind `files`。服务端由参考脚本改造为平台可托管的 `mock_file_server.py`（参数化 + 补齐 `/health` 与 `/log`）；平台侧新增 `mock_files` 表、`mock_files.py` 路由与 `MockFilesModal.vue`，全部镜像 Mock 工具模块。

**方案选型：**

| 评估准则 | 权重 | 方案1：复用 kind 泛化 | 方案2：独立进程管理器 | 方案3：仅提供脚本，平台记录外部地址 | 给分依据 |
|---|---|---|---|---|---|
| 改动范围最小 | 40% | 5 | 2 | 4 | 方案1 只加 kind 分支与薄封装；方案2 需重写一套 pidfile/探测/收养 |
| 可靠性 | 30% | 5 | 3 | 2 | 方案1 复用已被 mock_llm/mock_tools 验证过的就绪校验与孤儿收养；方案3 无自愈、无状态反查 |
| 可维护性 | 30% | 5 | 2 | 3 | 方案1 三类 Mock 心智模型统一；方案2 两套并行维护 |
| **加权总分（满分5分）** | | **5.0** | **2.3** | **3.1** | |

| 方案 | 优点 | 风险和缺点 | 最终选择 |
|---|---|---|---|
| 方案1：复用 kind 泛化 | 一致性最强、复用最多、运维心智统一 | `mock_manager` kind 表新增一项，需回归 mock_llm/mock_tools | ☑ |
| 方案2：独立进程管理器 | 与既有模块零耦合 | 大量重复代码；两套运行状态机制并存 | ☐ |
| 方案3：仅提供脚本 | 工作量最小 | 失去"一键启停"，与诉求不符；无留痕 | ☐ |

## 2.3 方案对现有设计的影响概述

- **不改**任何既有接口的请求/响应结构；`mock_llm` / `mock_tools` 的对外函数签名与语义保持不变。
- `mock_manager.py` 内部由"两 kind"扩展为"三 kind"，是**加法**改动；`_KIND_INFO` 表新增一项，`_start_locked` 新增一个 `files` 分支。
- 新增一张 DB 表 `mock_files`，不影响既有表结构；`crud.py` 的 `(host, port)` 防重集合新增一张表（分表唯一，不跨表）。
- 关联回归面：`mock_llm` / `mock_tools` 的启停、状态、重启收养（详见 §4.1、§5.2）。

---

# 3. 模块详细设计

## 3.1 补丁/移植型修改明细

*不涉及（功能型改动）。*

---

## 3.2 功能型改动设计

### 3.2.1 接口变更

**新增接口（平台侧，仅列本次新增）：**

| 接口名称 | 路径 | 方法 | 功能说明 | 鉴权 |
|---|---|---|---|---|
| 列出全部运行中实例 | `/api/mock-files/status/all` | GET | 返回所有运行中实例的真实状态（含可复制地址字段） | JWT |
| 单实例状态 | `/api/mock-files/{config_id}/status` | GET | 真实状态：pidfile 优先，其次进程扫描收养 | JWT |
| 启动实例 | `/api/mock-files/{config_id}/start` | POST | spawn 服务进程，`/health` 就绪才算成功 | JWT |
| 停止实例 | `/api/mock-files/{config_id}/stop` | POST | 经 pidfile/扫描取真实 pid 后发信号 | JWT |
| 最近调用日志 | `/api/mock-files/{config_id}/log` | GET | 后端回环 fetch 实例 `/log`（规避跨域），未运行返回提示而非 500 | JWT |
| 实例增删改查 | `/api/mock_files`、`/api/mock_files/{id}` | POST/GET/PUT/DELETE | 走通用 CRUD（`TABLE_CONFIG` 注册） | JWT |

**新增接口（Mock 文件库 Server 自身，供 FastGPT 调用）：**

| 接口名称 | 路径 | 方法 | 功能说明 |
|---|---|---|---|
| 列出目录内容 | `/v1/file/list` | POST | body `{searchKey?, parentId}`，返回 `APIFileItem` 数组 |
| 文件/文件夹详情 | `/v1/file/detail` | GET | query `id`，返回 `ApiDatasetDetailResponse` |
| 文件内容 | `/v1/file/content` | GET | query `id`，返回 `{title, content?}` 或 `{title, previewUrl?}` |
| 文件预览 URL | `/v1/file/read` | GET | query `id`，返回 `{url}` |
| 原始文件下载 | `/api/v1/raw/{path}` | GET | `/v1/file/read` 所返回 url 的落地端点；**返回 `FileResponse` 二进制，不走 `{success,message,data}` 封装** |
| 就绪/健康 | `/health` | GET | **本次新增**，`mock_manager` 就绪探测据此判定（参考脚本仅 `/api/health`） |
| 兼容健康检查 | `/api/health` | GET | 保留，返回 `{status, file_count}` |
| 最近调用留痕 | `/log` | GET | **本次新增**，环形缓冲（最近 200 条），仅平台后端回环读取 |
| 运行配置 | `/config` | GET | **本次新增**，当前 `base_path` / 演示文件数 / 鉴权形态，便于人工核对 |

**响应封装约定（沿用参考脚本，不新增）：** `/v1/file/list|detail|content|read` 这 4 个契约端点返回 `{success: boolean, message: string, data: T}`；**`/api/v1/raw/{path}` 是二进制下载端点，返回 `FileResponse`（绝不包 JSON）**；`/health`、`/log`、`/config`、`/api/health` 为平台内省端点，不受此约定约束。

> **关于 `/v1/file/read` 的相对 URL（已核实，非缺陷）：** 该端点返回 `/api/v1/raw/{rel}` 这一相对路径。FastGPT 侧会**显式地把非绝对 URL 解析到 `apiServer.baseUrl` 上**——见 `FastGPT/projects/app/src/pages/api/core/dataset/collection/read.ts:87-92`（`if (/^https?:\/\//i.test(url)) return url; ... return baseUrl.replace(/\/+$/,'') + url`）。因此相对路径可正常工作，**实现时保持参考脚本原样即可，不要"修正"为硬编码绝对地址**。仅需保证 `baseUrl` 是 FastGPT 可访问的地址（即平台展示的 `http://<内网IP>:<port>`）。

**变更接口：** 不涉及（无既有接口被修改）。

**消息接口变更：** 不涉及（无消息/事件通道）。

---

### 3.2.2 内部流程设计

#### 3.2.2.1 平台启动 Mock 文件库实例

**流程描述：** 用户在平台新建实例后点击「启动」，平台拉起独立 uvicorn 进程，就绪后返回可复制给 FastGPT 的配置。与既有 Mock 工具流程同构，差异仅在 argv 透传字段。

**流程图（正常流程 + 异常分支）：**

```mermaid
sequenceDiagram
    actor U as 平台用户
    participant FE as MockFilesModal.vue
    participant API as routers/mock_files.py
    participant MM as mock_manager (kind=files)
    participant SVC as mock_file_server.py (uvicorn)
    actor FG as FastGPT

    U->>FE: 点击「启动」
    FE->>API: POST /api/mock-files/{id}/start
    API->>API: 查 mock_files 行（不存在 → 404）

    alt 已在运行（pidfile 命中 / 扫描收养成功）
        API-->>FE: 200 {status:"running", pid}
    else 端口被非本项目进程占用
        MM-->>API: MockError(409 "端口已被其他进程占用")
        API-->>FE: 409 如实报错
    else 正常拉起
        MM->>SVC: spawn --host --port --auth-token --base-path --preview-url-base --data-dir
        SVC->>SVC: 清空并重建演示文件树（确定性）
        MM->>SVC: 轮询 GET /health（最长 12s）
        alt /health 未在期限内 200
            MM->>SVC: SIGKILL 清理
            MM-->>API: MockError(500，附日志尾部)
            API-->>FE: 500 含日志尾部
        else 就绪
            MM->>MM: 写 pidfile（原子替换）
            API-->>FE: 200 {status:"started", pid, ip, port, scheme, ...}
        end
    end

    FE->>FE: 用 status.ip + port 展示 baseUrl/authorization 供复制
    U->>FG: 在「API 知识库」填入 baseUrl / authorization / basePath
    FG->>SVC: POST /v1/file/list（Authorization: Bearer <auth_token>）
    alt token 缺失或错误
        SVC-->>FG: 401 Unauthorized
    else token 正确
        SVC-->>FG: {success:true, data:[APIFileItem...]}
        SVC->>SVC: 写入 /log 环形留痕
    end
    FE->>API: GET /api/mock-files/{id}/log（刷新）
    API->>SVC: 回环 GET http://127.0.0.1:<port>/log
    API-->>FE: 留痕条目
```

**详细步骤说明：**

| 步骤 | 类型 | 处理内容 | 涉及模块/函数 | 异常处理（错误码 + 处理动作） |
|---|---|---|---|---|
| 1 | [内部] | 校验实例存在并取配置 | `routers/mock_files.py:start_file` | 不存在 → 404「Mock 文件库配置不存在」 |
| 2 | [内部] | 按实例 id 加锁，串行化同实例启停 | `mock_manager._locks` | — |
| 3 | [内部] | pidfile 命中或进程扫描收养 → 幂等返回 | `mock_manager._read_pidfile` / `_scan_mock` | 已运行 → 200 `running`，不重复 spawn |
| 4 | [内部] | TCP 探测端口；被占用则拒绝 | `mock_manager._tcp_open` | 占用 → `MockError(409)`，如实返回 |
| 5 | **[外部]** | spawn `mock_file_server.py`，stdout/stderr 重定向到 `data/runtime/mock/mkfile-<id>.log` | `subprocess.Popen`（`start_new_session=True`） | spawn 失败 → `MockError(500)`，关闭日志句柄 |
| 6 | [内部] | 轮询 `/health` 就绪（0.4s 间隔，12s 上限） | `mock_manager._health_ok` | 超时/进程退出 → SIGKILL + `MockError(500)` 附日志尾部 |
| 7 | [内部] | 写 pidfile（tmp + `os.replace` 原子替换） | `mock_manager._write_pidfile` | 写失败 → 异常上抛，进程保留供排查 |
| 8 | **[外部]** | FastGPT 携 Bearer token 调用 4 个契约端点 | `mock_file_server.py` | token 错 → 401；id 查不到 → `{success:false}`；路径穿越 → 403 |
| 9 | [内部] | 记录调用留痕 | `mock_file_server._log_call` | 序列化失败降级为 `str(params)[:500]`，不阻塞请求 |
| 10 | [内部] | 日志代理：回环 fetch 实例 `/log` | `routers/mock_files.py:get_log` | 未运行 → 返回 `{running:false, message}`；fetch 失败 → 返回提示 + 空列表 |

#### 3.2.2.2 后端重启后的运行实况对账（reconcile）

**流程描述：** 复用既有 `reconcile_mock_servers`，本次仅把 `mock_files` 表纳入遍历目标。Mock 文件库进程跨后端重启独立存活，后端启动后须重新认领。

```mermaid
sequenceDiagram
    participant MAIN as main.py startup
    participant MM as mock_manager.reconcile_mock_servers
    participant DB as SQLite
    participant PROC as 现存 mock 进程

    MAIN->>MM: reconcile_mock_servers(db)
    loop 每个 kind（llm / tools / files）
        MM->>DB: 查该 kind 表全部配置
        loop 每条配置
            MM->>MM: 读 pidfile
            alt pidfile 有效
                MM->>MM: running += 1
            else pidfile 失效或缺失
                MM->>PROC: 按 (host, port) 扫描 /proc 找本 kind 孤儿
                alt 找到孤儿
                    MM->>MM: 补写 pidfile，adopted += 1
                else keep_running=1
                    MM->>PROC: 尝试拉起（失败记入 errors，不阻断）
                end
            end
        end
    end
    MM-->>MAIN: summary {total, running, adopted, started, errors}
```

**详细步骤说明：**

| 步骤 | 类型 | 处理内容 | 涉及模块/函数 | 异常处理 |
|---|---|---|---|---|
| 1 | [内部] | 遍历 3 张表（`MockModel` / `MockTool` / `MockFile`） | `reconcile_mock_servers` | 表不存在时跳过（`hasattr` 守卫），中间态安全 |
| 2 | [内部] | pidfile 失效则清理 | `_read_pidfile` | 读取异常 → 删 pidfile 并返回 None |
| 3 | [内部] | 按 kind 识别串扫描 `/proc/{pid}/cmdline` 收养孤儿 | `_scan_mock` / `_parse_mock_argv` | 解析失败跳过该 pid |
| 4 | **[外部]** | `keep_running=1` 且未运行 → 拉起 | `start_file` | 拉起失败记入 `summary["errors"]`，不影响其他实例 |

> **[实现要点·必改]** 现有 `reconcile_mock_servers` 用三元表达式分发启动函数：
> `start_fn = start_tool if kind == "tools" else start_mock`（`backend/app/mock_manager.py:436`）。
> 新增 `files` 后该写法会把 files 错误地分发给 `start_mock`，**必须改为 kind→函数映射表**，例如
> `_START_FN = {"llm": start_mock, "tools": start_tool, "files": start_file}`，并保持 `targets` 列表同序：
> `targets = [("llm", m.MockModel), ("tools", m.MockTool)]`，再以 `hasattr(m, "MockFile")` 守卫追加 `("files", m.MockFile)`。

---

### 3.2.3 数据结构变更

#### 3.2.3.1 数据库 Schema 变更

```sql
-- 变更类型：新增表
-- 变更说明：Mock 文件库 Server 实例配置（与 mock_tools 同构 + 文件库专属字段）
-- 所属仓库：AI_Builder_ENV
-- 建表方式：SQLAlchemy create_all 自动建表；唯一索引在 database.init_db 中幂等兜底
-- 回滚脚本：见下方 ROLLBACK 注释

-- ========== 变更脚本 ==========

CREATE TABLE mock_files (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT    NOT NULL DEFAULT '',                  -- 配置名称
  host             TEXT    NOT NULL DEFAULT '0.0.0.0',           -- 绑定 IP
  port             INTEGER NOT NULL DEFAULT 19002,               -- 端口（沿用 Mock 工具 190xx 段）
  description      TEXT    NOT NULL DEFAULT '',                  -- 备注
  keep_running     BOOLEAN NOT NULL DEFAULT 0,                   -- 崩溃自愈：=1 时由 reconcile 拉起
  auth_token       TEXT    NOT NULL DEFAULT 'test123',           -- FastGPT authorization（Bearer token）
  base_path        TEXT    NOT NULL DEFAULT '',                  -- FastGPT basePath（目录树顶层挂载点）
  preview_url_base TEXT    NOT NULL DEFAULT 'http://10.57.1.91:9998', -- previewURL 目录外部地址前缀
  creator          TEXT    NOT NULL DEFAULT ''                   -- 创建人（通用 CRUD 自动填充）
);

-- 服务于「同 (host, port) 防重复配置」的唯一性校验（分表唯一，不跨 kind 表）
CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_files_host_port
  ON mock_files(host, port);

-- ========== 回滚脚本 ==========
-- DROP INDEX IF EXISTS uq_mock_files_host_port;
-- DROP TABLE IF EXISTS mock_files;
```

**表关系变更：** 不涉及（`mock_files` 为独立表，无外键）。

#### 3.2.3.2 配置文件变更

不涉及（无配置文件；实例配置存于 DB，运行期参数经 argv 透传）。

**环境变量（可选覆盖，非新增配置项）：**

| 变量名 | 类型 | 默认值 | 含义 | 修改需重启 |
|---|---|---|---|---|
| `MOCK_RUNTIME_DIR` | string | `data/runtime/mock` | pidfile / 日志 运行目录（既有） | 是 |
| `MOCK_FILES_DIR` | string | `data/runtime/mockfiles` | 演示文件树根目录（本次新增）；实际数据落在 `<MOCK_FILES_DIR>/<id>/files` | 是 |

> **[职责划分]** 完整的数据目录路径由**平台侧 `mock_manager` 拼装**（`<MOCK_FILES_DIR>/<id>/files`），再以 `--data-dir` 传给服务端；服务端只认 `--data-dir`，不感知实例 id，也不读取任何环境变量。这样每个实例独占一份数据根，启动时的 `rmtree` 只清自己的目录，不会互删（§3.2.2.1 步骤 5 的 argv 列表因此不含 id）。

#### 3.2.3.3 内存数据结构变更

**Mock 文件库 Server 进程内（`mock_file_server.py`）：**

```python
# 调用留痕：进程内环形缓冲（最近 200 条）+ 端点计数（镜像 mock_tool_server.py）
_RING_MAX = 200
_ring: deque[dict] = deque(maxlen=_RING_MAX)   # {ts, src:'file', endpoint, params, status, resp_preview}
_ring_lock = threading.Lock()
_req_counter: defaultdict[str, int] = defaultdict(int)
```

**平台后端进程内：** 不新增（`mock_manager` 沿用既有 `_locks: dict[int, threading.Lock]`，按实例 id 加锁；内存不保存任何运行状态）。

---

### 3.2.4 异常处理设计

| 异常场景 | 触发条件 | 影响范围 | 处理策略 | 错误码 | 恢复方式 |
|---|---|---|---|---|---|
| FastGPT 未带/带错 token | `Authorization != Bearer <auth_token>` | 单次请求 | 直接拒绝，不泄露细节 | 401 | FastGPT 侧改对 `authorization` 后自动正常 |
| 目录穿越 | `/api/v1/raw/{path}` 或 `parentId` 解析出 `DATA_ROOT` 之外的路径 | 单次请求 | `resolve().startswith(DATA_ROOT)` 校验，越界拒绝 | 403 | — |
| id 查不到 | `/v1/file/detail|content|read?id=` 传入未知 id | 单次请求 | 按契约返回 `{success:false, message:"File not found", data:null}` | 200（业务失败） | — |
| list 的 parentId 未知 | `/v1/file/list` 传入未登记 `parentId` | 单次请求 | 返回空列表 `{success:true, data:[]}`（与参考脚本一致） | 200 | — |
| 启动超时/未就绪 | `/health` 12s 内未 200 或进程提前退出 | 单实例 | SIGKILL 清理 + 如实报错，附日志尾部 | 500 | 查 `data/runtime/mock/mkfile-<id>.log` 后重试 |
| 端口被占用 | TCP 探测到端口已有监听且非本项目 mock | 单实例 | 不 spawn，直接拒绝 | 409 | 改端口或停掉占用方 |
| 演示文件生成失败 | 数据目录不可写 / 磁盘满 | 单实例启动 | 启动即失败（`/health` 不可达），错误进日志尾部 | 500 | 修复目录权限后重启 |
| 日志代理读取失败 | 实例进程存在但 `/log` 不可达 | 单次前端刷新 | 返回提示 + 空列表，不抛 500 | 200 | 下次刷新重试 |

**降级策略：**

| 降级场景 | 降级策略 | 对用户的影响 |
|---|---|---|
| 留痕序列化失败 | `params` 降级为 `str(params)[:500]` | 日志参数可读性下降，功能不受影响 |
| `preview_url_base` 未配置 | 使用默认值 `http://10.57.1.91:9998` 拼接 | previewURL 目录下文件预览地址不可达，其余端点正常 |
| 实例运行中但 pidfile 丢失 | `/proc` 扫描按 (host, port) + 脚本识别串收养 | 无感知，状态仍准确 |

---

# 4. 关联分析

> **[必须填写]** 分析并梳理改动对已有功能的影响。

## 4.1 功能影响分析

| 影响类型 | 受影响模块/功能 | 影响描述 | 处理方式 | 是否需要回归测试 |
|---|---|---|---|---|
| 公共模块变更 | `mock_manager.py`（被 mock_llm、mock_tools 共用） | `_KIND_INFO` 新增一项、`_start_locked` 新增 `files` 分支 argv、`reconcile` 遍历新增一张表；**`reconcile` 内启动函数分发由三元表达式 `start_tool if kind == "tools" else start_mock`（`mock_manager.py:436`）改为 kind→函数映射表** | 纯加法改动；`start_mock/stop_mock/status_mock` 与 `start_tool/stop_tool/status_tool` 对外签名与语义不变；`MockFile` 表不存在时 `hasattr` 守卫跳过；分发改为映射表后 llm/tools 的分发目标与原先完全一致 | **是** |
| 公共路由变更 | `crud.py` 的 `TABLE_CONFIG` / `_MOCK_HOSTPORT_TABLES` | 新增一张表参与通用 CRUD 与端口防重 | `_MOCK_HOSTPORT_TABLES` 为集合，新增成员不影响既有两表；防重是分表的（`host, port` 唯一索引建在各表上），一类 llm 行与一类 files 行可同端口，argv 识别串按 kind 区分不会互相误收养，真撞端口由 start 的 TCP 探测按 409 拒绝 | **是** |
| 数据结构变更 | `main.py` startup 的 reconcile | 启动时多遍历一张表 | 空表遍历开销可忽略（`summary["total"]` 加 0） | 否 |
| 前端 | `ToolsPanel.vue` / `App.vue` | 新增「Mock 文件库」卡片与 Modal 接线 | 与既有 `open-mock-tools` 事件同构，不修改既有事件 | 否 |
| 依赖 | `backend/requirements.txt` | **无新增依赖**（复用 fastapi/uvicorn/pydantic） | 参考脚本仅用到既有依赖；不引入 `mcp` 等新包 | 否 |
| 无影响项 | 认证模块 | 分析：本改动复用既有 `get_current_user` 依赖，不改鉴权逻辑，无影响 | 无需处理 | 否 |
| 无影响项 | 部署模块 / 调度器 | 分析：本改动不触碰 `deploy.py`、`scheduler.py` 的调用链，无影响 | 无需处理 | 否 |

## 4.2 DFX 影响评估

| DFX 维度 | 是否受影响 | 影响说明 | 处理方式 |
|---|---|---|---|
| 安全性 | ☑ 是 | 新增对外可访问端点，须校验 Bearer token；存在路径穿越风险 | 契约端点全部走 `get_username` 校验（401）；`resolve_path` 做 `startswith(DATA_ROOT)` 越界校验（403）；平台侧路由走 JWT |
| 可靠性 | ☑ 是 | 新增一个被托管进程，存在启动失败/端口冲突/崩溃 | 复用 `mock_manager` 就绪校验 + pidfile + 孤儿收养 + `keep_running` 自愈；失败如实报错附日志尾部（见 §3.2.4） |
| 性能 | ☑ 是 | 服务启动时生成 125 个文件、`_all_paths()` 需遍历数据根做 id 反查 | 参考脚本已有 `_all_paths_cache` 缓存；125 文件规模下启动 < 2s，对平台无性能影响 |
| 可运维性 | ☑ 是 | 新增实例配置项与运行目录 | 前端 Modal 展示全部可配项与可复制地址；运行目录可用 `MOCK_FILES_DIR` 覆盖；日志落 `data/runtime/mock/mkfile-<id>.log` |
| 可测试性 | ☑ 是 | 需要验证 FastGPT 契约 | 服务提供 `/health`（托管就绪）、`/log`（调用留痕）、`/config`（配置内省），可脱离 FastGPT 用 curl 独立验证（见 §5） |
| 兼容性 | ☑ 是 | 复用 `mock_manager` 公共模块 | 对外函数签名与语义不变；`reconcile` 用 `hasattr` 守卫新表，中间态安全；无 DB 破坏性变更（仅新增表） |
| 隐私/数据安全 | ☐ 否 | 分析：演示文件由确定性算法合成的随机 hex 内容，不含任何真实数据；`auth_token` 为演示凭证非真实密钥 | 无需处理 |

---

# 5. 关键测试点

## 5.1 功能测试点

| 测试点编号 | 测试点名称 | 测试步骤 | 预期结果 | 关联改动 |
|---|---|---|---|---|
| TC-001 | 服务端契约自测（脱离 FastGPT） | 1. 启动实例<br>2. `curl -s -X POST "$B/v1/file/list" -H "Authorization: Bearer test123" -d '{}'`<br>3. 用返回的 folder id 再查 list；对文件 id 查 detail/content/read | ✅ 每步均返回 `{success:true,data:...}`；根目录列出 7 个顶级目录；folder 的 `id` 匹配 `^[0-9a-fA-F]{24}$` | §3.2.1 |
| TC-002 | 健康与内省端点 | `GET /health`、`GET /api/health`、`GET /config`、`GET /log` | ✅ `/health` 200；`/api/health` 返回 `file_count=125`；`/config` 回显 base_path 与鉴权形态 | §3.2.1 |
| TC-003 | 平台一键启停 | 1. Modal 新建实例（默认 19002）<br>2. 点启动<br>3. 点停止<br>4. 再启动 | ✅ 启动返回 `running/started` + 探测到的内网 IP；停止返回 `stopped`；重复启动幂等不产生第二个进程 | §3.2.2.1 |
| TC-004 | 可复制配置展示 | 实例运行中查看 Modal | ✅ 展示 `baseUrl=http://<ip>:<port>`、`authorization=<auth_token>`、`basePath=<base_path>`，且 IP 不是 `127.0.0.1`/`0.0.0.0` | §3.2.1 |
| TC-005 | 调用留痕 | 1. 用 curl 调一次 `/v1/file/list`<br>2. 点 Modal「刷新日志」 | ✅ 日志区出现对应条目，含时间、端点、参数、状态码 | §3.2.2.1 |
| TC-006 | **真实 FastGPT 对拍** | 1. 在测试 FastGPT 新建「API 知识库」<br>2. baseUrl/authorization 填平台展示值<br>3. 拉取目录树<br>4. 同步 1~2 个文件<br>5. 回平台看留痕 | ✅ FastGPT 能列出 7 个顶级目录并逐层展开；能同步文件文本内容；平台留痕出现对应请求 | §3.2.1 |
| TC-007 | previewUrl 路径 | 对 `previewURL` 目录下文件调 `/v1/file/content`，再调 `/v1/file/read` | ✅ content 返回 `{title, previewUrl}`（非 content）；previewUrl 前缀等于配置的 `preview_url_base`；read 返回 `{url:"/api/v1/raw/<rel>"}` | §3.2.1 |
| TC-008 | 自定义 base_path | 实例配置 `base_path=/myshare`，重启后（FastGPT 首屏会把 `basePath` 作为 `parentId` 发出，见 `custom/api.ts:147`） | ✅ `/config` 回显 `/myshare`；FastGPT 首屏仍能列出根目录（服务端对 `parentId == BASE_PATH` 走数据根分支） | §3.2.3.1 |

## 5.2 回归测试点

> 来自 §4.1 关联分析。

| 测试点编号 | 测试场景 | 测试步骤 | 通过标准 |
|---|---|---|---|
| RT-001 | Mock 模型回归 | 对既有 Mock 模型实例执行 启动 → 状态 → 停止 | ✅ 行为与改动前完全一致；pidfile 仍为 `mock-<id>.json`；能正常收养既有孤儿进程 |
| RT-002 | Mock 工具回归 | 对既有 Mock 工具实例执行 启动 → 状态 → 停止 → 读日志 | ✅ 行为与改动前一致；pidfile 仍为 `mktool-<id>.json`；MCP/HTTP 形态开关仍生效 |
| RT-003 | 三类实例共存与隔离 | 同端口号分别建 llm / tools / files 实例并启动 | ✅ 三者互不误收养（argv 识别串不同）；真正撞端口时后启动者返回 409 |
| RT-004 | 后端重启对账 | 启动三类实例后重启后端 | ✅ 三个实例均被收养（`summary.adopted` 含 files 条目），状态仍为运行中 |
| RT-005 | keep_running 自愈 | 对 files 实例置 `keep_running=1`，手动 kill 进程后重启后端 | ✅ 实例被自动拉起；拉不起时错误记入 `summary["errors"]` 且不阻断其他实例 |
| RT-006 | 通用 CRUD 回归 | 对 `mock_files` 增/改/删，并验证端口重复 | ✅ 增改删正常；同 (host, port) 第二次保存返回 400 并提示已有实例 id |

## 5.3 异常/边界测试点

| 测试点编号 | 异常场景 | 测试步骤 | 预期结果 |
|---|---|---|---|
| ET-001 | 缺失 token | 不带 `Authorization` 头调 `/v1/file/list` | ✅ 返回 401，不返回任何文件数据 |
| ET-002 | 错误 token | 带 `Authorization: Bearer wrong` | ✅ 返回 401 |
| ET-003 | 端口占用 | 先起一个占 19002 的非本项目进程，再启动 Mock 文件库实例 | ✅ 返回 409「端口已被其他进程占用」，不产生半启动进程 |
| ET-004 | 未知 id | `/v1/file/detail?id=deadbeefdeadbeefdeadbeef` | ✅ 返回 `{success:false, message:"File not found", data:null}`，不 500 |
| ET-005 | 未知 parentId | 调 `/v1/file/list` 传不存在的 parentId | ✅ 返回 `{success:true, data:[]}` |
| ET-006 | 路径穿越 | `curl --path-as-is "$B/api/v1/raw/../../etc/passwd"`（**必须加 `--path-as-is`**：uvicorn 会在路由前规范化 `..`，不加则该请求根本到不了 `resolve_path`，测试会"因错误的原因通过"） | ✅ 返回 403 或 404，绝不返回数据根之外的文件 |
| ET-007 | 无可读文件权限（演示数据） | 用 `nobody.txt` 的 id 走 detail | ✅ 返回该文件条目且 `permissions` 为空数组（模拟"无人可访问"） |
| ET-008 | 日志代理于未运行状态 | 停止实例后调 `/api/mock-files/{id}/log` | ✅ 返回 `{running:false, message:"实例未运行，无日志"}`，非 500 |
| ET-009 | 搜索过滤 | `/v1/file/list` 传 `{"searchKey":"test"}` | ✅ 仅返回名称含 `test` 的条目（不区分大小写） |
| ET-010 | 演示文件重建 | 手动删除数据目录下若干文件后重启实例 | ✅ 文件树恢复为 125 个文件（每次启动重建） |

---

# 6. 变更控制

## 6.1 变更列表

| 变更章节 | 变更内容 | 变更原因 | 对旧功能/原有设计的影响 | 确认人/日期 |
|---|---|---|---|---|
| | | | | |

---

## 附录：文档完成自检清单

### 内容完整性
- [x] ⭐ 所有章节已填写，或已注明"不涉及"及原因
- [x] ⭐ §高密度摘要：改动类型已选择（功能型），路径选择正确（填 §3.2，§3.1 标注不涉及）
- [x] ⭐ §4.1 关联分析：已逐项分析影响，"无影响"项已写明分析过程
- [x] ⭐ §4.2 DFX 影响：已逐项评估，受影响项已说明处理方式
- [x] ⭐ §5 所有测试点可执行（有明确步骤和预期结果）

### 功能型改动
- [x] §3.2.1 接口变更：本次无变更接口，已显式说明（新增接口均不影响既有契约）
- [x] §3.2.2 流程图：包含正常流程和关键异常分支（启动失败/端口占用/401）
- [x] §3.2.2 步骤说明表：内部/外部调用已区分标注（`[内部]` / `[外部]`）
- [x] §3.2.3 数据库变更：提供回滚脚本
- [x] §3.2.3 配置变更：无配置文件，环境变量已列明含义与是否需要重启
- [x] §3.2.4 新增异常处理：包含错误码和降级策略

### 评审准备
- [ ] 方案选型：已经版本经理/开发经理认可
- [ ] §4.1 受影响团队：无跨团队影响（纯平台内改动）
- [ ] §6 变更控制：编码完成后已更新并补充确认人

---

## 附录 B：实现自检清单（编码完成后核对）

- [ ] 参考脚本内容**未整段照搬**：`/data/files` 硬编码改为 `--data-dir`，`AUTH_TOKEN` 改为 `--auth-token`，`PREVIEW_URL_MAP` 改为按 `preview_url_base` 拼接；
- [ ] `GET /health` 已补齐（`mock_manager` 就绪探测依赖），且 `/api/health` 仍保留；
- [ ] `PERM_MATRIX` / `FILE_PERMISSIONS` 演示数据原样保留（user1..user5 + `test-file-permission` 8 个文件）；
- [ ] `mock_llm` / `mock_tools` 对外函数签名与语义未变（kind 内部包装，默认行为不变）；
- [ ] `_KIND_INFO["files"]["pfx"] == "mkfile"`，与 `mock-` / `mktool-` 不冲突；argv 识别串为 `mock_file_server.py`；
- [ ] `reconcile_mock_servers` 启动函数分发已由三元表达式改为 **kind→函数映射表**（否则 files 会被错误分发给 `start_mock`）；
- [ ] `reconcile_mock_servers` 用 `hasattr(m, "MockFile")` 守卫，中间态安全；
- [ ] 数据目录由 `mock_manager` 拼 `<MOCK_FILES_DIR>/<id>/files` 后经 `--data-dir` 传入，服务端不感知实例 id；
- [ ] `/api/v1/raw/{path}` 返回 `FileResponse`，**未被包进 `{success,message,data}`**；
- [ ] 演示文件树每次启动重建，内容确定性可复现；
- [ ] 前端展示的 IP 来自运行时探测的**具体内网 IP**（非 127.0.0.1 / 0.0.0.0）；
- [ ] 未新增 pip 依赖（requirements.txt 不变）。
