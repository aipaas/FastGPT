from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from ..database import get_db
from ..auth import get_current_user, get_optional_user
from .. import mock_manager as mm
from .. import models as m, schemas as s
from ..task_runner import audit_action

# 鉴权按表分流：资源管理这 5 张表免登录（产品决定，2026-11-06），其余表整表要登录。
# 资源表里带 ssh_password / key / login_info，匿名可读等于凭证可被直接爬走——这是明确
# 接受的取舍，别把它扩散到其它表：mock_* 与定时任务配置一旦裸奔，Mock 实例的端口、
# 凭据与调度行为都会对外暴露。新增表默认走 _login_required，即"不写就要求登录"。
RESOURCE_TABLES = {"bare_metals", "models", "hci", "fastgpt_envs", "databases"}


def _login_required(table_name: str) -> list:
    """资源表放行匿名；其它表保持 router 级等效的强制登录。"""
    return [] if table_name in RESOURCE_TABLES else [Depends(get_current_user)]


router = APIRouter()

# Table config: maps table name to ORM model, schema classes, fields, and auto-fill info
TABLE_CONFIG = {
    "bare_metals": {
        "model": m.BareMetal,
        "create_schema": s.BareMetalCreate,
        "response_schema": s.BareMetalResponse,
        "fields": ["ip_address", "ssh_username", "ssh_port", "ssh_password", "gpu_type", "aicp_version", "ske", "scp", "creator", "remark"],
        "owner_field": "creator",
    },
    "models": {
        "model": m.Model,
        "create_schema": s.ModelCreate,
        "response_schema": s.ModelResponse,
        "fields": ["model_type", "model_name", "api", "key", "bare_metal_id", "creator", "remark"],
        "owner_field": "creator",
    },
    "hci": {
        "model": m.HCI,
        "create_schema": s.HCICreate,
        "response_schema": s.HCIResponse,
        "fields": ["link", "architecture", "hci_username", "hci_key", "backend_port", "backend_username", "backend_password", "gateway", "netmask", "maintainer", "restriction", "remark"],
        "owner_field": "maintainer",
    },
    "fastgpt_envs": {
        "model": m.FastGPTEnv,
        "create_schema": s.FastGPTEnvCreate,
        "response_schema": s.FastGPTEnvResponse,
        "fields": ["env_ip", "login_info", "ssh_password", "ssh_port", "ssh_username", "login_username", "env_version", "sys_architecture", "maintainer", "hci_id", "remark"],
        "owner_field": "maintainer",
    },
    "databases": {
        "model": m.Database,
        "create_schema": s.DatabaseCreate,
        "response_schema": s.DatabaseResponse,
        "fields": ["db_type", "db_version", "link", "login_info", "maintainer", "remark"],
        "owner_field": "maintainer",
    },
    "fastgpt_auto_update_configs": {
        "model": m.FastGPTAutoUpdateConfig,
        "create_schema": s.FastGPTAutoUpdateConfigCreate,
        "response_schema": s.FastGPTAutoUpdateConfigResponse,
        "fields": ["env_ip", "enabled", "cron_hour", "cron_minute", "branch", "last_run_time", "last_run_status", "creator", "created_at", "remark"],
        "owner_field": "creator",
    },
    "mock_models": {
        "model": m.MockModel,
        "create_schema": s.MockModelCreate,
        "response_schema": s.MockModelResponse,
        "fields": ["name", "host", "port", "description",
                   "reasoning_mode", "reasoning_text", "keep_running", "creator"],
        "owner_field": "creator",
    },
    "mock_tools": {
        "model": m.MockTool,
        "create_schema": s.MockToolCreate,
        "response_schema": s.MockToolResponse,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "enable_mcp", "enable_http", "enable_https", "mcp_auth",
                   "extra_args", "creator"],
        "owner_field": "creator",
    },
    "mock_files": {
        "model": m.MockFile,
        "create_schema": s.MockFileCreate,
        "response_schema": s.MockFileResponse,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "auth_token", "base_path", "preview_url_base", "creator"],
        "owner_field": "creator",
    },
    "mock_sites": {
        "model": m.MockSite,
        "create_schema": s.MockSiteCreate,
        "response_schema": s.MockSiteResponse,
        "fields": ["name", "host", "port", "description", "keep_running", "creator"],
        "owner_field": "creator",
    },
    "mock_ldaps": {
        "model": m.MockLdap,
        "create_schema": s.MockLdapCreate,
        "response_schema": s.MockLdapResponse,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "base_dn", "bind_dn", "bind_password",
                   "user_count", "org_count", "org_depth", "seed", "edge_cases",
                   "multi_dept_ratio", "inactive_ratio", "latency_ms", "error_rate",
                   "enable_tls", "sync_enabled", "sync_interval_minutes",
                   "sync_env_id", "sync_mode", "creator"],
        "owner_field": "creator",
    },
    "mock_dingtalks": {
        "model": m.MockDingtalk,
        "create_schema": s.MockDingtalkCreate,
        "response_schema": s.MockDingtalkResponse,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "root_name", "user_count", "dept_count", "dept_depth",
                   "multi_dept_ratio", "inactive_ratio", "seed", "edge_cases",
                   "app_key", "app_secret", "require_token",
                   "page_size", "max_page_size", "latency_ms", "error_rate",
                   "sync_enabled", "sync_interval_minutes", "sync_env_id", "creator"],
        "owner_field": "creator",
    },
    "mock_syncs": {
        "model": m.MockSync,
        "create_schema": s.MockSyncCreate,
        "response_schema": s.MockSyncResponse,
        "fields": ["name", "provider", "host", "port", "description", "keep_running",
                   "root_name", "user_count", "dept_count", "dept_depth",
                   "multi_dept_ratio", "inactive_ratio", "seed", "edge_cases",
                   "corp_id", "agent_id", "app_id", "app_secret", "sync_secret",
                   "require_token", "visible_ratio",
                   "page_size", "max_page_size", "latency_ms", "error_rate",
                   "sync_enabled", "sync_interval_minutes", "sync_env_id", "creator"],
        "owner_field": "creator",
    },
    "mock_oauth2s": {
        "model": m.MockOAuth2,
        "create_schema": s.MockOAuth2Create,
        "response_schema": s.MockOAuth2Response,
        "fields": ["name", "host", "port", "description", "keep_running",
                   "client_id", "client_secret", "scope", "token_ttl", "code_ttl",
                   "require_secret", "default_user", "users_json", "creator"],
        "owner_field": "creator",
    },
}

