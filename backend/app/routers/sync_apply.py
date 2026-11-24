#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Mock LDAP / Mock 钉钉 / Mock 企微·飞书 一键对接 FastGPT + 定时同步。

与 ldap_apply.py（同步式、一次性返回）的关系：
- 那边是 LDAP 已有的"对接一次就完"的通道；本模块把同一套动作改造成**分步生成器**，
  每一步 yield 一条日志，对接在后台线程执行，前端通过 /sync-log 轮询近实时看到进度。
- 钉钉侧复用同样的步骤骨架：写 values → helm upgrade sso → rollout（钉钉无 pro 侧 env）。
- 企微/飞书（kind=sync）同样复用该骨架；values 内容按配置行的 provider 生成。
  两者都额外补 pro 侧开关（EXTERNAL_USER_SYSTEM_BASE_URL / _AUTH_TOKEN）：只配 sso
  的话 FastGPT 根本不会去拉成员列表，用户管理里永远是空的。

日志契约：entries 内每条 {ts, level, message}；保留最近 MAX_LOG 条环形缓冲，
"实时"由前端 1 秒轮询实现（比 SSE 少一条长连接管理，行为上等价）。

定时同步：sync_enabled=1 且 sync_interval_minutes>0 的配置，用独立的
AsyncIOScheduler interval job 周期执行同一份 run_apply_sync，日志留痕可回看。

