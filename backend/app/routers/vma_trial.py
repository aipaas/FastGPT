"""FastGPT 周期部署 API：任务增删改查、立即执行（SSE）、执行历史、失败重试（断点续跑）。"""
from __future__ import annotations

import asyncio
import ipaddress
import json
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import models as m
from ..auth import get_current_user
from ..database import SessionLocal
from ..sse_stream import sse_events, sse_response
from tools import vma_trial
from tools.deploy_stages import first_incomplete, stages_view
from tools.vma_trial_scheduler import get_vma_trial_scheduler, sync_job_from_config

router = APIRouter()

ALLOWED_TYPES = ("LLM", "embedding", "rerank", "p2t")

_TEXT_FIELDS = {
    "name", "schedule_mode", "channel", "target_ip", "ssh_password", "maintainer", "model_types",
}
_INT_FIELDS = {
    "enabled", "cron_hour", "cron_minute", "interval_minutes", "cpu", "memory", "hci_id",
    "delete_old_vm", "auto_license",
}


# ---------------------------------------------------------------- 读写辅助

def _status_of(cfg: Dict[str, Any]) -> str:
    """running 只在本进程确实有流水线在跑时才算；进程重启留下的 running 视为中断。"""
    status = cfg.get("last_run_status") or "never"
    if status == "running" and not vma_trial.is_running():
        return "interrupted"
    return status


def _user_label(user: Dict[str, Any]) -> str:
    """登录用户的可读名字：HCI 上按创建人建文件夹，用的是这个。"""
    user = user or {}
    return str(user.get("name") or user.get("username") or "").strip()


def _serialize(cfg: Dict[str, Any]) -> Dict[str, Any]:
    out = {key: cfg.get(key) for key in (
        "id", "name", "creator", "enabled", "schedule_mode", "cron_hour", "cron_minute",
        "interval_minutes",
        "channel", "hci_id", "target_ip", "delete_old_vm", "cpu", "memory",
        "ssh_password", "maintainer",
        "model_types", "auto_license",
        "last_run_id", "last_run_time", "last_run_status", "last_error",
        "last_vm_id", "last_env_ip",
    )}
    out["status"] = _status_of(cfg)
    out["progress"] = (cfg.get("last_progress") or "") if out["status"] == "running" else ""
    out["next_run_time"] = get_vma_trial_scheduler().next_run_time_for(cfg.get("id"))
    return out


def _apply_body(row, body: Dict[str, Any]) -> None:
    for key in _TEXT_FIELDS:
        if key in body and body[key] is not None:
            setattr(row, key, str(body[key]).strip())

    for key in _INT_FIELDS:
        if key in body and body[key] is not None:
            if key == "hci_id" and str(body[key]).strip() == "":
                setattr(row, key, None)
            else:
                try:
                    setattr(row, key, int(body[key]))
                except (TypeError, ValueError):
                    raise HTTPException(status_code=422, detail=f"{key} 必须是整数")


def _validate(row, exclude_id: Optional[int] = None) -> None:
    """保存前的业务校验：调度、IP、模型类型、HCI 存在性、目标 IP 不撞车。"""
    from sqlalchemy import func

    if row.model_types is not None:
        types = [t.strip() for t in str(row.model_types or "").split(",") if t.strip()]
        unknown = [t for t in types if t not in ALLOWED_TYPES]
        if unknown:
            raise HTTPException(status_code=422, detail=f"不支持的模型类型: {', '.join(unknown)}")
        row.model_types = ",".join(types)

    if row.schedule_mode not in ("daily", "interval"):
        raise HTTPException(status_code=422, detail="schedule_mode 只支持 daily/interval")
    if row.channel not in ("main", "release"):
        raise HTTPException(status_code=422, detail="channel 只支持 main/release")
    if int(row.cron_hour or 0) < 0 or int(row.cron_hour or 0) > 23:
        raise HTTPException(status_code=422, detail="cron_hour 必须在 0~23")
    if int(row.cron_minute or 0) < 0 or int(row.cron_minute or 0) > 59:
        raise HTTPException(status_code=422, detail="cron_minute 必须在 0~59")
    if row.schedule_mode == "interval" and int(row.interval_minutes or 0) < 1:
        raise HTTPException(status_code=422, detail="interval 模式必须设置间隔分钟数（≥1）")

    ip = str(row.target_ip or "").strip()
    if ip:
        # 以前只做非空校验，10.109.969.111 这类笔误要等流水线跑到配 IP 才报错
        # （HCI 只回 "invalid IP format"），这里提前拦下。
        try:
            ipaddress.ip_address(ip)
        except ValueError:
            raise HTTPException(
                status_code=422,
                detail=f"目标 IP「{row.target_ip}」不合法：IPv4 每段必须在 0~255 之间",
            )

    db = SessionLocal()
    try:
        if row.hci_id:
            if not db.get(m.HCI, int(row.hci_id)):
                raise HTTPException(status_code=422, detail=f"HCI 环境不存在（id={row.hci_id}）")
        if ip:
            query = db.query(m.VmaTrialConfig).filter(
                func.trim(m.VmaTrialConfig.target_ip) == ip
            )
            if exclude_id:
                query = query.filter(m.VmaTrialConfig.id != int(exclude_id))
            other = query.first()
            if other:
                raise HTTPException(
                    status_code=422,
                    detail=f"目标 IP {ip} 已被周期任务「{other.name or other.id}」使用，"
                           f"同一 IP 不能同时挂两个任务",
                )
    finally:
        db.close()


