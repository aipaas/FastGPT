---
name: 20260920-Mock站点Server设计
description: Mock 站点 Server（FastGPT 通用知识库「网页链接」导入验证）微型设计说明书
phase: design
type: design
stage: TR3
status: draft
version: 1.0.0
updated: 2026-09-20
---

# AI Builder ENV v0.3.x Mock 站点 Server 微型设计说明书

> **[AI读取引导]** 本文档描述「Mock 站点 Server」这一单个模块的新增改动设计，是辅助编码和代码评审的核心参考文档。AI 读取本文档可获取：改动目的与方案、修改位置与方法、接口/数据结构变更、异常处理策略、关联影响分析、关键测试点。**本文档不包含**完整子系统架构设计（见子系统级设计文档）和跨子系统交互设计（见系统级设计文档）。

---

## 高密度摘要

> **[抗上下文衰减]** 本节是全文关键信息的前置索引。

**改动类型：** ☐ 补丁/移植型 / ☑ **功能型**（小功能新增）

> **[选型说明]** 功能型 → 填写 §3.2，§3.1 写"不涉及（功能型改动）"。

**改动一句话描述：** 新增「Mock 站点 Server」——平台托管的静态网站服务，提供 6 个各司其职的验证页面，供 FastGPT 通用知识库通过「网页链接」导入 URL 时验证抓取、选择器、HTML→Markdown 转换与字符编码四条链路。

**涉及模块/文件：**

| 层 | 文件 |
|---|---|
| 服务 | `backend/tools/mock_site_server.py`（新） |
| 托管 | `backend/app/mock_manager.py`（改，新增 kind=site） |
| 模型/Schema | `backend/app/models.py`、`backend/app/schemas.py`（改） |
| CRUD | `backend/app/routers/crud.py`（改） |
| 路由 | `backend/app/routers/mock_sites.py`（新） |
| 入口 | `backend/app/main.py`（改） |
| 前端 | `frontend/src/api/mock_sites.ts`（新）、`frontend/src/components/MockSitesModal.vue`（新）、`frontend/src/components/ToolsPanel.vue`、`frontend/src/App.vue`（改） |
| 脚本 | `scripts/smoke_mock_site_server.sh`（新） |

**全局强约束（必须遵守）：**
- **必须**：所有章节不得为空；如不涉及须说明原因
- **必须**：§4 关联分析不得省略，即使认为"无影响"也须显式说明分析过程
- **必须**：验证点/验证案例须客观可执行（可用 ✅/❌ 判定）
- **禁止**：用本文档替代需要做概要设计的较大功能改动

---

# 1. 介绍

## 1.1 目的

AI Builder ENV 已提供三类平台托管的 Mock 能力：

- **Mock 模型**（`mock_llm_server.py`）：给 FastGPT 一个 `OPENAI_BASE_URL`，脱离真实模型可测；
- **Mock 工具**（`mock_tool_server.py`）：给 FastGPT 一个 MCP / HTTP 工具服务，验证工具接入与参数传递；
- **Mock 文件库**（`mock_file_server.py`）：给 FastGPT 一个 API 知识库（自定义 API）后端，验证目录拉取、内容获取与权限同步。

FastGPT 的**通用知识库**是第四类需要"连一个外部服务"的能力：用户在知识库里新建集合时选择**「网页链接」**，填入一个 URL（可选一个 CSS 选择器），FastGPT 会自行抓取该 URL、按选择器裁剪 HTML、转成 Markdown 后分块入库。该能力同样需要一个**可被 FastGPT 抓取、可观测、可复现**的目标站点，才能在没有合适外网站点的开发/联调期验证：

1. FastGPT 能否抓到页面正文（基线）；
2. 选择器是否生效——留空取整页 vs 填选择器只取正文，结果是否明显不同；
3. HTML→Markdown 转换的保真度——标题/列表/表格/代码块/引用/链接/图片是否丢结构；
4. 非 UTF-8 页面（GBK）的中文是否乱码。

本文档面向开发人员与评审人员：开发据此编码，评审据此核对改动边界与验证点。

## 1.2 定义和缩写