**飞书的硬限制**：sso-service 的飞书通讯录接口地址写死在 open.feishu.cn（见
feishu.ts），只有登录侧 SSO_TARGET_URL / FEISHU_TOKEN_URL / FEISHU_GET_USER_INFO_URL
可配。故飞书一键对接只接管登录链路，并在日志里明确写出"目录同步仍走真实飞书"。
"""
import json
import logging
import threading
import time
from datetime import datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import models as m
from .. import mock_manager as mm
from .. import ldap_checklist as chk
from ..auth import get_current_user
from ..database import SessionLocal
from .mock_ldap import _instance_facts, _fetch, _build_preview
from .mock_dingtalk import _fetch as fetch_dingtalk
from .mock_dingtalk import _fetch as fetch_mock   # 回环 GET，与企业微信/飞书实例同构
from .mock_tools import get_host_ip
from .mock_sync import _public_ip  # 绑 127.x 时如实给 127.x，与「数据」页展示的地址一致
from tools.fastgpt_deploy import ssh_connect, run_ssh_command
# 接口路径以服务端常量为准：values 里少一个斜杠就会表现成"连得上但同步为空"，
# 复制字符串是这类问题最常见的来源。
from tools.mock_sync_server import FEISHU_PATHS, WECOM_PATHS

# 整表要登录：apply-fastgpt-async 会真改目标 FastGPT 环境（下 SSH 写配置），
# sync-log 不外露凭证但会泄环境拓扑；四个端点都是界面触发，无匿名调用方。
router = APIRouter(dependencies=[Depends(get_current_user)])

logger = logging.getLogger(__name__)

# sso-service 的 AUTH_TOKEN：pro 侧拿它当 Bearer 调 /user/list、/org/list，
# 两边必须是同一个值（Secret 里叫 AUTH_TOKEN，pro 的 env 里叫 EXTERNAL_USER_SYSTEM_AUTH_TOKEN）。
SSO_AUTH_TOKEN = "fastgpt-sso"

MAX_LOG = 500
# (kind, config_id) -> {"entries": [...], "running": bool, "message": str, "last": {...}}
_log_buffers: dict[tuple[str, int], dict] = {}
_lock = threading.Lock()

_sync_scheduler: AsyncIOScheduler | None = None


# ---------------------------------------------------------------- 日志缓冲

class _BufferHandler(logging.Handler):
    def __init__(self, entries: list, sink=None):
        super().__init__()
        self.entries = entries
        self.sink = sink

    def emit(self, record: logging.LogRecord):
        message = record.getMessage()
        self.entries.append({
            "ts": datetime.now().isoformat(timespec="seconds"),
            "level": record.levelname,
            "message": message,
        })
        if self.sink is not None:
            try:
                self.sink(record.levelname, message)
            except Exception:
                pass


def _get_buffer(kind: str, config_id: int) -> dict:
    key = (kind, config_id)
    with _lock:
        if key not in _log_buffers:
            _log_buffers[key] = {"entries": [], "running": False, "message": "", "last": None}
        return _log_buffers[key]


def get_sync_log(kind: str, config_id: int) -> dict:
    buf = _get_buffer(kind, config_id)
    with _lock:
        return {
            "running": buf["running"],
            "message": buf["message"],
            "entries": list(buf["entries"])[-MAX_LOG:],
            "last": buf["last"],
        }


# ---------------------------------------------------------------- 对接步骤（生成器）

def _collect_logs(entries: list, sink=None):
    """把本模块 logger 的输出收进 entries（对接线程内使用）。"""
    handler = _BufferHandler(entries, sink=sink)
    handler.setFormatter(logging.Formatter("%(message)s"))
    lg = logging.getLogger(__name__)
    lg.addHandler(handler)
    # 模块 logger 默认继承 root 的 WARNING 级别，INFO 步骤日志会被整体过滤；
    # 显式提到 INFO 才能让前端看到实时进度。
    if lg.level > logging.INFO or lg.level == logging.NOTSET:
        lg.setLevel(logging.INFO)
    return handler  # 返回以便调用方 finally 时 removeHandler


def _find_pro_env_cmd(checklist: dict) -> str:
    # build_checklist 返回的是 steps（历史遗留 pro_steps 键名对不上，导致 pro 侧
    # 环境变量从未下发）；两个键都兜底，兼容后续重构。
    for key in ("steps", "pro_steps"):
        for step in checklist.get(key, []) or []:
            for c in step.get("commands", []) or []:
                cmd = c.get("cmd") or ""
                if "set env" in cmd and "EXTERNAL_USER_SYSTEM" in cmd:
                    return cmd
    return ""


def _ssh_open(env, logs: list) -> object:
    # SSH 密码优先用 ssh_password；旧数据没填时回落 login_info（保持向后兼容）
    ssh_pwd = getattr(env, "ssh_password", "") or env.login_info or "adminsangfornetwork"
    if not ssh_pwd:
        raise HTTPException(status_code=400, detail="该环境未配置 SSH 密码，请编辑环境补充「SSH密码」")
    # 端口/用户名从环境行读取（默认 22345/root）
    ssh_port = getattr(env, "ssh_port", "") or "22345"
    ssh_user = getattr(env, "ssh_username", "") or "root"
    logger.info(f"连接目标环境 {env.env_ip}:{ssh_port} (SSH) ...")
    client = ssh_connect(env.env_ip, ssh_port, ssh_user, ssh_pwd)
    logger.info("SSH 连接成功")
    return client


def _ssh_run(client, cmd: str, timeout: int) -> tuple[int, str, str]:
    return run_ssh_command(client, cmd, timeout=timeout)


def _precheck_artifacts(client):
    _, out, _ = _ssh_run(client, "test -d /tmp/fastgpt-artifacts && echo OK || echo MISSING", timeout=30)
    if "MISSING" in out:
        raise HTTPException(status_code=400,
                            detail="目标环境缺少 /tmp/fastgpt-artifacts（未跑过平台部署/更新），请先部署或更新 FastGPT")
    logger.info("artifacts 目录检查通过")


def _pick_sso_release(client) -> str:
    _, out, _ = _ssh_run(client, "helm -n default list -q", timeout=60)
    releases = [x.strip() for x in out.splitlines() if x.strip()]
    sso_release = next((r for r in releases if r.startswith("fastgpt-sso")), "")
    if not sso_release:
        raise HTTPException(status_code=400, detail="目标环境没有 fastgpt-sso release")
    logger.info(f"找到 sso release: {sso_release}")
    return sso_release


def _write_values(client, filename: str, values_yaml: str) -> None:
    here = f"cat > /tmp/fastgpt-artifacts/{filename} <<'__VALUES_EOF__'\n"
    here += values_yaml.rstrip() + "\n__VALUES_EOF__\necho WRITTEN"
    code, out, err = _ssh_run(client, here, timeout=60)
    if code != 0 or "WRITTEN" not in (out or ""):
        raise HTTPException(status_code=500, detail=f"写入 values 失败: {((err or '') + (out or ''))[:300]}")
    logger.info(f"values 已写入 /tmp/fastgpt-artifacts/{filename}")


def _helm_upgrade(client, sso_release: str, values_file: str) -> str:
    helm_cmd = (f"helm upgrade {sso_release} {chk.ARTIFACT_DIR}/fastgpt-sso-*.tgz "
                f"-n default -f /tmp/fastgpt-artifacts/{values_file}")
    logger.info(f"执行 helm upgrade（最长 10 分钟）...")
    code, out, err = _ssh_run(client, helm_cmd, timeout=600)
    helm_out = ((out or "") + (err or "")).strip()
    if code != 0 or "has been upgraded" not in helm_out:
        raise HTTPException(status_code=500, detail=f"helm upgrade 失败: {helm_out[:500]}")
    logger.info("helm upgrade 完成")
    return helm_out


def _pro_set_env(client, pro_env_cmd: str) -> str:
    if not pro_env_cmd:
        return ""
    logger.info("写入 pro 侧环境变量 ...")
    _, pout, perr = _ssh_run(client, pro_env_cmd, timeout=120)
    out = ((pout or "") + (perr or "")).strip()
    logger.info("pro 侧环境变量已更新")
    return out


def _rollout_status(client) -> str:
    # helm upgrade 只更新 Secret（envFrom 引用）时，Deployment 模板未变 → pod 不会重建，
    # 容器继续用旧 env。显式滚动重启让 sso 容器重读 Secret，rollout status 会等它完成。
    logger.info("滚动重启 fastgpt-sso（让容器重读更新后的 Secret）...")
    _ssh_run(client, "kubectl -n default rollout restart deploy/fastgpt-sso", timeout=60)
    logger.info("等待 fastgpt-sso rollout 完成 ...")
    _, rout, rerr = _ssh_run(
        client, "kubectl -n default rollout status deploy/fastgpt-sso --timeout=180s", timeout=200)
    rollout = ((rout or "") + (rerr or "")).strip()
    logger.info(f"rollout: {rollout[:200] or '完成'}")
    return rollout


def _pro_state(client) -> tuple[str, dict[str, str]]:
    """读 fastgpt-pro Deployment 的第一个容器名与 env 表；读不到返回 ("", {})。"""
    ns = chk.DEFAULT_NAMESPACE
    code, out, err = _ssh_run(
        client, f"kubectl -n {ns} get deploy {chk.PRO_DEPLOYMENT} -o json", timeout=60)
    if code != 0:
        return "", {}
    try:
        doc = json.loads(out)
    except ValueError:
        return "", {}
    containers = (((doc.get("spec") or {}).get("template") or {}).get("spec") or {}).get("containers") or []
    if not containers:
        return "", {}
    main = containers[0]
    env = {e.get("name"): e.get("value") or "" for e in (main.get("env") or []) if e.get("name")}
    return str(main.get("name") or ""), env


def _ensure_pro_env(client) -> dict:
    """补齐 FastGPT pro 侧的「外部用户系统」开关。

    只改 sso-service 的 Secret 只能让 sso 进程认识 Mock；真正去拉 /user/list 与
    /org/list 的是 pro（admin 模块）的 syncUserAndOrg()，它第一步读
    systemEnv.sso.url；而这个 url 只在 EXTERNAL_USER_SYSTEM_BASE_URL 存在时才会被
    写进系统配置（pro/admin/src/service/admin/settings/hooks.ts，缺失时反而主动删除）。
    所以少这两个变量时，现象就是「一键对接成功、用户管理里一个同步用户都没有」，
    且 Mock 的调用留痕一条都没有——链路的起点根本没打开。

    用 kubectl set env 直接打 Deployment：主 chart 的 sso.enabled 不能开（会额外渲染
    一个同名 sso Deployment，与独立部署的 fastgpt-sso release 打架）。代价是下次主
    chart 整体 helm upgrade 可能把这两个变量冲掉，届时重跑一次一键对接即可。
    """
    ns = chk.DEFAULT_NAMESPACE
    want = {
        "EXTERNAL_USER_SYSTEM_BASE_URL": chk.SSO_INTERNAL_URL,
        "EXTERNAL_USER_SYSTEM_AUTH_TOKEN": SSO_AUTH_TOKEN,
    }
    container, env = _pro_state(client)
    if not container:
        logger.warning(
            f"目标环境没有 Deployment/{chk.PRO_DEPLOYMENT}，跳过 pro 侧开关；"
            "若是别的部署形态，请手动补 EXTERNAL_USER_SYSTEM_BASE_URL / _AUTH_TOKEN")
        return {"ok": False, "changed": False, "reason": "deployment not found"}

    missing = {k: v for k, v in want.items() if env.get(k) != v}
    if not missing:
        logger.info("pro 侧开关已是目标值，跳过")
        if "SYNC_MEMBER_CRON" not in env:
            logger.info("提示：pro 未设置 SYNC_MEMBER_CRON，自动同步不会跑，"
                        "需要在用户管理手动点「同步成员」")
        return {"ok": True, "changed": False}

    logger.info(f"补齐 pro 侧开关（{container}）：{', '.join(sorted(missing))} ...")
    assignment = " ".join(f"{k}={v}" for k, v in want.items())
    code, out, err = _ssh_run(
        client,
        f"kubectl -n {ns} set env deployment/{chk.PRO_DEPLOYMENT} -c {container} {assignment}",
        timeout=120,
    )
    msg = ((out or "") + (err or "")).strip()
    if code != 0:
        logger.warning(f"pro 侧环境变量写入失败（同步链路仍不通）：{msg[:300]}")
        return {"ok": False, "changed": False, "reason": msg[:300]}
    logger.info("pro 侧环境变量已写入，等待 fastgpt-pro 滚动重启 ...")
    _, rout, rerr = _ssh_run(
        client,
        f"kubectl -n {ns} rollout status deploy/{chk.PRO_DEPLOYMENT} --timeout=300s",
        timeout=320,
    )
    logger.info(f"pro rollout: {(((rout or '') + (rerr or '')).strip())[:200] or '完成'}")
    _, after = _pro_state(client)
    ok = all(after.get(k) == v for k, v in want.items())
    if not ok:
        logger.warning(f"pro 侧变量核对不一致：{ {k: after.get(k) for k in want} }")
    return {"ok": ok, "changed": True}


def _dingtalk_values_yaml(cfg, base_url: str) -> str:
    """钉钉侧 values。sso-service 的 providerMap 键是 dingtalk（无 dingtalksync），
    SSO_PROVIDER 必须进 provideConfig 块（渲染进 Secret 才能被 sso 进程读到，
    缺失时调用即抛 provider is required）。

    登录与同步**都指向 Mock**：Mock 自己发 code、换用户 accessToken、返回 mock 成员的
    unionId，再由同一个实例的 getbyunionid 反解成 userid —— 这样登录身份
    `dingtalk-<userid>` 与同步出来的用户是同一批人，不会 40035。
    前提：授权页由浏览器加载，**浏览器必须能直连 Mock 端口**（内网 IP:端口）。
    若要改用真实钉钉登录，把这 3 个登录地址换回 api/login.dingtalk.com 并填真实凭证。

    不写 deployment.image 块：helm upgrade 用的 chart 取自目标环境 artifacts，
    其内置默认镜像与该环境匹配（写占位符会破坏模板渲染）。
    """
    def q(v):
        v = str(v).replace("\\", "\\\\").replace('"', '\\"')
        return f'"{v}"'
    items = [
        ("SSO_PROVIDER", "dingtalk"),
        ("AUTH_TOKEN", SSO_AUTH_TOKEN),
        ("DINGTALK_TOPAPI_BASE_URL", base_url),
        # 目录同步的 gettoken：sso 用旧版 oapi 风格（GET ?appkey=&appsecret=，
        # 响应 errcode/access_token），须指向 mock 的 /gettoken；不配的话 sso
        # 回落到 https://api.dingtalk.com，集群内不可达 → ECONNREFUSED。
        ("DINGTALK_APP_ACCESS_TOKEN_URL", f"{base_url}/gettoken"),
        ("DINGTALK_CLIENT_ID", cfg.app_key or ""),
        ("DINGTALK_CLIENT_SECRET", cfg.app_secret or ""),
        # 登录链路三件套（全部在 Mock 内闭环）。首选变量名是 DINGTALK_OAUTH_TOKEN_URL，
        # DINGTALK_TOKEN_URL 是向后兼容的旧名；两个都写同一个值，兼容不同版本镜像。
        ("DINGTALK_OAUTH_TOKEN_URL", f"{base_url}/v1.0/oauth2/userAccessToken"),
        ("DINGTALK_TOKEN_URL", f"{base_url}/v1.0/oauth2/userAccessToken"),
        ("DINGTALK_GET_USER_INFO_URL", f"{base_url}/v1.0/contact/users/me"),
        ("SSO_TARGET_URL", f"{base_url}/oauth2/auth"),
    ]
    lines = [
        "# FastGPT SSO（provider: dingtalk）Helm values —— 由 AI_Builder_ENV 的 Mock 钉钉一键对接生成",
        "# 用法：helm upgrade <release> <fastgpt-sso-*.tgz> -n default -f values-dingtalksync.yaml",
        "containerName: fastgpt-sso",
        "isDeploy: true",
        "provider: dingtalk",
        "deployment:",
        "  replicaCount: 1",
        "  restartPolicy: Always",
        "service:",
        "  port: 3000",
        "  targetPort: 3000",
        "provideConfig:",
        "  dingtalk:",
    ]
    for k, v in items:
        lines.append(f"    {k}: {q(v)}")
    return "\n".join(lines) + "\n"


def _ldap_steps(db: Session, cfg, env, body: dict) -> dict:
    """LDAP 一键对接分步执行，返回 summary（每步通过 logger 实时留痕）。"""
    mode = (body or {}).get("mode") or getattr(cfg, "sync_mode", None) or "user_attribute"
    sso_image = ((body or {}).get("sso_image") or "").strip()
    if mode not in chk.MEMBERSHIP_MODES:
        raise HTTPException(status_code=400, detail=f"未知成员关系模式：{mode}")

    st = mm.status_ldap(cfg)
    if not st.get("running"):
        raise HTTPException(status_code=400, detail="LDAP 实例未运行，请先启动实例再一键对接")
    logger.info("读取实例目录形态 ...")
    instance = _instance_facts(cfg)
    platform_ip = get_host_ip(cfg.host)
    try:
        data_summary = _fetch(cfg, "/data", timeout=3.0)
    except Exception:
        data_summary = None
    preview = _build_preview(cfg, mode, instance, platform_ip)
    users = (preview or {}).get("counts", {}).get("users")
    orgs = (preview or {}).get("counts", {}).get("orgs")
    if users is not None:
        logger.info(f"同步预览：导入用户 {users}、部门 {orgs if orgs is not None else '?'}（模式 {mode}）")

    target = {"env_id": env.id, "env_ip": env.env_ip or "", "env_version": env.env_version or ""}
    checklist = chk.build_checklist(
        cfg=cfg, mode=mode, instance=instance, target=target,
        preview=preview, data_summary=data_summary,
        platform_ip=platform_ip, sso_image=sso_image,
    )
    values_yaml = checklist.get("values_yaml") or ""
    if not values_yaml:
        raise HTTPException(status_code=500, detail="清单生成失败：values_yaml 为空")
    pro_env_cmd = _find_pro_env_cmd(checklist)

    client = _ssh_open(env, None)
    try:
        _precheck_artifacts(client)
        sso_release = _pick_sso_release(client)
        _write_values(client, "values-ldapsync.yaml", values_yaml)
        helm_out = _helm_upgrade(client, sso_release, "values-ldapsync.yaml")
        pro_out = _pro_set_env(client, pro_env_cmd)
        rollout = _rollout_status(client)
        logger.info("LDAP 一键对接完成")
        return {"release": sso_release, "helm_output": helm_out[:2000],
                "pro_env_output": pro_out[:1500], "rollout": rollout[:800], "mode": mode}
    finally:
        try:
            client.close()
        except Exception:
            pass


def _dingtalk_steps(db: Session, cfg, env, body: dict) -> dict:
    """钉钉一键对接分步执行，返回 summary（每步通过 logger 实时留痕）。"""
    st = mm.status_dingtalk(cfg)
    if not st.get("running"):
        raise HTTPException(status_code=400, detail="钉钉实例未运行，请先启动实例再一键对接")
    platform_ip = get_host_ip(cfg.host)
    base_url = f"http://{platform_ip}:{int(cfg.port)}"
    logger.info(f"Mock 钉钉 Base URL: {base_url}（登录与同步都指向它）")

    try:
        facts = fetch_dingtalk(cfg, "/config", timeout=3.0)
        logger.info(f"实例规模确认：{facts.get('user_count', '?')} 人 / {facts.get('dept_count', '?')} 部门")
    except Exception:
        logger.warning("读取实例 /config 失败，跳过规模确认（不影响对接）")

    values_yaml = _dingtalk_values_yaml(cfg, base_url)

    client = _ssh_open(env, None)
    try:
        _precheck_artifacts(client)
        sso_release = _pick_sso_release(client)
        _write_values(client, "values-dingtalksync.yaml", values_yaml)
        helm_out = _helm_upgrade(client, sso_release, "values-dingtalksync.yaml")
        rollout = _rollout_status(client)
        logger.info("钉钉一键对接完成")
        return {"release": sso_release, "helm_output": helm_out[:2000],
                "rollout": rollout[:800], "base_url": base_url}
    finally:
        try:
            client.close()
        except Exception:
            pass


def _yaml_quote(v) -> str:
    v = str(v).replace("\\", "\\\\").replace('"', '\\"')
    return f'"{v}"'


def _sync_values_yaml(cfg, base_url: str, env) -> str:
    """企业微信 / 飞书侧 values（provider 取自配置行）。

    与钉钉同构：SSO_PROVIDER 必须进 provideConfig 块（渲染进 Secret 才能被 sso 进程
    读到，缺失时调用即抛 provider is required）。企微的接口地址全部可由环境变量覆盖，
    所以同步与登录两条链路都能指向 Mock；飞书只有登录侧三个地址可覆盖，通讯录地址
    写死在 open.feishu.cn——日志里会明确指出这一点，不制造"飞书同步也走 Mock"的错觉。
    """
    provider = str(cfg.provider or "wecom")
    if provider == "wecom":
        items = [
            ("SSO_PROVIDER", "wecom"),
            ("AUTH_TOKEN", SSO_AUTH_TOKEN),
            # 同步链路（sso-service wecom.ts 逐项可从环境变量覆盖）
            ("WECOM_TOKEN_URL", base_url + WECOM_PATHS["token"]),
            ("WECOM_GET_DEPARTMENT_LIST_URL", base_url + WECOM_PATHS["department_list"]),
            ("WECOM_GET_USER_LIST_URL", base_url + WECOM_PATHS["user_list"]),
            # 登录链路：code 换 userid → user_ticket 换敏感信息 → 取姓名
            ("WECOM_GET_USER_ID_URL", base_url + WECOM_PATHS["user_id"]),
            ("WECOM_GET_USER_INFO_URL", base_url + WECOM_PATHS["user_detail"]),
            ("WECOM_GET_USER_NAME_URL", base_url + WECOM_PATHS["user_get"]),
            ("WECOM_TARGET_URL_OAUTH", base_url + WECOM_PATHS["authorize_oauth"]),
            ("WECOM_TARGET_URL_SSO", base_url + WECOM_PATHS["authorize_sso"]),
            # 凭证：app_secret 换的 token 只能拉可见部门，sync_secret 换的才是全量成员
            ("WECOM_CORPID", cfg.corp_id or ""),
            ("WECOM_AGENTID", cfg.agent_id or ""),
            ("WECOM_APP_SECRET", cfg.app_secret or ""),
            ("WECOM_SYNC_SECRET", cfg.sync_secret or ""),
        ]
        file_name = "values-wecomsync.yaml"
        header = f"# FastGPT SSO（provider: wecom）Helm values —— 由 AI_Builder_ENV 的 Mock 企业微信一键对接生成"
    else:
        # 飞书 token 接口要求 redirect_uri 与发起授权时**完全一致**；Mock 不校验，
        # 真实飞书会校验。默认按 FastGPT 对外地址推导，可在对接请求里覆盖。
        redirect_uri = f"http://{env.env_ip or ''}/api/proApi/sso/callback"
        items = [
            ("SSO_PROVIDER", "feishu"),
            ("AUTH_TOKEN", SSO_AUTH_TOKEN),
            ("SSO_TARGET_URL", base_url + FEISHU_PATHS["authorize"]),
            ("FEISHU_TOKEN_URL", base_url + FEISHU_PATHS["oauth_token"]),
            ("FEISHU_GET_USER_INFO_URL", base_url + FEISHU_PATHS["user_info"]),
            ("FEISHU_APP_ID", cfg.app_id or ""),
            ("FEISHU_APP_SECRET", cfg.app_secret or ""),
            ("FEISHU_REDIRECT_URI", redirect_uri),
        ]
        file_name = "values-feishusync.yaml"
        header = ("# FastGPT SSO（provider: feishu）Helm values —— 由 AI_Builder_ENV 的 Mock 飞书一键对接生成\n"
                  "# 注意：飞书**通讯录接口地址写死在 sso-service 里**（open.feishu.cn），"
                  "本文件只把登录链路指向 Mock；目录同步仍访问真实飞书。")
    lines = [
        header,
        f"# 用法：helm upgrade <release> <fastgpt-sso-*.tgz> -n default -f {file_name}",
        "containerName: fastgpt-sso",
        "isDeploy: true",
        f"provider: {provider}",
        "deployment:",
        "  replicaCount: 1",
        "  restartPolicy: Always",
        "service:",
        "  port: 3000",
        "  targetPort: 3000",
        "provideConfig:",
        f"  {provider}:",
    ]
    for k, v in items:
        lines.append(f"    {k}: {_yaml_quote(v)}")
    return file_name, "\n".join(lines) + "\n"


def _sync_steps(db: Session, cfg, env, body: dict) -> dict:
    """企微/飞书 一键对接分步执行（与钉钉同骨架，另加 pro 侧「外部用户系统」开关）。"""
    provider = str(cfg.provider or "wecom")
    label = "企业微信" if provider == "wecom" else "飞书"
    if provider not in ("wecom", "feishu"):
        raise HTTPException(status_code=400, detail=f"未知 provider：{provider}")

    st = mm.status_sync(cfg)
    if not st.get("running"):
        raise HTTPException(status_code=400, detail=f"{label}实例未运行，请先启动实例再一键对接")
    platform_ip = _public_ip(cfg)
    base_url = f"http://{platform_ip}:{int(cfg.port)}"
    logger.info(f"Mock {label} Base URL: {base_url}")

    try:
        facts = fetch_mock(cfg, "/config", timeout=3.0)
        cfg_facts = facts.get("config") or {}
        logger.info(f"实例规模确认：{cfg_facts.get('user_count', '?')} 人 / "
                    f"{cfg_facts.get('dept_count', '?')} 部门 / "
                    f"可见比例 {cfg_facts.get('visible_ratio', 1):.0%}")
    except Exception:
        logger.warning("读取实例 /config 失败，跳过规模确认（不影响对接）")

    if provider == "feishu":
        logger.warning("飞书通讯录接口地址写死在 sso-service（open.feishu.cn），"
                       "本次只接管登录链路；目录同步仍会访问真实飞书。")
    else:
        logger.info("企微同步与登录接口全部改指 Mock（token/部门/成员/授权/取用户信息）")

    file_name, values_yaml = _sync_values_yaml(cfg, base_url, env)

    client = _ssh_open(env, None)
    try:
        _precheck_artifacts(client)
        sso_release = _pick_sso_release(client)
        _write_values(client, file_name, values_yaml)
        helm_out = _helm_upgrade(client, sso_release, file_name)
        rollout = _rollout_status(client)

        # 只配 sso 侧不够：真正发 /user/list 的是 pro，缺 EXTERNAL_USER_SYSTEM_*
        # 时 FastGPT 连 SSO URL 都拿不到 → 一键对接"成功"但用户管理里空无一人。
        # 失败只告警不中断：sso 侧已经配好了，重跑一次即可补上。
        try:
            pro_env = _ensure_pro_env(client)
        except Exception as exc:  # noqa: BLE001 - 任何异常都不该让整次对接失败
            logger.warning(f"pro 侧开关补齐异常（同步链路仍不通）：{exc}")
            pro_env = {"ok": False, "changed": False, "reason": str(exc)[:300]}

        if pro_env.get("ok"):
            logger.info("到 FastGPT「用户管理」点「同步成员」即可拉取 Mock 通讯录"
                        "（或等 SYNC_MEMBER_CRON 自动跑）")
        else:
            logger.warning("pro 侧开关未就绪：FastGPT 用户管理里不会出现 Mock 同步用户，"
                           "请检查目标环境的 fastgpt-pro Deployment")
        if provider == "feishu":
            logger.info("提示：飞书成员同步仍访问真实飞书，Mock 只承接登录链路")

        logger.info(f"{label}一键对接完成")
        return {"release": sso_release, "helm_output": helm_out[:2000],
                "rollout": rollout[:800], "base_url": base_url, "provider": provider,
                "pro_env": pro_env}
    finally:
        try:
            client.close()
        except Exception:
            pass


def run_apply_sync(kind: str, config_id: int, body: dict | None, db: Session,
                   on_log=None) -> dict:
    """执行一次对接（后台线程由调用方决定）；捕获全部日志到环形缓冲 + 任务日志。"""
    if kind == "ldap":
        cfg_model = m.MockLdap
    elif kind == "dingtalk":
        cfg_model = m.MockDingtalk
    else:
        cfg_model = m.MockSync
    cfg = db.query(cfg_model).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    env_id = (body or {}).get("env_id") or getattr(cfg, "sync_env_id", None)
    if not env_id:
        raise HTTPException(status_code=422, detail="缺少 env_id（目标 FastGPT 环境）")
    env = db.query(m.FastGPTEnv).get(int(env_id))
    if not env:
        raise HTTPException(status_code=404, detail="FastGPT 环境不存在")

    buf = _get_buffer(kind, config_id)
    entries = buf["entries"]
    entries.clear()
    handler = _collect_logs(entries, sink=on_log)
    with _lock:
        buf["running"] = True
        buf["message"] = ""
        buf["last"] = None
    started = time.time()
    try:
        if kind == "ldap":
            summary = _ldap_steps(db, cfg, env, body or {})
        elif kind == "dingtalk":
            summary = _dingtalk_steps(db, cfg, env, body or {})
        else:
            summary = _sync_steps(db, cfg, env, body or {})
        logger.info(f"总耗时 {time.time() - started:.1f}s")
        with _lock:
            buf["last"] = {"success": True, "at": datetime.now().isoformat(timespec="seconds"), **(summary or {})}
        return {"success": True, **(summary or {})}
    except HTTPException as e:
        logger.error(f"对接失败: {e.detail}")
        with _lock:
            buf["last"] = {"success": False, "at": datetime.now().isoformat(timespec="seconds"),
                           "error": str(e.detail)}
        raise
    except Exception as e:
        logger.error(f"对接异常: {str(e)[:300]}")
        with _lock:
            buf["last"] = {"success": False, "at": datetime.now().isoformat(timespec="seconds"),
                           "error": str(e)[:300]}
        raise HTTPException(status_code=500, detail=f"对接执行失败: {str(e)[:300]}")
    finally:
        lg = logging.getLogger(__name__)
        lg.removeHandler(handler)
        with _lock:
            buf["running"] = False


# ---------------------------------------------------------------- 定时同步调度

def _interval_job(kind: str, config_id: int):
    def job():
        try:
            _start_apply_thread(kind, config_id, {}, operator="系统")
            logger.info(f"[定时同步] {kind}#{config_id} 已触发")
        except HTTPException as e:
            # 409 = 上一轮还没跑完，跳过本轮即可；其余记一笔失败
            logger.info(f"[定时同步] {kind}#{config_id} 跳过: {e.detail}")
        except Exception as e:
            logger.error(f"[定时同步] {kind}#{config_id} 失败: {e}")
    return job


def init_sync_scheduler(db: Session) -> None:
    """按库里的 sync 配置注册 interval job（后端启动时调用）。"""
    global _sync_scheduler
    if _sync_scheduler is None:
        _sync_scheduler = AsyncIOScheduler()
        _sync_scheduler.start()
    for kind, model in (("ldap", m.MockLdap), ("dingtalk", m.MockDingtalk),
                        ("sync", m.MockSync)):
        rows = db.query(model).filter(model.sync_enabled == True).all()  # noqa: E712
        for cfg in rows:
            minutes = int(cfg.sync_interval_minutes or 0)
            if minutes <= 0 or not getattr(cfg, "sync_env_id", None):
                continue
            _sync_scheduler.add_job(
                _interval_job(kind, cfg.id), "interval", minutes=minutes,
                id=f"sync_{kind}_{cfg.id}", replace_existing=True,
                max_instances=1, coalesce=True, misfire_grace_time=600,
            )
            print(f"[定时同步] {kind}#{cfg.id} 每 {minutes} 分钟同步到环境 {cfg.sync_env_id}")


def reschedule_sync(kind: str, config_id: int, enabled: bool, minutes: int) -> None:
    """配置保存后同步调度状态。"""
    if _sync_scheduler is None:
        return
    job_id = f"sync_{kind}_{config_id}"
    try:
        _sync_scheduler.remove_job(job_id)
    except Exception:
        pass
    if enabled and minutes > 0:
        _sync_scheduler.add_job(
            _interval_job(kind, config_id), "interval", minutes=minutes,
            id=job_id, replace_existing=True, max_instances=1, coalesce=True,
            misfire_grace_time=600,
        )
        logger.info(f"[定时同步] {kind}#{config_id} 每 {minutes} 分钟")


# ---------------------------------------------------------------- HTTP 端点

_APPLY_LABELS = {"ldap": "LDAP 对接", "dingtalk": "钉钉对接", "sync": "通讯录同步"}


def _start_apply_thread(kind: str, config_id: int, body: dict,
                        operator: str = "") -> int:
    """启动一次后台对接：日志同时写环形缓冲（旧 /sync-log 界面）和 task_runs（操作审计）。"""
    buf = _get_buffer(kind, config_id)
    with _lock:
        if buf["running"]:
            raise HTTPException(status_code=409, detail="已有对接任务在执行中，请稍候")
        # 先在锁内置 running，堵住双击并发进入（真正执行时 run_apply_sync 会再置一次）
        buf["running"] = True
        buf["message"] = ""
        buf["last"] = None

    model = {"ldap": m.MockLdap, "dingtalk": m.MockDingtalk, "sync": m.MockSync}[kind]
    db = SessionLocal()
    try:
        cfg = db.query(model).get(config_id)
        if not cfg:
            with _lock:
                buf["running"] = False
            raise HTTPException(status_code=404, detail="配置不存在")
        name = (getattr(cfg, "name", "") or "").strip() or f"#{config_id}"
        target = str((body or {}).get("env_id") or getattr(cfg, "sync_env_id", "") or "")

        from ..task_runner import create_task, start_callable_task

        task_id = create_task(
            kind=f"{kind}_apply",
            title=f"{_APPLY_LABELS[kind]} · {name}",
            target=target,
            operator=operator,
        )
    except Exception:
        with _lock:
            buf["running"] = False
        raise
    finally:
        db.close()

    with _lock:
        buf["task_id"] = task_id

    def runner(handle):
        work_db = SessionLocal()
        try:
            run_apply_sync(kind, config_id, body, work_db,
                           on_log=lambda level, msg: handle.log(level, msg))
        finally:
            work_db.close()

    start_callable_task(task_id, runner)
    return task_id


@router.post("/mock-ldaps/{config_id}/apply-fastgpt-async")
def ldap_apply_async(config_id: int, body: dict | None = None,
                     user: dict = Depends(get_current_user)):
    task_id = _start_apply_thread("ldap", config_id, body or {}, user.get("name") or "")
    return {"ok": True, "task_id": task_id,
            "message": "对接任务已启动，请通过 /sync-log 查看实时进度"}


@router.post("/mock-dingtalks/{config_id}/apply-fastgpt-async")
def dingtalk_apply_async(config_id: int, body: dict | None = None,
                         user: dict = Depends(get_current_user)):
    task_id = _start_apply_thread("dingtalk", config_id, body or {}, user.get("name") or "")
    return {"ok": True, "task_id": task_id,
            "message": "对接任务已启动，请通过 /sync-log 查看实时进度"}


@router.post("/mock-syncs/{config_id}/apply-fastgpt-async")
def sync_apply_async(config_id: int, body: dict | None = None,
                     user: dict = Depends(get_current_user)):
    """企微 / 飞书共用：实例 kind=sync，provider 由配置行决定。"""
    task_id = _start_apply_thread("sync", config_id, body or {}, user.get("name") or "")
    return {"ok": True, "task_id": task_id,
            "message": "对接任务已启动，请通过 /sync-log 查看实时进度"}


@router.get("/mock-ldaps/{config_id}/sync-log")
def ldap_sync_log(config_id: int):
    return get_sync_log("ldap", config_id)


@router.get("/mock-dingtalks/{config_id}/sync-log")
def dingtalk_sync_log(config_id: int):
    return get_sync_log("dingtalk", config_id)


@router.get("/mock-syncs/{config_id}/sync-log")
def sync_sync_log(config_id: int):
    return get_sync_log("sync", config_id)
