from typing import Optional
from pydantic import BaseModel, ConfigDict, field_validator


# ---------- helpers ----------
def _clean_fk(v):
    if v is None or v == "" or v == "null":
        return None
    return int(v)


# ---------- BareMetal ----------
class BareMetalCreate(BaseModel):
    ip_address: str = ""
    key: str = ""
    gpu_type: str = ""
    aicp_version: str = ""
    ske: str = ""
    scp: str = ""
    creator: str = ""
    remark: str = ""


class BareMetalResponse(BareMetalCreate):
    id: int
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

    @field_validator("bare_metal_id", mode="before")
    @classmethod
    def clean_bare_metal_id(cls, v):
        return _clean_fk(v)


class ModelResponse(ModelCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- HCI ----------
class HCICreate(BaseModel):
    link: str = ""
    architecture: str = ""
    hci_username: str = ""
    hci_key: str = ""
    gateway: str = ""
    netmask: str = ""
    maintainer: str = ""
    restriction: str = ""
    remark: str = ""


class HCIResponse(HCICreate):
    id: int
    model_config = ConfigDict(from_attributes=True)


# ---------- FastGPTEnv ----------
class FastGPTEnvCreate(BaseModel):
    env_ip: str = ""
    login_info: str = ""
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


# ---------- Auth ----------
class LoginRequest(BaseModel):
    username: str
    password: str


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


class DeployRequest(BaseModel):
    belloUrl: str
    host: str
    port: str = "22345"
    user: str = "root"
    password: str = "adminsangfornetwork"


class AutoUpdateRequest(BaseModel):
    host: str
    branch: str = "aipaas-develop-1.6.0"
    port: str = "22345"
    user: str = "root"
    password: str = "adminsangfornetwork"


class BelloDeployRequest(BaseModel):
    hci_id: int
    target_ip: str
    cpu: int = 12
    memory: int = 24
    vma_url: str


class MonitorNode(BaseModel):
    """监控注入的目标节点（每节点可带独立端口/用户名/密码）"""
    host: str
    port: str = "22345"
    user: str = "root"
    password: str = ""


class MonitorDeployRequest(BaseModel):
    """K8S 监控注入。

    单节点：填 host/port/user/password（与旧版请求体兼容）。
    多节点：填 nodes 列表，每个节点各带自己的端口/用户名/密码；填了 nodes 时忽略上面四个字段。
    """
    host: str = ""
    port: str = "22345"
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
                port=self.port or "22345",
                user=self.user or "root",
                password=self.password,
            )]
        return []