# 参与 (host, port) 唯一防重的 Mock 表（各 mock 分表各自唯一，不跨表）
# 值是对应的 mock_manager kind：删除配置时要按它停掉托管的实例进程。
_MOCK_HOSTPORT_TABLES = {
    "mock_models": "llm", "mock_tools": "tools", "mock_files": "files", "mock_sites": "site",
    "mock_ldaps": "ldap", "mock_dingtalks": "dingtalk", "mock_syncs": "sync",
    "mock_oauth2s": "oauth2",
}

# 操作审计用的中文名与「这一行是谁」的标识字段（只用于标题/目标，不落库）。
_AUDIT_LABELS = {
    "bare_metals": ("裸金属", "ip_address"),
    "models": ("模型", "model_name"),
    "hci": ("HCI", "link"),
    "fastgpt_envs": ("FastGPT 环境", "env_ip"),
    "databases": ("数据库", "link"),
    "fastgpt_auto_update_configs": ("定时更新配置", "env_ip"),
    "mock_models": ("Mock LLM", "name"),
    "mock_tools": ("Mock 工具", "name"),
    "mock_files": ("Mock 文件库", "name"),
    "mock_sites": ("Mock 站点", "name"),
    "mock_ldaps": ("Mock LDAP", "name"),
    "mock_dingtalks": ("Mock 钉钉", "name"),
    "mock_syncs": ("Mock 通讯录", "name"),
    "mock_oauth2s": ("Mock OAuth2", "name"),
}
_ACTION_LABELS = {"create": "新增", "update": "修改", "delete": "删除"}


def _audit_kwargs(table_name: str, action: str, source, user: dict | None) -> dict:
    """拼出 audit_action 的参数：标题带中文表名与行标识，操作人缺省记「匿名」。

    资源表允许匿名访问，user 可能是 None；这类操作仍然入库，否则审计会出现空档。
    """
    label, field = _AUDIT_LABELS.get(table_name, (table_name, ""))
    if isinstance(source, dict):
        value = source.get(field)
        row_id = source.get("id")
    else:
        value = getattr(source, field, None)
        row_id = getattr(source, "id", None)
    value = str(value or "").strip()
    if not value and row_id:
        value = f"#{row_id}"
    # 中文表名直接拼（新增裸金属）；英文名加个空格（删除 Mock LDAP），读起来不粘
    sep = " " if label and label[0].isascii() else ""
    return {
        "kind": f"crud_{action}",
        "title": f"{_ACTION_LABELS[action]}{sep}{label}" + (f" · {value}" if value else ""),
        "target": value,
        "operator": (user or {}).get("name") or "匿名",
    }


