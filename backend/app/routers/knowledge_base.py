"""代码知识库（GitNexus 图谱索引）管理接口。

端点族：
  /kb/repos            仓库配置 CRUD（root/admin 或创建者可改）
  /kb/catalog          可选仓库目录（创建同步任务时的下拉来源，不落库）
  /kb/repos/{id}/run   触发流水线（后台线程执行，返回 run_id）
  /kb/repos/{id}/mcp   MCP 接入网关：启动/停止/查看连接信息（URL+Bearer）
  /kb/runs/{id}/events SSE 轮询回放执行状态（i18n-scan 同款）
  /kb/runs/{id}/log    JSONL 日志增量读取（日志抽屉）
  /kb/status           各仓新鲜度快照（直接读 meta.json + git，不打 MCP）
"""

from __future__ import annotations

import asyncio
import json
import subprocess
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models as m
from .. import kb_catalog
from .. import kb_mcp_manager
from ..auth import get_current_user
from ..database import get_db
from ..config import settings

router = APIRouter()


class KBRepoCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    repo_url: str = Field(min_length=1, max_length=300)
    branch: str = Field(default="main", max_length=100)
    checkout_dir: str = Field(default="", max_length=300)
    cron_hour: int = Field(default=3, ge=0, le=23)
    cron_minute: int = Field(default=0, ge=0, le=59)
    include_pro: bool = True
    max_retry: int = Field(default=3, ge=0, le=10)
    workers: int = Field(default=8, ge=1, le=16)
    embeddings_enabled: bool = True
    gitlab_project_id: str = Field(default="", max_length=40)
    artifact_repo_url: str = Field(default="", max_length=300)
    remark: str = Field(default="", max_length=200)


class KBRepoUpdate(BaseModel):
    repo_url: str | None = None
    branch: str | None = None
    checkout_dir: str | None = None
    cron_hour: int | None = Field(default=None, ge=0, le=23)
    cron_minute: int | None = Field(default=None, ge=0, le=59)
    include_pro: bool | None = None
    max_retry: int | None = Field(default=None, ge=0, le=10)
    workers: int | None = Field(default=None, ge=1, le=16)
    embeddings_enabled: bool | None = None
    gitlab_project_id: str | None = None
    artifact_repo_url: str | None = None
    remark: str | None = None


def _repo_payload(cfg: m.KBRepoConfig) -> dict:
    return {
        "id": cfg.id, "name": cfg.name, "repo_url": cfg.repo_url, "branch": cfg.branch,
        "checkout_dir": cfg.checkout_dir, "enabled": bool(cfg.enabled),
        "cron_hour": cfg.cron_hour, "cron_minute": cfg.cron_minute,
        "include_pro": bool(cfg.include_pro), "max_retry": cfg.max_retry, "workers": cfg.workers,
        "embeddings_enabled": bool(cfg.embeddings_enabled),
        "gitlab_project_id": cfg.gitlab_project_id, "artifact_repo_url": cfg.artifact_repo_url,
        "mcp_enabled": bool(cfg.mcp_enabled), "mcp_port": cfg.mcp_port or 0,
        "mcp_status": cfg.mcp_status or "stopped",
        "last_status": cfg.last_status, "last_synced_commit": cfg.last_synced_commit,
        "last_indexed_commit": cfg.last_indexed_commit, "last_run_time": cfg.last_run_time,
        "creator": cfg.creator, "created_at": cfg.created_at, "remark": cfg.remark,
    }


def _run_payload(r: m.KBRunRecord) -> dict:
    return {
        "id": r.id, "repo_id": r.repo_id, "trigger": r.trigger, "status": r.status,
        "phase": r.phase, "mode": r.mode, "before_commit": r.before_commit,
        "after_commit": r.after_commit, "indexed_commit": r.indexed_commit,
        "started_at": r.started_at, "finished_at": r.finished_at, "duration_sec": r.duration_sec,
        "error_kind": r.error_kind, "error_message": r.error_message,
        "retry_count": r.retry_count, "submodule_partial": bool(r.submodule_partial),
        "publish_status": r.publish_status, "artifact_url": r.artifact_url, "log_path": r.log_path,
    }


def _check_write_perm(user: dict, cfg: m.KBRepoConfig) -> None:
    if user["role"] not in ("root", "admin") and cfg.creator != user["name"]:
        raise HTTPException(status_code=403, detail="无权操作此仓库配置")


