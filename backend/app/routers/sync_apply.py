#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Mock LDAP / Mock 钉钉 一键对接 FastGPT + 定时同步。

与 ldap_apply.py（同步式、一次性返回）的关系：
- 那边是 LDAP 已有的"对接一次就完"的通道；本模块把同一套动作改造成**分步生成器**，
  每一步 yield 一条日志，对接在后台线程执行，前端通过 /sync-log 轮询近实时看到进度。
- 钉钉侧复用同样的步骤骨架：写 values → helm upgrade sso → rollout（钉钉无 pro 侧 env）。

日志契约：entries 内每条 {ts, level, message}；保留最近 MAX_LOG 条环形缓冲，
"实时"由前端 1 秒轮询实现（比 SSE 少一条长连接管理，行为上等价）。

定时同步：sync_enabled=1 且 sync_interval_minutes>0 的配置，用独立的
AsyncIOScheduler interval job 周期执行同一份 run_apply_sync，日志留痕可回看。
"""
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
from .mock_tools import get_host_ip
from tools.fastgpt_deploy import ssh_connect, run_ssh_command

# 整表要登录：apply-fastgpt-async 会真改目标 FastGPT 环境（下 SSH 写配置），
# sync-log 不外露凭证但会泄环境拓扑；四个端点都是界面触发，无匿名调用方。
router = APIRouter(dependencies=[Depends(get_current_user)])

logger = logging.getLogger(__name__)

MAX_LOG = 500
# (kind, config_id) -> {"entries": [...], "running": bool, "message": str, "last": {...}}
_log_buffers: dict[tuple[str, int], dict] = {}
_lock = threading.Lock()

_sync_scheduler: AsyncIOScheduler | None = None


# ---------------------------------------------------------------- 日志缓冲

class _BufferHandler(logging.Handler):
    def __init__(self, entries: list):
        super().__init__()
        self.entries = entries

    def emit(self, record: logging.LogRecord):
        self.entries.append({
            "ts": datetime.now().isoformat(timespec="seconds"),
            "level": record.levelname,
            "message": record.getMessage(),
        })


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

def _collect_logs(entries: list):
    """把本模块 logger 的输出收进 entries（对接线程内使用）。"""
    handler = _BufferHandler(entries)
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


def _dingtalk_values_yaml(cfg, base_url: str) -> str:
    """钉钉侧 values。sso-service 的 providerMap 键是 dingtalk（无 dingtalksync），
    SSO_PROVIDER 必须进 provideConfig 块（渲染进 Secret 才能被 sso 进程读到，
    缺失时调用即抛 provider is required）。Mock 只承接目录接口（topapi），
    登录侧 TOKEN_URL / GET_USER_INFO_URL / SSO_TARGET_URL 用真实钉钉端点。

    不写 deployment.image 块：helm upgrade 用的 chart 取自目标环境 artifacts，
    其内置默认镜像与该环境匹配（写占位符会破坏模板渲染）。
    """
    def q(v):
        v = str(v).replace("\\", "\\\\").replace('"', '\\"')
        return f'"{v}"'
    items = [
        ("SSO_PROVIDER", "dingtalk"),
        ("AUTH_TOKEN", "fastgpt-sso"),
        ("DINGTALK_TOPAPI_BASE_URL", base_url),
        # 目录同步的 gettoken：sso 用旧版 oapi 风格（GET ?appkey=&appsecret=，
        # 响应 errcode/access_token），须指向 mock 的 /gettoken；不配的话 sso
        # 回落到 https://api.dingtalk.com，集群内不可达 → ECONNREFUSED。
        ("DINGTALK_APP_ACCESS_TOKEN_URL", f"{base_url}/gettoken"),
        ("DINGTALK_CLIENT_ID", cfg.app_key or ""),
        ("DINGTALK_CLIENT_SECRET", cfg.app_secret or ""),
        ("DINGTALK_TOKEN_URL", "https://api.dingtalk.com/v1.0/userAccessToken"),
        ("DINGTALK_GET_USER_INFO_URL", "https://oapi.dingtalk.com/v1.0/contact/users/me"),
        ("SSO_TARGET_URL", "https://login.dingtalk.com/oauth2/auth"),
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
    logger.info(f"Mock 钉钉 Base URL: {base_url}（写进 SSO 的 DINGTALK_API_BASE）")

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


def run_apply_sync(kind: str, config_id: int, body: dict | None, db: Session) -> dict:
    """执行一次对接（后台线程由调用方决定）；捕获全部日志到环形缓冲。"""
    cfg_model = m.MockLdap if kind == "ldap" else m.MockDingtalk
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
    handler = _collect_logs(entries)
    with _lock:
        buf["running"] = True
        buf["message"] = ""
        buf["last"] = None
    started = time.time()
    try:
        summary = (_ldap_steps(db, cfg, env, body or {}) if kind == "ldap"
                   else _dingtalk_steps(db, cfg, env, body or {}))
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
        from ..database import SessionLocal
        db = SessionLocal()
        try:
            run_apply_sync(kind, config_id, {}, db)
            logger.info(f"[定时同步] {kind}#{config_id} 完成")
        except Exception as e:
            logger.error(f"[定时同步] {kind}#{config_id} 失败: {e}")
        finally:
            db.close()
    return job


def init_sync_scheduler(db: Session) -> None:
    """按库里的 sync 配置注册 interval job（后端启动时调用）。"""
    global _sync_scheduler
    if _sync_scheduler is None:
        _sync_scheduler = AsyncIOScheduler()
        _sync_scheduler.start()
    for kind, model in (("ldap", m.MockLdap), ("dingtalk", m.MockDingtalk)):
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

def _start_apply_thread(kind: str, config_id: int, body: dict) -> None:
    buf = _get_buffer(kind, config_id)
    with _lock:
        if buf["running"]:
            raise HTTPException(status_code=409, detail="已有对接任务在执行中，请稍候")

    def runner():
        db = SessionLocal()
        try:
            run_apply_sync(kind, config_id, body, db)
        except Exception:
            pass  # 日志与结果已在 run_apply_sync 内留痕
        finally:
            db.close()

    threading.Thread(target=runner, daemon=True).start()


@router.post("/mock-ldaps/{config_id}/apply-fastgpt-async")
def ldap_apply_async(config_id: int, body: dict | None = None):
    _start_apply_thread("ldap", config_id, body or {})
    return {"ok": True, "message": "对接任务已启动，请通过 /sync-log 查看实时进度"}


@router.post("/mock-dingtalks/{config_id}/apply-fastgpt-async")
def dingtalk_apply_async(config_id: int, body: dict | None = None):
    _start_apply_thread("dingtalk", config_id, body or {})
    return {"ok": True, "message": "对接任务已启动，请通过 /sync-log 查看实时进度"}


@router.get("/mock-ldaps/{config_id}/sync-log")
def ldap_sync_log(config_id: int):
    return get_sync_log("ldap", config_id)


@router.get("/mock-dingtalks/{config_id}/sync-log")
def dingtalk_sync_log(config_id: int):
    return get_sync_log("dingtalk", config_id)
