from sqlalchemy import Column, Integer, Text, ForeignKey, Boolean, Float, UniqueConstraint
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
    ssh_username = Column(Text, default="root")
    ssh_port = Column(Text, default="22")
    ssh_password = Column(Text, default="")
    gpu_type = Column(Text, default="")
    aicp_version = Column(Text, default="")
    ske = Column(Text, default="")
    scp = Column(Text, default="")
    creator = Column(Text, default="")
    remark = Column(Text, default="")
    # ---- 状态探测 ----
    probe_status = Column(Text, default="")       # online / offline / unknown
    probe_detail = Column(Text, default="")       # 失败原因等补充信息
    probed_at = Column(Text, default="")          # 最近一次探测时间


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
    # ---- 状态探测（每分钟更新状态/时延；每半小时探测能力）----
    probe_status = Column(Text, default="")       # online / offline / unknown
    latency_ms = Column(Integer, nullable=True)   # 最近一次时延（毫秒）
    probed_at = Column(Text, default="")          # 最近一次探测时间
    max_tokens = Column(Integer, nullable=True)         # 最大 tokens
    max_context = Column(Integer, nullable=True)        # 最大上下文
    vision = Column(Text, default="")             # 图片识别 yes/no/unknown
    function_call = Column(Text, default="")      # 工具调用 yes/no/unknown
    audio = Column(Text, default="")              # 音频识别 yes/no/unknown
    video = Column(Text, default="")              # 视频识别 yes/no/unknown
    reasoning = Column(Text, default="")          # 模型支持思考 yes/no/unknown
    reasoning_config = Column(Text, default="")   # 支持思考配置 yes/no/unknown
    capabilities_probed_at = Column(Text, default="")  # 能力探测时间


class HCI(Base):
    __tablename__ = "hci"
    id = Column(Integer, primary_key=True, autoincrement=True)
    link = Column(Text, default="")
    architecture = Column(Text, default="")
    hci_username = Column(Text, default="")
    hci_key = Column(Text, default="Test@123")
    backend_port = Column(Text, default="22")
    backend_username = Column(Text, default="root")
    backend_password = Column(Text, default="adminsangfornetwork")
    gateway = Column(Text, default="")
    netmask = Column(Text, default="")
    maintainer = Column(Text, default="")
    restriction = Column(Text, default="")
    remark = Column(Text, default="")
    # ---- 状态探测 ----
    probe_status = Column(Text, default="")       # online / offline / unknown
    probe_detail = Column(Text, default="")       # 失败原因
    probed_at = Column(Text, default="")          # 最近一次探测时间


class FastGPTEnv(Base):
    __tablename__ = "fastgpt_envs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    env_ip = Column(Text, default="")
    login_info = Column(Text, default="Admin@123")
    # SSH(后端)密码，与 login_info(FastGPT 管理员密码)分开：
    # 一键对接/部署走 SSH 用它，模型配置/环境探测走 FastGPT 登录用 login_info
    ssh_password = Column(Text, default="adminsangfornetwork")
    ssh_port = Column(Text, default="22345")    # SSH 端口（FastGPT 默认 22345）
    ssh_username = Column(Text, default="root")  # SSH 用户名（默认 root）
    login_username = Column(Text, default="root")  # FastGPT 前端登录用户名（默认 root）
    env_version = Column(Text, default="")
    sys_architecture = Column(Text, default="")
    maintainer = Column(Text, default="")
    hci_id = Column(
        Integer, ForeignKey("hci.id", ondelete="SET NULL"), nullable=True
    )
    # HCI 虚拟机 ID：部署时写入；老记录为空时由「关机/开机 / 释放环境」
    # 按 env_ip 反查后回填，避免每次都全量扫描 HCI 配置。
    hci_vm_id = Column(Text, default="")
    remark = Column(Text, default="")
    # ---- 环境探测（每半小时）----
    probe_status = Column(Text, default="")       # online / offline / unknown
    probed_at = Column(Text, default="")
    model_count = Column(Integer, nullable=True)      # 已配置模型数量
    dataset_count = Column(Integer, nullable=True)    # 知识库数量
    app_count = Column(Integer, nullable=True)        # 应用数量
    index_count = Column(Integer, nullable=True)      # 索引数量
    pod_version = Column(Text, default="")            # 后台 pod 版本（前 5 个镜像）
    # 全部容器镜像地址（JSON 数组字符串），列表「镜像」列悬停展示
    pod_images = Column(Text, default="")
    memory = Column(Integer, default=24)               # 部署内存（GB），用于容量告警
    # ---- 管理员口令校验（每 1 分钟，只试 Admin@123 / 123456 两种默认口令）----
    login_checked_at = Column(Text, default="")       # 最近一次口令校验时间
    login_check_detail = Column(Text, default="")     # 校验结论（正常 / 已自动更正 / 均失败）


class Database(Base):
    __tablename__ = "databases"
    id = Column(Integer, primary_key=True, autoincrement=True)
    db_type = Column(Text, default="")
    db_version = Column(Text, default="")
    link = Column(Text, default="")
    login_info = Column(Text, default="")
    maintainer = Column(Text, default="")
    remark = Column(Text, default="")
    # ---- 连通性探测（TCP 端口，未知端口类型退化为 ICMP）----
    probe_status = Column(Text, default="")       # online / offline / unknown
    probe_detail = Column(Text, default="")       # 失败原因等补充信息
    probed_at = Column(Text, default="")          # 最近一次探测时间


