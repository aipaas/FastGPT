#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成「把 Mock LDAP 接到某个 FastGPT 环境」的接入清单。

定位：**只产出可复制的清单，不动目标环境**。清单里每一行要么是可直接粘贴执行的命令，
要么是可直接存成文件的 YAML；平台自身不 SSH 到目标环境、不写任何 kubectl/helm。
理由：这一步会改生产环境的认证入口（pro 的成员同步、sso 的 LDAP 参数），
顺序、时机、回滚都要人来做；工具能做的是把"该做什么、按什么顺序、怎么确认做对了、
怎么退回去"写清楚，而不是替人按下回车。

清单内容与顺序（与 sso-service v1.0.0 的实际行为一一对齐）：
  0. 前置：目标环境能不能连到本实例（连不通后面全是白做）
  1. SSO 侧 LDAP_* 环境变量（按所选成员关系模式给全，含 TLS 时的项）
  2. SSO 部署：values 文件 + helm 命令（镜像用 FastGPT 侧的内网 Harbor 镜像）
  3. pro 侧：三个环境变量（成员同步的开关与频率）
  4. 界面：开启同步模式
  5. 验证：怎么证明真的同步成功了（而不是"没报错"）
  6. 回滚：怎么退回去

写清单的前提是"这份清单得能被验证"，所以每个键的来源都在
backend/tools/ldap_client.py 的 MEMBERSHIP_MODES / 以及 sso-service 的
dist/index.cjs 里逐条核对过（含默认值）。清单里凡是"取决于目标环境现状"的地方，
一律给一条**只读命令**让人自己看，而不是猜一个值填进去——猜错的值比空着更危险。
"""

from __future__ import annotations

from datetime import datetime

from tools.ldap_client import MEMBERSHIP_MODES

# FastGPT 的 sso-service 与 pro 在目标环境里的固定落点（与平台自身的部署流程一致）
SSO_DEPLOYMENT = "fastgpt-sso"
SSO_SERVICE = "fastgpt-sso.default.svc.cluster.local"
SSO_INTERNAL_URL = "http://fastgpt-sso.default:3000"
PRO_DEPLOYMENT = "fastgpt-pro"
DEFAULT_NAMESPACE = "default"
# 平台侧部署流程用的 chart 制品目录与 release 命名（见 tools/fastgpt_deploy.py）
ARTIFACT_DIR = "/tmp/fastgpt-artifacts"
SYNC_TOKEN_PLACEHOLDER = "fastgpt-sso"


def _mode_env_items(mode: str, base_dn: str, org_base_dn: str, user_base_dn: str,
                    url: str, bind_dn: str, bind_password: str,
                    user_filter: str, page_size: int, avatar_attr: str,
                    enable_tls: bool) -> list[dict]:
    """按模式生成 SSO 侧 LDAP_* 清单。键名逐字对齐 sso-service 的 getLdapConfig。"""
    cfg = MEMBERSHIP_MODES[mode]
    prefix = cfg["env_prefix"]
    member_key, value_key = cfg["member_keys"]
    items = [
        {"key": "SSO_SYNC_PROVIDER", "value": "ldap", "required": True,
         "note": "登录与同步 provider 分离：LDAP 只做同步（SSO_PROVIDER 留给登录用）。"
                 "缺失时 sso-service 调同步接口直接抛 provider is required"},
        {"key": "LDAP_URL", "value": url, "required": True,
         "note": "必填。sso-service 会校验必须是 ldap:// 或 ldaps://"},
        {"key": "LDAP_BASE_DN", "value": base_dn, "required": True, "note": "必填"},
        {"key": "LDAP_BIND_DN", "value": bind_dn, "required": True, "note": "必填"},
        {"key": "LDAP_BIND_PASSWORD", "value": bind_password, "required": True,
         "note": "必填。这是本 Mock 实例的假口令，不是任何真实账号的凭证"},
        {"key": "LDAP_MEMBERSHIP_MODE", "value": mode, "required": False,
         "note": f"成员关系模式；出厂默认 user_attribute，本次选的是 {mode}"},
        {"key": "LDAP_USER_BASE_DN", "value": user_base_dn, "required": False,
         "note": "用户检索起点；不设则同 LDAP_BASE_DN（会把部门/组也扫进来）"},
        {"key": "LDAP_USER_FILTER", "value": user_filter, "required": False,
         "note": "取用户的过滤器；带 (uid=*) 才会把无 uid 的记录排除掉"},
        {"key": "LDAP_USER_USERNAME_ATTRIBUTE", "value": "uid", "required": False,
         "note": "FastGPT 里的用户名 = LDAP_USERNAME_PREFIX + 该属性"},
        {"key": "LDAP_USER_MEMBER_NAME_ATTRIBUTE", "value": "displayName", "required": False,
         "note": "成员显示名；取不到时依次回落 cn、用户名属性"},
        {"key": "LDAP_USER_CONTACT_ATTRIBUTE", "value": "mail", "required": False,
         "note": "联系方式（对应 FastGPT 用户的可选字段）"},
    ]
    if avatar_attr:
        items.append({"key": "LDAP_USER_AVATAR_ATTRIBUTE", "value": avatar_attr,
                      "required": False,
                      "note": "头像属性。配成二进制属性（如 jpegPhoto）时解出来是乱码，"
                              "建议用 labeledURI 这类文本 URL"})
    items += [
        {"key": "LDAP_USERNAME_PREFIX", "value": "ldap-", "required": False,
         "note": "区分 LDAP 用户与本地用户的命名前缀；改它等于换一批用户名"},
        {"key": "LDAP_PAGE_SIZE", "value": str(page_size), "required": False,
         "note": "分页大小。改成 2~5 可验证分页是否真的生效（本实例支持真分页）"},
        {"key": "LDAP_TIMEOUT_MS", "value": "10000", "required": False, "note": "单次请求超时"},
        {"key": "LDAP_CONNECT_TIMEOUT_MS", "value": "10000", "required": False,
         "note": "连接超时"},
        {"key": f"{prefix}_ORG_BASE_DN", "value": org_base_dn, "required": False,
         "note": f"{mode} 模式下取部门的检索起点"},
        {"key": f"{prefix}_ORG_FILTER", "value": cfg["org_filter"], "required": False,
         "note": "取部门的过滤器"},
        {"key": f"{prefix}_ORG_NAME_ATTRIBUTE", "value": cfg["org_name_attr"], "required": False,
         "note": "部门名属性；取不到会回退到 DN 第一段（且不做反转义）"},
        {"key": f"{prefix}_{member_key.upper()}_ATTRIBUTE", "value": cfg["membership_attr"],
         "required": False, "note": "成员关系写在哪"},
        {"key": f"{prefix}_{value_key.upper()}", "value": cfg["value_type"], "required": False,
         "note": "成员关系值的形态：dn=成员 DN、name_or_dn=名字或 DN、username=用户名"},
    ]
    if cfg["has_user_id_attr"]:
        items.append({"key": f"{prefix}_USER_ID_ATTRIBUTE", "value": "uid", "required": False,
                      "note": "成员值按用户名反查用户时用的属性"})
    if enable_tls:
        items += [
            {"key": "LDAP_TLS_REJECT_UNAUTHORIZED", "value": "false", "required": False,
             "note": "本实例用自签证书，必须置 false，否则报 SELF_SIGNED_CERT"},
            {"key": "LDAP_TLS_SERVERNAME", "value": "", "required": False,
             "note": "证书 SAN 与实际访问地址不一致时填；本实例自签证书已含平台内网 IP"},
        ]
    return items


def _env_text(items: list[dict]) -> str:
    return "\n".join(f"{it['key']}={it['value']}" for it in items)


def _split_image_ref(ref: str) -> tuple[str, str]:
    """把镜像引用拆成 (repository, tag)。最后一段冒号后含 / 说明那是 registry 端口，不是 tag。"""
    ref = ref.strip()
    if ":" in ref:
        repo, _, tag = ref.rpartition(":")
        if tag and "/" not in tag:
            return repo, tag
    return ref, ""


def _values_yaml(items: list[dict], sso_image: str) -> str:
    """按生产环境 /opt/fastgpt-sso-values.yaml 的 schema 生成 values（provider=ldapsync）。

    sso_image 为空时不写 deployment.image 块：helm upgrade 用的 chart 就取自目标环境
    /tmp/fastgpt-artifacts 下的 fastgpt-sso-*.tgz，其内置默认镜像与该环境完全匹配，
    比占位符（会破坏模板渲染）或硬编码镜像都可靠。
    """
    lines = [
        "# FastGPT SSO（provider: ldapsync）Helm values —— 由 AI_Builder_ENV 的 Mock LDAP 清单生成",
        "# 用法：helm upgrade <release> <fastgpt-sso-*.tgz> -n default -f values-ldapsync.yaml",
        "containerName: fastgpt-sso",
        "isDeploy: true",
        "provider: ldapsync",
        "deployment:",
        "  replicaCount: 1",
        "  restartPolicy: Always",
    ]
    if sso_image:
        repo, tag = _split_image_ref(sso_image)
        lines += [
            "  image:",
            f'    repository: "{repo}"',
            f'    tag: "{tag}"',
            "    pullPolicy: IfNotPresent",
        ]
    lines += [
        "service:",
        "  port: 3000",
        "  targetPort: 3000",
        "provideConfig:",
        "  ldapsync:",
        # AUTH_TOKEN：sso /user/list 等接口的 Bearer 校验用；chart 的 ldapsync 默认块
        # 不含它（dingtalk/feishu/oauth 默认块都有），漏配时 pro 调用会 401。
        # pro 侧 EXTERNAL_USER_SYSTEM_AUTH_TOKEN 由 build_checklist 用同一个 token 下发。
        '    AUTH_TOKEN: "fastgpt-sso"',
    ]
    for it in items:
        value = str(it["value"])
        # YAML 双引号风格转义：反斜杠与双引号必须转义，否则 value 含这些字符时
        # 会破坏渲染（占位符破坏 deployment.yaml 就是前车之鉴）
        rendered = '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
        lines.append(f"    {it['key']}: {rendered}")
    return "\n".join(lines) + "\n"


def resolve_dns(cfg, mode: str, instance: dict | None = None) -> dict:
    """算出这次接入要用的检索起点与过滤器（清单与预览必须用**同一份**）。

    为什么要抽出来：清单里写的 LDAP_*_ORG_BASE_DN 与预览时真去 LDAP 查的 base 一旦对不上，
    预览就会"描述另一次检索"，看起来一切正常但与实际导入不符——这种不一致极难发现。
    两边都从这里取值，就不存在两份口径。
    """
    if mode not in MEMBERSHIP_MODES:
        raise ValueError(f"未知成员关系模式：{mode}")
    mode_cfg = MEMBERSHIP_MODES[mode]
    instance = instance or {}
    base_dn = instance.get("base_dn") or cfg.base_dn
    group_base_dn = instance.get("group_base_dn") or f"ou=groups,{base_dn}"
    org_container_dn = instance.get("org_container_dn") or f"ou=company,{base_dn}"
    return {
        "mode": mode,
        "base_dn": base_dn,
        "user_base_dn": instance.get("user_base_dn") or f"ou=people,{base_dn}",
        "group_base_dn": group_base_dn,
        "org_container_dn": org_container_dn,
        # 部门检索起点随模式而变：OU 模式看 ou=company，组模式看 ou=groups
        "org_base_dn": group_base_dn if mode_cfg["membership_attr"] != "ou" else org_container_dn,
        "user_filter": mode_cfg["user_filter"],
        "org_filter": mode_cfg["org_filter"],
        "org_name_attr": mode_cfg["org_name_attr"],
    }


def build_checklist(*, cfg, mode: str, instance: dict, target: dict,
                    preview: dict | None = None, data_summary: dict | None = None,
                    platform_ip: str = "", sso_image: str = "") -> dict:
    """生成完整接入清单。

    cfg            : models.MockLdap 行（取其生成参数与绑定账号）
    mode           : LDAP_MEMBERSHIP_MODE 取值
    instance       : 实例事实（/config 回显：base_dn/user_base_dn/org_container_dn/group_base_dn…）
    target         : 目标环境事实（env_ip/env_version/namespace/release…）
    preview        : ldap_preview 的推算结果（可为 None = 实例未运行，无法自检）
    data_summary   : 实例 /data 的数据摘要（可为 None）
    platform_ip    : 平台所在内网 IP（目标环境要能访问到的那个地址）
    sso_image      : FastGPT 侧的 fastgpt-sso-service 镜像引用（由请求传入，不入库）
    """
    if mode not in MEMBERSHIP_MODES:
        raise ValueError(f"未知成员关系模式：{mode}")
    mode_cfg = MEMBERSHIP_MODES[mode]

    dns = resolve_dns(cfg, mode, instance)
    base_dn = dns["base_dn"]
    user_base_dn = dns["user_base_dn"]
    group_base_dn = dns["group_base_dn"]
    org_container_dn = dns["org_container_dn"]
    org_base_dn = dns["org_base_dn"]
    scheme = "ldaps" if cfg.enable_tls else "ldap"
    url = f"{scheme}://{platform_ip or '<平台内网 IP>'}:{int(cfg.port)}"
    health_url = f"http{'s' if cfg.enable_tls else ''}://{platform_ip or '<平台内网 IP>'}:{int(cfg.port)}/health"
    bind_dn = cfg.bind_dn or ""
    bind_password = cfg.bind_password or ""

    warnings: list[str] = []
    if not bind_dn:
        warnings.append(
            "本配置没有绑定 DN：Mock 实例会接受匿名绑定。真实验证时建议填一个绑定账号——"
            "匿名能读、但绑定鉴权这条路就没被验证过（FastGPT 侧配错口令也不会报错）。"
        )
    if not str(bind_password or "").strip() and bind_dn:
        warnings.append("绑定了 DN 但口令为空：SSO 侧 LDAP_BIND_PASSWORD 必须留空字符串，"
                        "写成别的值会直接 invalidCredentials。")
    if cfg.enable_tls:
        warnings.append(
            "已开启 TLS（ldaps://）。FastGPT 侧的 ldapjs 只要看到任何 LDAP_TLS_* 变量就强制走 "
            "ldaps（不支持 StartTLS），所以 URL 的协议与这几个变量必须同时配对，"
            "否则表现为连不上或证书校验失败。"
        )
    if not platform_ip:
        warnings.append("未能探测到平台所在内网 IP：请把清单里的 <平台内网 IP> 换成目标环境可访问的地址。")

    items = _mode_env_items(
        mode, base_dn, org_base_dn, user_base_dn, url, bind_dn, bind_password,
        dns["user_filter"], 500, "", bool(cfg.enable_tls),
    )
    values_yaml = _values_yaml(items, (sso_image or "").strip())

    namespace = target.get("namespace") or DEFAULT_NAMESPACE
    release = target.get("release") or "fastgpt-sso-v4.11.1.tgz"
    token = target.get("auth_token") or SYNC_TOKEN_PLACEHOLDER

    pro_cmd = (
        f"kubectl set env deployment/{PRO_DEPLOYMENT} -n {namespace} \\\n"
        f"  EXTERNAL_USER_SYSTEM_BASE_URL={SSO_INTERNAL_URL} \\\n"
        f"  EXTERNAL_USER_SYSTEM_AUTH_TOKEN={token} \\\n"
        f"  SYNC_MEMBER_CRON='* * * * *'"
    )

    steps = [
        {
            "title": "0. 先确认目标环境能连到这个实例",
            "detail": "连通性不通的话，后面所有配置都会表现为“sso 里看不到用户”，而原因在网络层。"
                      "本实例把 HTTP 控制面与 LDAP 放在同一个端口上，所以在目标节点上用 curl/nc "
                      "就能验通，不必先装 LDAP 客户端。",
            "commands": [
                {"label": "在目标环境任一节点上执行（探 LDAP 端口可达性）",
                 "cmd": f"curl -s --max-time 5 {health_url}", "expect": '{"status": "ok", …}'},
                {"label": "从 pro 容器内部再验一次（真正的调用方是它）",
                 "cmd": f"kubectl exec -n {namespace} deploy/{PRO_DEPLOYMENT} -- "
                        f"sh -c 'curl -s --max-time 5 {health_url} || nc -zv "
                        f"{platform_ip or '<平台内网 IP>'} {int(cfg.port)}'",
                 "expect": '{"status": "ok", …}（curl 不在镜像里时看 nc 是否 connected）'},
            ],
        },
        {
            "title": "1. 写 SSO 侧的 LDAP 参数",
            "detail": f"按 {mode} 模式给全。清单里的值就是本实例 /config 回显的事实，"
                      "不要凭印象改（尤其是 BASE_DN 与检索起点）。",
            "commands": [
                {"label": "LDAP_* 环境变量（整段可复制）", "cmd": _env_text(items), "expect": ""},
            ],
        },
        {
            "title": "2. 部署 / 更新 SSO",
            "detail": "镜像必须用 FastGPT 侧的内网 Harbor 镜像（fastgpt-sso-service）；"
                      "外网镜像在目标环境里拉不到。若走本平台的「FastGPT 部署」流程，"
                      "该流程已包含 fastgpt-sso chart 与依赖镜像的搬运，可直接从它的制品清单里"
                      "取镜像引用填进下面的 values。",
            "commands": [
                {"label": "取镜像引用（在目标节点上，只读）",
                 "cmd": f"ctr -n k8s.io images ls | grep fastgpt-sso-service | head -3",
                 "expect": "10.72.10.202:8082/agent-builder-chart-dependencies-image/…/fastgpt-sso-service:v1.0.0"},
                {"label": "写 values 文件（整段可复制）",
                 "cmd": values_yaml, "expect": ""},
                {"label": "应用（先看现有 values，再决定 upgrade 参数）",
                 "cmd": f"helm -n {namespace} list && "
                        f"helm -n {namespace} get values {release} --all | head -40",
                 "expect": "确认 release 名与现有配置"},
                {"label": "应用 values",
                 "cmd": f"helm upgrade {release} {ARTIFACT_DIR}/fastgpt-sso-*.tgz -n {namespace} "
                        f"-f values-ldapsync.yaml\n"
                        f"kubectl -n {namespace} rollout status deploy/{SSO_DEPLOYMENT}",
                 "expect": "deployment \"fastgpt-sso\" successfully rolled out"},
            ],
        },
        {
            "title": "3. 打开 pro 的成员同步开关",
            "detail": "pro 通过这三个变量去 sso-service 拉成员与组织。SYNC_MEMBER_CRON 用 "
                      "'* * * * *'（每分钟）跑一次便于验证，验完务必改成 '0 0 * * *' 之类的低频值——"
                      "每分钟同步一次在生产上是不必要的负载。",
            "commands": [
                {"label": "应用（幂等，可重复执行）", "cmd": pro_cmd, "expect": "deployment.apps/fastgpt-pro env updated"},
                {"label": "核对是否真的落到 pod 上（chart 版本不同，取值来源可能不同）",
                 "cmd": f"kubectl -n {namespace} get deploy {PRO_DEPLOYMENT} -o jsonpath="
                        f"'{{range .spec.template.spec.containers[0].env}}{{.name}}{{\"\\n\"}}{{end}}' "
                        f"| grep -E 'EXTERNAL_USER_SYSTEM|SYNC_MEMBER'",
                 "expect": "三行都在"},
            ],
        },
        {
            "title": "4. 在 FastGPT 界面开启同步模式",
            "detail": "界面里的开关决定 pro 是否走外部用户体系；频率以 SYNC_MEMBER_CRON 为准。"
                      "两者不一致时以 env 为准，遇到“界面开了但没同步”先核对 env。",
            "commands": [
                {"label": "在 FastGPT 管理界面", "cmd": "账号管理 / 同步设置 → 开启「同步模式」",
                 "expect": "开启后 pro 会按 cron 拉取成员与组织"},
            ],
        },
        {
            "title": "5. 验证",
            "detail": "“没报错”不等于同步成功。要看到 SSO 真的吐出了 N 个用户、"
                      "pro 的日志里真的出现同步完成、库里真的多了成员。",
            "commands": [
                {"label": "SSO 侧：成员与组织能否读出（Bearer 用的是 AUTH_TOKEN）",
                 "cmd": f"kubectl exec -n {namespace} deploy/{PRO_DEPLOYMENT} -- sh -c "
                        f"'curl -s -H \"Authorization: Bearer {token}\" {SSO_INTERNAL_URL}/user/list | head -c 400'\n"
                        f"kubectl exec -n {namespace} deploy/{PRO_DEPLOYMENT} -- sh -c "
                        f"'curl -s -H \"Authorization: Bearer {token}\" {SSO_INTERNAL_URL}/org/list | head -c 400'",
                 "expect": '{"success":true,…}（success:false 时 message 里会写清是哪个变量不对）'},
                {"label": "pro 侧：同步日志",
                 "cmd": f"kubectl -n {namespace} logs deploy/{PRO_DEPLOYMENT} --since=10m "
                        f"| grep -i -E 'sync member|sync.*org|external user'",
                 "expect": "出现 Sync members and organizations completed"},
                {"label": "库侧：真的落了成员与部门",
                 "cmd": "mongosh --quiet -u myusername -p mypassword --authenticationDatabase admin \\\n"
                        "  --eval 'db = db.getSiblingDB(\"fastgpt\"); "
                        "print(\"users:\", db.users.countDocuments({username:/^ldap-/})); "
                        "printjson(db.orgs.find({}, {name:1}).toArray())'",
                 "expect": "users 数量与清单里的「预计导入用户数」一致"},
                {"label": "本实例侧：FastGPT 到底连上来没有、搜了什么",
                 "cmd": f"curl -s {health_url.rsplit('/health', 1)[0]}/log",
                 "expect": "entries 里出现 bind_ok 与多条 search（base=… 就是你刚配的检索起点）"},
            ],
        },
        {
            "title": "6. 回滚",
            "detail": "按相反顺序退。注意 helm 重新渲染会覆盖 kubectl set env 的结果，"
                      "所以 pro 侧的回滚要么用同样的 set env 覆盖、要么在 values 里改。",
            "commands": [
                {"label": "关掉同步（pro 侧）",
                 "cmd": f"kubectl -n {namespace} set env deployment/{PRO_DEPLOYMENT} "
                        f"SYNC_MEMBER_CRON='0 0 * * *'",
                 "expect": "deployment.apps/fastgpt-pro env updated"},
                {"label": "界面里关闭同步模式",
                 "cmd": "账号管理 / 同步设置 → 关闭「同步模式」", "expect": ""},
                {"label": "SSO 侧退回上一版",
                 "cmd": f"helm -n {namespace} rollback {release}  # 或带上一版 values 再 upgrade",
                 "expect": ""},
                {"label": "确认本实例不再被调用", "cmd": f"curl -s {health_url.rsplit('/health', 1)[0]}/log",
                 "expect": "search 留痕不再增长"},
            ],
        },
    ]

    return {
        "mode": mode,
        "mode_label": mode_cfg["label"],
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "instance": {
            "id": getattr(cfg, "id", None),
            "name": cfg.name,
            "host": cfg.host,
            "port": int(cfg.port),
            "scheme": scheme,
            "url": url,
            "health_url": health_url,
            "base_dn": base_dn,
            "user_base_dn": user_base_dn,
            "org_base_dn": org_base_dn,
            "org_container_dn": org_container_dn,
            "group_base_dn": group_base_dn,
            "bind_dn": bind_dn,
            "bind_password": bind_password,
            "platform_ip": platform_ip,
            "user_count": int(cfg.user_count or 0),
            "org_count": int(cfg.org_count or 0),
            "org_depth": int(cfg.org_depth or 3),
            "seed": int(cfg.seed or 0),
            "edge_cases": bool(cfg.edge_cases),
            "enable_tls": bool(cfg.enable_tls),
        },
        "target": {
            "env_id": target.get("env_id"),
            "env_ip": target.get("env_ip", ""),
            "env_version": target.get("env_version", ""),
            "namespace": namespace,
            "release": release,
            "sso_services": [SSO_DEPLOYMENT, PRO_DEPLOYMENT],
            "sso_image": (sso_image or "").strip(),
            "sync_token": token,
        },
        "ldap": {"env": items, "env_text": _env_text(items), "url": url},
        "values_yaml": values_yaml,
        "steps": steps,
        "preview": preview,
        "data_summary": data_summary,
        "warnings": warnings,
        "notes": [
            "本清单只生成文本，平台不会连接或修改目标环境；所有命令由人工核对后执行。",
            "SSO 的 LDAP 配置是**按请求惰性读取**的：配错了不会导致 sso-service 起不来，"
            "而是每次 /user/list 返回 success:false 并在 message 里指出问题——"
            "所以“pod Running”不能作为配置正确的证据。",
            f"helm 重新渲染目标环境会覆盖 kubectl set env 的结果（pro 侧那三个变量会丢），"
            "每次发布后请重新核对一次。",
            "若目标环境是 1.5.0 及相近版本的 chart：pro 的 env 由 chart 内固定列表渲染，"
            "values 里的同名键可能不生效，以第 3 步的核对命令为准。",
        ],
    }
