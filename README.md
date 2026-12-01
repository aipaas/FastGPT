# AI Builder ENV

AI 构建环境管理平台，用于统一管理 FastGPT 部署所需的裸金属、模型、HCI、数据库等环境资源，支持一键部署和实时日志。

当前版本：**0.3.7.1**（2026-12-02，FastGPT 环境管理员口令每 1 分钟自动校验并自动回写，右侧内容区改为平铺版式）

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
- **Mock 钉钉管理**：一键启动/停止本地 Mock 钉钉服务，供钉钉**通讯录同步**验证。界面用按钮设定人员数量与部门数量，按 seed 随机生成组织（多层部门树、随机分配部门、一人多部门、离职人员，以及无部门用户/无手机号/超长名/Unicode 姓名/同名部门等边界用例）；兼容新版 v1.0 与旧版 topapi 两套接口，「数据」里可看本次 mock 的部门树与人员、可复制的 Base URL 与接入说明、以及调用留痕（打了哪些接口、翻了几页、返回几条）。**平台只生成可复制的文本，不连接或修改目标环境**（`backend/tools/mock_dingtalk_server.py`，见 [changelog](changelogs/202610/20261010-Mock钉钉Server.md)）
- **Mock 企业微信 / 飞书同步管理**：SSO 测试工具下新增「mock 企业微信同步」「mock 飞书同步」两个 Tab。同一张 `mock_syncs` 表按 `provider` 区分，同一份服务端脚本与同一份前端组件按 `provider` 参数化（不为两家厂商各写一套）。按 seed 生成可控组织，支持**启用/停止、编辑、数据、一键对接、删除、新增、刷新**；「数据」里可看本次 mock 的部门树（不可见部门划线）、人员分页、**预期同步结果**（隐藏部门 / 会被丢弃的人员）、接入说明（域名替换、两类凭证各自的 curl、能力边界警告）与调用留痕。**企微**：同步与登录两条链路都能指向本实例（sso-service 的企微地址全部可由环境变量覆盖），且如实复刻「应用 secret 只能拉可见部门、通讯录同步 secret 才能拉全量成员」的双凭证作用域（对调得 40014 / 60011）。**飞书**：sso-service 的飞书通讯录地址写死在 `open.feishu.cn`，因此本实例只可接管**登录链路**、通讯录接口仅用于契约对拍——接入说明里明确警告，不做「能同步」的假保证（`backend/tools/mock_sync_server.py` + `backend/app/routers/mock_sync.py` + `frontend/src/components/MockSyncModal.vue`，见 [changelog](changelogs/202611/20261117-Mock企微飞书同步.md)）
- **Mock LDAP 管理**：一键启动/停止本地 LDAP 服务，供 FastGPT SSO 的**成员/组织同步**验证。按 seed 生成可控目录数据（多层部门树、合成用户、`groupOfNames`/`posixGroup` 两套成员表示法，以及无部门用户/同名部门/空组/含逗号或 Unicode 的显示名等边界用例）；同一个实例可切成 sso-service 的**四种成员关系模式**（`user_attribute` / `group_member_dn` / `user_member_of` / `posix_member_uid`）验证，界面一次给出该模式的全部 `LDAP_*` 参数、SSO values YAML 与 7 步人工执行清单（含验证与回滚）。**平台只生成可复制的文本，不 SSH / 不 kubectl / 不 helm**——这一步改的是目标环境的认证入口，顺序与回滚由人掌握。实例把 LDAP 与 HTTP 控制面放在**同一端口**（按首字节分派），因此「端口通」即「能连 LDAP 且能探活」，连通性验证用 curl 就能做；协议留痕（`bind` 的 DN、`search` 的 base/scope/filter/分页与命中数）是排查「导入为空」的唯一观测面（`backend/tools/mock_ldap_server.py`，见 [Mock LDAP Server](changelogs/202609/20260930-MockLDAPServer.md)，设计见 [设计文档](changelogs/202609/20260930-MockLDAPServer设计.md)）
- **缺陷单 MCP 托管**：平台拉起并收养一个全局单实例的 create-td MCP（固定端口 4920），接入页把 `create-td` 与勾选的平台代码索引合并成一份 `mcpServers` 下发；服务级令牌只拦「谁能连这个端口」，建单身份由调用方自带的 IPD token 决定，**平台不代持任何人的凭据**（`backend/app/defect_mcp_manager.py` + `mcp/create-td/`，见 [changelog](changelogs/202610/20261026-缺陷单MCP平台托管与代码定位闸门.md)）
- **代码图谱统一网关**：各仓仍各自托管 gitnexus 网关，但对外只暴露**一条** MCP（`gitnexus-all`，默认 4900）。客户端配一次即可查全部图谱：先调 `list_graphs` 看清单（名字 / 分支 / 图谱实际服务的 commit / 是否落后 HEAD / 网关是否在跑 / **人工维护的用途说明**），选定后带 `repo` 参数，网关路由到该仓的网关。图谱多、同仓多分支并存时不用再靠 `mcpServers` 的 key 猜版本；`repo` 缺失或选错一律报错并回候选清单，**绝不静默回落**。改用途说明 / 启停仓网关 / 发布新索引都即时生效（清单是热读的 `catalog.json`），不需要重启（`backend/app/kb_gateway.py` + `mcp/kb-gateway/`，见 [changelog](changelogs/202611/20261117-代码图谱统一网关.md)）
- **代码图谱 MCP 服务快照**：analyze 只写构建槽 `data/kb/checkouts/<name>`，网关只读发布出的服务快照 `data/kb/serve/<name>`（staging + 目录改名原子换，`repoPath` 与嵌套 gitlink 改写到快照槽，解析缓存与写侧 WAL/shadow 一律不带）——于是**重建索引期间 MCP 查询不再被中断**，也不再出现「索引失败 → 网关永久下线」；快照发布失败只记 WARN、网关继续服务上一版（`backend/app/kb_serve.py`，见 [changelog](changelogs/202610/20261027-代码图谱MCP服务快照读写分离.md)）。尚无快照时仍沿用「analyze 前暂停网关」的老保护，界面明示两种语义的差异

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Python 3.12 + FastAPI + SQLAlchemy + SQLite |
| 前端 | Vue 3 + TypeScript + Vite + Pinia |
| 界面组件库 | Naive UI（亮/暗主题覆写，详见 [UI 重构记录](changelogs/202610/20261010-前端UI重构NaiveUI.md)） |
| 部署 | Docker Compose + Nginx |
| 认证 | JWT（python-jose）+ SHA-256 密码加密 |