def _validate_mock_fields(table_name: str, data: dict, row=None) -> None:
    """Mock 配置字段校验。row=None 为新建；更新时传被改的行，按「最终取值」判定
    （body 里给了就用 body 的，没给则回落到行上的现值）。"""
    def eff(key, default=None):
        if row is not None:
            return data.get(key, getattr(row, key, default))
        return data.get(key, default)

    if table_name == "mock_models":
        # 形态取值先在这儿拦掉：非法值传到实例只会被启动参数静默忽略（回落 none），
        # 表现成「页面选了 A、实例按 none 跑」这种查半天的问题。
        if eff("reasoning_mode", "none") not in mm.REASONING_MODES:
            raise HTTPException(
                status_code=400,
                detail=f"思考形态仅支持 {' / '.join(mm.REASONING_MODES)}",
            )

    if table_name == "mock_tools":
        if not (eff("enable_mcp", True) or eff("enable_http", True)):
            raise HTTPException(
                status_code=400,
                detail="enable_mcp 与 enable_http 至少开启一个（MCP/HTTP 形态不能同时全关）",
            )
        if eff("mcp_auth", "none") not in ("none", "bearer", "basic"):
            raise HTTPException(
                status_code=400,
                detail="mcp_auth 仅支持 none / bearer / basic",
            )
        # extra_args 会原样进 subprocess 的 argv，必须收在白名单里：非法值在这里就拦掉，
        # 否则表现成「页面填了、保存成功、实例仍按默认形态跑」这种查半天的问题。
        try:
            mm.parse_tool_extra_args(str(eff("extra_args", "") or ""))
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)

    if table_name == "mock_files":
        # 空 token 会让服务端只剩「Bearer + 尾随空格」这一个有效凭证（h11 会裁掉空格），
        # 实例等于永远 401 的死配置，而界面上只显示「留空」。
        if not str(eff("auth_token", "") or "").strip():
            raise HTTPException(
                status_code=400,
                detail="Bearer Token 不能为空（对应 FastGPT API 知识库的 authorization）",
            )
        # 空前缀会让 previewURL 退化成 "/xxx.xlsx"，FastGPT 会把它解析到 baseUrl 根上 → 404，
        # 即 previewURL 场景静默失效，而这一项界面上看不到配错了。
        if not str(eff("preview_url_base", "") or "").strip().startswith(("http://", "https://")):
            raise HTTPException(
                status_code=400,
                detail="previewURL 前缀必须以 http:// 或 https:// 开头（留空会让 previewURL 场景静默失效）",
            )

    if table_name == "mock_ldaps":
        base_dn = str(eff("base_dn", "") or "").strip()
        bind_dn = str(eff("bind_dn", "") or "").strip()
        # base_dn 必须像个 DN：服务端会拿它拼 ou=people/ou=groups/ou=company，
        # 值不对时的表现是「起得来、但目录树全是基于一个错根的 DN」，很难往回追。
        if not base_dn or "=" not in base_dn or "," not in base_dn:
            raise HTTPException(
                status_code=400,
                detail="base_dn 必须形如 dc=example,dc=com（至少两段，含 '=' 与 ','）",
            )
        # 绑定 DN 必须落在 base_dn 下：服务端会直接拒绝启动（只比对字符串也能"成功"，
        # 但那是不真实的目录形态）。在这里拦掉，用户看到的是字段错误而不是 12s 后的启动失败。
        if bind_dn and not bind_dn.lower().endswith(base_dn.lower()):
            raise HTTPException(
                status_code=400,
                detail=f"bind_dn 必须以 base_dn（{base_dn}）结尾，例如 cn=sync,{base_dn}",
            )
        # 支持大规模目录数据，分页同步场景最多允许 100000 个用户。
        if not (0 <= int(eff("user_count", 0) or 0) <= 100000):
            raise HTTPException(status_code=400, detail="user_count 需在 0~100000 之间")
        if not (0 <= int(eff("org_count", 0) or 0) <= 200):
            raise HTTPException(status_code=400,
                                detail="org_count 需在 0~200 之间（0=按用户数自动）")
        if not (1 <= int(eff("org_depth", 3) or 3) <= 8):
            raise HTTPException(status_code=400, detail="org_depth 需在 1~8 之间")

    if table_name == "mock_dingtalks":
        # 支持大规模组织数据，分页同步场景最多允许 100000 个用户。
        if not (0 <= int(eff("user_count", 0) or 0) <= 100000):
            raise HTTPException(status_code=400, detail="user_count 需在 0~100000 之间")
        if not (0 <= int(eff("dept_count", 0) or 0) <= 500):
            raise HTTPException(status_code=400, detail="dept_count 需在 0~500 之间")
        if not (1 <= int(eff("dept_depth", 3) or 3) <= 6):
            raise HTTPException(status_code=400, detail="dept_depth 需在 1~6 之间")
        for key, label in (("multi_dept_ratio", "一人多部门比例"),
                           ("inactive_ratio", "离职比例"),
                           ("error_rate", "故障注入比例")):
            value = float(eff(key, 0) or 0)
            if not (0.0 <= value <= 1.0):
                raise HTTPException(status_code=400, detail=f"{label}需在 0~1 之间")
        # 分页：默认页大小超过上限会让「一次拉完」的同步程序悄悄少拉数据
        page_size = int(eff("page_size", 20) or 20)
        max_page_size = int(eff("max_page_size", 100) or 100)
        if not (1 <= page_size <= 200):
            raise HTTPException(status_code=400, detail="page_size 需在 1~200 之间")
        if not (1 <= max_page_size <= 1000):
            raise HTTPException(status_code=400, detail="max_page_size 需在 1~1000 之间")
        if page_size > max_page_size:
            raise HTTPException(status_code=400,
                                detail=f"page_size（{page_size}）不能大于 max_page_size（{max_page_size}）")
        # 开了 token 校验却没给凭证：被测程序拿不到合法 access_token，
        # 所有业务接口一律 401，而界面上只显示「已开启校验」。
        if eff("require_token", False) and not str(eff("app_key", "") or "").strip():
            raise HTTPException(status_code=400,
                                detail="开启 access_token 校验时必须填写 app_key（否则被测程序换取不到 token）")
        if not (0 <= int(eff("latency_ms", 0) or 0) <= 60000):
            raise HTTPException(status_code=400, detail="latency_ms 需在 0~60000 之间")

    if table_name == "mock_syncs":
        provider = str(eff("provider", "wecom") or "wecom")
        if provider not in ("wecom", "feishu"):
            raise HTTPException(status_code=400, detail="provider 仅支持 wecom / feishu")
        if not (0 <= int(eff("user_count", 0) or 0) <= 100000):
            raise HTTPException(status_code=400, detail="user_count 需在 0~100000 之间")
        if not (0 <= int(eff("dept_count", 0) or 0) <= 500):
            raise HTTPException(status_code=400, detail="dept_count 需在 0~500 之间")
        if not (1 <= int(eff("dept_depth", 3) or 3) <= 6):
            raise HTTPException(status_code=400, detail="dept_depth 需在 1~6 之间")
        for key, label in (("multi_dept_ratio", "一人多部门比例"),
                           ("inactive_ratio", "离职比例"),
                           ("error_rate", "故障注入比例"),
                           ("visible_ratio", "应用可见部门比例")):
            value = float(eff(key, 0) or 0)
            if not (0.0 <= value <= 1.0):
                raise HTTPException(status_code=400, detail=f"{label}需在 0~1 之间")
        page_size = int(eff("page_size", 20) or 20)
        max_page_size = int(eff("max_page_size", 100) or 100)
        if not (1 <= page_size <= 200):
            raise HTTPException(status_code=400, detail="page_size 需在 1~200 之间")
        if not (1 <= max_page_size <= 1000):
            raise HTTPException(status_code=400, detail="max_page_size 需在 1~1000 之间")
        if page_size > max_page_size:
            raise HTTPException(status_code=400,
                                detail=f"page_size（{page_size}）不能大于 max_page_size（{max_page_size}）")
        if not (0 <= int(eff("latency_ms", 0) or 0) <= 60000):
            raise HTTPException(status_code=400, detail="latency_ms 需在 0~60000 之间")
        # 凭证必须齐全：它们既要换 token（真实厂商总是校验），又要原样写进一键对接的
        # values。缺任何一个的表现都是"实例起得来、对接也成功，但同步 0 人"。
        missing = []
        if not str(eff("app_secret", "") or "").strip():
            missing.append("app_secret")
        if provider == "wecom":
            if not str(eff("corp_id", "") or "").strip():
                missing.append("corp_id")
            if not str(eff("agent_id", "") or "").strip():
                missing.append("agent_id")
            if not str(eff("sync_secret", "") or "").strip():
                missing.append("sync_secret")
        elif not str(eff("app_id", "") or "").strip():
            missing.append("app_id")
        if missing:
            raise HTTPException(
                status_code=400,
                detail=f"{'企业微信' if provider == 'wecom' else '飞书'}凭证不完整，缺少：{'、'.join(missing)}",
            )

    # mock_sites 没有站点专属字段（页面清单由服务端 /config 回给平台），故无字段校验；
    # 上面的分支都不命中即直接返回。留这条注释是为了让"为什么这里没有它"有个明确答案，
    # 而不是看起来像漏写。
    if table_name == "mock_sites":
        return

