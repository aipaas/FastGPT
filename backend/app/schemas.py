from typing import Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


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
    branch: str = "aipaas-develop-1.3.0"
    creator: str = ""  # 自动填充当前用户
    remark: str = ""


class FastGPTAutoUpdateConfigResponse(BaseModel):
    id: int
    env_ip: str = ""
    enabled: int = 0
    cron_hour: int = 3
    cron_minute: int = 0
    branch: str = "aipaas-develop-1.3.0"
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
    keep_running: bool = False
    creator: str = ""


class MockModelResponse(MockModelCreate):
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
    branch: str = "aipaas-develop-1.3.0"
    port: str = "22345"
    user: str = "root"
    password: str = "adminsangfornetwork"


class BelloDeployRequest(BaseModel):
    hci_id: int
    target_ip: str
    cpu: int = 12
    memory: int = 24
    vma_url: str


class MonitorDeployRequest(BaseModel):
    """K8S 监控注入（环境 IP 必填，其余带默认值）"""
    host: str
    port: str = "22345"
    user: str = "root"
    password: str = "adminsangfornetwork"
    llm_model_id: Optional[int] = None  # 关联 models 表中 LLM 类型记录的 id


# ---------- 桌面提供方 ----------

class DesktopProviderCreate(BaseModel):
    name: str
    kind: str = "local"  # 'local' | 'ssh'
    host: str = ""
    ssh_port: int = 22
    ssh_user: str = "root"
    ssh_password: str = ""
    ssh_key_path: str = ""
    docker_bin: str = ""
    compose_bin: str = ""
    data_dir: str = ""
    host_ip: str = ""
    port_scan_start: Optional[int] = None
    port_scan_end: Optional[int] = None
    reserved_bases: str = ""
    remark: str = ""


class DesktopProviderUpdate(DesktopProviderCreate):
    """更新时可覆盖全部字段；password 为空串表示保持不变（写入时处理）。"""


class DesktopProviderResponse(BaseModel):
    """响应永不返回 ssh_password（敏感凭据仅写入时接受）。"""

    id: int
    name: str
    kind: str
    host: str
    ssh_port: int
    ssh_user: str
    ssh_key_path: str
    docker_bin: str
    compose_bin: str
    data_dir: str
    host_ip: str
    port_scan_start: Optional[int]
    port_scan_end: Optional[int]
    reserved_bases: str
    remark: str
    creator: str
    created_at: str
    model_config = ConfigDict(from_attributes=True)


class DesktopProviderOption(BaseModel):
    id: int
    name: str
    kind: str


class ProviderTestResult(BaseModel):
    ok: bool
    detail: str = ""


# ---------- 桌面 ----------

class DesktopCreate(BaseModel):
    name: str
    provider_id: int
    base_port: Optional[int] = None  # 空 → 自动分配
    auto_start: bool = True
    image: Optional[str] = None
    puid: Optional[int] = None
    pgid: Optional[int] = None
    tz: Optional[str] = None
    shm_size: Optional[str] = None


class ExecBody(BaseModel):
    cmd: str
    user: str = "abc"  # abc / root
    stream: bool = True  # true=启动会话返回 run_id；false=一次性等待完成
    timeout_sec: int = Field(300, ge=1, le=3600)


class SshKeysImportBody(BaseModel):
    private_key: str = ""  # 二选一：私钥（导入时用 ssh-keygen 推导公钥）
    public_key: str = ""
    filename: str = ""  # 自定义私钥文件名（默认 id_ed25519 等）


class TemplateBody(BaseModel):
    name: str
    description: str = ""
    command: str
