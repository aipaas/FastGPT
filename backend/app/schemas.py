import json
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


# ---------- helpers ----------
def _clean_fk(v):
    if v is None or v == "" or v == "null":
        return None
    return int(v)


def _coerce_str(v):
    """数字容错：前端 <input type="number"> 会把端口等字段转成 int，
    这里统一转回字符串，避免与 str 字段冲突导致 422。"""
    if v is None:
        return ""
    if isinstance(v, (int, float)):
        return str(v)
    return v


# ---------- BareMetal ----------
class BareMetalCreate(BaseModel):
    ip_address: str = ""
    key: str = ""
    ssh_username: str = "root"
    ssh_port: str = "22"
    ssh_password: str = ""
    gpu_type: str = ""
    aicp_version: str = ""
    ske: str = ""
    scp: str = ""
    creator: str = ""
    remark: str = ""

    @field_validator("ssh_port", mode="before")
    @classmethod
    def _coerce_ssh_port(cls, v):
        return _coerce_str(v)


class BareMetalResponse(BareMetalCreate):
    id: int
    # 探测字段只在响应里出现：create/update 的 Create schema 不含它们，
    # 用户编辑表单提交不会把探测结果重置
    probe_status: str = ""
    probe_detail: str = ""
    probed_at: str = ""
    model_config = ConfigDict(from_attributes=True)


# ---------- Model ----------
class ModelCreate(BaseModel):
    model_type: str = ""
    model_name: str = ""
    api: str = ""
    key: str = ""
    bare_metal_id: Optional[int] = None
    creator: str = ""
    remark: str = ""


class ModelResponse(ModelCreate):
    id: int
    # 探测字段只在响应里出现（同 BareMetalResponse 注释）
    probe_status: str = ""
    latency_ms: Optional[int] = None
    probed_at: str = ""
    max_tokens: Optional[int] = None
    max_context: Optional[int] = None
    vision: str = ""
    function_call: str = ""
    audio: str = ""
    video: str = ""
    reasoning: str = ""
    reasoning_config: str = ""
    capabilities_probed_at: str = ""
    model_config = ConfigDict(from_attributes=True)

    @field_validator("bare_metal_id", mode="before")
    @classmethod
    def clean_bare_metal_id(cls, v):
        return _clean_fk(v)


# ---------- HCI ----------
class HCICreate(BaseModel):
    link: str = ""
    architecture: str = ""
    hci_username: str = ""
    hci_key: str = "Test@123"
    backend_port: str = "22"
    backend_username: str = "root"
    backend_password: str = "adminsangfornetwork"
    gateway: str = ""
    netmask: str = ""
    maintainer: str = ""
    restriction: str = ""
    remark: str = ""

    @field_validator("backend_port", mode="before")
    @classmethod
    def _coerce_backend_port(cls, v):
        return _coerce_str(v)


class HCIResponse(HCICreate):
    id: int
    probe_status: str = ""
    probe_detail: str = ""
    probed_at: str = ""
    model_config = ConfigDict(from_attributes=True)


# ---------- FastGPTEnv ----------
class FastGPTEnvCreate(BaseModel):
    env_ip: str = ""
    login_info: str = "Admin@123"
    ssh_password: str = "adminsangfornetwork"
    ssh_port: str = "22345"
    ssh_username: str = "root"
    login_username: str = "root"

    @field_validator("ssh_port", "ssh_username", "login_username", mode="before")
    @classmethod
    def _fallback_defaults(cls, v, info):
        """前端传空串时回落默认值，避免空值覆盖（创建/编辑一致）。
        端口字段前端可能是 number，先转字符串再判空。"""
        v = _coerce_str(v)
        if not v.strip():
            return {"ssh_port": "22345", "ssh_username": "root", "login_username": "root"}[info.field_name]
        return v
    env_version: str = ""
    sys_architecture: str = ""
    maintainer: str = ""
    hci_id: Optional[int] = None
    remark: str = ""

    @field_validator("hci_id", mode="before")
    @classmethod
    def clean_hci_id(cls, v):
        return _clean_fk(v)