# ---- FK options endpoints (registered first to avoid path conflicts) ----

@router.get("/bare_metals/options", dependencies=_login_required("bare_metals"))
def bare_metal_options(db: Session = Depends(get_db)):
    rows = db.query(m.BareMetal.id, m.BareMetal.ip_address).all()
    return [{"id": r.id, "ip_address": r.ip_address} for r in rows]


@router.get("/hci/options", dependencies=_login_required("hci"))
def hci_options(db: Session = Depends(get_db)):
    rows = db.query(m.HCI.id, m.HCI.link).all()
    return [{"id": r.id, "link": r.link} for r in rows]


@router.get("/fastgpt_envs/options", dependencies=_login_required("fastgpt_envs"))
def fastgpt_env_options(db: Session = Depends(get_db)):
    # 监控注入需要按环境自动带出 SSH 连接信息，故一并返回（前端选择环境后填充）
    rows = db.query(
        m.FastGPTEnv.id,
        m.FastGPTEnv.env_ip,
        m.FastGPTEnv.ssh_port,
        m.FastGPTEnv.ssh_username,
        m.FastGPTEnv.ssh_password,
        m.FastGPTEnv.login_info,
    ).all()
    return [
        {
            "id": r.id,
            "env_ip": r.env_ip,
            "ssh_port": r.ssh_port or "22345",
            "ssh_username": r.ssh_username or "root",
            "ssh_password": r.ssh_password or "adminsangfornetwork",
            "login_info": r.login_info or "",
        }
        for r in rows
    ]