def _persist(task_id: Optional[int], body: Dict[str, Any],
             default_creator: str = "") -> Dict[str, Any]:
    """应用请求体 → 校验 → 落库 → 同步调度 job，返回最新任务字典。

    task_id 为 None 表示新建；行对象只在本函数的会话里使用，不跨会话传递。
    ``default_creator`` 是当前登录用户名：新建时写入 creator，老任务为空时补上
    （创建人不接受前端传值，避免把任务塞到别人的文件夹里）。
    """
    db = SessionLocal()
    try:
        row = db.get(m.VmaTrialConfig, int(task_id)) if task_id else None
        if task_id and not row:
            raise HTTPException(status_code=404, detail="周期任务不存在")
        if row is None:
            row = m.VmaTrialConfig(
                name="", enabled=1, schedule_mode="daily", cron_hour=4, cron_minute=0,
                interval_minutes=60, channel="release", cpu=12, memory=24, delete_old_vm=1,
                model_types="LLM,embedding,rerank,p2t",
                ssh_password="adminsangfornetwork", created_at=vma_trial._now(),
            )
            db.add(row)
        _apply_body(row, body)
        if default_creator and not str(row.creator or "").strip():
            row.creator = default_creator
        _validate(row, exclude_id=row.id if task_id else None)
        if not str(row.name or "").strip():
            row.name = "未命名周期任务"
        row.updated_at = vma_trial._now()
        db.commit()
        db.refresh(row)
        task_id = row.id
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

    cfg = vma_trial.get_config(int(task_id))
    sync_job_from_config(cfg)
    return cfg


# ---------------------------------------------------------------- 任务 CRUD

@router.get("/vma-trial/tasks")
def list_tasks(user: dict = Depends(get_current_user)):
    return [_serialize(cfg) for cfg in vma_trial.list_configs()]


@router.post("/vma-trial/tasks")
def create_task(body: Dict[str, Any], user: dict = Depends(get_current_user)):
    body = dict(body or {})
    if not str(body.get("name") or "").strip():
        raise HTTPException(status_code=422, detail="请填写周期任务名称")
    return _serialize(_persist(None, body, _user_label(user)))


@router.put("/vma-trial/tasks/{task_id}")
def update_task(task_id: int, body: Dict[str, Any], user: dict = Depends(get_current_user)):
    return _serialize(_persist(int(task_id), body or {}, _user_label(user)))


@router.delete("/vma-trial/tasks/{task_id}")
def delete_task(task_id: int, user: dict = Depends(get_current_user)):
    db = SessionLocal()
    try:
        row = db.get(m.VmaTrialConfig, int(task_id))
        if not row:
            raise HTTPException(status_code=404, detail="周期任务不存在")
        db.delete(row)
        db.commit()
    finally:
        db.close()
    get_vma_trial_scheduler().remove_job(f"vma_trial-{task_id}")
    return {"ok": True}


# ---------------------------------------------------------------- 立即执行 / 重试