class FastGPTAutoUpdateConfig(Base):
    """FastGPT 定时自动更新配置"""
    __tablename__ = "fastgpt_auto_update_configs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    env_ip = Column(Text, default="", nullable=False)
    enabled = Column(Integer, default=1)  # 0=禁用, 1=启用，新增默认启用
    cron_hour = Column(Integer, default=3)  # 定时小时，默认凌晨3点
    cron_minute = Column(Integer, default=0)  # 定时分钟
    branch = Column(Text, default="release")  # 代码分支渠道：release（日包 daily-*）/ main（main-*）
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
    keep_running = Column(Boolean, default=True)   # 崩溃自愈：=1 时由主管自动拉起（默认开启）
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
    keep_running = Column(Boolean, default=True)   # 崩溃自愈：=1 时由主管自动拉起（默认开启）
    enable_mcp = Column(Boolean, default=True)     # 是否挂载 MCP 形态（/mcp）
    enable_http = Column(Boolean, default=True)    # 是否挂载 HTTP 工具形态（/http/... 与 /openapi.json）
    enable_https = Column(Boolean, default=False)  # 是否以 HTTPS 服务（自签证书，同端口）
    mcp_auth = Column(Text, default="none")        # 本实例 MCP 端点鉴权形态: none/bearer/basic
    # 额外启动参数（空格分隔的 `--flag value` 对）：只放行白名单内的 MCP 传输/目录/凭据开关，
    # 由 mock_manager.parse_tool_extra_args 解析校验后透传给 mock_tool_server。
    # 用途：transport(sse/streamable/none)、catalog(default/empty/five) 只能启动时固定，
    # 没有这一列的话平台起的实例永远是默认变体。
    extra_args = Column(Text, default="")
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
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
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
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
    creator = Column(Text, default="")


class MockLdap(Base):
    """Mock LDAP Server 配置（FastGPT SSO「成员/组织同步」验证）

    与前三类 Mock 的区别：它要生成的**数据本身就是配置**。同一实例固定 seed 起起来，
    目录内容完全确定，因此「这次导入的部门为什么是这几个」永远能复现；改 seed 就换一套
    多元化数据（多层级部门、同名部门、含逗号的名字、空部门、无/多部门用户、Unicode 与
    需要 DN 转义的显示名）。

    字段只承载「生成什么数据」与「怎么连进来」，**不含任何目标环境信息**：
    - FastGPT 侧要同步的是哪个环境、用哪种成员关系模式、SSO 用哪个镜像，都随
      「接入清单」按需生成（见 routers/mock_ldap.py 的 /checklist），因为那是"这次要接哪个
      环境"的选择，不是这条配置的固有属性；把目标环境写进配置行只会让同一份数据被复制成
      多行，改一次环境就要改所有行。
    - bind_password 存在库里（明文，与 mock_files.auth_token 同级别），它只是给验证用的
      假口令，不是任何真实账号的凭证。平台的列表接口照原样回吐以便在表单里编辑（与
      mock_files.auth_token 一致），但**Mock 服务端的 /config 控制端点不回吐它**——
      口令该由平台读自己的库拿到，实例不必成为它的第二个出口。
    """
    __tablename__ = "mock_ldaps"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_ldaps_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为实例名透传给服务端）
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19004)           # 端口（承接 19001 / 19002 / 19003）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
    # ---- 目录形态 ----
    base_dn = Column(Text, default="dc=example,dc=com")                    # 目录根
    bind_dn = Column(Text, default="cn=fastgpt-sync,dc=example,dc=com")     # 绑定 DN（须落在 base_dn 下）
    bind_password = Column(Text, default="")                                # 绑定口令（空=允许匿名绑定）
    # ---- 数据生成（同 seed 同数据）----
    user_count = Column(Integer, default=20)        # 随机用户数（边界用例另计）
    org_count = Column(Integer, default=0)          # 部门数（0=按用户数自动）
    org_depth = Column(Integer, default=3)          # 部门树最大层数
    seed = Column(Integer, default=20260930)        # 随机种子
    edge_cases = Column(Boolean, default=True)      # 是否生成边界用例数据
    multi_dept_ratio = Column(Float, default=0.1)   # 用户兼任多部门的比例（0~1）
    inactive_ratio = Column(Float, default=0.05)    # 离职/停用账号比例（0~1，写入 enabled=false）
    latency_ms = Column(Integer, default=0)         # 每请求统一延迟（毫秒，0=不模拟）
    error_rate = Column(Float, default=0.0)         # 请求按此概率直接失败（0~1，故障注入）
    # ---- 传输 ----
    enable_tls = Column(Boolean, default=False)     # =1 时以 ldaps:// 服务（自签证书）
    # ---- 一键对接 FastGPT（同步配置）----
    sync_enabled = Column(Boolean, default=False)          # 定时同步开关
    sync_interval_minutes = Column(Integer, default=0)     # 同步频率（分钟；0=仅手动同步）
    sync_env_id = Column(Integer, default=None)            # 对接的 FastGPT 环境
    sync_mode = Column(Text, default="user_attribute")     # 成员关系模式（对接时固化）
    creator = Column(Text, default="")