@router.get("/models/options", dependencies=_login_required("models"))
def model_options(db: Session = Depends(get_db)):
    rows = db.query(m.Model).all()
    result: dict = {}
    for row in rows:
        t = row.model_type or ''
        if t not in result:
            result[t] = []
        result[t].append({
            "id": row.id,
            "model_name": row.model_name or '',
            "api": row.api or '',
            "key": row.key or '',
            "creator": row.creator or '',
        })
    return result


@router.get("/fastgpt_auto_update_configs/options",
            dependencies=_login_required("fastgpt_auto_update_configs"))
def fastgpt_auto_update_config_options(db: Session = Depends(get_db)):
    rows = db.query(m.FastGPTAutoUpdateConfig.id, m.FastGPTAutoUpdateConfig.env_ip).all()
    return [{"id": r.id, "env_ip": r.env_ip} for r in rows]


# ---- Generic CRUD with permission control ----

def _can_modify(user: dict, row, owner_field: str) -> bool:
    """Check if user can modify the given row."""
    if user["role"] in ("root", "admin"):
        return True
    owner_value = getattr(row, owner_field, "")
    return owner_value == user["name"]


# List endpoints
for _table_name, _config in TABLE_CONFIG.items():
    _Model = _config["model"]
    _ResponseSchema = _config["response_schema"]

    def _make_list(Model, ResponseSchema):
        def list_rows(db: Session = Depends(get_db)):
            return db.query(Model).all()
        list_rows.__name__ = f"list_{Model.__tablename__}"
        return list_rows

    router.add_api_route(
        f"/{_table_name}",
        _make_list(_Model, _ResponseSchema),
        methods=["GET"],
        response_model=list[_ResponseSchema],
        dependencies=_login_required(_table_name),
    )