| 缩写/术语 | 定义 | 备注 |
|---|---|---|
| Mock 站点 Server | 本功能新增的、托管确定性验证页面的本地静态网站服务 | 单进程独立 uvicorn，由平台托管 |
| 通用知识库 | FastGPT 中以平台自身存储为数据源的知识库类型（区别于「API 知识库」「外部知识库」） | 本功能的服务对象 |
| 网页链接导入 | 通用知识库新建集合时的一种方式：填写 URL（+ 可选选择器），由 FastGPT 抓取并转换入库 | 英文源码中为 `DatasetCollectionTypeEnum.link` |
| kind | `mock_manager.py` 中区分被托管 Mock 服务的标识（`llm` / `tools` / `files` / 本功能新增 `site`） | 决定脚本路径、pidfile 前缀、argv 识别串 |
| pidfile | 记录被托管进程 pid 与绑定地址的落盘文件，是运行状态的唯一真相源 | `data/runtime/mock/mksite-<id>.json` |
| 验证页 | 服务启动时用确定性模板生成的一组固定 HTML 页面，每页对应一个明确的验证点 | 每次启动重建，内容可复现 |
| 页面标记 | 每个验证页正文中嵌入的唯一字符串 `MOCK-WEB-MARKER: <slug>` | 用于在 FastGPT 知识库分块结果中检索，确认链路贯通 |
| 抓取留痕 | 服务端记录的每个 HTTP 请求的方法、路径、User-Agent、状态码、耗时等 | 保留最近 200 条，前端可查；是"FastGPT 到底抓没抓、用什么客户端抓的"的唯一对抗视角 |
| 站点清单 | 生成页面时落盘的 `_site.json`，记录路径 → content-type / charset / 验证点说明 | 服务端按它给响应头，是 `/gbk.html` 能返回 `charset=gbk` 的依据 |

## 1.3 参考和引用

1. 《Mock 文件库 Server 设计》— `changelogs/202609/20260910-Mock文件库Server设计.md`（本功能直接对标体例与集成路径）
2. 《Mock 工具 Server（HTTP/MCP 工具调用验证）设计》— `changelogs/202609/20260908-Mock工具Server-HTTP与MCP工具验证功能设计.md`
3. 《Mock 模型模块重构方案》— `changelogs/202609/20260905-Mock模型模块重构方案.md`（`mock_manager.py` kind 泛化来源）
4. FastGPT 官方文档《Web 站点同步》— <https://doc.fastgpt.io/zh-CN/guide/dataset/websync>（确认"不抓 JS 动态渲染页面""选择器为 CSS 选择器"两条行为前提）
5. `backend/tools/mock_file_server.py` — 服务端体例来源（`/health`、`/log`、`/config`、确定性生成、路径穿越防护）

---

# 2. 模块方案概述

> **[本章要点]** 说清楚"改什么、为什么改、怎么改"。

## 2.1 改动背景与目标

**问题描述：** 平台已有四类需要"连外部服务"的能力中的三类 Mock（模型/工具/文件库），但缺少**通用知识库「网页链接」导入**场景的抓取目标。此前要验证这条链路，只能拿真实外网站点试：外网站点不可控（可能改版、可能不可达、可能是动态渲染）、不可观测（无法确认 FastGPT 是否真的发起了抓取、用的什么客户端）、不可复现（页面内容随时变，出了差异说不清是 FastGPT 的问题还是站点变了）。

**改动目标：**

| 目标项 | 描述（量化） |
|---|---|
| 功能目标 | 平台可创建 N 个 Mock 站点实例，一键启动/停止，运行状态可反查（跨后端重启仍准确） |
| 功能目标 | 提供 6 个确定性验证页，覆盖基线抓取、选择器、元素保真、静态边界、字符编码 5 个契约点 |
| 功能目标 | 前端展示每个页面的**可直接复制的完整 URL**，用户无需自行拼 IP、端口与路径 |
| 观测目标 | 提供「最近抓取」留痕（最近 200 条，含 User-Agent），可在平台内看到 FastGPT 的真实请求 |
| 一致性目标 | 集成路径与 `mock_manager` kind 泛化完全同构；`mock_llm` / `mock_tools` / `mock_files` 既有行为零回归 |
| 可复现目标 | 验证页每次启动重建，同样配置下内容与字节完全确定（便于反复验证与差异对比） |

**明确的非目标（YAGNI）：**

| 非目标 | 原因 |
|---|---|
| Web 站点同步（爬全站、sitemap、多页发现） | FastGPT 官方文档标注该能力仅商业版开放；本次只验证「网页链接」单页导入 |
| 404 / 500 错误页、超大正文页 | 评审时已确认本轮不覆盖，避免页数膨胀 |
| HTTPS（自签证书） | FastGPT 抓取内网 HTTP 地址是常规路径；是否需要 HTTPS 属未实测项，提前加是投机。实测确需时再对齐 Mock 工具的 `enable_https` |
| 页面内容在界面上可编辑 | 页面是确定性生成的验证资产，不是业务数据；改内容应改模板代码（与 Mock 文件库的演示文件树同理） |
| 真实 FastGPT 对拍 | 本轮交付边界为契约级验证，对拍由用户在 FastGPT 环境自行执行 |