class MockDingtalk(Base):
    """Mock 钉钉 Server 配置（钉钉「通讯录同步」验证）

    与 MockLdap 同属「SSO/组织同步」这一族，但说的协议是钉钉开放平台的 HTTP 接口，
    字段因此分成三组：
      1) **生成什么数据**：root_name / user_count / dept_count / dept_depth /
         multi_dept_ratio / inactive_ratio / seed / edge_cases。同一 seed 与参数 ⇒
         每次启动生成完全一致的组织（可反复对拍），人员按 multi_dept_ratio 随机
         分配到多个部门。
      2) **怎么连进来**：app_key / app_secret（/gettoken 与 oauth2/accessToken 的凭证）、
         require_token（业务接口是否校验 access_token）。
      3) **怎么给被测程序制造压力**：page_size / max_page_size（验证翻页）、
         latency_ms（验证超时）、error_rate（验证重试）。

    app_secret 与 mock_files.auth_token 同级别：只是给验证用的假凭证，不是任何真实
    应用的密钥。平台列表接口照原样回吐以便在表单里编辑，但**实例 /config 不回吐**。
    """
    __tablename__ = "mock_dingtalks"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_dingtalks_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为实例名透传）
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19005)           # 端口（承接 19001~19004）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
    # ---- 数据生成（同 seed 同数据）----
    root_name = Column(Text, default="Mock 科技有限公司")  # 根部门（企业）名称
    user_count = Column(Integer, default=20)        # 人员数量
    dept_count = Column(Integer, default=10)        # 部门数量（不含根部门）
    dept_depth = Column(Integer, default=3)         # 部门树最大层数
    multi_dept_ratio = Column(Float, default=0.1)   # 一人多部门比例 0~1
    inactive_ratio = Column(Float, default=0.05)    # 离职/停用比例 0~1
    seed = Column(Integer, default=20261010)        # 随机种子
    edge_cases = Column(Boolean, default=True)      # 是否生成边界用例数据
    # ---- 凭证 ----
    app_key = Column(Text, default="dingmockappkey")
    app_secret = Column(Text, default="dingmockappsecret")
    require_token = Column(Boolean, default=False)  # =1 时业务接口校验 access_token
    # ---- 分页与故障注入 ----
    page_size = Column(Integer, default=20)         # 未传 size 时的默认分页大小
    max_page_size = Column(Integer, default=100)    # 单页条数上限
    latency_ms = Column(Integer, default=0)         # 统一响应延迟
    error_rate = Column(Float, default=0.0)         # 故障注入比例 0~1
    # ---- 一键对接 FastGPT（同步配置）----
    sync_enabled = Column(Boolean, default=False)          # 定时同步开关
    sync_interval_minutes = Column(Integer, default=0)     # 同步频率（分钟；0=仅手动同步）
    sync_env_id = Column(Integer, default=None)            # 对接的 FastGPT 环境
    creator = Column(Text, default="")


class MockSync(Base):
    """Mock 企业微信 / 飞书「通讯录同步」Server 配置（provider 区分）

    与 MockLdap / MockDingtalk 同属「SSO/组织同步」一族，扮演的是**厂商原生开放平台**
    （sso-service 会直接调用它），因此字段按 provider 分成公共与专属两组：

      · 公共：数据生成（root_name / user_count / dept_count / dept_depth /
        multi_dept_ratio / inactive_ratio / seed / edge_cases）、分页与故障注入
        （page_size / max_page_size / latency_ms / error_rate）、require_token。
      · 企微（provider=wecom）：corp_id / agent_id / app_secret（应用凭证，换 token 拉
        可见部门）/ sync_secret（通讯录同步凭证，换 token 拉成员）/ visible_ratio
        （应用可见范围，隐藏整棵子树；只属于不可见部门的成员同步时被丢弃）。
      · 飞书（provider=feishu）：app_id / app_secret（tenant_access_token）。

    app_secret / sync_secret 与 mock_files.auth_token 同级别：只是给验证用的假凭证，
    平台列表接口照原样回吐以便在表单里编辑，但**实例 /config 不回吐**。

    注意：sso-service 的飞书通讯录接口地址是写死的（open.feishu.cn），本 Mock 的飞书
    同步接口因此只用于 curl / 自建脚本对拍；一键对接对飞书只接管登录链路。
    """
    __tablename__ = "mock_syncs"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_syncs_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为实例名透传）
    provider = Column(Text, default="wecom")        # wecom | feishu
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19006)           # 端口（承接 19001~19005；两 provider 各起一行时改端口）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
    # ---- 数据生成（同 seed 同数据）----
    root_name = Column(Text, default="Mock 科技有限公司")  # 根部门（企业）名称
    user_count = Column(Integer, default=20)        # 人员数量
    dept_count = Column(Integer, default=10)        # 部门数量（不含根部门）
    dept_depth = Column(Integer, default=3)         # 部门树最大层数
    multi_dept_ratio = Column(Float, default=0.1)   # 一人多部门比例 0~1
    inactive_ratio = Column(Float, default=0.05)    # 离职/停用比例 0~1（不下发给同步）
    seed = Column(Integer, default=20261010)        # 随机种子
    edge_cases = Column(Boolean, default=True)      # 是否生成边界用例数据
    # ---- 凭证 ----
    corp_id = Column(Text, default="mockcorp")          # 企微 corpid
    agent_id = Column(Text, default="1000002")          # 企微 agentid
    app_id = Column(Text, default="mockfeishuappid")    # 飞书 app_id
    app_secret = Column(Text, default="mock-app-secret")   # 应用 secret（企微/飞书共用）
    sync_secret = Column(Text, default="mock-sync-secret")  # 企微通讯录同步 secret
    require_token = Column(Boolean, default=True)   # =1 时业务接口校验 token（真厂商总是校验）
    # ---- 企微可见范围 ----
    visible_ratio = Column(Float, default=0.7)      # 应用可见部门比例 0~1（隐藏整棵子树）
    # ---- 分页与故障注入 ----
    page_size = Column(Integer, default=20)         # 未传 size 时的默认分页大小
    max_page_size = Column(Integer, default=100)    # 单页条数上限
    latency_ms = Column(Integer, default=0)         # 统一响应延迟
    error_rate = Column(Float, default=0.0)         # 故障注入比例 0~1
    # ---- 一键对接 FastGPT（同步配置）----
    sync_enabled = Column(Boolean, default=False)          # 定时同步开关
    sync_interval_minutes = Column(Integer, default=0)     # 同步频率（分钟；0=仅手动同步）
    sync_env_id = Column(Integer, default=None)            # 对接的 FastGPT 环境
    creator = Column(Text, default="")