# Create endpoints
def _make_create(table_name, config):
    Model = config["model"]
    CreateSchema = config["create_schema"]
    owner_field = config["owner_field"]

    def create_row(body: CreateSchema, db: Session = Depends(get_db),
                   user: dict | None = Depends(get_optional_user)):
        try:
            data = body.model_dump()
            # Auto-fill owner field with current user name（匿名时不覆盖调用方给的值）
            if user is not None and owner_field in data:
                if user["role"] != "root" or not data[owner_field]:
                    data[owner_field] = user["name"]
            # Mock 配置：形态开关/字段取值校验
            _validate_mock_fields(table_name, data)
            # Mock 配置：同 (host, port) 不允许重复（分表各自唯一）
            if table_name in _MOCK_HOSTPORT_TABLES:
                dup = db.query(Model).filter(
                    Model.host == data.get("host", ""),
                    Model.port == data.get("port"),
                ).first()
                if dup:
                    raise HTTPException(
                        status_code=400,
                        detail=f"已存在相同 IP:端口 的 Mock 配置（id={dup.id}：{dup.name}）",
                    )
            row = Model(**data)
            with audit_action(**_audit_kwargs(table_name, "create", data, user)):
                db.add(row)
                db.commit()
                db.refresh(row)
            if table_name == "fastgpt_auto_update_configs" and row.enabled:
                from tools.scheduler import get_updater
                get_updater().add_job(
                    job_id=f"fastgpt_auto_update_{row.id}",
                    env_ip=row.env_ip,
                    branch=row.branch,
                    cron_hour=row.cron_hour,
                    cron_minute=row.cron_minute,
                    config_id=row.id,
                )
            return row
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(e))

    create_row.__name__ = f"create_{table_name}"
    return create_row


for _table_name, _config in TABLE_CONFIG.items():
    router.add_api_route(
        f"/{_table_name}",
        _make_create(_table_name, _config),
        methods=["POST"],
        response_model=_config["response_schema"],
        dependencies=_login_required(_table_name),
    )