## 2.2 方案设计

**方案描述：** 复用 `mock_manager.py` 既有的 **kind** 泛化机制，新增第四个 kind `site`。服务端为独立脚本 `mock_site_server.py`（启动时生成确定性验证页并落盘，再以清单驱动的方式提供静态内容，同时内置抓取留痕）；平台侧新增 `mock_sites` 表、`mock_sites.py` 路由与 `MockSitesModal.vue`，全部镜像 Mock 文件库模块。

**方案选型：**

| 评估准则 | 权重 | 方案1：复用 kind 泛化 | 方案2：挂到 Mock 工具 Server 上加开关 | 方案3：平台后端自己挂静态目录 | 给分依据 |
|---|---|---|---|---|---|
| 改动范围最小 | 30% | 4 | 5 | 5 | 方案2/3 少一个 kind、少一张表；方案1 需新增一整套（但全部是既有套路的平移） |
| 可靠性 | 30% | 5 | 2 | 2 | 方案2 站点的可抓取性被工具的 `mcp_auth` 鉴权与 `enable_http` 开关牵连，会互相误伤；方案3 站点随平台重启中断，且需把 FastGPT 指向平台管理端口 21554 |
| 可维护性 | 25% | 5 | 2 | 3 | 方案1 四类 Mock 心智模型统一；方案2 一个进程两套语义（LLM 工具调用 vs 知识库抓取），验证目标完全不同却共用端口与鉴权 |
| 可观测性 | 15% | 5 | 3 | 3 | 方案1 可独立给"抓取留痕"这一核心观测面；方案2 留痕会与工具调用日志混在一起，难分辨 |
| **加权总分（满分5分）** | | **4.70** | **3.05** | **3.20** | |

| 方案 | 优点 | 风险和缺点 | 最终选择 |
|---|---|---|---|
| 方案1：复用 kind 泛化 | 一致性最强、复用最多、运维心智统一、观测面独立 | `mock_manager` kind 表再增一项，需回归其余三类 | ☑ |
| 方案2：挂在 Mock 工具 Server 上 | 少一个进程、少一张表 | 鉴权/开关互相误伤；两类验证目标混在一个留痕里；端口语义含混 | ☐ |
| 方案3：平台后端挂静态目录 | 零新增进程与端口 | 与平台同生命周期；占用管理端口；无法按实例多份；丧失"跨重启独立存活"的既有设计前提 | ☐ |

## 2.3 方案对现有设计的影响概述

- **不改**任何既有接口的请求/响应结构；`mock_llm` / `mock_tools` / `mock_files` 的对外函数签名与语义保持不变。
- `mock_manager.py` 由"三 kind"扩展为"四 kind"，绝大部分是**加法**（`_KIND_INFO` 表新增一项、`_start_locked` 新增一个 `site` 分支、`_START_FN`/`_STOP_FN`/`reconcile` targets 各登记一项）。
- **唯一一处对既有逻辑的改动**：`teardown_kind` 中"删配置时清实例数据目录"目前写死为 `if kind == "files"`，需改为集合判断（`files` + `site`）。该函数被通用 CRUD 的删除路径调用，改动需回归三类既有 Mock 的删除行为。
- 新增一张 DB 表 `mock_sites`，不影响既有表结构（`Base.metadata.create_all` 自动建表，无需手写迁移）；`crud.py` 的 `(host, port)` 防重集合新增一张表（分表唯一，不跨表）。
- 关联回归面：其余三类 Mock 的启停、状态、重启收养、删除即停实例（详见 §4.1、§5.2）。

---

# 3. 模块详细设计

## 3.1 补丁/移植型修改明细

不涉及（功能型改动）。

## 3.2 功能型改动设计

### 3.2.1 接口变更

#### (1) 平台 REST API（新增，全部需 JWT 鉴权）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/mock-sites/status/all` | 查询所有配置的运行状态，**仅返回运行中的**（契约与 `mock-tools` / `mock-files` 一致） |
| GET | `/api/mock-sites/{config_id}/status` | 查询单个配置的真实运行状态；运行中附带 `host` / `port` / `ip` / `scheme` / `pages` |
| POST | `/api/mock-sites/{config_id}/start` | 启动实例；就绪（`/health` 200）后才算成功 |
| POST | `/api/mock-sites/{config_id}/stop` | 停止实例；经 pidfile / 进程扫描拿真实 pid 再发信号 |
| GET | `/api/mock-sites/{config_id}/log` | 代理读取该实例 `/log`（后端回环，避免跨域） |