## 项目结构

```
AI_Builder_ENV/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI 入口
│   │   ├── auth.py          # JWT 认证
│   │   ├── models.py        # ORM 模型（12 张表）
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
├── mcp/create-td/
│   ├── src/                 # 缺陷单 MCP 服务（建单/环境取证/定位闸门）
│   └── test/                # node --test 用例
├── frontend/
│   └── src/
│       ├── api/             # axios 封装（auth/crud/deploy/model_config）
│       ├── stores/          # Pinia 状态（auth/table/theme）
│       ├── components/      # Vue 组件
│       └── types/           # TypeScript 类型定义
├── scripts/
│   ├── install_lbug_extensions.sh   # 离线预置 LadybugDB fts/vector 扩展（见「代码图谱离线能力预置」）
│   └── vendor/lbug-ext/<ABI>/<platform>/  # 随包携带的官方扩展二进制 + CHECKSUMS.md5
├── data/                    # SQLite 数据库文件
├── changelogs/              # 详细版本记录
├── docker-compose.yml
├── Dockerfile.backend
├── Dockerfile.frontend
├── nginx.conf
├── Makefile
└── .env                     # 含真实值、随仓库分发（口径=部署机，见「配置环境变量」）
```

## 快速开始

### 环境要求

- Docker & Docker Compose（推荐生产部署）
- 或：Python 3.12+、Node.js 20+（本地开发）

### 配置环境变量

`.env` **随仓库分发且含真实值**（不另出 `.env.example`）。本仓库限内网可见，**不要推到公网或 fork 到外部**；换环境时直接改这份文件，作为配置变更提交。

口径 = 部署机 155：按文件推送部署时，这份 `.env` 可以安全覆盖部署机的配置而不改变行为（键集合与值两边一致）。

