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
    remark = Column(Text, default="")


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
    """Mock LLM Server 配置

    思考形态（reasoning_mode / reasoning_text）是实例级开关：随配置一起落库，启动时由
    mock_manager 透传成 argv（与 tools 的 enable_mcp、files 的 auth_token 同一套路），
    保存时若实例正在运行则再热更新一次（见 mock_manager.apply_runtime_reasoning）。
    """
    __tablename__ = "mock_models"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")            # 配置名称
    host = Column(Text, default="0.0.0.0")    # 绑定 IP
    port = Column(Integer, default=8080)       # 端口
    description = Column(Text, default="")     # 备注
    reasoning_mode = Column(Text, default="none")  # 思考段形态：none/reasoning_content/reasoning/think_tag
    reasoning_text = Column(Text, default="")      # 思考段文本；空 = 按真实用户问题自动生成
    keep_running = Column(Boolean, default=False)  # 崩溃自愈：=1 时由主管自动拉起
    creator = Column(Text, default="")


class MockTool(Base):
    """Mock 工具 Server 配置（HTTP / MCP 工具调用验证）

    与 MockModel 同构 + 形态开关：
      enable_mcp / enable_http 各默认 True；保存时两者至少开一个（crud 层校验）。
      enable_https：以 HTTPS 服务（自签证书）；mcp_auth：本实例 MCP 端点鉴权 none/bearer/basic。
    """
    __tablename__ = "mock_tools"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_tools_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")           # 配置名称
    host = Column(Text, default="0.0.0.0")    # 绑定 IP
    port = Column(Integer, default=19001)     # 端口（默认 19001）
    description = Column(Text, default="")    # 备注
    keep_running = Column(Boolean, default=False)  # 崩溃自愈：=1 时由主管自动拉起
    enable_mcp = Column(Boolean, default=True)     # 是否挂载 MCP 形态（/mcp）
    enable_http = Column(Boolean, default=True)    # 是否挂载 HTTP 工具形态（/http/... 与 /openapi.json）
    enable_https = Column(Boolean, default=False)  # 是否以 HTTPS 服务（自签证书，同端口）
    mcp_auth = Column(Text, default="none")        # 本实例 MCP 端点鉴权形态: none/bearer/basic
    creator = Column(Text, default="")


class MockFile(Base):
    """Mock 文件库 Server 配置（FastGPT API 知识库「自定义 API」调用验证）

    与 MockTool 同构，去掉 MCP/HTTP 形态开关，改为文件库专属字段：
      auth_token        —— 对应 FastGPT API 知识库的 authorization（作为 Bearer token 校验）
      base_path         —— 对应 FastGPT API 知识库的 basePath（目录树顶层挂载点）
      preview_url_base  —— previewURL 目录下文件指向的外部地址前缀
    """
    __tablename__ = "mock_files"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_files_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19002)           # 端口（沿用 Mock 工具 190xx 段）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=False)   # 崩溃自愈：=1 时由 reconcile 拉起
    auth_token = Column(Text, default="test123")    # FastGPT authorization（Bearer）
    base_path = Column(Text, default="")            # FastGPT basePath
    preview_url_base = Column(Text, default="http://10.57.1.91:9998")  # previewURL 前缀
    creator = Column(Text, default="")


class MockSite(Base):
    """Mock 站点 Server 配置（FastGPT 通用知识库「网页链接」导入验证）

    比 MockFile 更薄：**没有任何站点专属字段**，只有名字/地址/备注/自愈四件套。
    原因是 FastGPT 的「网页链接」导入只需要一个 URL（+ 可选 CSS 选择器），其余全部由平台
    自动拼出——页面清单由服务端的 /config 端点回给平台，平台不存也不抄一份，
    避免"加了验证页却忘了改平台、界面上少一个可复制 URL"这种漂移。
    name 会作为站点首页标题透传（--site-name），便于在浏览器里确认端口归属。
    """
    __tablename__ = "mock_sites"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_sites_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为站点首页标题）
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19003)           # 端口（承接 19001 / 19002）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=False)   # 崩溃自愈：=1 时由 reconcile 拉起
    creator = Column(Text, default="")