`pages` 字段是站点模块独有的：运行中返回生成页面的清单（路径 / 标题 / 验证点 / 建议选择器 / 完整 URL），供前端直接渲染"可复制 URL"面板——用户不必自己拼 IP、端口与路径。

#### (2) Mock 站点 Server 自身端点（独立进程，无鉴权）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | 目录首页：6 个页面的清单、完整 URL、验证点与建议选择器 |
| GET | `/{page}.html` | 6 个验证页（见 §3.2.3-3） |
| GET | `/health` | 就绪探测端点，`mock_manager` 据此判定启动成功 |
| GET | `/api/health` | 兼容健康检查，返回 `status` + `page_count` |
| GET | `/log` | 抓取留痕（最近 200 条 + 按路径计数），仅供平台后端回环读取 |
| GET | `/config` | 当前运行配置（站点名、端口、页面数） |
| GET | `/robots.txt` | 放行全部抓取（`User-agent: *` / `Allow: /`） |

**`/robots.txt` 的用意：** 真实站点的 `robots.txt` 可能禁止抓取，某些抓取端会遵守。Mock 站点显式放行，排除"是 robots 拦的"这一干扰变量。

### 3.2.2 内部流程设计

#### (1) 实例启动流程

```
mock_manager._start_locked(cfg, "site")
  ├─ 端口被非本项目进程占用 → 409 拒绝
  ├─ Popen(mock_site_server.py --host --port --data-dir <data/runtime/mocksites/<id>/www>
  │                                  --site-name <配置名> --page-marker-salt <实例标识>)
  └─ 轮询 /health 就绪（≤12s）→ 写 pidfile（mksite-<id>.json）
```

服务端进程内的启动流程：

```
启动
  ├─ 清空并重建 --data-dir（保证确定性：同一配置每次启动内容一致）
  ├─ 按模板生成 6 个页面 → 写盘
  ├─ 生成 _site.json 清单（路径 → content-type / charset / 标题 / 验证点 / 建议选择器）→ 写盘
  ├─ 读回 _site.json 作为内存路由表
  └─ uvicorn 起服务
```

**为什么"写盘后再读回"而不是直接用内存里的模板数据：** 让磁盘上的 `_site.json` 成为唯一真相源，用户手工投放页面（或手改清单）后，服务端行为与磁盘状态一致，不需要重启。

#### (2) 请求处理流程

```
任意 GET 请求
  ├─ /health、/api/health、/log、/config、/robots.txt → 常量端点，直接应答
  ├─ 其余路径 → 规范化（拒绝 .. / 绝对路径 / 反斜杠）→ 拼到 --data-dir 下
  │     ├─ 命中 _site.json 清单 → 按清单里的 content-type / charset 返回
  │     ├─ 未命中清单但磁盘存在文件 → 按扩展名给默认 content-type 返回（支持人工投放）
  │     └─ 都不命中 → 404
  └─ 无论成功失败，都记一条抓取留痕
```

#### (3) 抓取留痕流程

```
中间件记录 {ts, method, path, ua, referer, status, bytes, cost_ms}
  → 进程内环形缓冲 deque(maxlen=200)
  → 按路径累加计数
平台侧 GET /api/mock-sites/{id}/log
  → 后端回环 fetch 实例 http://127.0.0.1:<port>/log
  → 原样返回给前端
```

**User-Agent 是本功能最重要的一个字段。** 它在不做真实对拍的前提下，唯一地暴露了 FastGPT 抓取端的身份（`axios/...` / `node-fetch/...` / 某个浏览器 UA / 某个独立爬虫 UA），从而回答"抓取是 FastGPT 主服务发起的，还是某个独立解析服务发起的"。这一条信息无法从页面内容反推出来。

### 3.2.3 数据结构变更

#### (1) 新增 DB 表 `mock_sites`

```sql
CREATE TABLE mock_sites (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT    DEFAULT '',            -- 配置名称（同时作为站点首页标题）
    host         TEXT    DEFAULT '0.0.0.0',     -- 绑定 IP
    port         INTEGER DEFAULT 19003,         -- 端口（承接 19001 / 19002）
    description  TEXT    DEFAULT '',            -- 备注
    keep_running BOOLEAN DEFAULT 0,             -- 崩溃自愈：=1 时由 reconcile 拉起
    creator      TEXT    DEFAULT '',
    CONSTRAINT uq_mock_sites_host_port UNIQUE (host, port)
);
```