def _run_sse(request: Request, cfg: Dict[str, Any], *, trigger: str = "manual",
             checkpoint: Optional[Dict[str, Any]] = None,
             from_stage: Optional[str] = None,
             parent_run_id: Optional[int] = None):
    if vma_trial.is_running():
        raise HTTPException(status_code=409, detail="已有周期部署任务在执行，请等待结束")

    if not cfg.get("hci_id") or not cfg.get("target_ip"):
        raise HTTPException(status_code=400, detail="请先配置 HCI 环境与目标 IP")

    run_id = vma_trial.create_run(trigger, cfg, parent_run_id=parent_run_id,
                                  checkpoint=checkpoint)

    def _flow():
        state: Dict[str, Any] = {"run_id": run_id}
        log_lines: List[str] = []
        yield {"level": "START", "message": "开始执行", "run_id": run_id}
        try:
            yield from vma_trial.run_trial(cfg, state, log_lines,
                                           checkpoint=checkpoint, from_stage=from_stage)
        finally:
            vma_trial.finish_run(run_id, state, log_lines)

    return sse_response(sse_events(request, _flow()))


@router.post("/vma-trial/tasks/{task_id}/run")
async def run_task(task_id: int, request: Request, user: dict = Depends(get_current_user)):
    """立即执行指定周期任务（与定时任务同一段流水线），SSE 推送日志。"""
    cfg = vma_trial.get_config(int(task_id))
    if not cfg:
        raise HTTPException(status_code=404, detail="周期任务不存在")
    return _run_sse(request, cfg)


@router.post("/vma-trial/runs/{run_id}/retry")
async def retry_run(run_id: int, request: Request, body: Optional[Dict[str, Any]] = None,
                    user: dict = Depends(get_current_user)):
    """从失败阶段重试（断点续跑），SSE 推送日志。

    新建一条 run（trigger=retry，带 parent_run_id）继承原 run 的断点，
    从 ``from_stage`` 起重跑该阶段及其后续阶段——不重导 VMA、不重建 VM。
    ``from_stage`` 缺省 = 第一个未完成（失败/中断）的阶段；对成功记录重试
    需显式指定阶段（如只重跑 configure_models）。
    """
    if vma_trial.is_running():
        raise HTTPException(status_code=409, detail="已有周期部署任务在执行，请等待结束")

    db = SessionLocal()
    try:
        r = db.get(m.VmaTrialRun, int(run_id))
        if not r:
            raise HTTPException(status_code=404, detail="执行记录不存在")
        try:
            checkpoint = json.loads(r.checkpoint or "{}")
        except ValueError:
            checkpoint = {}
        parent_run_id = int(r.id)
        run_target_ip = (r.target_ip or "").strip()
        run_vm_id = (r.vm_id or "").strip()
        config_id = r.config_id
    finally:
        db.close()

    pipeline = checkpoint.get("pipeline") or []
    if not pipeline:
        raise HTTPException(
            status_code=400,
            detail="该执行记录没有断点信息（旧版本执行的记录无法续跑），请直接重新执行",
        )

    keys = [str(p.get("key") or "") for p in pipeline]
    from_stage = str((body or {}).get("from_stage") or "").strip() or first_incomplete(pipeline, checkpoint)
    if not from_stage or from_stage not in keys:
        raise HTTPException(
            status_code=422,
            detail=f"from_stage 无效（可选: {', '.join(keys)}）；"
                   "记录已全部完成时请显式指定从哪个阶段重跑",
        )

    cfg = vma_trial.get_config(int(config_id)) if config_id else None
    if not cfg:
        raise HTTPException(status_code=400, detail="周期任务已删除，无法重试（可新建任务重新部署）")
    if run_target_ip:
        # 目标 IP 锁回原 run 的值：配置后来改过 IP 也不会续跑串机
        cfg["target_ip"] = run_target_ip

    # 护栏：这条执行已被更新的执行取代（任务当前是另一台虚拟机）时拒绝续跑——
    # 旧断点的 vmid 已被后续执行清场删掉，续跑要么重新导入一台孤儿机，
    # 要么在「SSH 已就绪」被跳过后静默打到后来那台机器上。同一台机器（同 lineage）不拦。
    my_vm = str((checkpoint.get("data") or {}).get("vm_id") or run_vm_id or "").strip()
    current_vm = str(cfg.get("last_vm_id") or "").strip()
    db = SessionLocal()
    try:
        latest = (
            db.query(m.VmaTrialRun.id)
            .filter(m.VmaTrialRun.config_id == int(config_id))
            .order_by(m.VmaTrialRun.id.desc())
            .first()
        )
        latest_id = int(latest[0]) if latest else None
    finally:
        db.close()
    if latest_id and latest_id != parent_run_id and current_vm and current_vm != my_vm:
        raise HTTPException(
            status_code=409,
            detail=f"该执行已被更新的执行取代（任务当前的虚拟机是 vmid={current_vm}，"
                   f"这条记录是 {my_vm or '（未建机）'}），续跑旧记录会打到错误的机器上。"
                   "请重试最新一条执行记录；要清场重来可对最新记录选「按 IP 释放旧机器」阶段重试",
        )

    return _run_sse(request, cfg, trigger="retry", checkpoint=checkpoint,
                    from_stage=from_stage, parent_run_id=parent_run_id)