class FastGPTEnvResponse(FastGPTEnvCreate):
    id: int
    # HCI 虚拟机 ID（部署时写入 / 按 IP 反查后回填）。只在响应里出现，
    # 不放进 Create：否则前端编辑表单（不带该字段）会把已缓存的 ID 清空。
    hci_vm_id: str = ""
    probe_status: str = ""
    probed_at: str = ""
    model_count: Optional[int] = None
    dataset_count: Optional[int] = None
    app_count: Optional[int] = None
    index_count: Optional[int] = None
    pod_version: str = ""
    # 探测时收集的全部容器镜像地址（库内存 JSON 字符串，接口返回数组）
    pod_images: list[str] = []
    memory: int = 24
    # 口令校验结果由后台每 1 分钟写入，不接受前端传值（所以不在 Create 里）
    login_checked_at: str = ""
    login_check_detail: str = ""
    model_config = ConfigDict(from_attributes=True)

    @field_validator("pod_images", mode="before")
    @classmethod
    def _parse_pod_images(cls, v):
        if v is None or v == "":
            return []
        if isinstance(v, str):
            try:
                data = json.loads(v)
            except (TypeError, ValueError):
                return []
            return [str(x) for x in data] if isinstance(data, list) else []
        return v


# ---------- Database ----------
class DatabaseCreate(BaseModel):
    db_type: str = ""
    db_version: str = ""
    link: str = ""
    login_info: str = ""
    maintainer: str = ""
    remark: str = ""


class DatabaseResponse(DatabaseCreate):
    id: int
    # 探测字段只在响应里出现（同 BareMetalResponse 注释）
    probe_status: str = ""
    probe_detail: str = ""
    probed_at: str = ""
    model_config = ConfigDict(from_attributes=True)


# ---------- FastGPTAutoUpdateConfig ----------
class FastGPTAutoUpdateConfigCreate(BaseModel):
    env_ip: str = ""
    cron_hour: int = 3
    cron_minute: int = 0
    # 代码分支渠道：release / main（旧值 aipaas-develop-x.y.z 兼容为 release）
    branch: str = "release"
    creator: str = ""  # 自动填充当前用户
    remark: str = ""


class FastGPTAutoUpdateConfigResponse(BaseModel):
    id: int
    env_ip: str = ""
    enabled: int = 0
    cron_hour: int = 3
    cron_minute: int = 0
    branch: str = "release"
    last_run_time: str = ""
    last_run_status: str = ""
    creator: str = ""
    created_at: str = ""
    remark: str = ""
    model_config = ConfigDict(from_attributes=True)


# ---------- MockModel ----------
class MockModelCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 8080
    description: str = ""
    reasoning_mode: str = "none"   # 思考段形态：none / reasoning_content / reasoning / think_tag
    reasoning_text: str = ""       # 思考段文本；空 = 按真实用户问题自动生成
    keep_running: bool = True
    creator: str = ""