**与 `mock_files` 的字段差异（重要的结构差异）：** 本表**没有任何站点专属字段**。Mock 文件库需要 `auth_token` / `base_path` / `preview_url_base` 三项，因为 FastGPT 的 API 知识库契约要求用户填这些；而「网页链接」导入只需要一个 URL，其余全部由平台自动拼出。配置面因此比文件库更薄，也意味着**不需要新增字段级校验**。

#### (2) `mock_manager.py` 登记项

| 位置 | 变更 |
|---|---|
| `_KIND_INFO` | 新增 `"site": {"script": <mock_site_server.py>, "tag": "mock_site_server.py", "pfx": "mksite"}` |
| `_SITES_DIR` | 新增 `data/runtime/mocksites`（可由环境变量 `MOCK_SITES_DIR` 覆盖），与 `_FILES_DIR` 同级 |
| `site_dir(cfg)` | 返回 `_SITES_DIR / <id> / "www"`，经 `--data-dir` 传给服务端 |
| `start_site` / `stop_site` / `status_site` | 镜像 `start_file` / `stop_file` / `status_file` |
| `_start_locked` | 新增 `elif kind == "site":` 分支，透传 `--site-name` / `--data-dir` |
| `_START_FN` / `_STOP_FN` | 各登记 `"site"` |
| `teardown_kind` | `if kind == "files"` → `if kind in ("files", "site")`（唯一一处既有逻辑改动） |
| `reconcile_mock_servers` | targets 追加 `("site", m.MockSite)` |

#### (3) 站点清单 `_site.json`

```json
{
  "service": "FastGPT Mock 站点 Server",
  "site_name": "<配置名>",
  "generated_at": "2026-09-20 10:00:00",
  "pages": [
    {
      "path": "/basic.html",
      "title": "基础正文页",
      "content_type": "text/html; charset=utf-8",
      "marker": "MOCK-WEB-MARKER: basic",
      "verify": "基线：能否抓到页面、能否转成 Markdown、中文是否乱码",
      "suggest_selector": null
    }
  ]
}
```

#### (4) 六个验证页

| 路径 | 页面内容 | 验证点 | 建议选择器 |
|---|---|---|---|
| `/` | 目录首页：6 页清单 + 完整 URL + 验证点 + 建议选择器 | 人工入口，本身不是验证目标 | — |
| `/basic.html` | 1 个 h1 + 3 段中文正文，无任何噪音元素 | **基线**：抓得到吗、转 Markdown 了吗、中文乱码吗 | 留空 |
| `/with-selector.html` | `<nav>` / `<aside>` / `<footer>` 噪音（各含明显可辨识的干扰文本），正文在 `<div class="main-content">` 内 | **选择器**：留空取整页（含噪音）vs 填 `.main-content` 只取正文，两者结果必须明显不同 | `.main-content` |
| `/elements.html` | h1~h4 / ul / ol / table / pre+code / blockquote / a / img 各一例 | **HTML→Markdown 保真度**：各元素转换是否丢结构 | 留空 |
| `/dynamic.html` | 正文容器为空 `<div id="content"></div>`，由 `<script>` 在运行时填充 | **静态抓取边界**：预期只拿到空壳（证明是静态 HTML 抓取，而非无头浏览器渲染） | 留空 |
| `/gbk.html` | GBK 编码中文，`Content-Type: text/html; charset=gbk` | **字符编码**：中文是否乱码 | 留空 |

每个验证页的**正文内**（不是 HTML 注释里）嵌入唯一标记 `MOCK-WEB-MARKER: <slug>`，用户可在 FastGPT 知识库的分块结果里直接检索该标记，确认"这一页确实被抓到并被切成了块"。标记放在正文内是关键：如果放在注释或 `<script>` 里，它会被 HTML→Markdown 转换过程丢弃，就失去了检索价值。

`/dynamic.html` 的静态 HTML 里**不含**正文文本，只含 `<script>`；验证脚本据此断言"静态响应体中搜不到该页的正文标记"。

### 3.2.4 异常处理设计