class MockOAuth2(Base):
    """Mock OAuth 2.0 IdP 配置（FastGPT SSO / 通用 OAuth2 登录验证）

    扮演标准 OAuth2 授权服务器：authorize -> 302 code，token -> access_token，
    userinfo -> 用户信息。FastGPT 侧由 fastgpt-sso 的 oauth2 provider 消费。

    字段分三组：
      1) 实例：name / host / port / description / keep_running / creator；
      2) 协议：client_id / client_secret / scope / token_ttl / code_ttl / require_secret；
      3) 登录用户：default_user + users_json（JSON 数组，每项
         {username, memberName, contact, avatar}）。

    client_secret 与 mock_files.auth_token 同级别：只是给验证用的假凭证，平台列表接口
    照原样回吐以便在表单里编辑，但实例 /config 不回吐。users_json 同理只是测试数据。
    授权 URL 上追加 `?user=<username>` 可指定本次登录的 mock 用户，便于同实例验证多账号。
    """
    __tablename__ = "mock_oauth2s"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_oauth2s_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为实例名透传）
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19007)           # 端口（承接 19001~19006）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=True)    # 崩溃自愈：=1 时由 reconcile 拉起（默认开启）
    # ---- 协议 ----
    client_id = Column(Text, default="fastgpt-qa")
    client_secret = Column(Text, default="qa-secret")
    scope = Column(Text, default="openid profile email")
    token_ttl = Column(Integer, default=3600)       # access_token 有效期（秒）
    code_ttl = Column(Integer, default=300)         # 授权 code 有效期（秒）
    require_secret = Column(Boolean, default=True)  # token 交换是否校验 client_secret
    # ---- 登录用户 ----
    default_user = Column(Text, default="qa-user")
    users_json = Column(Text, default='[{"username":"qa-user","memberName":"QA User","contact":"qa-user@example.com","avatar":""},{"username":"qa-user-2","memberName":"QA User 2","contact":"qa-user-2@example.com","avatar":""}]')
    creator = Column(Text, default="")


class KBRepoConfig(Base):
    """代码知识库（GitNexus 图谱索引）仓库配置。

    checkout_dir 为空时使用 <kb_data_dir>/checkouts/<name>（流水线可 fetch+reset 独占同步）；
    指向外部目录（如开发者本地仓）时 git_sync 降级为只读——只记录 HEAD、不碰工作区，
    索引重建仍原地写入该目录的 .gitnexus/。
    """
    __tablename__ = "kb_repo_configs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, unique=True, nullable=False)          # 仓库标识，如 agent-builder
    repo_url = Column(Text, default="")                        # git clone 地址
    branch = Column(Text, default="main")
    checkout_dir = Column(Text, default="")                    # 空=数据目录下默认检出
    enabled = Column(Integer, default=1)                      # 定时任务开关
    cron_hour = Column(Integer, default=3)                    # 每日索引刷新时刻
    cron_minute = Column(Integer, default=0)
    include_pro = Column(Integer, default=1)                  # 嵌套 submodule(pro) 是否同步（agent-builder 需 FastGPT+pro 全量）
    max_retry = Column(Integer, default=3)                    # 可重试失败的自动重试上限
    workers = Column(Integer, default=8)                      # gitnexus analyze --workers
    embeddings_enabled = Column(Integer, default=1)           # analyze --embeddings：重建语义嵌入
    embedding_model_id = Column(                              # 启用嵌入时选定的平台 embedding 模型（空=回落全局 settings）
        Integer, ForeignKey("models.id", ondelete="SET NULL"), nullable=True
    )
    cross_repo = Column(Integer, default=1)                   # 是否加入 GitNexus 跨库组（group sync 参与成员）
    last_group_sync = Column(Text, default="")               # 最近一次被纳入 group sync 的时间（状态展示）
    group_name = Column(Text, default="")                    # 所属命名跨库组（空=单库任务；同名=同批跨库）
    schedule_mode = Column(Text, default="daily")            # daily=每天定时 | interval=每隔一段时间
    interval_minutes = Column(Integer, default=0)            # interval 模式的重建间隔（分钟）
    gitlab_project_id = Column(Text, default="")              # 产物仓 project id，空=用全局配置
    artifact_repo_url = Column(Text, default="")              # orphan 分支兜底推送地址（可空）
    last_status = Column(Text, default="never")               # never|running|success|partial|failed
    last_synced_commit = Column(Text, default="")
    last_indexed_commit = Column(Text, default="")
    last_run_time = Column(Text, default="")
    creator = Column(Text, default="")
    created_at = Column(Text, default="")
    remark = Column(Text, default="")
    # ---- MCP 接入网关（gitnexus mcp --http 常驻，跨机可达）----
    mcp_enabled = Column(Integer, default=0)        # 期望常驻开关：reconcile 依此在开机时重建网关
    mcp_port = Column(Integer, default=0)           # 分配的专用端口（0=未分配）
    mcp_token = Column(Text, default="")            # Bearer 鉴权 token（首次启动生成并持久化）
    mcp_status = Column(Text, default="stopped")    # running|stopped|error（实况探测回写）
    # ---- MCP 服务快照（读写分离：analyze 只写构建槽，网关读这份不被写的拷贝）----
    snapshot_status = Column(Text, default="")      # ''=从未发布|ready|failed（最近一次发布结果）
    snapshot_at = Column(Text, default="")          # 最近一次发布成功时间
    snapshot_commit = Column(Text, default="")      # 快照内 meta.json.lastCommit（=网关实际服务的版本）
    snapshot_bytes = Column(Integer, default=0)     # 快照实际占用字节（不含 analyze 解析缓存）
    # ---- 统一网关用：这台图谱"适合查什么"（自然语言，模型据此在多图谱间选版本）----
    scene = Column(Text, default="")                # 应用场景说明，如"1.6 分支线上问题排查，含 pro 模块"


