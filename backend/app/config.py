from pydantic_settings import BaseSettings
from pydantic import field_validator
from pathlib import Path

# Anchor CWD-free: launching with `cd backend` vs from the project root used to create
# two independent ./data roots (two env.db, two index caches) so the UI showed different
# tasks depending on how the server happened to be started. Same convention as
# mock_manager._REPO_ROOT; absolute or env-var overrides still win.
_REPO_ROOT = Path(__file__).resolve().parents[2]


def _anchored(value: str) -> str:
    path = Path(value).expanduser()
    return str(path if path.is_absolute() else _REPO_ROOT / path)


class Settings(BaseSettings):
    database_path: str = "./data/env.db"
    jwt_secret: str = "ai-builder-env-secret-key-2024"
    # 默认登录有效期（分钟）：7 天，避免频繁要求重新登录
    jwt_expire_minutes: int = 10080
    # 勾选「记住我」时的有效期（分钟）：30 天
    jwt_remember_expire_minutes: int = 43200
    default_ssh_port: int = 22
    default_ssh_user: str = "root"
    default_ssh_pass: str = "adminsangfornetwork"
    backend_port: int = 21555
    # 本地开发时直接扫描已 checkout 的 agent-builder；部署环境可用环境变量覆盖。
    # 指向 git 仓库时扫描前会自动 fetch 并以临时 worktree 取远端最新代码；非 git 目录则按现状扫描。
    i18n_scan_source: str = "D:/project/agent-builder"

    # ---- 代码知识库（GitNexus 图谱索引自动更新）----
    kb_data_dir: str = "./data/kb"                  # 检出/槽位/日志/锁的根目录
    kb_gitnexus_cmd: str = "gitnexus"               # 全局 CLI；缺失时回落仓内 .gitnexus/run.cjs
    kb_gitnexus_home: str = ""                      # KB 专属 GITNEXUS_HOME（空=kb_data_dir/gitnexus-home，与开发者本地 ~/.gitnexus 隔离）
    kb_gitlab_url: str = "https://git.sangfor.com"  # 产物仓基地址
    kb_gitlab_project_id: str = ""                  # Generic Packages 目标 project id（空=跳过推送）
    kb_gitlab_token: str = ""                       # Project Access Token（write_package）
    kb_analyze_timeout_incremental: int = 2400      # 增量索引子进程超时（秒）
    kb_analyze_timeout_full: int = 14400            # 全量索引子进程超时（秒）
    # ---- 同机重活的内存护栏（review agent / 图谱索引；见 tools/memory_guard.py）----
    # 155 现网机 16GB：两个重活叠加时曾把整机打进 swap 抖动，端口还通但什么都不回。
    kb_analyze_heap_mb: int = 5120                  # 单次 analyze 的 node 堆上限（MB）；0=不干预
    kb_analyze_concurrency: int = 1                 # 跨仓库 analyze 并发上限（同仓另有文件锁互斥）
    review_agent_heap_mb: int = 2560                # csc/claude 子进程堆上限（MB）；0=不干预
    heavy_job_min_available_mb: int = 1536          # 重活起跑前的最低可用内存（MB）；0=不检查
    heavy_job_wait_seconds: int = 300               # 起跑前等待内存回落的时长（秒）
    # ---- systemd cgroup 隔离（见 tools/sysd.py）----
    # 155 实测（2026-11-24）：analyze 与 mock 都在 ai-builder-env.service 同一个 cgroup 里，
    # 索引把 unit 顶到 MemoryMax 后 systemd-oomd 按 slice 压力把整个 unit（31~38 个进程）杀掉。
    # 隔离后：analyze 超限只杀自己；mock 各自独立 unit，平台重启/OOM 不再连带。
    # 机器上没有 systemd --user 时自动回落原 Popen 路径，本地 Windows 开发不受影响。
    kb_analyze_isolate: bool = True                 # analyze 放进独立 transient scope
    kb_analyze_scope_memory_max_mb: int = 8192      # scope 的 cgroup 硬上限（实测 16 万节点建嵌入时 RSS 到 7G，
                                                    # 6656 会顶到 cgroup 极限；主机 15G，留 ~6G 给 API/其余进程）
    kb_analyze_scope_swap_max_mb: int = 0           # scope 可用 swap（0=不许换出，避免整机 swap 抖动）
    mock_isolate_units: bool = True                 # mock 常驻进程各自一个 transient service
    mock_unit_memory_max_mb: int = 0                # 单个 mock unit 的 cgroup 上限；0=不限制
    # ---- 语义嵌入（gitnexus analyze --embeddings）----
    kb_embeddings_enabled: bool = True              # 全局默认：索引时重建语义嵌入
    kb_embedding_node_limit: int = 0                # 节点上限，0=解除 50000 安全上限（全量建嵌入）
    kb_embedding_device: str = "auto"               # auto|cpu|dml|cuda|wasm（本地 ONNX 设备）
    # 外部 OpenAI 兼容嵌入端点（留空=本地 ONNX）；生产环境建议指向内部 embedding 服务加速
    # 注意：下列选项只在 gitnexus 支持（analyze --help 探测到）时才下发，旧构建会因未知选项中止
    kb_embedding_base_url: str = ""                 # → gitnexus --embedding-base-url
    kb_embedding_model: str = ""                    # → --embedding-model
    kb_embedding_api_key: str = ""                  # → --embedding-auth-token
    kb_embedding_dims: int = 0                      # → env GITNEXUS_EMBEDDING_DIMS（0=不钉）

    # ---- 跨仓库索引（GitNexus group：全局注册表 + Contract Registry 跨库链接）----
    kb_group_name: str = "kb-all"                   # 平台唯一跨库组名（所有 cross_repo=1 的仓共用）
    kb_group_auto_sync: bool = True                 # analyze 成功后是否自动 group sync（关=仅界面手动触发）

    # ---- MCP 接入网关（每仓常驻 gitnexus mcp --http，回吐 URL+Bearer）----
    kb_mcp_enabled: bool = True                     # 全局总开关：false 时不拉起/不收养任何网关
    kb_mcp_host: str = "0.0.0.0"                    # 网关绑定地址（0.0.0.0 供跨机接入）
    kb_mcp_port_start: int = 4800                   # 专用端口段起点（避开 mock 端口区间）
    kb_mcp_public_base: str = ""                    # 回吐给客户端的主机名/IP；空→运行时自动探测本机对外网卡 IP

    # ---- 代码图谱统一网关（mcp/kb-gateway，全局单实例，把全部 gitnexus 图谱并成一个 MCP 入口）----
    # 每个开了 MCP 的仓各有一个 gitnexus 网关，但各网关的工具名/描述完全相同，客户端只能靠
    # mcpServers 的 key 区分。统一网关先 list_graphs 列清单（含人工维护的用途说明），再按
    # repo 参数路由，客户端只需配这一条。
    kb_gateway_enabled: bool = True
    kb_gateway_dir: str = "mcp/kb-gateway"          # MCP 源码目录（相对仓库根，含 src/server.js）
    kb_gateway_node: str = "node"                   # node 可执行文件
    kb_gateway_host: str = "0.0.0.0"                # 绑定地址（供跨机接入）
    kb_gateway_port: int = 4900                     # 固定端口（避开 mock 4700 / kb-mcp 4800 / create-td 4920）
    kb_gateway_public_base: str = ""                # 回吐主机名/IP；空→自动探测本机网卡

    # ---- MCP 服务快照槽（读写分离：analyze 写构建槽，网关只读快照槽）----
    # gitnexus 的只读打开链路会主动动写者文件（≤4KiB orphan WAL 改名隔离 / missing-shadow
    # 重开 / shadow replay 走可写打开），而 analyze.lock 只互斥写-写，所以“构建时把网关
    # 开着”不能靠同一本 lbug 实现。false=退回旧行为：网关直读构建槽，analyze 前暂停、成功后恢复。
    kb_serve_enabled: bool = True
    kb_serve_dir: str = ""              # 空=kb_data_dir/serve（快照槽根，每仓一个子目录）
    kb_serve_gitnexus_home: str = ""    # 空=kb_data_dir/gitnexus-home-serve（快照侧独立注册表 + groups）
    kb_serve_keep_prev: bool = True     # 保留上一份快照（<name>.prev）供回滚，下次发布时替掉

    # ---- 缺陷单 MCP（仓内 mcp/create-td，全局单实例，回吐 URL + 服务级令牌）----
    # 与 kb_mcp 的区别：不需每仓一个，整个平台共用一个服务；调用方自带 IPD token 作为身份，
    # 服务级令牌只拦“谁能连这个端口”，不承担身份。故无需按用户签发。
    defect_mcp_enabled: bool = True                  # 总开关：false 时不拉起/不收养
    defect_mcp_dir: str = "mcp/create-td"            # MCP 源码目录（相对仓库根，含 src/server.js）
    defect_mcp_node: str = "node"                    # node 可执行文件
    defect_mcp_host: str = "0.0.0.0"                 # 绑定地址（供跨机接入）
    defect_mcp_port: int = 4920                      # 固定端口（避开 mock 4700 段与 kb-mcp 4800 段）
    defect_mcp_public_base: str = ""                 # 回吐主机名/IP；空→自动探测本机网卡

    # ---- 代码 review：agent CLI 检视（照 fastgpt-agent-pipeline 的 claude -p 接法）----
    # agent 固定跟随本机登录态，不再需要 base_url/token；跨平台差异只体现在 CLI 位置，
    # 由 review_agent_settings.executable 落库（界面可一键探测/手填）。
    review_claude_cmd: str = "claude"
    review_csc_cmd: str = "csc"                       # CoStrict csc（Claude Code 同构 headless CLI）
    review_permission_flag: str = "--dangerously-skip-permissions"   # headless 下无人批弹窗，必须跳过权限
    review_agent_timeout_seconds: int = 1800          # 单个 agent 子进程超时（与参考实现同值 30min）
    review_agent_concurrency: int = 1                 # 全局同时在跑的 agent 子进程上限（防同机资源争抢）
                                                      # 2 只在内存宽裕的机器上开：16GB 机器与索引叠加会打爆内存
    review_log_dir: str = ""                          # 空=kb_data_dir/review-logs
    license_dir: str = ""                             # 部署后授权 .lic 落盘目录，空=database_path 同级 licenses

    model_config = {"env_file": str(_REPO_ROOT / ".env"), "env_file_encoding": "utf-8"}

    # defect_mcp_dir / kb_gateway_dir 同样锚定仓库根：相对默认值在 `cd backend` 启动时不应解析到 backend/mcp
    # （license_dir 这类「空=按 database_path 派生」的不进 validator：_anchored("") 会锚成仓库根）
    @field_validator("database_path", "kb_data_dir", "defect_mcp_dir", "kb_gateway_dir")
    @classmethod
    def _anchor_data_paths(cls, value: str) -> str:
        return _anchored(value)


settings = Settings()