class MockModelResponse(MockModelCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockTool ----------
class MockToolCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19001
    description: str = ""
    keep_running: bool = True
    enable_mcp: bool = True
    enable_http: bool = True
    enable_https: bool = False
    mcp_auth: str = "none"
    extra_args: str = ""
    creator: str = ""


class MockToolResponse(MockToolCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockFile ----------
class MockFileCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19002
    description: str = ""
    keep_running: bool = True
    auth_token: str = "test123"
    base_path: str = ""
    preview_url_base: str = "http://10.57.1.91:9998"
    creator: str = ""


class MockFileResponse(MockFileCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockSite ----------
class MockSiteCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19003
    description: str = ""
    keep_running: bool = True
    creator: str = ""


class MockSiteResponse(MockSiteCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockLdap ----------
class MockLdapCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19004
    description: str = ""
    keep_running: bool = True
    base_dn: str = "dc=example,dc=com"
    bind_dn: str = "cn=fastgpt-sync,dc=example,dc=com"
    bind_password: str = ""
    user_count: int = 20
    org_count: int = 0
    org_depth: int = 3
    seed: int = 20260930
    edge_cases: bool = True
    multi_dept_ratio: float = 0.1
    inactive_ratio: float = 0.05
    latency_ms: int = 0
    error_rate: float = 0.0
    enable_tls: bool = False
    # 一键对接 FastGPT：同步配置
    sync_enabled: bool = False
    sync_interval_minutes: int = 0
    sync_env_id: int | None = None
    sync_mode: str = "user_attribute"
    creator: str = ""


class MockLdapResponse(MockLdapCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockDingtalk ----------
class MockDingtalkCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19005
    description: str = ""
    keep_running: bool = True
    root_name: str = "Mock 科技有限公司"
    user_count: int = 20
    dept_count: int = 10
    dept_depth: int = 3
    multi_dept_ratio: float = 0.1
    inactive_ratio: float = 0.05
    seed: int = 20261010
    edge_cases: bool = True
    app_key: str = "dingmockappkey"
    app_secret: str = "dingmockappsecret"
    require_token: bool = False
    page_size: int = 20
    max_page_size: int = 100
    latency_ms: int = 0
    error_rate: float = 0.0
    # 一键对接 FastGPT：同步配置
    sync_enabled: bool = False
    sync_interval_minutes: int = 0
    sync_env_id: int | None = None
    creator: str = ""


class MockDingtalkResponse(MockDingtalkCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockSync（企业微信 / 飞书 通讯录同步）----------
class MockSyncCreate(BaseModel):
    name: str = ""
    provider: str = "wecom"          # wecom | feishu
    host: str = "0.0.0.0"
    port: int = 19006
    description: str = ""
    keep_running: bool = True
    root_name: str = "Mock 科技有限公司"
    user_count: int = 20
    dept_count: int = 10
    dept_depth: int = 3
    multi_dept_ratio: float = 0.1
    inactive_ratio: float = 0.05
    seed: int = 20261010
    edge_cases: bool = True
    corp_id: str = "mockcorp"
    agent_id: str = "1000002"
    app_id: str = "mockfeishuappid"
    app_secret: str = "mock-app-secret"
    sync_secret: str = "mock-sync-secret"
    require_token: bool = True
    visible_ratio: float = 0.7
    page_size: int = 20
    max_page_size: int = 100
    latency_ms: int = 0
    error_rate: float = 0.0
    # 一键对接 FastGPT：同步配置
    sync_enabled: bool = False
    sync_interval_minutes: int = 0
    sync_env_id: int | None = None
    creator: str = ""


class MockSyncResponse(MockSyncCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- MockOAuth2（FastGPT SSO / 通用 OAuth2 登录）----------
_DEFAULT_OAUTH2_USERS = (
    '[{"username":"qa-user","memberName":"QA User","contact":"qa-user@example.com","avatar":""},'
    '{"username":"qa-user-2","memberName":"QA User 2","contact":"qa-user-2@example.com","avatar":""}]'
)


class MockOAuth2Create(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19007
    description: str = ""
    keep_running: bool = True
    client_id: str = "fastgpt-qa"
    client_secret: str = "qa-secret"
    scope: str = "openid profile email"
    token_ttl: int = 3600
    code_ttl: int = 300
    require_secret: bool = True
    default_user: str = "qa-user"
    users_json: str = _DEFAULT_OAUTH2_USERS
    creator: str = ""

    @field_validator("users_json")
    @classmethod
    def _check_users_json(cls, v: str) -> str:
        """表单里直接编辑 JSON：保存前拦住语法错误，避免实例启动时才报错。"""
        text = (v or "").strip() or _DEFAULT_OAUTH2_USERS
        try:
            data = json.loads(text)
        except Exception as exc:
            raise ValueError(f"users_json 不是合法 JSON: {exc}")
        if not isinstance(data, list) or not data:
            raise ValueError("users_json 必须是非空数组")
        for item in data:
            if not isinstance(item, dict) or not str(item.get("username") or "").strip():
                raise ValueError("users_json 的每一项都必须是对象且包含 username")
        return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


class MockOAuth2Response(MockOAuth2Create):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- i18n scan ----------
class ScanConfigUpsert(BaseModel):
    """定时扫描配置写入体：不传=保持原值，所以界面只交自己改过的字段。"""
    name: Optional[str] = None
    repo_name: Optional[str] = None                  # review 侧：本任务扫哪个仓
    enabled: Optional[int] = None
    schedule_mode: Optional[str] = None          # daily|interval（interval 且间隔合法才优先，否则降级 daily）
    cron_hour: Optional[int] = Field(default=None, ge=0, le=23)
    cron_minute: Optional[int] = Field(default=None, ge=0, le=59)
    interval_minutes: Optional[int] = Field(default=None, ge=0, le=1440)
    scan_branch: Optional[str] = None
    targets: Optional[str] = None
    languages: Optional[str] = None
    exclusion_rules: Optional[str] = None
    ai_enabled: Optional[bool] = None
    ai_model_id: Optional[int] = None
    diff_local_commits: Optional[int] = Field(default=None, ge=0, le=1)
    diff_upstream_submodule: Optional[int] = Field(default=None, ge=0, le=1)
    agent_tool: Optional[str] = Field(default=None, pattern="^(claude|csc)$")
    agent_model: Optional[str] = None
    remark: Optional[str] = None


class ScanConfigResponse(BaseModel):
    """定时扫描配置：含下次执行时间的只视图派生位（由界面合调度器 /jobs 结果）。"""
    id: int
    pipeline_code: str = "agent-builder-review"
    name: str = ""
    repo_name: str = "agent-builder"
    enabled: int = 0
    schedule_mode: str = "daily"
    cron_hour: int = 2
    cron_minute: int = 0
    interval_minutes: int = 0
    schedule_desc: str = ""
    next_run_time: Optional[str] = None          # 调度器现取，不落库
    scan_branch: str = "main"
    targets: str = ""
    languages: str = "zh-CN,zh-Hant,en"
    exclusion_rules: str = ""
    ai_enabled: bool = False
    ai_model_id: Optional[int] = None
    diff_local_commits: int = 1
    diff_upstream_submodule: int = 1
    window_mode: str = "since_last"
    window_recent: int = 20
    window_from_commit: str = ""
    window_to_commit: str = ""
    agent_tool: str = "claude"
    agent_model: str = ""
    api_key_id: Optional[int] = None
    last_task_id: Optional[int] = None
    last_run_time: str = ""
    last_run_status: str = "never"
    last_error: str = ""
    creator: str = ""
    created_at: str = ""
    remark: str = ""
    model_config = ConfigDict(from_attributes=True)


class I18nScanTaskResponse(BaseModel):
    id: int
    task_no: str
    pipeline_code: str
    pipeline_name: str
    repository: str
    repo_name: str = ""
    agent_tool: str = ""
    agent_model: str = ""
    parent_task_id: Optional[int] = None
    commit_subject: str = ""
    commit_index: int = 0
    commit_total: int = 0
    coverage_files: int = 0
    coverage_total: int = 0
    coverage_json: str = ""
    scan_branch: str = "main"
    scan_languages: str = "zh-CN,zh-Hant,en"
    enabled_exclusions: str = ""
    ai_enabled: bool = False
    ai_model_id: Optional[int] = None
    commit_hash: str = ""
    trigger: str = "manual"
    config_id: Optional[int] = None
    scan_mode: str = "full"
    base_commit: str = ""
    diff_local: int = 1
    diff_upstream: int = 1
    status: str
    stage: str
    progress: int
    scanned_files: int
    total_files: int
    issue_count: int
    deterministic_issue_count: int
    ai_issue_count: int
    page_coverage: str = ""
    error_message: str = ""
    created_at: str
    started_at: str = ""
    finished_at: str = ""
    creator: str = ""
    model_config = ConfigDict(from_attributes=True)


class I18nScanIssueResponse(BaseModel):
    id: int
    task_id: int
    target: str = "agent-builder"
    severity: str
    issue_type: str
    detail: str
    scan_result: str
    page_path: str = ""
    import_chain: str = ""
    code_location: str = ""
    translation_key: str = ""
    zh_value: str = ""
    en_value: str = ""
    zh_hant_value: str = ""
    ai_result: str = ""
    issue_status: str
    evidence: str = ""
    seq_no: int = 0
    surface_kind: str = ""
    expected_symptom: str = ""
    repro_path: str = ""
    backend_entry: str = ""
    impact: str = ""
    plain_summary: str = ""
    business_impact: str = ""
    affected_entries: str = ""
    code_snippet: str = ""
    confidence: str = "已证"
    # 该问题在当前扫描任务历次运行里出现过几次（含本次）；首次发现于哪次运行。
    # 只在单任务的问题清单接口里现算，历史汇总页仍用自己的 occurrences 字段。
    history_occurrences: int = 1
    history_first_run_id: int = 0
    history_first_task_no: str = ""
    created_at: str
    model_config = ConfigDict(from_attributes=True)


class I18nScanIssuePageResponse(BaseModel):
    items: list[I18nScanIssueResponse]
    total: int
    offset: int
    limit: int


# ---------- Auth ----------
class LoginRequest(BaseModel):
    username: str
    password: str
    remember: bool = False


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


class DeployRequest(BaseModel):
    belloUrl: str
    host: str
    # 留空 = 由后端按「fastgpt_envs 行 > 约定默认值」解析；前端不传时不要落成 22，
    # 否则会绕过环境行里配置的 22345。
    port: str = ""
    user: str = ""
    password: str = ""


class AutoUpdateRequest(BaseModel):
    host: str
    # 代码分支渠道：release（发布分支，日包标签 daily-*）/ main（主干，main-*）。
    # 旧的 aipaas-develop-x.y.z 仍按 release 处理（见 tools.fastgpt_upgrade.normalize_channel）。
    branch: str = "release"
    port: str = ""
    user: str = ""
    password: str = ""


class BelloDeployRequest(BaseModel):
    hci_id: int
    target_ip: str
    cpu: int = 12
    memory: int = 24
    vma_url: str
    # 部署成功后写入 fastgpt_envs.ssh_password（deploy.py _create_or_update_env 使用）
    password: str = ""
    # 部署成功后是否按目标 IP 写入 FastGPT 资源管理。
    register_resource: bool = True
    # 部署完成确认成功后自动申请并导入产品授权（默认开；失败只告警不翻部署结果）
    auto_license: bool = True


class MonitorNode(BaseModel):
    """监控注入的目标节点（每节点可带独立端口/用户名/密码）"""
    host: str
    port: str = "22"
    user: str = "root"
    password: str = ""


class MonitorDeployRequest(BaseModel):
    """K8S 监控注入。

    单节点：填 host/port/user/password（与旧版请求体兼容）。
    多节点：填 nodes 列表，每个节点各带自己的端口/用户名/密码；填了 nodes 时忽略上面四个字段。
    """
    host: str = ""
    port: str = "22"
    user: str = "root"
    password: str = "adminsangfornetwork"
    nodes: list[MonitorNode] = []       # 多节点模式；非空时优先
    access_ip: str = ""                 # 回显访问地址用；留空取第一个节点
    llm_model_id: Optional[int] = None  # 关联 models 表中 LLM 类型记录的 id

    def effective_nodes(self) -> list["MonitorNode"]:
        """归一化成节点列表：多节点优先，否则用单节点三件套。"""
        if self.nodes:
            return [n for n in self.nodes if n.host.strip()]
        if self.host.strip():
            return [MonitorNode(
                host=self.host.strip(),
                port=self.port or "22",
                user=self.user or "root",
                password=self.password,
            )]
        return []