class KbGatewayState(Base):
    """代码图谱统一网关（mcp/kb-gateway）服务状态：全局单实例，固定 id=1。

    与 `DefectMcpState` 同构：端口/令牌跨重启稳定，reconcile 依 enabled 决定开机是否拉起。
    与 KBRepoConfig 上的每仓 MCP 状态的关系是"聚合层 / 被聚合层"：
    各仓网关照旧单独托管，统一网关只是在 127.0.0.1 上把它们并成一个客户端入口。
    """
    __tablename__ = "kb_gateway_state"
    id = Column(Integer, primary_key=True)
    enabled = Column(Integer, default=0)        # 期望常驻开关（1=开机自愈拉起）
    port = Column(Integer, default=0)           # 实际监听端口（0=未分配）
    token = Column(Text, default="")            # 服务级 Bearer 令牌（首启生成并持久化）
    status = Column(Text, default="stopped")    # running|stopped|error（实况探测回写）
    started_at = Column(Text, default="")
    updated_at = Column(Text, default="")


class KBRunRecord(Base):
    """知识库流水线单次执行记录：phase 状态机 + 失败分类 + GitLab 产物地址。"""
    __tablename__ = "kb_run_records"
    id = Column(Integer, primary_key=True, autoincrement=True)
    repo_id = Column(Integer, ForeignKey("kb_repo_configs.id", ondelete="CASCADE"), nullable=False)
    trigger = Column(Text, default="manual")                  # cron|manual|retry|manual_full
    status = Column(Text, default="pending")                  # pending|running|success|partial|failed
    phase = Column(Text, default="queued")                    # git_sync|staleness|analyze|publish|cleanup|snapshot|done
    mode = Column(Text, default="auto")                       # auto|incremental|full|reembed|noop|repair_fts（实际执行值）
    before_commit = Column(Text, default="")                  # 本次开始前的 indexed commit
    after_commit = Column(Text, default="")                   # 同步后仓库 HEAD
    indexed_commit = Column(Text, default="")                 # 完成后 meta.json.lastCommit
    started_at = Column(Text, default="")
    finished_at = Column(Text, default="")
    duration_sec = Column(Integer, default=0)
    error_kind = Column(Text, default="")                     # network|git|analyzer|analyzer_timeout|lock|disk|memory|swap|publish|embedding_pk
    error_message = Column(Text, default="")
    log_path = Column(Text, default="")                       # JSONL 全量日志
    retry_count = Column(Integer, default=0)
    submodule_partial = Column(Integer, default=0)            # submodule 同步降级但主仓继续
    publish_status = Column(Text, default="")                 # pushed|skipped|failed
    artifact_url = Column(Text, default="")                   # GitLab 包下载地址
    percent = Column(Integer, default=0)                       # 0-100 整体进度（analyze 段用 gitnexus 真实百分比折算）
    detail = Column(Text, default="")                          # 进度明细，如 Parsing 1234/5000 files
    creator = Column(Text, default="")                         # 手动触发人；定时/重试为空
    created_at = Column(Text, default="")


class TaskRun(Base):
    """平台后台任务（部署 / 更新 / 监控注入 / LDAP 对接 / 释放环境）的统一流水。

    过去这些长任务都挂在请求的 SSE 流上：刷新页面或断网 → 连接断 → 生成器被 close，
    部署直接中止。这里把执行搬到 daemon 线程，请求只负责建任务并立刻返回 task_id；
    页面（含右下角任务面板）轮询 task_runs + JSONL 日志，随时可离开、重进。

    日志写 `data/task_logs/task_<id>.jsonl`，每行一个事件（同 SSE 的日志结构）。
    `status`：queued|running|success|failed|interrupted（服务重启时把在跑的标为 interrupted）。
    """
    __tablename__ = "task_runs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    kind = Column(Text, default="")             # bello_deploy|fastgpt_deploy|auto_update|auto_update_run|monitor_inject|ldap_apply|env_release
    title = Column(Text, default="")            # 任务名称（人读）
    target = Column(Text, default="")           # 目标环境 IP / 配置名
    operator = Column(Text, default="")         # 任务创建者
    status = Column(Text, default="queued")
    phase = Column(Text, default="")            # 当前阶段（可选）
    percent = Column(Integer, default=0)        # 0-100（可选）
    message = Column(Text, default="")          # 最近一条日志（列表卡片直接显示）
    error = Column(Text, default="")
    log_path = Column(Text, default="")
    created_at = Column(Text, default="")
    started_at = Column(Text, default="")
    finished_at = Column(Text, default="")
    # ---- 断点续跑（2026-12 阶段机）----
    checkpoint = Column(Text, default="")      # 阶段断点 JSON（bello 部署等流水线任务）
    payload = Column(Text, default="")         # 原始请求 JSON（重试时按它重建流水线参数）
    parent_task_id = Column(Integer, nullable=True)   # 重试来源任务


class DefectMcpState(Base):
    """缺陷单 MCP（create-td/mcp）服务状态：全局单实例，固定 id=1。

    KB 的 MCP 是“每仓一个网关”，故令牌/端口存在 KBRepoConfig 行上；这个服务只有一份，
    所以单行挂状态。端口与令牌跨重启保持稳定，reconcile 依 enabled 决定开机是否拉起。
    令牌是**服务级**的（不区分用户）：只拦“谁能连这个端口”，身份仍由调用方自带的 IPD token 决定。
    """
    __tablename__ = "defect_mcp_state"
    id = Column(Integer, primary_key=True)
    enabled = Column(Integer, default=0)        # 期望常驻开关（1=开机自愈拉起）
    port = Column(Integer, default=0)           # 实际监听端口（0=未分配）
    token = Column(Text, default="")           # 服务级 X-MCP-Auth 令牌（首启生成并持久化）
    status = Column(Text, default="stopped")    # running|stopped|error（实况探测回写）
    started_at = Column(Text, default="")
    updated_at = Column(Text, default="")


