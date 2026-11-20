"""代码知识库（GitNexus 图谱索引）管理接口。

端点族：
  /kb/repos            仓库配置 CRUD（root/admin 或创建者可改）
  /kb/catalog          可选仓库目录（创建同步任务时的下拉来源，不落库）
  /kb/repos/{id}/run   触发流水线（后台线程执行，返回 run_id）
  /kb/repos/{id}/mcp   MCP 接入网关：启动/停止/查看连接信息（URL+Bearer）
  /kb/mcp/gateway      统一网关：一个入口聚合全部图谱（清单含用途说明，可编辑）
  /kb/runs/{id}/events SSE 轮询回放执行状态（i18n-scan 同款）
  /kb/runs/{id}/log    JSONL 日志增量读取（日志抽屉）
  /kb/status           各仓新鲜度快照（直接读 meta.json + git，不打 MCP）
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models as m
from .. import kb_catalog
from .. import kb_gateway
from .. import kb_group
from .. import kb_mcp_manager
from .. import kb_rename
from .. import kb_serve
from .. import gitnexus_home
from ..auth import get_current_user
from ..database import SessionLocal, get_db
from ..config import settings
from ..task_runner import audit_action, audit_event, create_task, start_callable_task

router = APIRouter()
logger = logging.getLogger(__name__)


class KBRepoCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    repo_url: str = Field(min_length=1, max_length=300)
    branch: str = Field(default="main", max_length=100)
    checkout_dir: str = Field(default="", max_length=300)
    enabled: bool = True
    schedule_mode: str = Field(default="daily", pattern="^(daily|interval)$")
    cron_hour: int = Field(default=3, ge=0, le=23)
    cron_minute: int = Field(default=0, ge=0, le=59)
    interval_minutes: int = Field(default=0, ge=0, le=10080)
    include_pro: bool = True
    max_retry: int = Field(default=3, ge=0, le=10)
    workers: int = Field(default=8, ge=1, le=16)
    embeddings_enabled: bool = True
    embedding_model_id: int | None = None
    group_name: str = Field(default="", max_length=80)   # 非空=跨库任务（加入该命名组）；空=单库
    cross_repo: bool = True
    gitlab_project_id: str = Field(default="", max_length=40)
    artifact_repo_url: str = Field(default="", max_length=300)
    remark: str = Field(default="", max_length=200)
    scene: str = Field(default="", max_length=2000)   # 统一网关清单里的用途说明（供模型多图谱选型）


class KBRepoUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)   # 改名=迁移检出/快照/MCP 服务名
    repo_url: str | None = None
    branch: str | None = None
    checkout_dir: str | None = None
    enabled: bool | None = None
    schedule_mode: str | None = Field(default=None, pattern="^(daily|interval)$")
    cron_hour: int | None = Field(default=None, ge=0, le=23)
    cron_minute: int | None = Field(default=None, ge=0, le=59)
    interval_minutes: int | None = Field(default=None, ge=0, le=10080)
    include_pro: bool | None = None
    max_retry: int | None = Field(default=None, ge=0, le=10)
    workers: int | None = Field(default=None, ge=1, le=16)
    embeddings_enabled: bool | None = None
    embedding_model_id: int | None = None
    group_name: str | None = Field(default=None, max_length=80)
    cross_repo: bool | None = None
    gitlab_project_id: str | None = None
    artifact_repo_url: str | None = None
    remark: str | None = None
    scene: str | None = Field(default=None, max_length=2000)


class KBRepoBatchRequest(BaseModel):
    """批量创建：一组同属一个命名跨库组（group_name 空=各自单库）。"""
    items: list[KBRepoCreate] = Field(min_length=1, max_length=50)
    run_now: bool = Field(default=True, description="创建后逐仓触发首次索引")


class KBGroupSettings(BaseModel):
    """跨库组共享设置：定时/嵌入/submodule 等组级配置，一次写到组内全部成员。

    字段缺省即不覆盖（exclude_unset），与 KBRepoUpdate 语义一致；
    embedding_model_id 显式传 null = 回落平台默认。
    """
    enabled: bool | None = None
    schedule_mode: str | None = Field(default=None, pattern="^(daily|interval)$")
    cron_hour: int | None = Field(default=None, ge=0, le=23)
    cron_minute: int | None = Field(default=None, ge=0, le=59)
    interval_minutes: int | None = Field(default=None, ge=0, le=10080)
    include_pro: bool | None = None
    embeddings_enabled: bool | None = None
    embedding_model_id: int | None = None


class KBGroupRename(BaseModel):
    group_name: str = Field(min_length=1, max_length=80)


# git 仓库地址前缀白名单：SSH(git@)、scp-like(git@host:path)、http(s)://、ssh:// 均可
def _validate_repo_url(repo_url: str) -> None:
    url = (repo_url or "").strip()
    if not url:
        raise HTTPException(status_code=422, detail="仓库地址不能为空")
    lowered = url.lower()
    ok = (url.startswith("git@") or lowered.startswith("https://")
          or lowered.startswith("http://") or lowered.startswith("ssh://")
          or lowered.startswith("git://"))
    if not ok:
        raise HTTPException(
            status_code=422,
            detail="仓库地址需为 git 克隆地址（git@... 或 http(s)://... 或 ssh://...）")


def _validate_embedding_model(db: Session, model_id: int | None) -> None:
    """给定 embedding_model_id 时，必须存在且为 embedding 类型；None 合法（回落全局）。"""
    if model_id is None:
        return
    model = db.get(m.Model, model_id)
    if not model:
        raise HTTPException(status_code=422, detail=f"embedding 模型 {model_id} 不存在")
    if (model.model_type or "").strip().lower() != "embedding":
        raise HTTPException(status_code=422,
                            detail=f"模型 {model.model_name} 不是 embedding 类型，无法用于语义嵌入")


def _repo_payload(cfg: m.KBRepoConfig) -> dict:
    return {
        "id": cfg.id, "name": cfg.name, "repo_url": cfg.repo_url, "branch": cfg.branch,
        "checkout_dir": cfg.checkout_dir, "enabled": bool(cfg.enabled),
        "schedule_mode": cfg.schedule_mode or "daily", "interval_minutes": cfg.interval_minutes or 0,
        "cron_hour": cfg.cron_hour, "cron_minute": cfg.cron_minute,
        "include_pro": bool(cfg.include_pro), "max_retry": cfg.max_retry, "workers": cfg.workers,
        "embeddings_enabled": bool(cfg.embeddings_enabled),
        "embedding_model_id": cfg.embedding_model_id,
        "group_name": cfg.group_name or "", "cross_repo": bool(cfg.cross_repo),
        "last_group_sync": cfg.last_group_sync or "",
        "gitlab_project_id": cfg.gitlab_project_id, "artifact_repo_url": cfg.artifact_repo_url,
        "mcp_enabled": bool(cfg.mcp_enabled), "mcp_port": cfg.mcp_port or 0,
        "mcp_status": cfg.mcp_status or "stopped",
        # MCP 服务名由别名现算：改名后客户端配置里的 key 也要跟着换
        "mcp_name": f"gitnexus-{cfg.name}",
        # 服务快照（网关实际读的那一份）：只读 DB 列，不探盘，保持列表接口廉价
        "snapshot_status": cfg.snapshot_status or "",
        "snapshot_at": cfg.snapshot_at or "",
        "snapshot_commit": cfg.snapshot_commit or "",
        "snapshot_bytes": cfg.snapshot_bytes or 0,
        "last_status": cfg.last_status, "last_synced_commit": cfg.last_synced_commit,
        "last_indexed_commit": cfg.last_indexed_commit, "last_run_time": cfg.last_run_time,
        "creator": cfg.creator, "created_at": cfg.created_at, "remark": cfg.remark,
        # 统一网关用：模型据此在多个图谱/分支间选型（界面可编辑）
        "scene": cfg.scene or "",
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
        # 整体进度（0-100）+ 明细：analyze 段为 gitnexus 真实百分比，其余阶段为阶段起点
        "percent": int(r.percent or 0), "detail": r.detail or "",
    }


def _check_write_perm(user: dict, cfg: m.KBRepoConfig) -> None:
    if user["role"] not in ("root", "admin") and cfg.creator != user["name"]:
        raise HTTPException(status_code=403, detail="无权操作此仓库配置")


def _refresh_gateway(db: Session) -> None:
    """统一网关清单随配置/网关实况刷新。

    网关按 mtime 热读 catalog.json，所以改用途说明、改别名、启停某仓网关都是**即时生效**，
    不需要重启统一网关。清单刷新失败绝不能连累 KB 本身的写操作——只记日志。
    """
    try:
        kb_gateway.refresh_catalog(db)
    except Exception as exc:
        logger.warning("[kb] 刷新统一网关清单失败：%s", exc)


@router.get("/kb/repos")
def list_kb_repos(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    rows = db.query(m.KBRepoConfig).order_by(m.KBRepoConfig.id.asc()).all()
    return [_repo_payload(c) for c in rows]


@router.get("/kb/catalog")
def list_kb_catalog(user: dict = Depends(get_current_user)):
    """可选仓库目录：创建同步任务时的下拉来源（name+remote+默认分支），不落库。"""
    return kb_catalog.catalog_items()


def _create_config(db: Session, user: dict, payload: KBRepoCreate, run_now: bool) -> m.KBRepoConfig:
    """校验 + 落库 + 挂定时 + （可选）触发首跑。重名检查由调用方前置。

    cross_repo 语义改为由命名跨库组驱动：group_name 非空→跨库任务(cross_repo=1)，空→单库。
    """
    name_err = kb_rename.name_error(payload.name)
    if name_err:
        raise HTTPException(status_code=422, detail=name_err)
    _validate_repo_url(payload.repo_url)
    _validate_embedding_model(db, payload.embedding_model_id)
    clash = _checkout_conflict(db, name=payload.name, checkout_dir=payload.checkout_dir)
    if clash:
        raise HTTPException(
            status_code=409,
            detail=f"检出目录与任务「{clash}」相同，两个任务并发索引会写坏同一份图谱")
    group_name = (payload.group_name or "").strip()
    if group_name:
        name_err = kb_group.group_name_error(group_name)
        if name_err:
            raise HTTPException(status_code=422, detail=name_err)
    clash = _group_repo_conflict(db, group_name=group_name, repo_url=payload.repo_url)
    if clash:
        raise HTTPException(
            status_code=409,
            detail=f"跨库组「{group_name}」已有任务「{clash}」指向同一仓库；同一仓在一个组里只会剩下一个登记名，"
                   f"跨库链接分不清是哪份检出（请用一个任务，或按分支分组建不同组）")
    # 跨库与否完全由命名组驱动：有组名=跨库任务；无组名=单库任务（cross_repo=0）
    cross_repo = 1 if group_name else 0
    cfg = m.KBRepoConfig(
        name=payload.name, repo_url=payload.repo_url, branch=payload.branch,
        checkout_dir=payload.checkout_dir, enabled=1 if payload.enabled else 0,
        schedule_mode=payload.schedule_mode, interval_minutes=payload.interval_minutes,
        cron_hour=payload.cron_hour, cron_minute=payload.cron_minute,
        include_pro=1 if payload.include_pro else 0,
        max_retry=payload.max_retry, workers=payload.workers,
        embeddings_enabled=1 if payload.embeddings_enabled else 0,
        embedding_model_id=payload.embedding_model_id,
        group_name=group_name, cross_repo=cross_repo,
        gitlab_project_id=payload.gitlab_project_id, artifact_repo_url=payload.artifact_repo_url,
        creator=user["name"], created_at=datetime.now().isoformat(timespec="seconds"),
        remark=payload.remark, scene=payload.scene,
    )
    db.add(cfg)
    db.commit()
    if cfg.enabled:
        from tools.kb_scheduler import get_kb_scheduler
        get_kb_scheduler().add_job(
            job_id=f"kb_index_{cfg.id}", repo_id=cfg.id,
            cron_hour=cfg.cron_hour, cron_minute=cfg.cron_minute,
            schedule_mode=cfg.schedule_mode or "daily", interval_minutes=cfg.interval_minutes or 0,
            last_run_time=str(cfg.last_run_time or ""))
    if run_now:
        from tools import kb_pipeline
        try:
            kb_pipeline.create_and_start(
                cfg.id, "manual", "auto", creator=user.get("name") or "")
            cfg.last_status = "running"
            db.commit()
        except kb_pipeline.PipelineError:
            pass
    return cfg


def _name_exists(db: Session, name: str) -> bool:
    return bool(db.query(m.KBRepoConfig.id).filter(m.KBRepoConfig.name == name).first())


def _checkout_conflict(db: Session, *, name: str, checkout_dir: str,
                       exclude_id: int | None = None) -> str:
    """返回与本条配置解析到同一检出目录的已有别名，无冲突返回空串。

    两个任务共用一份检出时，跑同一个目录的 analyze 会并发写坏 .gitnexus（流水线锁是按
    别名分的，挡不住）。托管检出按别名各自建子目录，自然不撞；只有显式指定外部目录可能重叠。
    """
    target = kb_group.resolve_checkout(name, checkout_dir)
    for other in db.query(m.KBRepoConfig).all():
        if exclude_id is not None and other.id == exclude_id:
            continue
        try:
            if kb_group.resolve_checkout(other.name, other.checkout_dir or "") == target:
                return other.name
        except OSError:
            continue
    return ""


def _repo_identity(url: str) -> str:
    """仓库标识：地址末段去掉 .git（`git@h:org/pdf2text.git` → pdf2text）。

    gitnexus 的注册表登记名就是由它推导的，因此两个任务指向同一仓时会共用一个登记名。
    """
    segs = [s for s in re.split(r"[/:\\]", (url or "").strip()) if s]
    tail = segs[-1].lower() if segs else ""
    return tail[:-4] if tail.endswith(".git") else tail


def _group_repo_conflict(db: Session, *, group_name: str, repo_url: str,
                         exclude_id: int | None = None) -> str:
    """同一跨库组里已有任务指向同一仓库 → 返回那个别名，无冲突返回空串。

    组内成员靠登记名解析，同仓两个别名（常见于两个分支）会落在同一个名字上：
    sync 不报错但跨库链接会随机指向其中一份检出。想并存就分组建，不能同组。
    """
    group = (group_name or "").strip()
    identity = _repo_identity(repo_url)
    if not group or not identity:
        return ""
    for other in db.query(m.KBRepoConfig).all():
        if exclude_id is not None and other.id == exclude_id:
            continue
        if (other.group_name or "").strip() != group:
            continue
        if _repo_identity(other.repo_url) == identity:
            return other.name
    return ""


@router.post("/kb/repos")
def create_kb_repo(
    payload: KBRepoCreate,
    run_now: bool = Query(True, description="创建后立即触发首次索引（行进入增量同步中）"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if _name_exists(db, payload.name):
        raise HTTPException(status_code=409, detail=f"仓库别名 {payload.name} 已存在")
    cfg = _create_config(db, user, payload, run_now)
    audit_event(kind="kb_repo_create",
                title=f"新增知识库任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "",
                detail=f"仓库：{payload.repo_url}" + ("；创建后立即索引" if run_now else ""))
    return _repo_payload(cfg)


@router.post("/kb/repos/batch")
def create_kb_repo_batch(
    body: KBRepoBatchRequest,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """批量创建：多选仓库逐条建任务（重名跳过不阻断整批）；group_name 非空则归入同一命名跨库组。

    返回逐项结果：{created:[cfg...], skipped:[name...], failed:[{name,error}...]}。
    """
    created, skipped, failed = [], [], []
    for payload in body.items:
        if _name_exists(db, payload.name):
            skipped.append(payload.name)
            continue
        try:
            cfg = _create_config(db, user, payload, body.run_now)
            created.append(_repo_payload(cfg))
        except HTTPException as exc:
            failed.append({"name": payload.name, "error": str(exc.detail)})
    audit_event(kind="kb_repo_create",
                title=f"批量新增知识库任务 · 成功 {len(created)} / 跳过 {len(skipped)} / 失败 {len(failed)}",
                target=", ".join(item.get("name", "") for item in created),
                operator=user.get("name") or "",
                detail=("失败：" + "；".join(f"{f['name']}（{f['error']}）" for f in failed))
                       if failed else "")
    return {"created": created, "skipped": skipped, "failed": failed}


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
    data = payload.model_dump(exclude_unset=True)
    # 改名是一次盘上迁移（检出/快照/注册表/组），先全部校验完再动手
    rename_to: str | None = None
    if "name" in data:
        requested = kb_rename.clean_name(data.pop("name"))
        if requested != kb_rename.clean_name(cfg.name):
            name_err = kb_rename.name_error(requested)
            if name_err:
                raise HTTPException(status_code=422, detail=name_err)
            if _name_exists(db, requested):
                raise HTTPException(
                    status_code=409,
                    detail=f"别名「{requested}」已被其他同步任务占用（别名全库唯一，同时决定 MCP 服务名 gitnexus-<别名>）")
            if "checkout_dir" in data and (data.get("checkout_dir") or "").strip() != (cfg.checkout_dir or "").strip():
                raise HTTPException(status_code=422, detail="别名与检出目录不能在同一次保存里同时修改，请分两步")
            running = db.query(m.KBRunRecord.id).filter(
                m.KBRunRecord.repo_id == cfg.id,
                m.KBRunRecord.status.in_(["pending", "running"]),
            ).first()
            if running:
                raise HTTPException(status_code=409, detail="该仓库有运行中的同步任务，等结束或先取消后再改名")
            rename_to = requested
    if "repo_url" in data:
        _validate_repo_url(data["repo_url"] or "")
    if "embedding_model_id" in data:
        _validate_embedding_model(db, data["embedding_model_id"])
    if "checkout_dir" in data:
        clash = _checkout_conflict(db, name=cfg.name, checkout_dir=data["checkout_dir"] or "",
                                   exclude_id=cfg.id)
        if clash:
            raise HTTPException(
                status_code=409,
                detail=f"检出目录与任务「{clash}」相同，两个任务并发索引会写坏同一份图谱")
    if "group_name" in data:
        new_group = (data.get("group_name") or "").strip()
        # 只在改名时校验：历史组名可能本身就不合法（如中文），不挡无关编辑；
        # 用 /kb/group/rename 改成合法名即可修复。
        if new_group and new_group != (cfg.group_name or "").strip():
            name_err = kb_group.group_name_error(new_group)
            if name_err:
                raise HTTPException(status_code=422, detail=name_err)
    if "group_name" in data or "repo_url" in data:
        clash = _group_repo_conflict(
            db, group_name=data.get("group_name", cfg.group_name or ""),
            repo_url=data.get("repo_url", cfg.repo_url or ""), exclude_id=cfg.id)
        if clash:
            raise HTTPException(
                status_code=409,
                detail=f"跨库组已有任务「{clash}」指向同一仓库，同组内无法区分两份检出（请用一个任务，或按分支分组建不同组）")
    old_group = (cfg.group_name or "").strip()
    old_name = cfg.name
    # 只有调度相关字段变了才重挂 job：_sync_job 会按 last_run_time 重算下次时间，
    # 改用途说明/备注这类无关字段不该把 interval 的倒计时拨回原处。
    schedule_before = (bool(cfg.enabled), str(cfg.schedule_mode or "daily"),
                       int(cfg.interval_minutes or 0), int(cfg.cron_hour or 0),
                       int(cfg.cron_minute or 0))
    for key, value in data.items():
        if key in ("include_pro", "embeddings_enabled", "cross_repo", "enabled"):
            value = 1 if value else 0
        setattr(cfg, key, value)
    # group_name 变更后重新派生 cross_repo（有命名组=跨库，无组=单库）
    if "group_name" in data:
        cfg.cross_repo = 1 if (cfg.group_name or "").strip() else 0
    # 改名发生在其它字段落库之后、commit 之前：盘上迁移用旧名算路径，组键用旧组名
    mcp_was_running = bool(rename_to) and kb_mcp_manager.status_mcp(cfg) == "running"
    if rename_to:
        from tools import kb_locks
        locks_dir = Path(settings.kb_data_dir).expanduser().resolve() / "locks"
        try:
            # 与流水线同一把锁：改名期间不能有 analyze 在写检出
            lock_path = kb_locks.acquire(locks_dir, cfg.name, f"rename-{cfg.id}", wait_sec=1.0)
        except kb_locks.LockBusy as exc:
            db.rollback()
            raise HTTPException(status_code=409, detail=f"该仓库正在执行同步任务，暂不能改名：{exc}")
        try:
            info = kb_rename.rename_repo(cfg, rename_to, group=old_group)
            cfg.name = rename_to
            logger.info("[kb] 同步任务改名 %s → %s：%s", old_name, rename_to,
                        "；".join(info.get("notes") or []) or "仅改别名")
        except kb_rename.RenameError as exc:
            db.rollback()
            raise HTTPException(status_code=exc.status, detail=str(exc))
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"改名迁移失败：{exc}")
        finally:
            kb_locks.release(lock_path)
    db.commit()
    schedule_after = (bool(cfg.enabled), str(cfg.schedule_mode or "daily"),
                      int(cfg.interval_minutes or 0), int(cfg.cron_hour or 0),
                      int(cfg.cron_minute or 0))
    if schedule_after != schedule_before:
        _sync_job(db, cfg)
    _refresh_gateway(db)
    if mcp_was_running:
        # 网关工作目录跟着检出挪了：原地重启到新目录，避免 pidfile 配对检查把它当脏文件
        try:
            kb_mcp_manager.restart_mcp(db, cfg)
        except Exception as exc:
            logger.warning("[kb] 改名后重启 MCP 网关失败：%s", exc)
    audit_event(kind="kb_repo_update",
                title=f"修改知识库任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "",
                detail="；".join(filter(None, [
                    f"改名为 {rename_to}（原名 {old_name}）" if rename_to else "",
                    ("改动字段：" + ", ".join(sorted(data))) if data else "",
                ])))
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
    # 运行日志随任务一起消失：行删了之后这些 .jsonl 再无归属，留着就是孤儿垃圾
    group_name = (cfg.group_name or "").strip()   # commit 后 cfg 不可读，先拿下来
    logs_removed = 0
    for (log_path,) in db.query(m.KBRunRecord.log_path).filter(
            m.KBRunRecord.repo_id == config_id).all():
        if not (log_path or "").strip():
            continue
        try:
            p = Path(log_path)
            if p.is_file():
                p.unlink()
                logs_removed += 1
        except OSError:
            pass
    db.query(m.KBRunRecord).filter(m.KBRunRecord.repo_id == config_id).delete()
    # Purge the platform-managed checkout here: the row is gone after commit (cfg
    # detached, name unreadable), so nothing else ever removes it -> disk leak.
    # External checkouts (developer's own repo) are never touched.
    from tools import kb_pipeline
    try:
        purge = kb_pipeline.purge_managed_checkout(cfg)
    except Exception:
        purge = "error"
    # 服务快照同理：槽留在盘上就是没人认领的死数据，且 serve 侧注册表会挂一条指向空气的条目
    try:
        serve_dropped = kb_serve.drop_snapshots_for_checkout(kb_serve.build_checkout_dir(cfg))
    except Exception:
        serve_dropped = False
    # 剪全局注册表里因这次删除而悬空的条目：gitnexus 无 unregister 命令，不剪则
    # group sync 永远试图跟一个已消失的仓建跨库链接
    try:
        managed_root = Path(settings.kb_data_dir).expanduser().resolve() / "checkouts"
        pruned = gitnexus_home.prune_dangling(managed_root)
    except Exception:
        pruned = 0
    db.delete(cfg)
    db.commit()
    _refresh_gateway(db)  # 该图谱已从清单里摘掉
    # 跨库组里最后一个成员被删 → 组目录（bridge/contracts/meta）就是残留派生物，
    # 留着会让下次建同名组直接复用一个装着旧成员的组。
    group_cleaned = ""
    group = group_name
    if group and not any((c.group_name or "").strip() == group
                         for c in db.query(m.KBRepoConfig).all()):
        group_dir = gitnexus_home.gitnexus_home_dir() / "groups" / group
        try:
            group_cleaned = "removed" if kb_pipeline._rmtree_hard(group_dir) else "partial"
        except Exception:
            group_cleaned = "error"
    audit_event(kind="kb_repo_delete",
                title=f"删除知识库任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "",
                detail=f"清理运行记录 {logs_removed} 条；检出目录：{purge}")
    return {"success": True, "checkout_purge": purge, "registry_pruned": pruned,
            "logs_removed": logs_removed, "group_dir": group_cleaned,
            "serve_snapshot_dropped": serve_dropped}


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
    audit_event(kind="kb_repo_toggle",
                title=f"{'启用' if enabled else '停用'}知识库任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "")
    return {"success": True, "enabled": enabled}


def _sync_job(db: Session, cfg: m.KBRepoConfig) -> None:
    from tools.kb_scheduler import get_kb_scheduler
    scheduler = get_kb_scheduler()
    job_id = f"kb_index_{cfg.id}"
    if cfg.enabled:
        scheduler.add_job(
            job_id=job_id, repo_id=cfg.id,
            cron_hour=cfg.cron_hour, cron_minute=cfg.cron_minute,
            schedule_mode=cfg.schedule_mode or "daily", interval_minutes=cfg.interval_minutes or 0,
            last_run_time=str(cfg.last_run_time or ""))
    else:
        scheduler.remove_job(job_id)


@router.post("/kb/repos/{config_id}/run")
def run_kb_pipeline(
    config_id: int,
    mode: str = Query("auto", pattern="^(auto|incremental|full|reembed)$"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """触发一次流水线（后台线程执行）。

    mode=full 人工全量重建（--force）；mode=reembed 仅重建语义嵌入（--drop-embeddings，
    图与 FTS 保留），用于清理历史重复嵌入行。
    """
    from tools import kb_pipeline

    cfg = db.get(m.KBRepoConfig, config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="配置不存在")
    trigger = {"full": "manual_full", "reembed": "manual_reembed"}.get(mode, "manual")
    try:
        run_id = kb_pipeline.create_and_start(
            config_id, trigger, mode, creator=user.get("name") or "")
    except kb_pipeline.PipelineError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    record = db.get(m.KBRunRecord, run_id)
    return _run_payload(record)


# ---------------------------------------------------------------- MCP 接入网关

def _mcp_host(request: Request) -> str:
    """回退主机：优先 kb_mcp_public_base 与运行时探测（在 connection_info 内处理），其次请求 Host。"""
    host = (request.headers.get("host") or "").split(":")[0].strip()
    return host or (request.url.hostname or "")


def _mcp_connection(db: Session, cfg: m.KBRepoConfig, request: Request) -> dict:
    """统一回吐接入信息，并携带该仓所属命名跨库组的成员数供 JSON 组级条目。

    附带服务来源：网关读的是快照还是构建槽，决定“索引期间会不会断”，对使用者是可感知的
    语义差异，不能藏在后端里。
    """
    group_name = (cfg.group_name or "").strip()
    members = len(_group_member_configs(db, group_name)) if group_name else 0
    info = kb_mcp_manager.connection_info(
        cfg, settings.kb_mcp_public_base, _mcp_host(request), group_name, members)
    state = kb_mcp_manager.serve_state(cfg)
    info["serves_snapshot"] = state["serves_snapshot"]
    info["serve_enabled"] = state["serve_enabled"]
    info["snapshot_commit"] = (cfg.snapshot_commit or "") if state["serves_snapshot"] else ""
    info["serve_note"] = (
        "网关读服务快照，仓库重建索引期间查询不中断" if state["serves_snapshot"]
        else "尚无服务快照，网关读构建槽：该仓索引重建期间会暂停网关（首轮索引跑完后自动发布快照）"
        if state["serve_enabled"] else "服务快照已关闭，网关与 analyze 共用构建槽")
    return info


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
    return _mcp_connection(db, cfg, request)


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
    with audit_action(kind="kb_mcp_start", title=f"启动图谱 MCP · {cfg.name}",
                      target=cfg.name or "", operator=user.get("name") or ""):
        try:
            kb_mcp_manager.start_mcp(db, cfg)
        except kb_mcp_manager.KbMcpError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    _refresh_gateway(db)  # 清单里该图谱的状态 running/stopped 变了
    return _mcp_connection(db, cfg, request)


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
    with audit_action(kind="kb_mcp_stop", title=f"停止图谱 MCP · {cfg.name}",
                      target=cfg.name or "", operator=user.get("name") or ""):
        try:
            result = kb_mcp_manager.stop_mcp(db, cfg)
        except kb_mcp_manager.KbMcpError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    _refresh_gateway(db)
    return result


# ---------------------------------------------------------------- 统一网关（一个入口聚合全部图谱）

def _gateway_permission(user: dict) -> None:
    """启停统一网关是平台级动作（影响所有客户端的那一条配置），限 root/admin。"""
    if user["role"] not in ("root", "admin"):
        raise HTTPException(status_code=403, detail="仅管理员可启停统一网关")


def _gateway_connection(db: Session, request: Request) -> dict:
    info = kb_gateway.connection_info(
        db, settings.kb_gateway_public_base, _mcp_host(request))
    # 清单随取随建：界面打开即看到最新状态（含各仓网关是否 running）。
    # 各仓 Bearer 与回环地址只给网关进程用（它读 catalog.json），不回吐浏览器：
    # 客户端只需要统一网关这一份服务级令牌。
    info["graphs"] = [
        {k: v for k, v in g.items() if k not in ("token", "url")}
        for g in kb_gateway.graph_rows(db)
    ]
    info["group_name"] = settings.kb_group_name
    info["global_enabled"] = bool(settings.kb_gateway_enabled)
    return info


@router.get("/kb/mcp/gateway")
def get_kb_gateway(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """统一网关接入信息 + 当前图谱清单（含用途说明，界面可直接编辑后保存）。"""
    return _gateway_connection(db, request)


@router.post("/kb/mcp/gateway/start")
def start_kb_gateway(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _gateway_permission(user)
    with audit_action(kind="kb_gateway_start", title="启动知识库 MCP 统一网关",
                      target="kb-gateway", operator=user.get("name") or ""):
        try:
            kb_gateway.start(db)
        except kb_gateway.KbGatewayError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return _gateway_connection(db, request)


@router.post("/kb/mcp/gateway/stop")
def stop_kb_gateway(
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _gateway_permission(user)
    with audit_action(kind="kb_gateway_stop", title="停止知识库 MCP 统一网关",
                      target="kb-gateway", operator=user.get("name") or ""):
        return kb_gateway.stop(db)


@router.post("/kb/mcp/gateway/restart")
def restart_kb_gateway(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    _gateway_permission(user)
    with audit_action(kind="kb_gateway_restart", title="重启知识库 MCP 统一网关",
                      target="kb-gateway", operator=user.get("name") or ""):
        try:
            kb_gateway.restart(db)
        except kb_gateway.KbGatewayError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return _gateway_connection(db, request)


@router.post("/kb/runs/{run_id}/cancel")
def cancel_kb_run(
    run_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.kb_pipeline import cancel_run, finalize_zombie_run

    record = db.get(m.KBRunRecord, run_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    if record.status not in ("pending", "running"):
        raise HTTPException(status_code=409, detail="当前任务不能取消")
    if cancel_run(run_id):
        return {"success": True, "zombie": False, "message": "已通知运行中的任务停止"}
    # 本进程没有该 run 的取消事件 = 僵尸（服务重启/线程消失）。就地终结，
    # 否则 running 标记永远卡住删除入口
    finalize_zombie_run(db, run_id)
    db.refresh(record)
    record.error_message = "任务已手动终结（僵尸兜底：执行线程已不在）"
    db.commit()
    return {"success": True, "zombie": True, "message": "执行线程已不存在，任务已强制终结"}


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


# HEAD 探活缓存：checkout → (time.monotonic(), head)。/kb/status 被前端轮询，每仓每条
# 记录都起一个 git 子进程；大仓（含 submodule）在 Windows 上单次可达十秒级，并发时直接把
# 接口拖到超时，正在跑的细分进度反而看不见。空闲仓允许短暂陈旧，运行中的仓根本不探。
_head_cache: dict[str, tuple[float, str]] = {}
_head_cache_lock = threading.Lock()
HEAD_TTL_SEC = 20.0
HEAD_TIMEOUT_SEC = 3.0
DISTANCE_TIMEOUT_SEC = 5.0


def _probe_head(checkout: Path) -> str:
    """带 TTL 缓存地读 HEAD；超时/失败回退上次值（首次失败返回空串）。"""
    key = str(checkout)
    now = time.monotonic()
    with _head_cache_lock:
        hit = _head_cache.get(key)
        if hit and now - hit[0] < HEAD_TTL_SEC:
            return hit[1]
    try:
        head = subprocess.run(["git", "-C", key, "rev-parse", "HEAD"],
                              capture_output=True, text=True,
                              timeout=HEAD_TIMEOUT_SEC).stdout.strip()
    except Exception:
        # git 正被流水线并发写（fetch/reset）或太慢：宁可显示上一次的值，不闪空
        return hit[1] if hit else ""
    with _head_cache_lock:
        _head_cache[key] = (now, head)
    return head


def _probe_distance(checkout: Path, from_commit: str):
    """indexed..HEAD 的提交数；探不到返回 None（界面显示 '-'）。"""
    try:
        out = subprocess.run(["git", "-C", str(checkout), "rev-list", "--count",
                              f"{from_commit}..HEAD"],
                             capture_output=True, text=True,
                             timeout=DISTANCE_TIMEOUT_SEC).stdout.strip()
    except Exception:
        return None
    return int(out) if out.isdigit() else None


@router.get("/kb/status")
def kb_status(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """新鲜度快照：indexed 读 meta.json，HEAD 带缓存探活（不依赖 gitnexus status 文本输出）。"""
    data_dir = Path(settings.kb_data_dir).expanduser().resolve()
    # 活动 run（pending/running）一次取全并按仓归并：id  desc 语义用最大 id 覆盖，避免 N+1 查询
    active_runs: dict[int, m.KBRunRecord] = {}
    for run in (db.query(m.KBRunRecord)
                .filter(m.KBRunRecord.status.in_(("pending", "running")))
                .order_by(m.KBRunRecord.id.asc()).all()):
        active_runs[run.repo_id] = run
    result = []
    missing_by_group: dict[str, list[str]] = {}
    for cfg in db.query(m.KBRepoConfig).order_by(m.KBRepoConfig.id.asc()).all():
        checkout = Path(cfg.checkout_dir).expanduser().resolve() if (cfg.checkout_dir or "").strip() \
            else data_dir / "checkouts" / cfg.name
        entry = {
            "id": cfg.id, "name": cfg.name, "branch": cfg.branch, "repo_url": cfg.repo_url,
            "enabled": bool(cfg.enabled), "last_status": cfg.last_status,
            "schedule_mode": cfg.schedule_mode or "daily", "interval_minutes": cfg.interval_minutes or 0,
            "cron_hour": cfg.cron_hour, "cron_minute": cfg.cron_minute,
            "embeddings_enabled": bool(cfg.embeddings_enabled),
            "embedding_model_id": cfg.embedding_model_id, "cross_repo": bool(cfg.cross_repo),
            "group_name": cfg.group_name or "",
            "include_pro": bool(cfg.include_pro), "last_group_sync": cfg.last_group_sync or "",
            "checkout": str(checkout), "checkout_exists": checkout.is_dir(),
            "stale": None, "indexed_commit": "", "head_commit": "", "distance": None,
            "indexed_at": "", "last_run_time": cfg.last_run_time or "",
            "index_nodes": 0, "index_embeddings": 0, "index_incomplete": False,
            "group_missing": [],
            "mcp_status": cfg.mcp_status or "stopped", "mcp_port": cfg.mcp_port or 0,
            # 服务快照实况：前端据此在索引进行中区分“不中断”与“会暂停”
            "snapshot_status": cfg.snapshot_status or "",
            "snapshot_commit": cfg.snapshot_commit or "",
            "snapshot_at": cfg.snapshot_at or "",
        }
        # 活动 run 的 id + 阶段 + 索引模式：前端据此把“同步中”细化成
        # 克隆/子模块/嵌入探活/全量或增量索引等具体进展，并在删除时发起取消
        active_run = active_runs.get(cfg.id)
        entry["last_run_id"] = active_run.id if active_run else 0
        entry["last_phase"] = (active_run.phase or "") if active_run else ""
        entry["last_mode"] = (active_run.mode or "") if active_run else ""
        entry["last_percent"] = int(active_run.percent or 0) if active_run else 0
        entry["last_detail"] = (active_run.detail or "") if active_run else ""
        meta_path = checkout / ".gitnexus" / "meta.json"
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                entry["indexed_commit"] = str(meta.get("lastCommit") or "")
                entry["indexed_at"] = str(meta.get("indexedAt") or "")
                stats = meta.get("stats") or {}
                entry["index_nodes"] = int(stats.get("nodes") or 0)
                entry["index_embeddings"] = int(stats.get("embeddings") or 0)
                # 被打断的 analyze 会在 meta 里留下 incrementalInProgress：图只写了一半（
                # 旧行已删、新行未写），影响分析会把"查不到"当成"没人用"。必须显式报出来。
                # 但当该仓有 active run（正在跑）时，此标记只是正常执行中间态，不应误报。
                entry["index_incomplete"] = bool(meta.get("incrementalInProgress")) and active_run is None
            except Exception:
                pass
        if active_run is not None:
            # 流水线正在 fetch/reset/submodule：此刻 HEAD 本身就在被改写，且 git 子进程
            # 极易抢不到锁超时。陈旧度留空，等 run 结束的下一次轮询再算。
            entry["head_commit"] = active_run.after_commit or ""
        elif entry["checkout_exists"]:
            head = _probe_head(checkout)
            entry["head_commit"] = head
            if head:
                if entry["indexed_commit"]:
                    entry["stale"] = entry["indexed_commit"] != head
                    if entry["stale"]:
                        entry["distance"] = _probe_distance(checkout, entry["indexed_commit"])
                else:
                    entry["stale"] = True
        gname = (cfg.group_name or "").strip()
        if gname:
            # 同组两个任务指向同一仓、或成员被删，都会让 gitnexus 按登记名解析不到成员，
            # 而 sync 依旧 rc=0：不报出来就只能看见“跨库链接 0”。
            if gname not in missing_by_group:
                missing_by_group[gname] = kb_group.group_missing(gname)
            entry["group_missing"] = missing_by_group[gname]
        result.append(entry)
    return result


@router.get("/kb/jobs")
def kb_jobs(user: dict = Depends(get_current_user)):
    from tools.kb_scheduler import get_kb_scheduler
    return get_kb_scheduler().get_jobs()


# ---------------------------------------------------------------- 跨仓库索引（group）

def _group_member_configs(db: Session, group_name: str):
    """某命名组的跨库成员（cross_repo=1 且 group_name 相同）。"""
    return (
        db.query(m.KBRepoConfig)
        .filter(m.KBRepoConfig.cross_repo == 1, m.KBRepoConfig.group_name == (group_name or "").strip())
        .all()
    )


def _group_names(db: Session) -> list[str]:
    """现存跨库任务涉及的命名组（去重，排除空组=单库）。"""
    rows = (
        db.query(m.KBRepoConfig.group_name)
        .filter(m.KBRepoConfig.cross_repo == 1)
        .distinct()
        .all()
    )
    return sorted({(r[0] or "").strip() for r in rows if (r[0] or "").strip()})


def _check_group_perm(user: dict, configs) -> None:
    if user["role"] in ("root", "admin"):
        return
    if not configs:
        raise HTTPException(status_code=403, detail="无跨库组成员，无法操作")
    if not any(c.creator == user["name"] for c in configs):
        raise HTTPException(status_code=403, detail="无权操作跨库组（需任一成员仓的创建者）")


@router.get("/kb/group")
def get_kb_group(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """命名跨库组列表：每个组的存在态 + 成员列表 + 最近 sync 时间。"""
    groups = []
    for name in _group_names(db):
        configs = _group_member_configs(db, name)
        state = kb_group.group_state(name)
        groups.append({
            "group": state.get("group"),
            "exists": bool(state.get("exists")),
            "name_error": state.get("name_error", ""),
            "members": [
                {"id": c.id, "name": c.name, "indexed": kb_group.is_indexed(c),
                 "last_group_sync": c.last_group_sync or ""}
                for c in configs
            ],
        })
    return {"groups": groups}


def _sync_kb_group_job(targets: list[str], handle) -> None:
    db = SessionLocal()
    try:
        results = []
        for name in targets:
            handle.log("INFO", f"重建跨库链接：{name}…")
            try:
                res = kb_group.sync_group(db, name)
            except Exception as exc:  # 单组失败不影响其余组
                res = {"group": name, "error": str(exc)[:300]}
            err = (res or {}).get("error")
            if err:
                handle.log("ERROR", f"{name} 失败：{err}")
            else:
                handle.log("INFO", f"{name} 跨库链接已重建")
            results.append(res)
        handle.emit({"level": "RESULT", "message": "组同步完成",
                     "data": {"groups": results}})
    finally:
        db.close()


@router.post("/kb/group/sync")
def sync_kb_group(
    group: str = Query("", description="指定命名组；空=逐个同步全部命名组"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """手动重建跨库链接：登记成员 + gitnexus group sync（后台任务，分钟级）。"""
    targets = [group.strip()] if group.strip() else _group_names(db)
    if not targets:
        return {"groups": [], "error": "无命名跨库组"}
    # 权限同步校验：没有权限就直接拒绝，不要把用户等进一个注定失败的后台任务
    for name in targets:
        _check_group_perm(user, _group_member_configs(db, name))
    title = f"跨库链接同步 · {targets[0]}" if len(targets) == 1 else f"跨库链接同步 · {len(targets)} 个组"
    task_id = create_task(
        kind="kb_group_sync",
        title=title,
        target=", ".join(targets),
        operator=user.get("name") or "",
    )
    start_callable_task(task_id, lambda h: _sync_kb_group_job(targets, h))
    return {"task_id": task_id}


@router.post("/kb/group/rename")
def rename_kb_group(
    body: KBGroupRename,
    group: str = Query(..., min_length=1, description="当前组名"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """跨库组改名：组内全部成员一起迁移到新名，并清掉旧名在 gitnexus 侧的组产物。

    组名就是 gitnexus 的 groups/<name> 目录名（规则见 kb_group.group_name_error），
    所以改名不是简单 UPDATE：旧名目录里留着 group.yaml/bridge.lbug/contracts.json，
    不清掉的话 group list 会多出一个僵尸组。新组的跨库链接由调用方随后触发
    /kb/group/sync 按新名重建（与“往组里加仓”同一套流程）。
    """
    old = group.strip()
    new = body.group_name.strip()
    members = _group_member_configs(db, old)
    if not members:
        raise HTTPException(status_code=404, detail=f"跨库组「{old}」下没有成员任务")
    _check_group_perm(user, members)
    if new == old:
        return {"group": old, "previous": old, "renamed": 0, "removed": []}
    name_err = kb_group.group_name_error(new)
    if name_err:
        raise HTTPException(status_code=422, detail=name_err)
    if _group_member_configs(db, new):
        raise HTTPException(status_code=409, detail=f"跨库组「{new}」已存在，请换一个名字")
    for cfg in members:
        cfg.group_name = new
        cfg.cross_repo = 1     # 命名组驱动：有组名就是跨库任务
    db.commit()
    for cfg in members:
        _sync_job(db, cfg)
    removed = kb_group.remove_group_artifacts(old)
    # 目标名若有同名残留目录（例如上一次改名只建了一半），一并清掉，避免新组继承陈旧成员
    removed += kb_group.remove_group_artifacts(new)
    audit_event(kind="kb_group_rename",
                title=f"跨库组改名 · {old} → {new}",
                target=f"{old} → {new}",
                operator=user.get("name") or "",
                detail=f"迁移成员 {len(members)} 个")
    return {"group": new, "previous": old, "renamed": len(members), "removed": removed}


@router.put("/kb/group/settings")
def update_kb_group_settings(
    body: KBGroupSettings,
    group: str = Query(..., min_length=1, description="命名跨库组"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """把共享设置（定时/嵌入/submodule）一次性写到命名组内全部成员。

    跨库组在列表里折叠成一行，组级配置（尤其同步周期）没有逐仓改的入口；
    这里按组一次写全，避免 N 次局部更新留下“半组旧值”。
    """
    name = group.strip()
    members = _group_member_configs(db, name)
    if not members:
        raise HTTPException(status_code=404, detail=f"跨库组「{name}」下没有成员任务")
    _check_group_perm(user, members)
    data = body.model_dump(exclude_unset=True)
    if "embedding_model_id" in data:
        _validate_embedding_model(db, data["embedding_model_id"])
    for cfg in members:
        for key, value in data.items():
            if key in ("include_pro", "embeddings_enabled", "enabled"):
                value = 1 if value else 0
            setattr(cfg, key, value)
    db.commit()
    for cfg in members:
        _sync_job(db, cfg)
    audit_event(kind="kb_group_update",
                title=f"修改跨库组设置 · {name}",
                target=name,
                operator=user.get("name") or "",
                detail=("改动字段：" + ", ".join(sorted(data))) if data else "")
    return {"group": name, "updated": [_repo_payload(c) for c in members]}