| 配置项 | 说明 |
|------|------|
| `DATABASE_PATH` / `JWT_SECRET` / `JWT_EXPIRE_MINUTES` / `BACKEND_PORT` | 存储与登录态。换 `JWT_SECRET` 会让现有登录态全部失效 |
| `DEFAULT_SSH_PORT` / `DEFAULT_SSH_USER` / `DEFAULT_SSH_PASS` | 环境机 SSH 默认值（调用方可显式传参覆写） |
| `KB_EMBEDDING_BASE_URL` / `KB_EMBEDDING_MODEL` / `KB_EMBEDDING_API_KEY` | 语义嵌入端点。`API_KEY` 当前为空 = 内网端点免鉴权可用；端点开始要求鉴权时填这里 |
| `I18N_SCAN_SOURCE` | **唯一机器专属项**：i18n 扫描的源码检出路径。Windows 开发机跑国际化扫描前临时覆写：`$env:I18N_SCAN_SOURCE="D:/project/agent-builder"`（即 `config.py` 的默认值）再起后端 |

两条刻意的“不写”：

- `KB_EMBEDDING_DIMS` 不写。绑了平台 embedding 模型时，维度由流水线探活时实测返回向量长度注入（`GITNEXUS_EMBEDDING_DIMS` + `GITNEXUS_EMBEDDING_REQUEST_DIMS=omit`），这个键是惰性的；它只在“该仓没绑平台模型、回落到 `.env` 端点”时才用于钉住建库宽度（Qwen3-Embedding-0.6B 为 1024）。注意：当年触发端点 400（matryoshka 拒绝）的是 CLI flag `--embedding-dims`（它会把 `dimensions` 写进请求体），不是这个 env 键。
- `DEFECT_MCP_DIR` 不再需要：缺陷单 MCP 源码已在仓内 `mcp/create-td/`，路径由后端按仓库根解析。但 clone 后要在该目录装一次依赖才能起：`cd mcp/create-td && npm install`。

`.env` 已由 `.gitattributes` 钉成 LF：`core.autocrlf` 若在检出时给每个值尾部塞进 `\r`，密钥会“读得到但不对”，这类问题排查代价极高。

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
>
> 为限制后端异常增长内存，可另加 `memory.conf`（不覆盖 `killmode.conf`）：
> ```bash
> cat > ~/.config/systemd/user/ai-builder-env.service.d/memory.conf <<'EOF'
> [Service]
> MemoryHigh=6G
> MemoryMax=8G
> MemorySwapMax=1G
> EOF
> systemctl --user daemon-reload && systemctl --user restart ai-builder-env.service
> ```

访问 `http://<host>:21555`。

> **前端只有一套：21555。** 后端 `app/main.py` 把 `frontend/dist` 挂到 `/`（静态文件，不吃掉 `/api/*`），
> 同一个端口既是 API 也是 UI。**改前端生效 = 重跑 `cd frontend && npm run build`（不必重启后端）**。
>
> 不要让 vite dev 常驻。它是开发态工具，一旦与 dist 共存，21555（构建产物）和 5199（源码）会各自
> 显示一个版本——源码改动一旦超过 dist 的构建时间，访问者看到新旧哪个全凭端口。需要 HMR 时临时起
> （5173 被无关容器占着，本项目的 vite dev 固定在 5199）：`bash scripts/_start_frontend.sh`，**用完立刻停**：
> `pkill -f 'vite --host 0.0.0.0 --port 5199'`。它是 `nohup` 起的，ppid=1，没人会帮你收，实测飘了 4 天。

> 部署机不能公网出网时代码图谱会**静默降级**（流水线仍报 success）。新机器、或升级过 gitnexus 之后，
> 跑一次 `scripts/install_lbug_extensions.sh`，详见「代码图谱离线能力预置」。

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
make dev-backend   # http://localhost:21555
make dev-frontend  # http://localhost:5173（代理到 21555）
```

## 代码图谱离线能力预置（LadybugDB 扩展）

验收与巡检一律看这三条，不要看流水线 status（降级时它仍报 success）：

```bash
cd <repo 检出目录>
gitnexus doctor                          # 能力与嵌入配置自检
node -e 'console.log(JSON.stringify(require(process.argv[1]).capabilities))' \
  .gitnexus/meta.json                    # 健态：fts=available + vectorSearch=vector-index|exact-scan