# Update endpoints
def _make_update(table_name, config):
    Model = config["model"]
    CreateSchema = config["create_schema"]
    owner_field = config["owner_field"]

    def update_row(item_id: int, body: CreateSchema, db: Session = Depends(get_db),
                   user: dict | None = Depends(get_optional_user)):
        try:
            row = db.query(Model).get(item_id)
            if not row:
                raise HTTPException(status_code=404, detail="记录不存在")
            # 匿名（资源表已放开登录）不做行级归属校验；带身份时仍按角色判定
            if user is not None and not _can_modify(user, row, owner_field):
                raise HTTPException(status_code=403, detail="无权编辑此记录")

            # Mock 配置：字段取值校验（按更新后的最终取值判定）
            chk = body.model_dump()
            _validate_mock_fields(table_name, chk, row)

            # Mock 配置：改 host/port 时不允许撞其它配置（分表各自唯一）
            if table_name in _MOCK_HOSTPORT_TABLES:
                new_host = chk.get("host", row.host)
                new_port = chk.get("port", row.port)
                dup = db.query(Model).filter(
                    Model.id != item_id,
                    Model.host == new_host,
                    Model.port == new_port,
                ).first()
                if dup:
                    raise HTTPException(
                        status_code=400,
                        detail=f"已存在相同 IP:端口 的 Mock 配置（id={dup.id}：{dup.name}）",
                    )

            # 记录旧的调度信息（仅针对 fastgpt_auto_update_configs 与 mock 同步配置）
            old_cron = None
            if table_name == "fastgpt_auto_update_configs":
                old_cron = (row.cron_hour, row.cron_minute, row.enabled)
            old_sync = None
            if table_name in ("mock_ldaps", "mock_dingtalks", "mock_syncs"):
                old_sync = (bool(row.sync_enabled), int(row.sync_interval_minutes or 0),
                            row.sync_env_id, getattr(row, "sync_mode", None))

            submitted = body.model_dump()
            # 审计只记改动过的字段名（不记值：这里多半是密码/密钥类字段）
            changed = [
                key for key, val in submitted.items()
                if key != owner_field and getattr(row, key, None) != val
            ]
            with audit_action(
                **_audit_kwargs(table_name, "update", row, user),
                detail=("改动字段：" + ", ".join(changed)) if changed else "",
            ):
                for key, val in submitted.items():
                    # Non-root users cannot change the owner field；匿名（免登录资源表）没有
                    # 角色可言，沿用调用方给的值，不做限制
                    if key == owner_field and user is not None and user["role"] != "root":
                        continue
                    setattr(row, key, val)

                # 同步调度器（仅当触发时间或启用状态有变动时）
                if table_name == "fastgpt_auto_update_configs":
                    new_cron = (row.cron_hour, row.cron_minute, row.enabled)
                    if old_cron != new_cron:
                        from tools.scheduler import get_updater
                        scheduler = get_updater()
                        scheduler.remove_job(f"fastgpt_auto_update_{item_id}")
                        if row.enabled:
                            scheduler.add_job(
                                job_id=f"fastgpt_auto_update_{item_id}",
                                env_ip=row.env_ip,
                                branch=row.branch,
                                cron_hour=row.cron_hour,
                                cron_minute=row.cron_minute,
                                config_id=row.id,
                            )

                db.commit()
                db.refresh(row)

                # Mock LLM 的思考形态是实例级运行期配置：实例在跑就顺手推一把，
                # 省掉「改完还得停一次再起」（下次启动仍以库里这份为准）。
                if table_name == "mock_models":
                    mm.apply_runtime_reasoning(row)

                # LDAP/钉钉/企微·飞书 定时同步配置变动时重调度
                if table_name in ("mock_ldaps", "mock_dingtalks", "mock_syncs"):
                    new_sync = (bool(row.sync_enabled), int(row.sync_interval_minutes or 0),
                                row.sync_env_id, getattr(row, "sync_mode", None))
                    if old_sync != new_sync:
                        from .sync_apply import reschedule_sync
                        reschedule_sync({"mock_ldaps": "ldap", "mock_dingtalks": "dingtalk",
                                         "mock_syncs": "sync"}[table_name],
                                        item_id, bool(row.sync_enabled),
                                        int(row.sync_interval_minutes or 0))
            return row
        except HTTPException:
            raise
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(e))

    update_row.__name__ = f"update_{table_name}"
    return update_row


for _table_name, _config in TABLE_CONFIG.items():
    router.add_api_route(
        f"/{_table_name}/{{item_id}}",
        _make_update(_table_name, _config),
        methods=["PUT"],
        response_model=_config["response_schema"],
        dependencies=_login_required(_table_name),
    )


# Delete endpoints
def _make_delete(table_name, config):
    Model = config["model"]
    owner_field = config["owner_field"]

    def delete_row(item_id: int, db: Session = Depends(get_db),
                   user: dict | None = Depends(get_optional_user)):
        row = db.query(Model).get(item_id)
        if not row:
            return {"success": True}
        if user is not None and not _can_modify(user, row, owner_field):
            raise HTTPException(status_code=403, detail="无权删除此记录")

        with audit_action(**_audit_kwargs(table_name, "delete", row, user)):
            # 同步调度器（仅针对 fastgpt_auto_update_configs）
            if table_name == "fastgpt_auto_update_configs":
                from tools.scheduler import get_updater
                scheduler = get_updater()
                scheduler.remove_job(f"fastgpt_auto_update_{item_id}")

            # Mock 配置：必须先停掉托管实例再删行。
            # 只删行的话进程会变成无人认领的孤儿（配置没了，reconcile 也匹配不到），
            # 永久占着端口；且 SQLite 复用 id，残留 pidfile 会被新建的同 id 配置继承。
            if table_name in _MOCK_HOSTPORT_TABLES:
                try:
                    mm.teardown_kind(row, _MOCK_HOSTPORT_TABLES[table_name])
                except mm.MockError as e:
                    raise HTTPException(status_code=e.status, detail=e.message)

            db.delete(row)
            db.commit()
        return {"success": True}

    delete_row.__name__ = f"delete_{table_name}"
    return delete_row


for _table_name, _config in TABLE_CONFIG.items():
    router.add_api_route(
        f"/{_table_name}/{{item_id}}",
        _make_delete(_table_name, _config),
        methods=["DELETE"],
        dependencies=_login_required(_table_name),
    )