| 场景 | 处理 | 理由 |
|---|---|---|
| 请求路径穿越（`../`、绝对路径、反斜杠） | 规范化后拒绝，返回 404，不返回任何目录外内容 | 与 `mock_file_server.py` 同款防护；静态文件服务的经典漏洞面 |
| 请求路径不存在 | 404，并记入抓取留痕（状态码 404） | 404 也是"FastGPT 抓过这里"的证据，不能因为失败就不记录 |
| 页面生成失败（磁盘满 / 无权限） | 启动期直接抛异常，非零退出 → `mock_manager` 就绪轮询超时 → 如实报错并把日志尾部带回前端 | 宁可启动失败，也不要起一个"服务活着但没有页面"的实例 |
| 端口被非本项目进程占用 | `_start_locked` 在 spawn 前 TCP 探测 → `MockError(409)` | 既有机制，直接复用 |
| 同 `(host, port)` 重复配置 | `crud.py` 建/改两条路径均查重 → 400 | 既有机制（`_MOCK_HOSTPORT_TABLES` 加一行） |
| 删除运行中的配置 | `teardown_kind` 先停实例，再清 pidfile / 日志 / 数据目录 | 既有机制；若不清理，实例会变成占着端口的孤儿，而 SQLite 会复用 id 导致残留 pidfile 被新配置继承 |
| 后端重启 | 单元的 `KillMode=process` drop-in 保证实例不被连带杀死；启动时 `reconcile` 收养 | 既有机制；**部署前须确认 drop-in 在位**（见 §4.2 可运维性） |
| GBK 页面响应头缺失 | 由 `_site.json` 清单强制给出 | 若靠扩展名推断，`/gbk.html` 会被当 UTF-8 返回，中文必乱码——本页的验证点直接失效 |

---

# 4. 关联分析

> **[必备章节]** 即使认为"无影响"也须显式说明分析过程。

## 4.1 功能影响分析

| 受影响面 | 影响 | 分析过程与结论 |
|---|---|---|
| `mock_manager.teardown_kind` | **有影响**（唯一一处既有逻辑改动） | 该函数中"删配置时清实例数据目录"目前写死 `if kind == "files"`。新增 `site` 也必须清 `data/runtime/mocksites/<id>`，故改为集合判断。改动本身是泛化，对 `files` 行为等价；但该函数被通用 CRUD 删除路径调用，需回归 `llm` / `tools` / `files` 三类的删除行为（§5.2） |
| `mock_llm` / `mock_tools` / `mock_files` 的启停与状态 | 无影响 | `_KIND_INFO`、`_START_FN`、`_STOP_FN` 均为查表，新增键不影响既有键；`_scan_mock` 按 `(kind 的 argv 识别串, host, port)` 匹配，`mock_site_server.py` 与既有三个 tag 互不相同，不会互认。已由 Mock 文件库一版验证过该隔离性（跨表同端口互不误认） |
| `crud.py` 通用 CRUD | 加法 | `TABLES` 与 `_MOCK_HOSTPORT_TABLES` 各加一行；`_validate_mock_fields` 新增分支（本表无字段校验，只需让函数对 `mock_sites` 直接返回，不误判） |
| `crud.py` 更新路径的"运行期配置热推" | 无影响 | 该逻辑判 `if table_name == "mock_models"`，本表不进入 |
| DB 结构 | 加法 | 新表由 `Base.metadata.create_all` 自动创建；不改既有表，无需手写迁移 |
| 前端工具面板 | 加法 | `ToolsPanel.vue` 新增一个卡片与一个 emit 事件；`App.vue` 新增一个 `ref` 与一个 Modal 挂载点，既有卡片不受影响 |
| 前端构建产物 | 无影响 | 无新增 npm 依赖 |
| 后端依赖 | 无影响 | 无新增 pip 依赖（复用 `fastapi` / `uvicorn`，静态文件读取用标准库） |

## 4.2 DFX 影响评估