gitnexus query "业务概念关键词"         # 真返结果；降级时这里是一条空结果而不是报错
```

代码图谱（gitnexus）的检索能力坐在两块官方扩展上：`fts`（BM25 关键词）与 `vector`（HNSW 向量）。
两者都不随 `@ladybugdb/core` 分发，默认要去 `extension.ladybugdb.com` 拉；部署机连不上时**不报错、只是降级**。

**为什么会静默降级**：两个扩展在索引时就写进了 `meta.capabilities`，装不上只是把能力项置为
`unavailable` / `exact-scan`，后续所有环节都按这个降级值继续跑。

`exact-scan` 在嵌入数 ≤ `exactScanLimit`（10000）时还能退成穷举，**超过就直接返回空结果**。
所以小仓看着“能用”、大仓（如 agent-builder，11.5 万条嵌入）语义检索其实早就坏了。

**预置**（以跑 gitnexus 的那个用户执行；扩展目录跟 `$HOME` 走，不是跟 `GITNEXUS_HOME` 走）：

```bash
scripts/install_lbug_extensions.sh              # 幂等安装 + LOAD 复检
scripts/install_lbug_extensions.sh --check-only # 只看装没装（缺件 exit 1，可做巡检）
```

扩展落点是 `$HOME/.lbdb/extension/<ABI版>/<platform>/<name>/lib<name>.lbug_extension`。
三个踩过坑的点，脚本里已经按验证过的方式处理，改脚本前先读懂：

- `<ABI版>` **不是 npm 包版本**。同一套安装上 core 包是 0.19.1、扩展 ABI 段却是 0.19.0；
  `lbug.VERSION` 返回前者，拿来当目录名会装出一份“文件在、LOAD 依旧 not installed”的废物。
  正解是在临时 HOME 里跑一次 `INSTALL fts`，让原生库自己建出它期望的那个目录。
- 拿错版本的二进制不会告诉你版本不对，而是 `LOAD` 时报 `undefined symbol: lbug::catalog::Catalog::createIndex(...)`
  （签名差一个 bool 就是 ABI 不匹配）。机器上“哪里已经有一份 libfts”不等于那份能用。
- gitnexus 的安装策略由 `GITNEXUS_LBUG_EXTENSION_INSTALL` 控制：读路径默认 `load-only`（离线优先），
  **analyze 写路径默认 `auto`（LOAD 失败才联网 INSTALL）**。所以文件预置到位就够了，**不需要 patch 它的 loader**。

**给存量索引补能力**（装了扩展≠已有索引自动获得索引，需逐仓跑一次）：

| 目的 | 命令 | 代价 |
|------|------|------|
| 只补 FTS | `gitnexus analyze <repo> --index-only --repair-fts` | 秒级，不清库，不需嵌入端点 |
| 补 VECTOR 索引 | `gitnexus analyze <repo> --index-only --force` | 清库重建图，分钟到小时级 |

> ⚠️ **任何 analyze 都必须先导出 `GITNEXUS_EMBEDDING_URL` / `GITNEXUS_EMBEDDING_MODEL` / `GITNEXUS_EMBEDDING_API_KEY`**
> （该仓绑定的平台模型，从 DB `kb_repo_configs.embedding_model_id` → `models.api/key/model_name` 取）。
> 缺了它会回落到本地 ONNX（384d），与索引已有的 1024d 不匹配 → 判为“换模型”试图重建 → 联网下模型失败 →
> 退出码 1，**并留下 `incrementalInProgress` 脏标志**（此后 `--repair-fts` 会拒绝执行）。只设 `GITNEXUS_EMBEDDING_DIMS` 不够。
> 端点从 DB 取时走 `shlex.quote` + 600 权限临时文件，不要把密钥拼进 `eval` 或命令行。

`--force` 不等于重跑嵌入：既有嵌入行会按内容哈希搬回（`restoredEmbeddingCount > 0` 且本次跳过生成时，
直接在这批行上建 HNSW），实测小仓 11 秒完成且行数零变动。另外 `meta.json` 里的 `incrementalInProgress`
为真时 `--repair-fts` 会直接拒做，先让一次带端点的 analyze 跑干净。

手工在 155 这类机器上操练时，要同时对齐平台契约，否则会和 30 分钟一次的定时流水线互踩：
抢 `data/kb/locks/<repo>.lock`（JSON {pid,owner,heartbeat}，超 2h 才算僵尸）并刷心跳、
`GITNEXUS_HOME=<kb_data_dir>/gitnexus-home`、`GITNEXUS_LBUG_MAX_DB_SIZE=256GiB`。
analyze 写的是**构建槽**，常驻网关读的是**服务快照**（`GITNEXUS_HOME=<kb_data_dir>/gitnexus-home-serve`、
cwd 在 `data/kb/serve/<name>`），因此有快照时手工 analyze **不需要先停网关**；没有快照时仍要先停
（`start_new_session=True` 起的，按进程组 kill），跑完按原参数拉起。手工起的网关若与平台当前的
服务配对（目录 + HOME）不一致，`pidfile`（`data/kb/mcp-runtime/kb-mcp-<id>.json`）会被判为脏文件、
由下一次 `start_mcp` 回收端口重拉 —— 这不是 bug，是换槽的搬迁路径。

## API 概览

> **鉴权口径：只有 `GET /api/health`、`POST /api/auth/login`、`POST /api/auth/logout` 允许匿名，
> `GET /api/auth/status` 带 token 就认人、不带就答 `loggedIn:false`；其余 `/api/*` 一律要带
> `Authorization: Bearer <JWT>`。** 此前 `GET /api/<table>`、`/api/*/options` 与 `GET /api/probes/status`
> 是匿名的，而这三处恰好集中吐出裸金属/FastGPT 环境的 SSH 口令与模型 API key（`probes/status`
> 一次调用就给全量清单）。现在鉴权挂在 router 级依赖而不是逐个 endpoint，并由
> `backend/tests/test_auth_surface.py` 遍历路由树守住 —— 新增端点忘挂鉴权即测试红。
> 界面侧配套：`api/client.ts` 的请求拦截器统一带 token，因此登录成功会补拉一次列表与 options
> （`LoginModal.vue`），未登录进页面会主动弹登录框而不是给一片空表。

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

| Mock 服务 | `POST /api/mock-{llm,tools,files,sites,ldaps,dingtalks,syncs}/{id}/start\|stop` | 启停托管实例（就绪门为 `/health`，配置 CRUD 走 `/api/mock_<表名>`） |
| Mock 服务 | `GET /api/mock-{llm,tools,files,sites,ldaps,dingtalks,syncs}/status/all` | 全部实例的真实运行状态 |
| Mock LDAP | `GET /api/mock-ldaps/{id}/{log,data,checklist}` | 协议留痕 / 目录快照 / 人工接入清单（`mode`、`env_id`、`sso_image` 为查询参数） |
| Mock 钉钉 | `GET /api/mock-dingtalks/{id}/{data,users,log,guide}` | 本次 mock 数据 / 人员分页 / 调用留痕 / 接入说明（Base URL、域名替换、curl） |
| Mock 企微 / 飞书 | `GET /api/mock-syncs/{id}/{data,users,log,guide}` | 本次 mock 数据（含 `expected` 预期同步结果）/ 人员分页 / 调用留痕 / 接入说明（按 `provider` 区分接口清单与能力边界） |

数据表：`bare_metals` / `models` / `hci` / `fastgpt_envs` / `databases` / `mock_models` / `mock_tools` / `mock_files` / `mock_sites` / `mock_ldaps` / `mock_dingtalks` / `mock_syncs` / `users` / `fastgpt_auto_update_configs`

## 权限说明

| 角色 | 权限 |
|------|------|
| 未登录 | 只能访问健康检查与登录/登出；列表、详情、探测、一键对接一律 401 |
| root | 全部权限，可编辑 creator/maintainer 字段 |
| admin | 可编辑所有记录 |
| user | 仅编辑自己创建或维护的记录 |

系统预置 20 个用户，密码为工号。

## 版本记录

| 版本 | 日期 | 说明 |
|------|------|------|
| [0.3.7.1](changelogs/202612/20261202-环境口令每分钟自动校验与右侧平铺.md) | 2026-12-02 | FastGPT 环境**管理员口令每 1 分钟自动校验**（新 job `probe_fastgpt_passwords`）：登记口令优先、被拒再试 `Admin@123` / `123456`，试出不同就**自动回写 `login_info`**（`user:pwd` 格式只换口令、不丢用户名），结论落新列 `login_check_detail`（正常 / 已自动更正为 X / 均登录失败 / 管理端不可达）并在表里新增「口令校验」列；离线环境先 TCP 预检、连失败 3 轮退避 10 分钟，不再靠 30 分钟的探测窗口等下一次探测。`_fg_login` 拆出单口令版 `_fg_login_attempt`，避免兼容链把过期登记口令误判成「正常」并原样回写。右侧内容区改**平铺**：去外层卡片与 padding、表格框出血到左右边缘、表格填满视口并补空白行；解析测试页去掉写死的 560px、操作列钉右，11 列在 1600px 一屏无横向溢出。`pytest tests/test_probes.py` 25 passed、全量 787 passed；155 现场改坏口令后 60s 内自动更正 |
| [0.3.7.0](changelogs/202612/20261201-部署流水线阶段化断点重试.md) | 2026-12-01 | 部署流水线**阶段化断点重试**（周期部署 + 手动 Bello 部署）：整条流水线拆成 15/10 个独立阶段（`tools/deploy_stages.py` 阶段机），每阶段完成把产物（file_id/vm_id/vma_url/口令...）写进断点（`vma_trial_runs.checkpoint` / `task_runs.checkpoint`），失败/中断后**从失败阶段重试**——点启动阶段的重试就是断电重启 VM 再等 SSH，不重导 VMA、不重建 VM；成功记录也可挑任一阶段重跑。入口：执行历史抽屉 / 操作审计的阶段面板「重试此阶段 / 从此重试」+ `POST /vma-trial/runs/{id}/retry`、`POST /tasks/{uid}/retry`。各阶段重入安全（导入查 vm 存在即跳过、加盘前查盘防叠 450G、init 认成功标记跳过、授权先探激活）；续跑模式强制跳过清理/释放（防止删掉续跑的 VM）、锁定原 VMA 包与原目标 IP。顺带修「按 IP 释放」抹掉清理记录导致删机后立即判 IP 占用的偶发假失败。护栏：被更新执行取代的旧记录拒续跑（409，防静默打到后来那台机器）。**真机端到端重试未做**；旧执行记录无断点不能续跑（明确提示重新执行） |
| [0.3.6.0](changelogs/202611/20261117-代码图谱统一网关.md) | 2026-11-17 | 代码图谱新增**统一网关 `gitnexus-all`**：各仓仍各自托管 gitnexus 网关，但对外只暴露**一条** MCP。新工具 `list_graphs` 给出每个图谱的名字 / 分支 / **图谱实际服务的 commit**（有快照取快照版本）/ 是否落后于 HEAD / 网关是否在跑 / **人工维护的用途说明**（新列 `kb_repo_configs.scene`，网关弹窗里可直接编辑，失焦即存），模型据此选定后带 `repo` 调用，由网关路由到该仓的网关。工具清单从运行中的上游**镜像**（gitnexus 升级自动跟上），同名 `list_repos` 以合并版为准不重名；`repo` 缺失/不存在/目标没跑一律 `isError` + 候选清单，**绝不静默回落**（只有一个在跑的图谱也不猜）。清单是 `catalog.json` 数据（node 按 mtime 热读），改场景、启停仓网关、发布新索引都**不需要重启**；各仓 Bearer 只留在盘上给转发用，客户端只知道统一网关这一份服务级令牌。托管照抄缺陷单 MCP（单行状态 + pidfile + `/health` + 开机收养） |
| [0.3.5.0](changelogs/202611/20261117-Mock企微飞书同步.md) | 2026-11-17 | SSO 测试工具新增 **mock 企业微信同步** / **mock 飞书同步** 两个 Tab（第 7、8 类 Mock 服务），支撑启停 / 编辑 / 数据 / 一键对接 / 删除 / 新增 / 刷新。**一套代码两家厂商**：单表 `mock_syncs` 按 `provider` 区分、单脚本 `mock_sync_server.py --provider`、单组件 `MockSyncModal.vue` 按 `provider` 参数化、调度与留痕共用 kind `sync`。企微复刻双凭证作用域（应用 secret → 仅可见部门 / 同步 secret → 全量成员，对调报 40014 / 60011）与 8 个原生接口（含登录 code→userid→ticket→详情/姓名、两个授权页）；飞书实现 6 个原生接口，因 sso-service 的通讯录地址**写死在 `open.feishu.cn`**，接入说明只承诺接管登录链路、通讯录仅作契约对拍。`/data` 额外给出 `expected`（隐藏部门 / 会被丢弃的人员），「数据」页把不可见部门划掉，避免「mock 上同步成功、真环境少人」无从对照。修 `get_host_ip` 对 `127.x` 误给内网 IP 导致 advertise 地址连不上（`_public_ip`），并用于一键对接生成的 steps；**一键对接同时补齐 pro 侧开关**（`EXTERNAL_USER_SYSTEM_BASE_URL` / `_AUTH_TOKEN`）——只配 sso 的 Secret 时 FastGPT 根本不会去拉成员，用户管理里永远是空的（111 实测踩到），现在会在 sso rollout 后 `kubectl set env deployment/fastgpt-pro`、等 rollout 并复读核对，已是目标值则跳过；顺带修「停止后立刻删配置」的 `WinError 32`（venv 跳板进程的子进程还短暂持有日志句柄，改为重试后放弃，所有 mock 族共用） |
| [0.3.4.1](changelogs/202611/20261111-部署初始化成功判定改为日志标志.md) | 2026-11-11 | FastGPT 部署**初始化成功判定**重做：定位到 0.3.3.2 的假成功真正根因——`_init_script_running()` 因 POSIX 左结合输出 `"1\n1"` 且 pgrep 匹配到执行命令的 shell 自身，**恒返回「已退出」**，轮询 40 秒后即进入成功分支；且错误日志查的 `init_k8s_cluster.sh.log` 在实机不存在。改为只认 `init_k8s_cluster_nohup.log` 里的 `disable ssh success`（实机日志末尾实测），`deploy_charts.result` 与 k8s Ready 不再参与判定；运行判定改 `[.]` 转义 + `if/else` 单行输出；进度改为展示日志末行；失败宽限 60s 后重试一次 |
| [0.3.4.0](changelogs/202610/20261029-代码Review任务化与Agent检视.md) | 2026-10-29 | 代码 review 执行引擎**换脑**：删掉两条硬编码机械判据，改为以图谱快照为 cwd 拉起 `claude -p`（headless）审阅本次合入内容，findings 落同一张问题表（报告取 agent 写出的**文件**而非 stdout；模型名同时注入 5 个路由变量）。任务模型对齐代码图谱：`scan_configs` 由单行变**多行 = 多任务（一任务一仓）**，单例端点换成与 `/kb/*` 同构的 19 个任务族端点（批量建 / 按仓选图 / agent 鉴权配置与登录态预检 / JSONL 日志增量读）；并发上限 2 + 按仓互斥；未配置鉴权时任务**以明确原因失败**（错误原文透传到界面与日志，不交空报告）；`CodeReviewModal.vue` 按 `KnowledgeBaseModal.vue` 范式重写 |
| [0.3.3.2](changelogs/202610/20261030-部署全编辑关机态化与初始化假成功修复.md) | 2026-10-30 | FastGPT 部署三项修复：① **初始化假成功**——就绪判据从「k8s Ready」改为「init 脚本退出 + `deploy_charts.result=success` + k8s Ready」（155 部署 10.109.96.123 实测 init `exit 1` 却报成功，判据太弱且失败重试分支被堵死），失败自动重试一次后仍失败则如实上报；② **不热编辑**——全部 `/edit` 关机态一次完成（NIC 带 `connect=on`，省掉开机后补发），IP 下发移到开机前（实测关机态配置开机即生效），开机后零写操作；③ `wait_task` 对字符串 `process:"-"1"` 误判导致失败任务空转到超时，改为 int 归一化。另删 MongoDB 预拉步骤（流程 8 步）；附 cert-manager `startupapicheck` 钩子竞态分析（chart 侧偶现，供打包侧根治） |
| [0.3.3.1](changelogs/202610/20261030-FastGPT部署移入用户分组次次失败.md) | 2026-10-30 | 修 FastGPT 部署虚拟机**次次移不进用户分组**：HCI 的 `/edit`（编辑虚拟机）是整配置替换、载荷缺 `dir` 即清空分组，而移入分组之后还有加盘 / `set_vm_ip` 两发 `/edit`，每发都把分组抹掉（移入动作本身一直是成功的）。修复分两层：`_apply_preserved_fields` 让全部 5 处 `/edit` 携带 `dir`；部署步骤 5/6 合并为一发 `/edit`（配置+加盘+移组一次提交，`/edit` 改 dir 即完成移组，不再走异步移动任务）。HCI 实测证据与端到端验证见 changelog |
| [0.3.3.0](changelogs/202610/20261027-代码图谱MCP服务快照读写分离.md) | 2026-10-27 | 代码图谱 MCP 改读**服务快照**（读写分离蓝绿）：analyze 只写构建槽，网关只读发布出的快照槽，**重建索引期间查询不中断**，也不再出现索引失败导致网关永久下线。快照内含 `repoPath`/嵌套 gitlink 已改写到自己身上，serve HOME 独立注册表 + `groups/` 整份复制保跨库链路；网关搬迁靠 pidfile 的「目录+HOME」配对，新增 `restart_mcp` 只换槽不清常驻期望。磁盘闸门按 `2×快照体积` 提前拦截；发布失败只记 WARN 并服务上一版；`KB_SERVE_*` 四个开关；表格与接入弹窗明示「读快照=不中断 / 读构建槽=会暂停」 |
| [0.3.2.2](changelogs/202610/20261026-缺陷单MCP平台托管与代码定位闸门.md) | 2026-10-26 | 缺陷单 MCP 由平台托管（全局单实例 4920、pidfile+实况探测收养、令牌热读）；接入页可与代码索引共挂为一份 `mcpServers`；`td_draft_defect` 未带 `localize` 表态即阻塞、选 `done` 必须交 `rca_basis`（定位闸门在 MCP 服务端）；**create-td MCP 源码从仓库外迁入 `mcp/create-td/`**，`DEFECT_MCP_DIR` 改按仓库根解析，不再依赖仓外目录 |
| [0.3.2.1](changelogs/202610/20261026-FastGPT集成适配与代码图谱修复.md) | 2026-10-26 | FastGPT 集成三处修复：① 模型能力探测结果同时写 `functionCall`/`toolChoice`（新版 agentLoop 只认后者，此前探到了却配不进去）；② 代码图谱跨库组新增 `PUT /kb/group/settings`，组级共享设置（同步周期等）不再「改不了」；③ P2T 系统配置接口改为前缀探测（BFF 的 `/api/admin/system/*` 优先，纯 FastGPT 回退 `/api/proApi/admin/system/*`），修掉报「URL 不存在」。顺带对齐了 3 处「实现已改、测试未跟」的既有失败 |
| [0.3.1.10](changelogs/202610/20261010-Mock钉钉Server真实对拍校准.md) | 2026-10-10 | Mock 钉钉 Server 按**真实钉钉**逐接口对拍校准：补上同步必调的 `getbyunionid`；`user/list` 的 `cursor` 改必填（原来当可选，会放过不传 cursor 的实现）；`user/list` 与 `user/get`、`listsub` 与 `department/get` 各自拆成**不同形状**（原共用一个序列化函数）；`dept_order` 是标量不是数组；`mobile`/`email`/`job_number` 等改为**条件下发**（真钉钉字段权限未开通时不下发，防「mock 上通过、真环境拿到 undefined」）；权限字段改数组；删掉 3 个真钉钉并不存在的 v1.0 路径（原样报 `InvalidAction.NotFound`）；补 `request_id` 与 `x-acs-request-id` |
| [0.3.1.9](changelogs/202610/20261010-Mock钉钉Server.md) | 2026-10-10 | Mock 钉钉 Server：第 6 类 Mock 服务，按 seed 生成「指定人数 + 随机分配部门」的组织供钉钉**通讯录同步**验证；兼容新版 v1.0 与旧版 topapi 两套接口（部门列表 v2 / 部门成员 / 用户详情 / 员工数 / access_token）；界面用按钮设人数与部门数，可查看本次 mock 的部门树与人员、可复制 Base URL 与接入说明、调用留痕；附分页上限 / 延迟 / 故障率 / token 校验，用于验证翻页、超时与重试 |
| [0.3.1.8](changelogs/202609/20260930-MockLDAPServer.md) | 2026-09-30 | Mock LDAP Server：第 5 类 Mock 服务，按 seed 生成可控目录数据（多层部门树 + 边界用例），支持 SSO 四种成员关系模式验证；界面给全部 `LDAP_*` 参数、values YAML 与 7 步人工清单（含验证/回滚），**平台只出文本不碰目标环境**；同端口双协议 + 协议留痕（bind DN / search base/filter/分页）。并修 Windows 上 Mock 实例「停止」失效的既有缺陷 |
| [0.3.1.7](changelogs/202609/20260922-FastGPT自动更新依赖工程改名.md) | 2026-09-22 | 修复：定时自动更新依赖工程改名 `fastgpt-chart` → `agent-builder-chart` |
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
