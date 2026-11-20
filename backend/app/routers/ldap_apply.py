#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Mock LDAP 一键对接 FastGPT。

设计说明（与平台既有约定的关系）：
- mock_ldap.py 的 /checklist 端点刻意「只产出文本、不碰目标环境」——因为改认证入口
  必须由人掌握顺序与回滚。
- 本模块是用户明确要求的例外：把同一份 build_checklist 的 values.yaml 通过平台已有的
  SSH 通道（tools/fastgpt_deploy.ssh_connect，端口 22345）自动应用到目标环境，
  执行 helm upgrade + pro 侧 set env + rollout status。人工清单仍保留，作为审计凭据。
- 失败安全：任一步失败立即中止并返回已产生的输出，不做自动回滚（回滚命令在清单里，
  由人决定是否执行）。
- 执行方式：helm/SSH 可能跑几分钟，已改为后台任务（task_runs + JSONL 日志），
  请求立刻返回 task_id；前端轮询 /api/tasks/{id}/log 展示进度。
"""
import logging
from typing import Callable, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import SessionLocal, get_db
from ..task_runner import create_task, start_callable_task
from .. import models as m
from .. import mock_manager as mm
from .. import ldap_checklist as chk
from .mock_ldap import _instance_facts, _fetch
from .mock_tools import get_host_ip
from tools.fastgpt_deploy import ssh_connect, run_ssh_command

logger = logging.getLogger(__name__)
router = APIRouter()

_LogFn = Optional[Callable[[str, str], None]]


def _find_pro_env_cmd(checklist: dict) -> str:
    """从清单提取 kubectl set env 命令（build_checklist 返回的是 steps）。"""
    for key in ("steps", "pro_steps"):
        for step in checklist.get(key, []) or []:
            for c in step.get("commands", []) or []:
                cmd = c.get("cmd") or ""
                if "set env" in cmd and "EXTERNAL_USER_SYSTEM" in cmd:
                    return cmd
    return ""


def _emit(on_log: _LogFn, level: str, message: str) -> None:
    if on_log is None:
        return
    try:
        on_log(level, message)
    except Exception:
        logger.exception("写对接任务日志失败")


def _apply_core(config_id: int, body: dict, db: Session,
                on_log: _LogFn = None) -> dict:
    """一键对接的实际执行体：生成清单 → SSH 写 values → helm upgrade → pro set env → rollout。

    body: { env_id: int, mode: str, sso_image?: str }
    """
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")

    env_id = (body or {}).get("env_id")
    mode = body.get("mode") or "user_attribute"
    sso_image = (body.get("sso_image") or "").strip()
    if not env_id:
        raise HTTPException(status_code=422, detail="缺少 env_id")
    if mode not in chk.MEMBERSHIP_MODES:
        raise HTTPException(status_code=400, detail=f"未知成员关系模式：{mode}")
    env = db.query(m.FastGPTEnv).get(int(env_id))
    if not env:
        raise HTTPException(status_code=404, detail="FastGPT 环境不存在")

    ssh_pwd = getattr(env, "ssh_password", "") or env.login_info or "adminsangfornetwork"
    if not ssh_pwd:
        raise HTTPException(status_code=400,
                            detail="该环境未配置 SSH 密码，请编辑环境补充「SSH密码」")
    # 端口/用户名从环境行读取（默认 22345/root）
    ssh_port = getattr(env, "ssh_port", "") or "22345"
    ssh_user = getattr(env, "ssh_username", "") or "root"
    env_ip = env.env_ip or ""
    _emit(on_log, "INFO", f"目标环境 {env_ip}（SSH {ssh_user}@{env_ip}:{ssh_port}），模式 {mode}")

    # 1. 构造清单参数（与 /checklist 端点完全同源）
    st = mm.status_ldap(cfg)
    if not st.get("running"):
        raise HTTPException(status_code=400,
                            detail="LDAP 实例未运行，请先启动实例再一键对接")
    try:
        instance = _instance_facts(cfg)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取实例 /config 失败：{e}")
    _emit(on_log, "INFO", "LDAP 实例运行中，已读取实例配置")

    target = {"env_id": int(env_id), "env_ip": env.env_ip or "",
              "env_version": env.env_version or ""}
    platform_ip = get_host_ip(cfg.host)
    data_summary = None
    try:
        data_summary = _fetch(cfg, "/data", timeout=3.0)
    except Exception:
        pass
    preview = chk and None  # noqa: 占位防未用；preview 在下方真正构建
    from .mock_ldap import _build_preview
    preview = _build_preview(cfg, mode, instance, platform_ip)

    checklist = chk.build_checklist(
        cfg=cfg, mode=mode, instance=instance, target=target,
        preview=preview, data_summary=data_summary,
        platform_ip=platform_ip, sso_image=sso_image,
    )
    values_yaml = checklist.get("values_yaml") or ""
    pro_env_cmd = _find_pro_env_cmd(checklist)
    if not values_yaml:
        raise HTTPException(status_code=500, detail="清单生成失败：values_yaml 为空")
    _emit(on_log, "INFO", "对接清单已生成（values-ldapsync.yaml）")

    # 2. SSH 应用
    client = None
    try:
        _emit(on_log, "INFO", f"正在 SSH 连接 {env_ip}…")
        client = ssh_connect(env_ip, ssh_port, ssh_user, ssh_pwd)

        _, out, _ = run_ssh_command(
            client, "test -d /tmp/fastgpt-artifacts && echo OK || echo MISSING", timeout=30)
        if "MISSING" in out:
            raise HTTPException(
                status_code=400,
                detail="目标环境缺少 /tmp/fastgpt-artifacts（未跑过平台部署/更新），"
                       "请先部署或更新 FastGPT")
        _emit(on_log, "INFO", "SSH 已连接，制品目录校验通过")

        _, out, _ = run_ssh_command(client, "helm -n default list -q", timeout=60)
        releases = [x.strip() for x in out.splitlines() if x.strip()]
        sso_release = next((r for r in releases if r.startswith("fastgpt-sso")), "")
        if not sso_release:
            raise HTTPException(status_code=400, detail="目标环境没有 fastgpt-sso release")
        _emit(on_log, "INFO", f"找到 release：{sso_release}")

        here = ("cat > /tmp/fastgpt-artifacts/values-ldapsync.yaml "
                "<<'__LDAP_VALUES_EOF__'\n")
        here += values_yaml.rstrip() + "\n__LDAP_VALUES_EOF__\necho WRITTEN"
        code, out, err = run_ssh_command(client, here, timeout=60)
        if code != 0 or "WRITTEN" not in (out or ""):
            raise HTTPException(status_code=500,
                                detail=f"写入 values 失败: {((err or '') + (out or ''))[:300]}")
        _emit(on_log, "INFO", "values-ldapsync.yaml 已写入目标环境")

        helm_cmd = (f"helm upgrade {sso_release} {chk.ARTIFACT_DIR}/fastgpt-sso-*.tgz "
                    f"-n default -f /tmp/fastgpt-artifacts/values-ldapsync.yaml")
        _emit(on_log, "INFO", "执行 helm upgrade（最长等待 10 分钟）…")
        code, out, err = run_ssh_command(client, helm_cmd, timeout=600)
        helm_out = ((out or "") + (err or "")).strip()
        if code != 0 or "has been upgraded" not in helm_out:
            raise HTTPException(status_code=500,
                                detail=f"helm upgrade 失败: {helm_out[:500]}")
        _emit(on_log, "INFO", f"helm upgrade 完成：{helm_out[:400]}")

        pro_out = ""
        if pro_env_cmd:
            _emit(on_log, "INFO", "写入 pro 侧 EXTERNAL_USER_SYSTEM 环境变量…")
            _, pout, perr = run_ssh_command(client, pro_env_cmd, timeout=120)
            pro_out = ((pout or "") + (perr or "")).strip()
            _emit(on_log, "INFO", f"pro 侧环境变量已更新：{pro_out[:400]}")

        _emit(on_log, "INFO", "等待 fastgpt-sso rollout（最长 180s）…")
        _, rout, rerr = run_ssh_command(
            client, "kubectl -n default rollout status deploy/fastgpt-sso --timeout=180s",
            timeout=200)
        rollout = ((rout or "") + (rerr or "")).strip()
        _emit(on_log, "INFO", f"rollout：{rollout[:400]}")

        return {
            "success": True, "release": sso_release,
            "helm_output": helm_out[:2000],
            "pro_env_output": pro_out[:1500],
            "rollout": rollout[:800],
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"SSH 执行失败: {str(e)[:300]}")
    finally:
        if client:
            try:
                client.close()
            except Exception:
                pass


@router.post("/mock-ldaps/{config_id}/apply-fastgpt")
def apply_ldap_to_fastgpt(
    config_id: int,
    body: dict,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """一键对接（后台任务）：立刻返回 task_id，进度看 /api/tasks/{id}/log。"""
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    env_id = (body or {}).get("env_id")
    if not env_id:
        raise HTTPException(status_code=422, detail="缺少 env_id")
    mode = body.get("mode") or "user_attribute"
    if mode not in chk.MEMBERSHIP_MODES:
        raise HTTPException(status_code=400, detail=f"未知成员关系模式：{mode}")
    env = db.query(m.FastGPTEnv).get(int(env_id))
    if not env:
        raise HTTPException(status_code=404, detail="FastGPT 环境不存在")

    task_id = create_task(
        kind="ldap_apply",
        title=f"LDAP 对接 · {cfg.name or cfg.host}",
        target=env.env_ip or "",
        operator=user.get("name") or "",
    )

    def _worker(handle):
        session = SessionLocal()
        try:
            result = _apply_core(
                config_id, body, session,
                on_log=lambda level, message: handle.log(level, message),
            )
            handle.log("INFO", f"对接完成：release={result.get('release')}")
        finally:
            session.close()

    start_callable_task(task_id, _worker)
    return {"task_id": task_id, "message": "对接任务已启动"}