| 维度 | 评估 | 说明 |
|---|---|---|
| **可调试性** | 显著提升 | 抓取留痕（含 User-Agent）是本次的核心价值：把"FastGPT 到底抓没抓、用什么客户端抓、抓的哪一页、拿到多少字节、耗时多久"从不可见变为可见。此前验证这条链路只能用真实外网站点，对面视角完全缺失 |
| **可测试性** | 高 | 6 个页面的内容与字节完全确定，可用 curl 直接断言；`scripts/smoke_mock_site_server.sh` 覆盖全部端点与关键响应头。契约级验证不依赖 FastGPT |
| **可靠性** | 与既有三类持平 | 复用经过验证的 pidfile + 实况探测 + 孤儿收养 + `keep_running` 自愈机制；无新增可靠性风险点 |
| **可运维性** | 与既有三类持平，但有一个已知坑要守 | 实例跨重启独立存活，靠单元 `KillMode=process` drop-in 保证。**部署步骤必须先确认该 drop-in 在位**，否则重启后端会连带杀死全部 Mock 实例（含既有三类）。这是已知陷阱，README 已有记录 |
| **可扩展性** | 高 | 加页面只需在模板表里加一项，清单与首页自动跟随；`_site.json` 驱动的路由使"人工投放页面"无需改代码 |
| **可复用性** | 中高 | kind 泛化机制第四次复用，未引入新概念；服务端的 `/health` + `/log` + `/config` 三件套成为四类 Mock 的统一体例 |

---

# 5. 关键测试点

## 5.1 功能测试点

| 编号 | 测试点 | 验证方法 | 预期结果 |
|---|---|---|---|
| TC-001 | 服务端常量端点 | `curl /health`、`/api/health`、`/config` | 均 200；`/api/health` 返回 `page_count` = 6 |
| TC-002 | 六个页面可达 | 逐个 `curl` 6 个路径 | 全部 200 |
| TC-003 | 基线页正文可抓 | `curl /basic.html` | 响应体含正文文本与 `MOCK-WEB-MARKER: basic` |
| TC-004 | 选择器页噪音与正文分离 | `curl /with-selector.html` | 正文在 `.main-content` 内；`nav`/`aside`/`footer` 内为可辨识的干扰文本 |
| TC-005 | 元素页元素齐全 | `curl /elements.html` | 含 h1~h4 / ul / ol / table / pre+code / blockquote / a / img 各至少一处 |
| TC-006 | 动态页静态壳为空 | `curl /dynamic.html` | 响应体的 HTML 骨架中**搜不到**正文标记（正文只在 `<script>` 内） |
| TC-007 | GBK 页编码正确 | `curl -I /gbk.html` + 字节比对 | `Content-Type: text/html; charset=gbk`；响应字节按 GBK 编码，用 GBK 解码可还原中文 |
| TC-008 | 目录首页 | `curl /` | 列出 6 个页面；每页带验证点说明与建议选择器 |
| TC-009 | 运行中返回页面清单 | `GET /api/mock-sites/{id}/status` | 返回 `pages` 数组，每项含 `path` / `title` / `verify` / `suggest_selector` / `url`（`url` 用探测出的内网 IP 拼接） |
| TC-010 | 抓取留痕 | 抓几页后 `GET /api/mock-sites/{id}/log` | 条数正确；每条含 `ua` 字段且为实际请求的 UA；`counts` 按路径计数正确 |

## 5.2 回归测试点

| 编号 | 测试点 | 验证方法 | 预期结果 |
|---|---|---|---|
| TC-101 | 其余三类 Mock 启停 | 对 `llm` / `tools` / `files` 各起停一次 | 行为与改动前一致 |
| TC-102 | 四类 Mock 进程互不误认 | 四类各起一个同端口不同 host 的实例 | 各自状态正确，停止其一不影响其余 |
| TC-103 | 删除即停实例（三类既有） | 对运行中的 `llm` / `tools` / `files` 各执行一次 DELETE | 实例进程真停、pidfile / 日志 / 数据目录清空、端口释放（验证 `teardown_kind` 泛化未破坏既有分支） |
| TC-104 | 删除即停实例（新增） | 对运行中的 `site` 执行 DELETE | 同上，且 `data/runtime/mocksites/<id>` 被清空 |
| TC-105 | 后端重启收养 | 起一个 `site` 实例 → 重启后端 → 查状态 | 实例存活且被收养（`/status` 回同一 pid） |
| TC-106 | 前端既有卡片 | 打开工具面板 | 四类 Mock 卡片齐全，三类既有 Modal 行为不变 |

## 5.3 异常/边界测试点

| 编号 | 测试点 | 验证方法 | 预期结果 |
|---|---|---|---|
| TC-201 | 路径穿越 | `curl '/../../etc/passwd'` 等变体 | 404 或 403，**绝不**返回 `/etc/passwd` 内容 |
| TC-202 | 不存在的路径 | `curl /nope.html` | 404，且该次请求出现在抓取留痕中（状态码 404） |
| TC-203 | 端口冲突 | 占住端口后启动实例 | 409，且不做无谓 spawn |
| TC-204 | 同 `(host,port)` 防重 | API 直调创建重复配置 | 400 |
| TC-205 | 空闲端口选择 | 冒烟脚本不写死端口 | 自动取空闲端口，避免孤儿实例冒充本次服务 |
| TC-206 | 数据目录可重建 | 删掉 `data/runtime/mocksites/<id>` 后重启实例 | 目录与 6 个页面被重建，端点仍 200 |
| TC-207 | 人工投放页面 | 往 `www/` 丢一个自制 HTML 后直接请求 | 200（按扩展名默认 content-type 返回），无需重启 |