# ---------------------------------------------------------------- 兼容旧单任务接口

@router.get("/vma-trial/config")
def get_config(user: dict = Depends(get_current_user)):
    return _serialize(vma_trial.get_or_create_config())


@router.put("/vma-trial/config")
def put_config(body: Dict[str, Any], user: dict = Depends(get_current_user)):
    cfg = vma_trial.get_or_create_config()
    return _serialize(_persist(int(cfg["id"]), body or {}, _user_label(user)))


@router.post("/vma-trial/run")
async def run_now(request: Request, user: dict = Depends(get_current_user)):
    return _run_sse(request, vma_trial.get_or_create_config())


@router.get("/vma-trial/preview")
async def preview(channel: str = "release", user: dict = Depends(get_current_user)):
    """取指定渠道当日最新的 VMA 信息（与部署面板同源，仅用于页面展示/核对）。"""
    from tools.fastgpt_upgrade import UpgradeError, resolve_vma_build

    try:
        return await asyncio.to_thread(resolve_vma_build, channel)
    except UpgradeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------------------------------------------------------------- 执行历史

def _run_dict(r: m.VmaTrialRun, with_log: bool = False) -> Dict[str, Any]:
    status = r.status or ""
    progress = r.progress or ""
    error = r.error or ""
    if status == "running" and not vma_trial.is_running():
        # 进程重启后流水线线程已消失，库里的 running 还没被启动时的 finalize 收敛：
        # 读的时候先按「中断」展示，别让执行历史一直挂着一个假的「运行中」
        status = "interrupted"
        progress = ""
        error = error or "服务重启，部署已中断（进程退出时流水线尚未完成）"
    out = {
        "id": r.id,
        "config_id": r.config_id,
        "config_name": r.config_name or "",
        "trigger": r.trigger,
        "status": status,
        "progress": progress,
        "started_at": r.started_at,
        "finished_at": r.finished_at,
        "channel": r.channel,
        "package_build_id": r.package_build_id,
        "package_build_time": r.package_build_time,
        "vma_name": r.vma_name,
        "target_ip": r.target_ip,
        "vm_id": r.vm_id,
        "env_id": r.env_id,
        "models_total": r.models_total or 0,
        "models_configured": r.models_configured or 0,
        "error": error,
        "parent_run_id": r.parent_run_id,
    }
    # 阶段列表（断点驱动）：run 已不在跑而阶段还挂 running 的，按 run 状态收敛
    try:
        checkpoint = json.loads(r.checkpoint or "{}")
    except ValueError:
        checkpoint = {}
    stages = stages_view(checkpoint)
    if status != "running":
        for s in stages:
            if s.get("status") == "running":
                s["status"] = "interrupted" if status == "interrupted" else "failed"
    out["stages"] = stages
    if with_log:
        out["vma_url"] = r.vma_url
        out["log"] = r.log
    return out


@router.get("/vma-trial/runs")
def list_runs(limit: int = 20, task_id: Optional[int] = None,
              user: dict = Depends(get_current_user)):
    limit = max(1, min(int(limit or 20), 100))
    db = SessionLocal()
    try:
        query = db.query(m.VmaTrialRun)
        if task_id:
            query = query.filter(m.VmaTrialRun.config_id == int(task_id))
        rows = query.order_by(m.VmaTrialRun.id.desc()).limit(limit).all()
        return [_run_dict(r) for r in rows]
    finally:
        db.close()


@router.get("/vma-trial/runs/{run_id}")
def get_run(run_id: int, user: dict = Depends(get_current_user)):
    db = SessionLocal()
    try:
        r = db.get(m.VmaTrialRun, run_id)
        if not r:
            raise HTTPException(status_code=404, detail="执行记录不存在")
        return _run_dict(r, with_log=True)
    finally:
        db.close()
