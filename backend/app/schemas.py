from typing import Optional
from pydantic import BaseModel, ConfigDict, field_validator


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
    probe_status: str = ""
    probed_at: str = ""
    model_count: Optional[int] = None
    dataset_count: Optional[int] = None
    app_count: Optional[int] = None
    index_count: Optional[int] = None
    pod_version: str = ""
    memory: int = 24
    model_config = ConfigDict(from_attributes=True)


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
    branch: str = "aipaas-develop-1.6.0"
    creator: str = ""  # 自动填充当前用户
    remark: str = ""


class FastGPTAutoUpdateConfigResponse(BaseModel):
    id: int
    env_ip: str = ""
    enabled: int = 0
    cron_hour: int = 3
    cron_minute: int = 0
    branch: str = "aipaas-develop-1.6.0"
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
    keep_running: bool = False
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
    keep_running: bool = False
    enable_mcp: bool = True
    enable_http: bool = True
    enable_https: bool = False
    mcp_auth: str = "none"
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
    keep_running: bool = False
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
    keep_running: bool = False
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
    keep_running: bool = False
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
    keep_running: bool = False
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


# ---------- i18n scan ----------
class I18nScanTaskResponse(BaseModel):
    id: int
    task_no: str
    pipeline_code: str
    pipeline_name: str
    repository: str
    scan_branch: str = "main"
    scan_languages: str = "zh-CN,zh-Hant,en"
    enabled_exclusions: str = ""
    ai_enabled: bool = False
    ai_model_id: Optional[int] = None
    commit_hash: str = ""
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
    port: str = "22"
    user: str = "root"
    password: str = "adminsangfornetwork"


class AutoUpdateRequest(BaseModel):
    host: str
    branch: str = "aipaas-develop-1.6.0"
    port: str = "22"
    user: str = "root"
    password: str = "adminsangfornetwork"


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
