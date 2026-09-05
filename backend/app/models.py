from sqlalchemy import Column, Integer, Text, ForeignKey, Boolean, UniqueConstraint
from .database import Base


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(Text, unique=True, nullable=False)
    password_hash = Column(Text, nullable=False)
    name = Column(Text, default="")
    role = Column(Text, default="user")


class BareMetal(Base):
    __tablename__ = "bare_metals"
    id = Column(Integer, primary_key=True, autoincrement=True)
    ip_address = Column(Text, default="")
    key = Column(Text, default="")
    gpu_type = Column(Text, default="")
    aicp_version = Column(Text, default="")
    ske = Column(Text, default="")
    scp = Column(Text, default="")
    creator = Column(Text, default="")
    remark = Column(Text, default="")


class Model(Base):
    __tablename__ = "models"
    id = Column(Integer, primary_key=True, autoincrement=True)
    model_type = Column(Text, default="")
    model_name = Column(Text, default="")
    api = Column(Text, default="")
    key = Column(Text, default="")
    bare_metal_id = Column(
        Integer, ForeignKey("bare_metals.id", ondelete="SET NULL"), nullable=True
    )
    creator = Column(Text, default="")


class HCI(Base):
    __tablename__ = "hci"
    id = Column(Integer, primary_key=True, autoincrement=True)
    link = Column(Text, default="")
    architecture = Column(Text, default="")
    hci_username = Column(Text, default="")
    hci_key = Column(Text, default="")
    gateway = Column(Text, default="")
    netmask = Column(Text, default="")
    maintainer = Column(Text, default="")
    restriction = Column(Text, default="")
    remark = Column(Text, default="")


class FastGPTEnv(Base):
    __tablename__ = "fastgpt_envs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    env_ip = Column(Text, default="")
    login_info = Column(Text, default="")
    env_version = Column(Text, default="")
    sys_architecture = Column(Text, default="")
    maintainer = Column(Text, default="")
    hci_id = Column(
        Integer, ForeignKey("hci.id", ondelete="SET NULL"), nullable=True
    )
    remark = Column(Text, default="")


class Database(Base):
    __tablename__ = "databases"
    id = Column(Integer, primary_key=True, autoincrement=True)
    db_type = Column(Text, default="")
    db_version = Column(Text, default="")
    link = Column(Text, default="")
    login_info = Column(Text, default="")
    maintainer = Column(Text, default="")
    remark = Column(Text, default="")


class DesktopProvider(Base):
    """桌面提供方：本地（subprocess 直接执行 docker）或 SSH（paramiko 远程执行）。"""

    __tablename__ = "desktop_providers"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, unique=True, nullable=False)
    kind = Column(Text, nullable=False)  # 'local' | 'ssh'
    host = Column(Text, default="")          # ssh 目标主机（local 忽略）
    ssh_port = Column(Integer, default=22)
    ssh_user = Column(Text, default="root")
    ssh_password = Column(Text, default="")  # 明文存储（与 hci_key 惯例一致）；响应永不返回
    ssh_key_path = Column(Text, default="")  # 可选私钥路径，优先于密码
    docker_bin = Column(Text, default="")    # 空 → settings 默认
    compose_bin = Column(Text, default="")   # 空 → settings 默认
    data_dir = Column(Text, default="")      # compose 目录；local 默认 ./data/compose，ssh 默认 /opt/webtop-compose
    host_ip = Column(Text, default="")       # 访问 URL 用 IP 覆盖（NAT/反代场景）
    port_scan_start = Column(Integer, nullable=True)   # 覆盖全局扫描起点
    port_scan_end = Column(Integer, nullable=True)     # 覆盖全局扫描终点
    reserved_bases = Column(Text, default="")          # 逗号分隔保留块起点（空 → settings）
    remark = Column(Text, default="")
    creator = Column(Text, default="")
    created_at = Column(Text, default="")


class Desktop(Base):
    """webtop 桌面：provider 上的一个容器（21 端口块：base=HTTP、base+1=HTTPS、base+2=WS）。

    容器名/端口是宿主本地的，故 (provider_id, name) 与 (provider_id, base_port) 联合唯一，
    跨 provider 允许重名/同端口。compose 文件不落库：render() 为纯函数，随时可再生成。
    """

    __tablename__ = "desktops"
    __table_args__ = (
        UniqueConstraint("provider_id", "name", name="uq_desktop_provider_name"),
        UniqueConstraint("provider_id", "base_port", name="uq_desktop_provider_base_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, nullable=False)  # 校验 ^[a-z0-9][a-z0-9-]{0,31}$
    provider_id = Column(
        Integer, ForeignKey("desktop_providers.id", ondelete="RESTRICT"), nullable=False
    )
    base_port = Column(Integer, nullable=False)
    image = Column(Text, default="")
    puid = Column(Integer, default=1005)
    pgid = Column(Integer, default=1001)
    tz = Column(Text, default="Etc/Shanghai")
    shm_size = Column(Text, default="1gb")
    auto_start = Column(Boolean, default=True)
    owner = Column(Text, default="")  # 归属人 user['name']（与现有 5 表 owner 模式一致）
    created_at = Column(Text, default="")


class ExecTemplate(Base):
    """执行命令模板：name 唯一；owner="" 为全局（root/admin 维护，所有人可见）。"""

    __tablename__ = "exec_templates"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, unique=True, nullable=False)
    description = Column(Text, default="")
    command = Column(Text, nullable=False)
    owner = Column(Text, default="")  # "" = 全局；否则为创建者 user['name']
    created_at = Column(Text, default="")
class FastGPTAutoUpdateConfig(Base):
    """FastGPT 定时自动更新配置"""
    __tablename__ = "fastgpt_auto_update_configs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    env_ip = Column(Text, default="", nullable=False)
    enabled = Column(Integer, default=1)  # 0=禁用, 1=启用，新增默认启用
    cron_hour = Column(Integer, default=3)  # 定时小时，默认凌晨3点
    cron_minute = Column(Integer, default=0)  # 定时分钟
    branch = Column(Text, default="aipaas-develop-1.3.0")  # 升级包分支
    last_run_time = Column(Text, default="")  # 上次执行时间
    last_run_status = Column(Text, default="")  # 上次执行状态
    creator = Column(Text, default="")
    created_at = Column(Text, default="")
    remark = Column(Text, default="")


class MockModel(Base):
    """Mock LLM Server 配置"""
    __tablename__ = "mock_models"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")            # 配置名称
    host = Column(Text, default="0.0.0.0")    # 绑定 IP
    port = Column(Integer, default=8080)       # 端口
    description = Column(Text, default="")     # 备注
    keep_running = Column(Boolean, default=False)  # 崩溃自愈：=1 时由主管自动拉起
    creator = Column(Text, default="")