class ScanConfig(Base):
    """扫描定时配置（i18n 扫描与代码 review 扫描共用，pipeline_code 区分）。

    与 kb_repo_configs / fastgpt_auto_update_configs 同一形态：配置持久化在库、调度器
    据库重建 job，页面刷新与多用户拿到同一份配置，不依赖前端定时器。“下次预计
    执行时间”不落库，由调度器 get_jobs() 现取，避免库里多一份与 APScheduler 不一致的副本。

    review 侧一行 = 一个扫描任务（一任务一仓），与代码图谱的“同步任务”同形态；
    i18n 侧仍是单行语义，多行化对它无影响。
    """
    __tablename__ = "scan_configs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    pipeline_code = Column(Text, default="agent-builder-review", nullable=False)
    name = Column(Text, default="", nullable=False)
    # 本任务扫哪个仓：= kb_repo_configs.name，也是图谱快照目录名
    repo_name = Column(Text, default="agent-builder", nullable=False)
    enabled = Column(Integer, default=0)                    # 0=关闭, 1=启用定时
    schedule_mode = Column(Text, default="daily")          # daily=固定时刻 | interval=按间隔
    cron_hour = Column(Integer, default=2)                  # 默认凌晨 02:00（避开图谱索引 03:00 同刻抢资源）
    cron_minute = Column(Integer, default=0)
    interval_minutes = Column(Integer, default=0)           # interval 模式间隔（分钟）
    scan_branch = Column(Text, default="main")
    targets = Column(Text, default="")                     # CSV；空=沿用手动默认全部目标
    languages = Column(Text, default="zh-CN,zh-Hant,en")
    exclusion_rules = Column(Text, default="")             # CSV；空=沿用全部（i18n 侧语义）
    ai_enabled = Column(Boolean, default=False)
    ai_model_id = Column(Integer, ForeignKey("models.id", ondelete="SET NULL"), nullable=True)
    # ---- 只扫合入内容：本仓合入与上游 submodule 合入各自独立开关 ----
    diff_local_commits = Column(Integer, default=1)        # 1=只扫上次扫描点之后的本仓变更
    diff_upstream_submodule = Column(Integer, default=1)   # 1=只扫 gitlink 变动带入的 FastGPT/pro 变更（界面口径=“包含 submodule”）
    # ---- commit 窗口：决定 base..head 怎么取 ----
    # since_last=上一任务截止 commit..最新 | recent_n=最近 N 条 | range=指定 commit 区间
    window_mode = Column(Text, default="since_last")
    window_recent = Column(Integer, default=20)            # recent_n 模式的 X
    window_from_commit = Column(Text, default="")          # range 模式起点（支持短 sha 前缀）
    window_to_commit = Column(Text, default="")            # range 模式终点；空=快照最新
    # ---- agent 检视：执行工具与模型路由（空=沿用 review_agent_settings 全局值）----
    agent_tool = Column(Text, default="claude")            # claude|csc
    # 任务绑定的平台开放 API Key：仅用于归属与外部触发鉴权，不注入 CLI。
    # 空 = 任何持有有效开放密钥的调用方都可触发；非空 = 只认这一把。
    api_key_id = Column(Integer, nullable=True)
    agent_model = Column(Text, default="")                 # 模型路由名，如 glm-5.2-router
    # ---- 最近一次自动执行结果（skipped=无变更或撞车，不算失败）----
    last_task_id = Column(Integer, nullable=True)
    last_run_time = Column(Text, default="")
    last_run_status = Column(Text, default="never")        # never|running|success|failed|skipped
    last_error = Column(Text, default="")                  # 失败/跳过原因摘要
    creator = Column(Text, default="")
    created_at = Column(Text, default="")
    remark = Column(Text, default="")


class ReviewAgentSetting(Base):
    """代码 review 的 agent CLI 运行配置（单行）。

    固定「跟随本机登录」：子进程不注入任何 ANTHROPIC_*，直接用后端进程环境与
    ~/.claude 登录态（Windows 本机 Claude Code / Linux 上已 claude login 都一样）。
    落库的是跨平台差异最大的一项——CLI 可执行文件路径；留空则按 PATH 自动探测，
    界面另有“一键探测”按 PATH / npm 全局 / 常见安装目录找出来再手选。
    """
    __tablename__ = "review_agent_settings"
    id = Column(Integer, primary_key=True, autoincrement=True)
    tool = Column(Text, default="claude")           # 默认检视工具
    # CLI 绝对路径：Windows 常是 ...\npm\claude.cmd，Linux 常是 /usr/local/bin/claude；
    # 空=按 tool 名在 PATH 里探测（后端进程 PATH 不包含 npm 全局 bin 时才需要显式配置）
    executable = Column(Text, default="")
    permission_flag = Column(Text, default="--dangerously-skip-permissions")
    timeout_seconds = Column(Integer, default=1800)  # 单次 agent 子进程超时
    updated_at = Column(Text, default="")
    updater = Column(Text, default="")


class LicensePlatformSetting(Base):
    """SF-FastGPT 产品授权的授权平台配置（单行）。

    部署后授权（周期部署自动 / 环境列表手动）用它对授权平台申请、激活并下载 .lic，
    再导入部署好的 FastGPT。平台侧走 tlx 同款 HMAC 签名（platform_type + key），
    身份由授权平台发放；SF-FastGPT 的模板参数（配额/功能开关）在这里给全局默认值。
    """
    __tablename__ = "license_platform_settings"
    id = Column(Integer, primary_key=True, autoincrement=True)
    enabled = Column(Integer, default=1)                   # 总开关：关闭则跳过部署后自动授权
    base_url = Column(Text, default="https://200.200.4.21:4431")
    platform_type = Column(Text, default="")               # 授权平台发放的 HMAC 身份
    platform_key = Column(Text, default="")                # HMAC 密钥（hex）
    session_cookie = Column(Text, default="")              # 临时：浏览器 lic_sid（HMAC 身份到位前走 Web 口）
    product = Column(Text, default="SF-FastGPT")
    version = Column(Text, default="1.0.3")
    customer = Column(Text, default="hlf")
    duration_months = Column(Integer, default=3)           # 授权有效期：申请当天起 N 个月
    max_users = Column(Text, default="unlimited")
    max_apps = Column(Text, default="unlimited")
    max_datasets = Column(Text, default="unlimited")
    feature_sso = Column(Integer, default=1)
    feature_pay = Column(Integer, default=1)
    feature_custom_templates = Column(Integer, default=1)
    feature_dataset_enhance = Column(Integer, default=1)
    feature_batch_eval = Column(Integer, default=1)
    feature_ha = Column(Integer, default=1)
    updated_at = Column(Text, default="")
    updater = Column(Text, default="")