@router.get("/kb/repos")
def list_kb_repos(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    rows = db.query(m.KBRepoConfig).order_by(m.KBRepoConfig.id.asc()).all()
    return [_repo_payload(c) for c in rows]


@router.get("/kb/catalog")
def list_kb_catalog(user: dict = Depends(get_current_user)):
    """可选仓库目录：创建同步任务时的下拉来源（name+remote+默认分支），不落库。"""
    return kb_catalog.catalog_items()


@router.post("/kb/repos")
def create_kb_repo(
    payload: KBRepoCreate,
    run_now: bool = Query(True, description="创建后立即触发首次索引（行进入增量同步中）"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if db.query(m.KBRepoConfig.id).filter(m.KBRepoConfig.name == payload.name).first():
        raise HTTPException(status_code=409, detail=f"仓库 {payload.name} 已存在")
    cfg = m.KBRepoConfig(
        name=payload.name, repo_url=payload.repo_url, branch=payload.branch,
        checkout_dir=payload.checkout_dir, enabled=1,
        cron_hour=payload.cron_hour, cron_minute=payload.cron_minute,
        include_pro=1 if payload.include_pro else 0,
        max_retry=payload.max_retry, workers=payload.workers,
        embeddings_enabled=1 if payload.embeddings_enabled else 0,
        gitlab_project_id=payload.gitlab_project_id, artifact_repo_url=payload.artifact_repo_url,
        creator=user["name"], created_at=datetime.now().isoformat(timespec="seconds"),
        remark=payload.remark,
    )
    db.add(cfg)
    db.commit()
    # 新建默认启用 → 同步注册 cron 任务
    from tools.kb_scheduler import get_kb_scheduler
    get_kb_scheduler().add_job(job_id=f"kb_index_{cfg.id}", repo_id=cfg.id,
                               cron_hour=cfg.cron_hour, cron_minute=cfg.cron_minute)
    # 创建即首跑：同步任务建好就立即建一次索引（锁冲突等异常不阻断创建，行会回落 never）
    if run_now:
        from tools import kb_pipeline
        try:
            kb_pipeline.create_and_start(cfg.id, "manual", "auto")
            cfg.last_status = "running"
            db.commit()
        except kb_pipeline.PipelineError:
            pass
    return _repo_payload(cfg)


@router.put("/kb/repos/{config_id}")
def update_kb_repo(
    config_id: int,
    payload: KBRepoUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    _check_write_perm(user, cfg)
    for key, value in payload.model_dump(exclude_unset=True).items():
        if key in ("include_pro", "embeddings_enabled"):
            value = 1 if value else 0
        setattr(cfg, key, value)
    db.commit()
    _sync_job(db, cfg)
    return _repo_payload(cfg)


@router.delete("/kb/repos/{config_id}")
def delete_kb_repo(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    _check_write_perm(user, cfg)
    running = db.query(m.KBRunRecord).filter(
        m.KBRunRecord.repo_id == config_id,
        m.KBRunRecord.status.in_(["pending", "running"]),
    ).first()
    if running:
        raise HTTPException(status_code=409, detail="有运行中的任务，不能删除")
    from tools.kb_scheduler import get_kb_scheduler
    get_kb_scheduler().remove_job(f"kb_index_{config_id}")
    # 删除同步任务：先停该仓 MCP 网关（失败不阻断删除）
    try:
        kb_mcp_manager.stop_mcp(db, cfg)
    except Exception:
        pass
    db.query(m.KBRunRecord).filter(m.KBRunRecord.repo_id == config_id).delete()
    db.delete(cfg)
    db.commit()
    return {"success": True}


@router.post("/kb/repos/{config_id}/toggle")
def toggle_kb_repo(
    config_id: int,
    enabled: bool,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    _check_write_perm(user, cfg)
    cfg.enabled = 1 if enabled else 0
    db.commit()
    _sync_job(db, cfg)
    return {"success": True, "enabled": enabled}


def _sync_job(db: Session, cfg: m.KBRepoConfig) -> None:
    from tools.kb_scheduler import get_kb_scheduler
    scheduler = get_kb_scheduler()
    job_id = f"kb_index_{cfg.id}"
    if cfg.enabled:
        scheduler.add_job(job_id=job_id, repo_id=cfg.id,
                          cron_hour=cfg.cron_hour, cron_minute=cfg.cron_minute)
    else:
        scheduler.remove_job(job_id)


@router.post("/kb/repos/{config_id}/run")
def run_kb_pipeline(
    config_id: int,
    mode: str = Query("auto", pattern="^(auto|incremental|full)$"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """触发一次流水线（后台线程执行）。mode=full 即人工全量重建入口。"""
    from tools import kb_pipeline

    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    trigger = "manual_full" if mode == "full" else "manual"
    try:
        run_id = kb_pipeline.create_and_start(config_id, trigger, mode)
    except kb_pipeline.PipelineError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    record = db.get(m.KBRunRecord, run_id)
    return _run_payload(record)


# ---------------------------------------------------------------- MCP 接入网关

def _mcp_host(request: Request) -> str:
    """回退主机：优先 kb_mcp_public_base（在 connection_info 内处理），其次请求 Host。"""
    host = (request.headers.get("host") or "").split(":")[0].strip()
    return host or (request.url.hostname or "")


@router.get("/kb/repos/{config_id}/mcp")
def get_kb_mcp(
    config_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """查看该仓 MCP 接入信息（含实况探测）；未启动则回吐 stopped 空 URL。"""
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    cfg.mcp_status = kb_mcp_manager.status_mcp(cfg)
    db.commit()
    return kb_mcp_manager.connection_info(cfg, settings.kb_mcp_public_base, _mcp_host(request))


@router.post("/kb/repos/{config_id}/mcp/access")
def access_kb_mcp(
    config_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """“MCP接入”按钮：未启则拉起网关，返回远程可达 URL + Bearer。"""
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    _check_write_perm(user, cfg)
    try:
        kb_mcp_manager.start_mcp(db, cfg)
    except kb_mcp_manager.KbMcpError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return kb_mcp_manager.connection_info(cfg, settings.kb_mcp_public_base, _mcp_host(request))


@router.post("/kb/repos/{config_id}/mcp/stop")
def stop_kb_mcp(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    _check_write_perm(user, cfg)
    try:
        return kb_mcp_manager.stop_mcp(db, cfg)
    except kb_mcp_manager.KbMcpError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


@router.post("/kb/runs/{run_id}/cancel")
def cancel_kb_run(
    run_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.kb_pipeline import cancel_run

    record = db.get(m.KBRunRecord, run_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    if record.status not in ("pending", "running"):
        raise HTTPException(status_code=409, detail="当前任务不能取消")
    cancel_run(run_id)
    return {"success": True}


@router.get("/kb/repos/{config_id}/runs")
def list_kb_runs(
    config_id: int,
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    rows = (
        db.query(m.KBRunRecord)
        .filter(m.KBRunRecord.repo_id == config_id)
        .order_by(m.KBRunRecord.id.desc())
        .limit(limit)
        .all()
    )
    return [_run_payload(r) for r in rows]


@router.get("/kb/runs/{run_id}")
def get_kb_run(
    run_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    record = db.get(m.KBRunRecord, run_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _run_payload(record)


@router.get("/kb/runs/{run_id}/log")
def get_kb_run_log(
    run_id: int,
    offset: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=2000),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.kb_pipeline import read_log_tail

    record = db.get(m.KBRunRecord, run_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    return read_log_tail(record.log_path or "", offset, limit)


@router.get("/kb/runs/{run_id}/events")
async def kb_run_events(
    run_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """SSE：每秒轮询本 run 的 DB 状态推送（长 analyze 下比长挂子进程流更稳）。"""
    if not db.get(m.KBRunRecord, run_id):
        raise HTTPException(status_code=404, detail="任务不存在")

    async def event_stream():
        while True:
            if await request.is_disconnected():
                break
            current = db.get(m.KBRunRecord, run_id)
            if not current:
                break
            yield f"data: {json.dumps(_run_payload(current), ensure_ascii=False)}\n\n"
            if current.status in ("success", "partial", "failed"):
                break
            await asyncio.sleep(1)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


@router.get("/kb/status")
def kb_status(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """新鲜度快照：indexed vs HEAD 直接读检出目录（不依赖 gitnexus status 文本输出）。"""
    data_dir = Path(settings.kb_data_dir).expanduser().resolve()
    result = []
    for cfg in db.query(m.KBRepoConfig).order_by(m.KBRepoConfig.id.asc()).all():
        checkout = Path(cfg.checkout_dir).expanduser().resolve() if (cfg.checkout_dir or "").strip() \
            else data_dir / "checkouts" / cfg.name
        entry = {
            "id": cfg.id, "name": cfg.name, "branch": cfg.branch,
            "enabled": bool(cfg.enabled), "last_status": cfg.last_status,
            "checkout": str(checkout), "checkout_exists": checkout.is_dir(),
            "stale": None, "indexed_commit": "", "head_commit": "", "distance": None,
            "indexed_at": "", "last_run_time": cfg.last_run_time or "",
            "index_nodes": 0, "index_embeddings": 0,
            "mcp_status": cfg.mcp_status or "stopped", "mcp_port": cfg.mcp_port or 0,
        }
        meta_path = checkout / ".gitnexus" / "meta.json"
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                entry["indexed_commit"] = str(meta.get("lastCommit") or "")
                entry["indexed_at"] = str(meta.get("indexedAt") or "")
                stats = meta.get("stats") or {}
                entry["index_nodes"] = int(stats.get("nodes") or 0)
                entry["index_embeddings"] = int(stats.get("embeddings") or 0)
            except Exception:
                pass
        try:
            head = subprocess.run(["git", "-C", str(checkout), "rev-parse", "HEAD"],
                                  capture_output=True, text=True, timeout=30).stdout.strip()
            entry["head_commit"] = head
            if head:
                if entry["indexed_commit"]:
                    entry["stale"] = entry["indexed_commit"] != head
                    if entry["stale"]:
                        count = subprocess.run(
                            ["git", "-C", str(checkout), "rev-list", "--count",
                             f"{entry['indexed_commit']}..HEAD"],
                            capture_output=True, text=True, timeout=60).stdout.strip()
                        entry["distance"] = int(count) if count.isdigit() else None
                else:
                    entry["stale"] = True
        except Exception:
            pass
        result.append(entry)
    return result


@router.get("/kb/jobs")
def kb_jobs(user: dict = Depends(get_current_user)):
    from tools.kb_scheduler import get_kb_scheduler
    return get_kb_scheduler().get_jobs()