---

# 6. 变更控制

## 6.1 变更列表

| 序号 | 文件 | 变更类型 | 内容 |
|---|---|---|---|
| 1 | `backend/tools/mock_site_server.py` | 新增 | Mock 站点 Server：确定性生成 6 个验证页 + 清单驱动的静态服务 + 抓取留痕 + 常量端点 + 命令行入口 |
| 2 | `backend/app/mock_manager.py` | 修改 | 新增 kind `site`（`_KIND_INFO` / `_SITES_DIR` / `site_dir` / `start_site` / `stop_site` / `status_site` / `_start_locked` 分支 / `_START_FN` / `_STOP_FN` / `reconcile` targets）；`teardown_kind` 的数据目录清理由写死 `files` 改为集合 |
| 3 | `backend/app/models.py` | 修改 | 新增 `MockSite` 模型（表 `mock_sites`） |
| 4 | `backend/app/schemas.py` | 修改 | 新增 `MockSiteCreate` / `MockSiteResponse` |
| 5 | `backend/app/routers/crud.py` | 修改 | `TABLES` 与 `_MOCK_HOSTPORT_TABLES` 各登记一行；`_validate_mock_fields` 对 `mock_sites` 直接返回 |
| 6 | `backend/app/routers/mock_sites.py` | 新增 | 平台 REST API（status/all、status、start、stop、log） |
| 7 | `backend/app/main.py` | 修改 | 注册 `mock_sites` 路由 |
| 8 | `frontend/src/api/mock_sites.ts` | 新增 | 前端 API 封装 |
| 9 | `frontend/src/components/MockSitesModal.vue` | 新增 | 配置 CRUD + 启停 + 可复制 URL 面板 + 最近抓取 |
| 10 | `frontend/src/components/ToolsPanel.vue` | 修改 | 新增「Mock 站点」卡片与 emit |
| 11 | `frontend/src/App.vue` | 修改 | 接线新的 Modal |
| 12 | `scripts/smoke_mock_site_server.sh` | 新增 | 服务端契约冒烟脚本 |
| 13 | `README.md` / `CHANGELOG.md` | 修改 | 功能列表、API 概览、数据表清单、版本记录 |
| 14 | `changelogs/202609/20260920-Mock站点Server.md` | 新增 | 变更记录（背景 / 本版新增 / 兼容性 / 验证） |

---

## 附录：文档完成自检清单

### 内容完整性

- [x] §1.1 目的说明了改动要解决的问题（验证目标缺失）
- [x] §1.2 定义了 Mock 站点 Server、网页链接导入、抓取留痕、站点清单、页面标记等术语
- [x] §1.3 列出了参考文档与外部文档来源
- [x] §2.1 给出了量化目标与**明确的非目标**（含非目标的原因）
- [x] §2.2 给出了三方案对比与加权打分
- [x] §2.3 说明了改动边界，并显式标出唯一一处既有逻辑改动
- [x] §3.2.1 列出了平台 API 与服务端全部端点
- [x] §3.2.2 给出了启动、请求、留痕三条流程
- [x] §3.2.3 给出了 SQL DDL、登记项表、清单结构与页面清单
- [x] §3.2.4 覆盖了 8 类异常场景
- [x] §4.1 逐面分析了功能影响（含"无影响"面的分析过程）
- [x] §4.2 覆盖 DFX 六维度
- [x] §5 给出了功能 / 回归 / 异常三类测试点，均可 ✅/❌ 判定
- [x] §6 列出了全部 14 项文件级变更

### 功能型改动

- [x] §3.1 标注"不涉及（功能型改动）"
- [x] 新接口的请求/响应结构已定义
- [x] 新增数据结构用 SQL DDL 表达
- [x] 异常处理逐场景给出策略与理由

### 评审准备

- [x] 非目标与风险已显式声明（FastGPT 抓取端行为未实测、HTTPS 未做）
- [x] 部署步骤中的已知陷阱（`KillMode=process` drop-in）已标注
- [x] 与既有三类 Mock 的对称性已逐项说明