class I18nScanTask(Base):
    """固定 agent-builder 中英文扫描任务的执行记录。"""
    __tablename__ = "i18n_scan_tasks"
    id = Column(Integer, primary_key=True, autoincrement=True)
    task_no = Column(Text, unique=True, nullable=False)
    pipeline_code = Column(Text, default="agent-builder-i18n", nullable=False)
    pipeline_name = Column(Text, default="agent-builder 中英文扫描", nullable=False)
    repository = Column(Text, default="https://git.sangfor.com/aipaas/apps/agent-builder", nullable=False)
    scan_branch = Column(Text, default="main", nullable=False)
    scan_languages = Column(Text, default="zh-CN,zh-Hant,en", nullable=False)
    # 本次任务启用的排除规则 id（CSV）；空=沿用全部规则
    enabled_exclusions = Column(Text, default="", nullable=False)
    ai_enabled = Column(Boolean, default=False, nullable=False)
    ai_model_id = Column(Integer, ForeignKey("models.id", ondelete="SET NULL"), nullable=True)
    commit_hash = Column(Text, default="")
    trigger = Column(Text, default="manual", nullable=False)   # manual|cron|run_now
    config_id = Column(Integer, ForeignKey("scan_configs.id", ondelete="SET NULL"), nullable=True)
    scan_mode = Column(Text, default="full", nullable=False)   # full|diff（diff=只扫合入内容）
    base_commit = Column(Text, default="")                     # diff 起点；空=首次，退化为全量
    # 本次窗口模式（建任务时从配置快照下来）：since_last 的成败才推进续扫基准，
    # recent_n/range 是显式补扫，不能把 last_scanned_head 带偏。空=旧数据，按 since_last 处理。
    window_mode = Column(Text, default="")
    # range 模式锁定的结束提交：排队期间快照可能推进，执行时按这个提交而不是新的 HEAD。
    window_head = Column(Text, default="")
    # 两条合入轴各自独立开关（建任务时从配置快照下来，保证任务可复现、不受后续改配置影响）
    diff_local = Column(Integer, default=1)                    # 1=只扫本仓 base..HEAD 的合入
    diff_upstream = Column(Integer, default=1)                 # 1=只扫 gitlink 变动带入的上游合入
    # review 任务归属仓 + 本次实际使用的 agent 工具/模型（同样建时快照，便于事后复现）
    repo_name = Column(Text, default="", nullable=False)
    agent_tool = Column(Text, default="", nullable=False)
    agent_model = Column(Text, default="", nullable=False)
    # ---- review 一提交一任务：父任务=窗口，子任务=单个提交；覆盖度决定父任务能否 success ----
    parent_task_id = Column(Integer, nullable=True)          # 子任务指向窗口父任务；父任务为空
    commit_subject = Column(Text, default="")                # 子任务：该提交的标题
    commit_index = Column(Integer, default=0)                # 子任务在窗口内的序号
    commit_total = Column(Integer, default=0)                # 父任务：窗口内提交单元总数
    coverage_files = Column(Integer, default=0)              # 已覆盖文件数
    coverage_total = Column(Integer, default=0)              # 应覆盖文件数
    coverage_json = Column(Text, default="")                 # 文件级覆盖明细（见 tools.review_units）
    status = Column(Text, default="queued", nullable=False)
    stage = Column(Text, default="queued", nullable=False)
    progress = Column(Integer, default=0, nullable=False)
    scanned_files = Column(Integer, default=0, nullable=False)
    total_files = Column(Integer, default=0, nullable=False)
    issue_count = Column(Integer, default=0, nullable=False)
    deterministic_issue_count = Column(Integer, default=0, nullable=False)
    ai_issue_count = Column(Integer, default=0, nullable=False)
    page_coverage = Column(Text, default="")
    error_message = Column(Text, default="")
    created_at = Column(Text, default="", nullable=False)
    started_at = Column(Text, default="")
    finished_at = Column(Text, default="")
    creator = Column(Text, default="")


class I18nScanIssue(Base):
    """扫描结果按页面使用实例保存，保留代码位置和语言切换结论。"""
    __tablename__ = "i18n_scan_issues"
    id = Column(Integer, primary_key=True, autoincrement=True)
    task_id = Column(Integer, ForeignKey("i18n_scan_tasks.id", ondelete="CASCADE"), nullable=False)
    # Scan target group: agent-builder / FastGPT-UI / FastGPT-engine / pro. Enables source-based filtering.
    target = Column(Text, default="agent-builder", nullable=False)
    severity = Column(Text, default="warning", nullable=False)
    issue_type = Column(Text, default="", nullable=False)
    detail = Column(Text, default="", nullable=False)
    # User-facing conclusion. Keep language_status as a legacy compatibility
    # column for databases and older clients created before this rename.
    scan_result = Column(Text, default="疑似问题", nullable=False)
    language_status = Column(Text, default="unknown", nullable=False)
    page_path = Column(Text, default="")
    # 页面 → … import … → 问题文件的最短引用链路，供人工实地验证时免搜索下钻
    import_chain = Column(Text, default="")
    code_location = Column(Text, default="")
    translation_key = Column(Text, default="")
    zh_value = Column(Text, default="")
    en_value = Column(Text, default="")
    zh_hant_value = Column(Text, default="")
    ai_result = Column(Text, default="待分析")
    issue_status = Column(Text, default="open", nullable=False)
    evidence = Column(Text, default="")
    # ---- 报表要素：按是否涉及界面分层填写，填不实的写“证据不足：<原因>”并置 confidence ----
    seq_no = Column(Integer, default=0)                     # 任务内稳定序号（导出与界面同口径）
    surface_kind = Column(Text, default="")                 # ui|backend|both（由调用点路径机械判定）
    expected_symptom = Column(Text, default="")             # 预期现象
    repro_path = Column(Text, default="")                   # 界面复现路径；后端类写触发入口或“不适用（后端链路）”
    backend_entry = Column(Text, default="")                # 后端触发入口（接口/任务/调用链）
    impact = Column(Text, default="")                       # 关联影响（技术口径）
    plain_summary = Column(Text, default="")                # 一句话白话：谁在什么场景遇到什么
    business_impact = Column(Text, default="")              # 业务影响：功能/流程/用户会怎样
    affected_entries = Column(Text, default="")             # 受影响的接口/页面/业务流程
    code_snippet = Column(Text, default="")                 # 关键代码片段（带行号）
    confidence = Column(Text, default="已证")                # 已证|待证
    created_at = Column(Text, default="", nullable=False)


class ApiKey(Base):
    """开放 API 密钥：外部系统用 X-API-Key 调用 /api/open/*。

    只存 SHA-256 哈希与可辨识前缀，明文仅在创建时返回一次；吊销=删除记录。
    """
    __tablename__ = "api_keys"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="", nullable=False)
    prefix = Column(Text, default="", index=True)          # abk_xxxxxxxx（列表展示用，不可用于鉴权）
    key_hash = Column(Text, unique=True, nullable=False)
    enabled = Column(Integer, default=1)
    created_at = Column(Text, default="")
    creator = Column(Text, default="")
    last_used_at = Column(Text, default="")


class VmaTrialConfig(Base):
    """FastGPT 周期部署任务（可建多条，每条一个 APScheduler job）。

    原先只允许一行配置；现在页面按任务列表展示，每条记录独立调度、独立目标 IP。
    「是否删除旧机器」不是配置项：每次执行都按目标 IP 检测，有就删、没有就继续。
    """
    __tablename__ = "vma_trial_configs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                         # 周期任务名称
    creator = Column(Text, default="")                      # 创建人姓名：部署时用作 HCI 虚拟机分组/文件夹
    enabled = Column(Integer, default=0)                    # 0=关闭, 1=启用定时
    schedule_mode = Column(Text, default="daily")          # daily=固定时刻 | interval=按间隔
    cron_hour = Column(Integer, default=3)                 # 默认凌晨 03:00（避开 02:00 review）
    cron_minute = Column(Integer, default=0)
    interval_minutes = Column(Integer, default=0)
    # ---- 部署来源 ----
    channel = Column(Text, default="release")              # main=主干 | release=发布分支
    hci_id = Column(Integer, nullable=True)
    target_ip = Column(Text, default="")
    # 同 IP 找到旧机时的处理：1=关全部并删除（默认），0=只关机、保留虚拟机
    delete_old_vm = Column(Integer, default=1)
    cpu = Column(Integer, default=12)
    memory = Column(Integer, default=24)
    ssh_password = Column(Text, default="adminsangfornetwork")
    maintainer = Column(Text, default="")
    # ---- 部署后自动配置 ----
    model_types = Column(Text, default="LLM,embedding,rerank,p2t")  # CSV
    # 部署完成确认成功后自动申请并导入产品授权（默认开；失败只告警不翻部署结果）
    auto_license = Column(Integer, default=1)
    # ---- 最近一次自动执行结果 ----
    last_run_id = Column(Integer, nullable=True)
    last_run_time = Column(Text, default="")
    last_run_status = Column(Text, default="never")        # never|running|success|failed
    last_error = Column(Text, default="")
    last_vm_id = Column(Text, default="")
    last_env_ip = Column(Text, default="")
    last_progress = Column(Text, default="")               # 运行中实时进度（当前步骤 / 最后一条日志）
    created_at = Column(Text, default="")
    updated_at = Column(Text, default="")


class VmaTrialRun(Base):
    """周期部署的一次执行记录（手动/定时共用），log 保存完整 SSE 日志。"""
    __tablename__ = "vma_trial_runs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    config_id = Column(Integer, nullable=True)             # 关联的周期任务
    config_name = Column(Text, default="")                 # 任务名快照（任务删除后仍可追溯）
    trigger = Column(Text, default="manual")               # manual|cron|retry
    status = Column(Text, default="running")               # running|success|failed
    progress = Column(Text, default="")                    # 运行中实时进度
    started_at = Column(Text, default="")
    finished_at = Column(Text, default="")
    # ---- 断点续跑（2026-12 阶段机）----
    # checkpoint：阶段状态 + 产物（file_id/vm_id/vma_url...）的 JSON，
    #   每个阶段完成即落库；失败/中断后「重试」按它从失败阶段续跑。
    parent_run_id = Column(Integer, nullable=True)         # 重试来源 run（重试建新 run 溯源用）
    # ---- VMA 来源 ----
    channel = Column(Text, default="")
    package_build_id = Column(Text, default="")
    package_build_time = Column(Text, default="")
    vma_name = Column(Text, default="")
    vma_url = Column(Text, default="")
    # ---- 结果 ----
    target_ip = Column(Text, default="")
    vm_id = Column(Text, default="")
    env_id = Column(Integer, nullable=True)
    models_total = Column(Integer, default=0)
    models_configured = Column(Integer, default=0)
    error = Column(Text, default="")
    log = Column(Text, default="")
    checkpoint = Column(Text, default="")                  # 阶段断点 JSON（见 tools/deploy_stages）
