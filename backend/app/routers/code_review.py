"""FastGPT 代码 review（agent 检视）接口：扫描任务族 + 仓库来源 + agent 配置与预检 + 问题报表。

端点族与 /kb/* 同构，界面因此能同一套排版：
  /review-scan/configs            扫描任务 CRUD（一行 = 一个任务 = 一仓）
  /review-scan/configs/batch      多选仓库批量建任务，返回 {created, skipped, failed}
  /review-scan/configs/{id}/...   toggle / run-now
  /review-scan/repos              建任务时的代码仓库列表（附带图谱快照状态）
  /review-scan/agent              agent CLI 配置（固定跟随本机登录）+ /detect 一键探测 + /check 预检
  /review-scan/tasks/{id}/log     JSONL 日志增量读（与 /kb/runs/{id}/log 同形态）
  /review-scan/tasks/{id}/...     issues / facets / export.json / cancel / delete

与中英文扫描共用同一张任务/问题表和同一套运行时（tools.scan_runtime），差别只在
pipeline_code 与判据来源：判据现在在 agent 脑子里，后端只做窗口、落库与展示。
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import agent_settings
from .. import kb_catalog
from .. import models as m
from ..auth import get_current_user
from ..config import settings
from ..database import get_db
from ..schemas import (
    I18nScanIssuePageResponse, I18nScanIssueResponse, I18nScanTaskResponse, ScanConfigResponse,
)
from ..task_runner import audit_event

router = APIRouter()

# 导出/详情的字段口径：列名与详情接口一一对应，界面与导出不会因为一次改名而分叉
EXPORT_ISSUE_FIELDS = [
    ("seq_no", "问题序号"),
    ("plain_summary", "一句话说明"),
    ("business_impact", "业务影响"),
    ("affected_entries", "受影响入口"),
    ("detail", "详情"),
    ("expected_symptom", "预期现象"),
    ("repro_path", "复现路径"),
    ("impact", "关联影响"),
    ("code_location", "涉及文件及代码"),
]
EXPORT_EXTRA_FIELDS = [
    "issue_type", "severity", "target", "surface_kind", "confidence",
    "page_path", "import_chain", "code_snippet", "backend_entry", "evidence",
]

# git 分支名的常见形态：不允许空格、不允许以 - 开头（会被当成命令行开关）
BRANCH_RE = re.compile(r"^[\w][\w./@+-]*$")
# range 窗口的 commit 引用：完整 sha 或至少 4 位的短 sha 前缀
COMMIT_REF_RE = re.compile(r"^[0-9a-fA-F]{4,40}$")


class ReviewTaskCreate(BaseModel):
    """建扫描任务：一任务一仓，仓名与分支来自 /review-scan/repos。"""
    name: str = Field(min_length=1, max_length=80)
    repo_name: str = Field(min_length=1, max_length=80)
    scan_branch: str = Field(default="main", min_length=1, max_length=100)
    enabled: bool = True
    schedule_mode: str = Field(default="daily", pattern="^(daily|interval)$")
    cron_hour: int = Field(default=2, ge=0, le=23)
    cron_minute: int = Field(default=0, ge=0, le=59)
    interval_minutes: int = Field(default=0, ge=0, le=10080)
    include_submodule: bool = True          # → diff_upstream_submodule
    # commit 窗口：since_last=上一任务截止 commit..最新（首次运行回落到最近 50 条）
    # recent_n=最近 X 条；range=指定区间（起止都支持短 sha 前缀，终点空=最新）
    window_mode: str = Field(default="since_last", pattern="^(since_last|recent_n|range)$")
    window_recent: int = Field(default=20, ge=1, le=5000)
    window_from_commit: str = Field(default="", max_length=64)
    window_to_commit: str = Field(default="", max_length=64)
    agent_tool: str = Field(default="claude", pattern="^(claude|csc)$")
    agent_model: str = Field(default="", max_length=120)
    # 平台开放 API Key：只用于归属/外部触发鉴权，不注入 CLI。空 = 不绑定。
    api_key_id: int | None = Field(default=None, ge=1)
    remark: str = Field(default="", max_length=200)


class ReviewTaskUpdate(BaseModel):
    """改任务：字段缺省即不覆盖，与 KBRepoUpdate 语义一致。"""
    name: str | None = Field(default=None, min_length=1, max_length=80)
    repo_name: str | None = Field(default=None, min_length=1, max_length=80)
    scan_branch: str | None = Field(default=None, min_length=1, max_length=100)
    enabled: bool | None = None
    schedule_mode: str | None = Field(default=None, pattern="^(daily|interval)$")
    cron_hour: int | None = Field(default=None, ge=0, le=23)
    cron_minute: int | None = Field(default=None, ge=0, le=59)
    interval_minutes: int | None = Field(default=None, ge=0, le=10080)
    include_submodule: bool | None = None
    window_mode: str | None = Field(default=None, pattern="^(since_last|recent_n|range)$")
    window_recent: int | None = Field(default=None, ge=1, le=5000)
    window_from_commit: str | None = Field(default=None, max_length=64)
    window_to_commit: str | None = Field(default=None, max_length=64)
    agent_tool: str | None = Field(default=None, pattern="^(claude|csc)$")
    agent_model: str | None = Field(default=None, max_length=120)
    api_key_id: int | None = Field(default=None, ge=1)
    remark: str | None = Field(default=None, max_length=200)


class ReviewTaskBatchRequest(BaseModel):
    """批量创建：多选仓库逐条建任务（重名/同仓同分支跳过，不阻断整批）。"""
    items: list[ReviewTaskCreate] = Field(min_length=1, max_length=50)
    run_now: bool = Field(default=True, description="创建后逐任务起跑一次扫描")


class ReviewAgentUpdate(BaseModel):
    """agent CLI 配置：固定跟随本机登录，可改的只有工具、CLI 路径、权限开关与超时。

    executable 是跨平台差异的落点：Windows 填 ...\\npm\\claude.cmd，Linux 填
    /usr/local/bin/claude；留空 = 按 tool 名在 PATH 里探测。
    """
    tool: str | None = Field(default=None, pattern="^(claude|csc)$")
    executable: str | None = Field(default=None, max_length=500)
    permission_flag: str | None = Field(default=None, max_length=80)
    timeout_seconds: int | None = Field(default=None, ge=60, le=7200)


# ---------------------------------------------------------------- 共用取数

def _runner():
    from tools import code_review_runner as cr
    return cr


def _review_task(db: Session, task_id: int) -> m.I18nScanTask:
    cr = _runner()
    task = db.query(m.I18nScanTask).filter(
        m.I18nScanTask.id == task_id,
        m.I18nScanTask.pipeline_code.in_([cr.PIPELINE_CODE, cr.UNIT_PIPELINE_CODE]),
    ).first()
    if not task:
        raise HTTPException(status_code=404, detail="代码 review 任务不存在")
    return task


def _unit_tasks(db: Session, task_id: int) -> list[m.I18nScanTask]:
    """窗口父任务下的提交单元，按序号升序；对子任务自身返回空列表。"""
    return (db.query(m.I18nScanTask)
            .filter(m.I18nScanTask.parent_task_id == task_id)
            .order_by(m.I18nScanTask.commit_index.asc(), m.I18nScanTask.id.asc())
            .all())


def _issue_scope_ids(db: Session, task_id: int) -> list[int]:
    """问题挂在提交单元上；父任务详情/导出必须把子任务的问题一起算进来。"""
    return [task_id] + [int(item.id) for item in _unit_tasks(db, task_id)]


def _review_config(db: Session, config_id: int) -> m.ScanConfig:
    cfg = db.get(m.ScanConfig, config_id)
    if not cfg or str(cfg.pipeline_code) != _runner().PIPELINE_CODE:
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    return cfg


def _configs_of_pipeline(db: Session):
    return db.query(m.ScanConfig).filter(
        m.ScanConfig.pipeline_code == _runner().PIPELINE_CODE,
    ).order_by(m.ScanConfig.id.asc()).all()


def _jobs_map() -> dict:
    """调度器未 start（测试/启动中）时 get_jobs 会报错：下次执行时间取不到就当空，不拖垮列表接口。"""
    from tools.review_scheduler import get_review_scheduler

    try:
        return {job["id"]: job for job in get_review_scheduler().get_jobs()}
    except Exception:
        return {}


def _snapshot_root(repo_name: str) -> Path:
    base = Path(settings.kb_serve_dir or (Path(settings.kb_data_dir) / "serve"))
    return base / str(repo_name or "")


def _graph_info(db: Session) -> dict[str, dict]:
    """仓名 → 图谱新鲜度：kb_repo_configs 为准，没建图谱的仓回落快照目录里的 meta.json。

    与"下次执行时间不落库、由调度器现取"同一原则：图谱时间不在 scan_configs 里再存一份，
    否则图谱重跑后 review 列表显示的还是旧时间。
    """
    info: dict[str, dict] = {}
    for cfg in db.query(m.KBRepoConfig).all():
        info[str(cfg.name)] = {
            "graph_updated_at": str(cfg.last_run_time or ""),
            "indexed_commit": str(cfg.last_indexed_commit or ""),
            "snapshot_status": str(cfg.snapshot_status or ""),
            "kb_branch": str(cfg.branch or ""),
            "repo_url": str(cfg.repo_url or ""),
        }
    for name, entry in info.items():
        if entry["graph_updated_at"]:
            continue
        entry["graph_updated_at"] = _meta_updated_at(name)
    return info


def _meta_updated_at(repo_name: str) -> str:
    """快照槽内 meta.json 的 indexedAt（读不到留空）：用于图谱未登记进平台但快照已在盘的仓。"""
    meta = _snapshot_root(repo_name) / ".gitnexus" / "meta.json"
    if not meta.exists():
        return ""
    try:
        return str(json.loads(meta.read_text(encoding="utf-8")).get("indexedAt") or "")
    except Exception:
        return ""


def _latest_tasks_map(db: Session) -> dict[int, m.I18nScanTask]:
    """config_id → 该任务最新一次扫描记录（id 升序覆盖，一次查询避免 N+1）。"""
    latest: dict[int, m.I18nScanTask] = {}
    rows = (db.query(m.I18nScanTask)
            .filter(m.I18nScanTask.pipeline_code == _runner().PIPELINE_CODE)
            .order_by(m.I18nScanTask.id.asc()).all())
    for task in rows:
        if task.config_id:
            latest[int(task.config_id)] = task
    return latest


def _scanned_repos(db: Session) -> set[tuple[str, str]]:
    """已有 since_last 成功基准的「仓 + 分支」：界面据此决定「上一任务截止」是否可点。

    与 last_scanned_head 同源过滤：recent_n / range 的补扫不建基准。
    """
    rows = (db.query(m.I18nScanTask.repo_name, m.I18nScanTask.scan_branch)
            .filter(m.I18nScanTask.pipeline_code == _runner().PIPELINE_CODE,
                    m.I18nScanTask.status == "success",
                    m.I18nScanTask.window_mode.in_(("", "since_last")))
            .distinct().all())
    return {(str(repo or ""), str(branch or "main")) for repo, branch in rows}


def _config_row(db: Session, cfg: m.ScanConfig, *, jobs: dict, graph: dict,
                latest: dict[int, m.I18nScanTask],
                scanned: set[tuple[str, str]] | None = None) -> dict:
    """列表行：配置本体 + 调度器现取的下次时间 + 图谱时间 + 最新一次执行态势。"""
    from tools.review_scheduler import job_id_of
    from tools.scheduler_triggers import build_trigger

    payload = ScanConfigResponse.model_validate(cfg).model_dump()
    _, payload["schedule_desc"] = build_trigger(
        str(cfg.schedule_mode or "daily"), int(cfg.cron_hour or 0), int(cfg.cron_minute or 0),
        int(cfg.interval_minutes or 0))
    job = jobs.get(job_id_of(cfg.id))
    payload["next_run_time"] = job["next_run_time"] if job else None
    payload["include_submodule"] = bool(int(cfg.diff_upstream_submodule or 0))
    entry = graph.get(str(cfg.repo_name or ""), {})
    payload["graph_updated_at"] = entry.get("graph_updated_at", "")
    payload["snapshot_status"] = entry.get("snapshot_status", "")
    task = latest.get(int(cfg.id))
    if scanned is None:
        scanned = _scanned_repos(db)
    payload["has_history"] = (str(cfg.repo_name or ""), str(cfg.scan_branch or "main")) in scanned
    payload["last_scan_time"] = (
        (task.finished_at or task.started_at or task.created_at) if task else str(cfg.last_run_time or "")
    )
    payload["last_task"] = None if not task else {
        "id": task.id,
        "task_no": task.task_no,
        "status": task.status,
        "stage": task.stage,
        "progress": int(task.progress or 0),
        "issue_count": int(task.issue_count or 0),
        "scan_branch": task.scan_branch,
        "base_commit": task.base_commit,
        "head_commit": task.commit_hash,
        "include_submodule": bool(int(task.diff_upstream or 0)),
        "agent_tool": task.agent_tool,
        "agent_model": task.agent_model,
        "trigger": task.trigger,
        "error_message": task.error_message,
    }
    return payload


def _validate_branch(branch: str) -> str:
    value = str(branch or "").strip()
    if not value:
        raise HTTPException(status_code=422, detail="扫描分支不能为空")
    if not BRANCH_RE.match(value) or ".." in value or value.endswith((".lock", "/")):
        raise HTTPException(status_code=422, detail=f"扫描分支名不合法：{value}")
    return value


def _validate_window(values: dict) -> dict:
    """commit 窗口写入校验：range 的起止只收 sha（支持短前缀），非 range 忽略残留字段。"""
    mode = str(values.get("window_mode") or "since_last").strip()
    if mode not in ("since_last", "recent_n", "range"):
        raise HTTPException(status_code=422, detail=f"commit 窗口模式不合法：{mode}")
    recent = int(values.get("window_recent") or 20)
    if recent < 1 or recent > 5000:
        raise HTTPException(status_code=422, detail="最近 X 条 commit 需在 1~5000 之间")
    from_commit = str(values.get("window_from_commit") or "").strip()
    to_commit = str(values.get("window_to_commit") or "").strip()
    for label, value in (("起始 commit", from_commit), ("结束 commit", to_commit)):
        if value and not COMMIT_REF_RE.match(value):
            raise HTTPException(status_code=422,
                                detail=f"{label}需为 4~40 位十六进制 sha（可用短 sha 前缀）：{value}")
    if mode == "range" and not from_commit:
        raise HTTPException(status_code=422, detail="指定 commit 区间时必须填写起始 commit")
    return {"window_mode": mode, "window_recent": recent,
            "window_from_commit": from_commit, "window_to_commit": to_commit}


def _check_range_resolves(repo_name: str, values: dict) -> None:
    """快照已在盘时就把 range 的短 sha 解析掉：建任务当场报错，好过排队后才失败。

    快照尚未建立时放行——执行时会再解析一次，由任务以明确原因跳过。
    """
    if values.get("window_mode") != "range":
        return
    snap = _snapshot_root(repo_name)
    if not snap.exists():
        return
    resolve = _runner()._resolve_commit
    for label, ref in (("起始", values.get("window_from_commit")),
                       ("结束", values.get("window_to_commit"))):
        if ref and not resolve(snap, ref):
            raise HTTPException(status_code=422,
                                detail=f"{label} commit「{ref}」在快照中找不到（支持短 sha 前缀，需能唯一解析）")


def _validate_repo(db: Session, repo_name: str) -> str:
    """选仓必须来自 /review-scan/repos：扫描吃的是图谱快照目录，凭空填的仓名只会一路失败在"快照不可用"。"""
    name = str(repo_name or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="仓库不能为空")
    known = {str(cfg.name) for cfg in db.query(m.KBRepoConfig).all()}
    known |= {str(item["name"]) for item in kb_catalog.catalog_items()}
    if name not in known:
        raise HTTPException(status_code=422, detail=f"仓库 {name} 不在可选列表（代码图谱未登记，也不在内置仓库目录）")
    return name


def _validate_api_key(db: Session, api_key_id: int | None) -> int | None:
    """任务绑定的开放 API Key 必须存在且未吊销；None = 不绑定。"""
    if api_key_id is None:
        return None
    row = db.get(m.ApiKey, int(api_key_id))
    if row is None or not int(row.enabled or 0):
        raise HTTPException(status_code=422, detail="所选 API Key 不存在或已吊销")
    return int(row.id)


def _clash(db: Session, *, repo_name: str, branch: str, exclude_id: int | None = None) -> str:
    """返回与本条指向同仓同分支的已有任务名：两条同仓同分支任务互相污染扫描基准。"""
    for other in _configs_of_pipeline(db):
        if exclude_id is not None and other.id == exclude_id:
            continue
        if str(other.repo_name or "") == repo_name and str(other.scan_branch or "") == branch:
            return str(other.name or f"任务{other.id}")
    return ""


def _name_clash(db: Session, name: str, exclude_id: int | None = None) -> bool:
    for other in _configs_of_pipeline(db):
        if exclude_id is not None and other.id == exclude_id:
            continue
        if str(other.name or "") == name:
            return True
    return False


def _apply_schedule(db: Session, cfg: m.ScanConfig) -> None:
    from tools.review_scheduler import sync_job

    sync_job(cfg)


def _csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


# ---------------------------------------------------------------- 扫描任务（configs）

@router.get("/review-scan/configs")
def list_review_configs(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """任务列表：一任务一仓，行内含下次执行时间、图谱更新时间与最新一次执行态势。"""
    from tools.review_scheduler import ensure_default_config

    ensure_default_config(db)   # 首次部署库空时给一行可编辑的默认任务
    jobs, graph, latest = _jobs_map(), _graph_info(db), _latest_tasks_map(db)
    scanned = _scanned_repos(db)
    return [_config_row(db, cfg, jobs=jobs, graph=graph, latest=latest, scanned=scanned)
            for cfg in _configs_of_pipeline(db)]


@router.post("/review-scan/configs/batch")
def create_review_configs_batch(
    body: ReviewTaskBatchRequest,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """批量建任务（多选仓库）：逐项结果 {created, skipped, failed, run_skipped}。

    重名与同仓同分支是"跳过"而不是"失败"——批量里勾了两个分支相同的仓属于点错，
    不是服务端错误；真正跑不起来的（快照未就绪/已有任务在跑）落在 run_skipped，
    任务本身已经建成，定时照常，只是这一次没起跑。
    """
    cr = _runner()
    created_ids, skipped, failed, run_skipped = [], [], [], []
    for payload in body.items:
        name = str(payload.name or "").strip()
        try:
            repo_name = _validate_repo(db, payload.repo_name)
            branch = _validate_branch(payload.scan_branch)
            window = _validate_window(payload.model_dump())
            _check_range_resolves(repo_name, window)
        except HTTPException as exc:
            failed.append({"name": name, "error": str(exc.detail)})
            continue
        if _name_clash(db, name):
            skipped.append({"name": name, "reason": "任务名已存在"})
            continue
        clash = _clash(db, repo_name=repo_name, branch=branch)
        if clash:
            skipped.append({"name": name, "reason": f"「{repo_name} · {branch}」已有任务「{clash}」"})
            continue
        cfg = m.ScanConfig(
            pipeline_code=cr.PIPELINE_CODE,
            name=name,
            repo_name=repo_name,
            enabled=1 if payload.enabled else 0,
            schedule_mode=payload.schedule_mode,
            cron_hour=payload.cron_hour,
            cron_minute=payload.cron_minute,
            interval_minutes=payload.interval_minutes,
            scan_branch=branch,
            diff_local_commits=1,
            diff_upstream_submodule=1 if payload.include_submodule else 0,
            window_mode=window["window_mode"],
            window_recent=window["window_recent"],
            window_from_commit=window["window_from_commit"],
            window_to_commit=window["window_to_commit"],
            agent_tool=payload.agent_tool,
            agent_model=str(payload.agent_model or "").strip(),
            api_key_id=_validate_api_key(db, payload.api_key_id),
            creator=user.get("name", ""),
            created_at=datetime.now().isoformat(timespec="seconds"),
            remark=str(payload.remark or ""),
        )
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        created_ids.append(int(cfg.id))
        _apply_schedule(db, cfg)

    for cfg_id in (created_ids if body.run_now else []):
        cfg = db.get(m.ScanConfig, cfg_id)
        try:
            task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now",
                                         creator=user.get("name", ""))
        except cr.ReviewSkip as skip:
            run_skipped.append({"name": str(cfg.name), "reason": str(skip)})
            continue
        except Exception as exc:
            run_skipped.append({"name": str(cfg.name), "reason": str(exc)})
            continue
        cfg.last_task_id = task.id
        cfg.last_run_time = datetime.now().isoformat(timespec="seconds")
        cfg.last_run_status = "running"
        cfg.last_error = ""
        db.commit()
        cr.start_review_task(task.id)

    # 行内容统一最后一次性组装：起过跑之后任务状态已变，界面第一次刷新就该看到"执行中"而不是空
    jobs, graph, latest = _jobs_map(), _graph_info(db), _latest_tasks_map(db)
    scanned = _scanned_repos(db)
    audit_event(kind="review_config_create",
                title=f"批量新增代码检视任务 · 成功 {len(created_ids)} / 跳过 {len(skipped)} / 失败 {len(failed)}",
                target=f"成功 {len(created_ids)} 个",
                operator=user.get("name") or "",
                detail=("失败：" + "；".join(f"{f.get('name')}（{f.get('error')}）" for f in failed))
                       if failed else "")
    return {
        "created": [_config_row(db, db.get(m.ScanConfig, cfg_id), jobs=jobs, graph=graph,
                                latest=latest, scanned=scanned) for cfg_id in created_ids],
        "skipped": skipped,
        "failed": failed,
        "run_skipped": run_skipped,
    }


@router.put("/review-scan/configs/{config_id}")
def update_review_config(
    config_id: int,
    payload: ReviewTaskUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = _review_config(db, config_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data:
        name = str(data["name"] or "").strip()
        if not name:
            raise HTTPException(status_code=422, detail="任务名不能为空")
        if _name_clash(db, name, exclude_id=cfg.id):
            raise HTTPException(status_code=409, detail=f"任务名 {name} 已存在")
        data["name"] = name
    if "repo_name" in data:
        data["repo_name"] = _validate_repo(db, data["repo_name"])
    if "scan_branch" in data:
        data["scan_branch"] = _validate_branch(data["scan_branch"])
    if "api_key_id" in data:
        data["api_key_id"] = _validate_api_key(db, data["api_key_id"])
    window_keys = {"window_mode", "window_recent", "window_from_commit", "window_to_commit"}
    if window_keys & set(data):
        merged = {key: data.get(key, getattr(cfg, key)) for key in window_keys}
        data.update(_validate_window(merged))
        _check_range_resolves(str(data.get("repo_name", cfg.repo_name) or ""), data)
    repo_name = str(data.get("repo_name", cfg.repo_name or ""))
    branch = str(data.get("scan_branch", cfg.scan_branch or ""))
    clash = _clash(db, repo_name=repo_name, branch=branch, exclude_id=cfg.id)
    if clash:
        raise HTTPException(status_code=409,
                            detail=f"「{repo_name} · {branch}」已有任务「{clash}」，两条同仓同分支任务会互相污染扫描基准")
    for field, value in data.items():
        if field == "include_submodule":
            cfg.diff_upstream_submodule = 1 if value else 0
        else:
            setattr(cfg, field, value)
    cfg.enabled = 1 if cfg.enabled else 0
    db.commit()
    db.refresh(cfg)
    # 周期/开关改完立刻与调度器对齐：界面刷新看到的下次执行时间必须是即将生效的那个
    _apply_schedule(db, cfg)
    audit_event(kind="review_config_update",
                title=f"修改代码检视任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "",
                detail=("改动字段：" + ", ".join(sorted(data))) if data else "")
    return _config_row(db, cfg, jobs=_jobs_map(), graph=_graph_info(db),
                       latest=_latest_tasks_map(db), scanned=_scanned_repos(db))


@router.delete("/review-scan/configs/{config_id}")
def delete_review_config(config_id: int, db: Session = Depends(get_db),
                         user: dict = Depends(get_current_user)):
    """删任务配置：连同历史扫描记录、提交单元与问题一起删除。

    续扫标记 last_scanned_head 取自同仓同分支最近一次成功任务；历史记录若只置空
    config_id 保留，重建同名配置会被当成"上次扫过了"，从旧 head 续扫而不是从头来。
    删除即清标记，重建出来的配置等价于第一个新任务。
    """
    from tools import scan_runtime as rt
    from tools.review_scheduler import get_review_scheduler, job_id_of

    cfg = _review_config(db, config_id)
    if any(str(task.status) in rt.ACTIVE_STATUSES
           for task in db.query(m.I18nScanTask).filter(
               m.I18nScanTask.config_id == cfg.id).all()):
        raise HTTPException(status_code=409, detail="该任务正在执行，请先取消后再删除")
    get_review_scheduler().remove_job(job_id_of(cfg.id))
    tasks = db.query(m.I18nScanTask).filter(m.I18nScanTask.config_id == cfg.id).all()
    all_ids = {int(task.id) for task in tasks}
    for task in tasks:
        all_ids.update(int(item.id) for item in _unit_tasks(db, int(task.id)))
    db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id.in_(all_ids)).delete(
        synchronize_session=False)
    db.query(m.I18nScanTask).filter(m.I18nScanTask.id.in_(all_ids)).delete(
        synchronize_session=False)
    cfg_name = cfg.name or ""
    db.delete(cfg)
    db.commit()
    audit_event(kind="review_config_delete",
                title=f"删除代码检视任务 · {cfg_name}",
                target=cfg_name,
                operator=user.get("name") or "",
                detail=f"同时删除历史扫描记录 {len(all_ids)} 条")
    return {"success": True}


@router.post("/review-scan/configs/{config_id}/toggle")
def toggle_review_config(
    config_id: int,
    enabled: int = Query(..., ge=0, le=1),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = _review_config(db, config_id)
    cfg.enabled = enabled
    db.commit()
    db.refresh(cfg)
    _apply_schedule(db, cfg)
    audit_event(kind="review_config_toggle",
                title=f"{'启用' if enabled else '停用'}代码检视任务 · {cfg.name}",
                target=cfg.name or "",
                operator=user.get("name") or "")
    return _config_row(db, cfg, jobs=_jobs_map(), graph=_graph_info(db),
                       latest=_latest_tasks_map(db), scanned=_scanned_repos(db))


@router.post("/review-scan/configs/{config_id}/run-now", response_model=I18nScanTaskResponse)
def run_review_config_now(config_id: int, force: bool = Query(False),
                          db: Session = Depends(get_db),
                          user: dict = Depends(get_current_user)):
    """行内"立即执行"：与 cron 走同一个建任务入口，窗口与跳过判据完全同源，不必等到凌晨才验证配置生效。

    force=true 跳过「同一窗口已扫描成功」的判据（agent 模型/提示词升级后想重判一遍时用）。
    """
    cr = _runner()
    cfg = _review_config(db, config_id)
    try:
        task = cr.create_review_task(db, config_id=cfg.id, trigger="run_now",
                                     creator=user.get("name", ""), force=force)
    except cr.ReviewSkip as skip:
        # 跳过也要落痕：否则界面停在上一次的"执行中"，看起来像卡死
        cfg.last_run_time = datetime.now().isoformat(timespec="seconds")
        cfg.last_run_status = "skipped"
        cfg.last_error = str(skip)
        db.commit()
        raise HTTPException(status_code=409, detail=str(skip))
    cfg.last_task_id = task.id
    cfg.last_run_time = datetime.now().isoformat(timespec="seconds")
    cfg.last_run_status = "running"
    cfg.last_error = ""
    db.commit()
    cr.start_review_task(task.id)
    return task


@router.get("/review-scan/jobs")
def review_jobs(user: dict = Depends(get_current_user)):
    from tools.review_scheduler import get_review_scheduler

    try:
        return get_review_scheduler().get_jobs()
    except Exception:
        return []


# ---------------------------------------------------------------- 选仓来源与 agent 配置

@router.get("/review-scan/repos")
def list_review_repos(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """建任务时可选代码仓库：图谱已登记的仓在前，目录里尚未建图谱的仓补在后。

    选的是代码仓库；`has_graph` 等字段只用于提示执行可行性（执行时后端会结合该仓
    代码图谱识别关联场景）。未建图谱的仓也能建任务，但界面要能看出差别
    （has_graph=false → 执行必然跳过，原因里会写快照目录不存在），
    不要靠"藏起来"来防止用户点了才发现。
    """
    graph = _graph_info(db)
    kb_rows = {str(cfg.name): cfg for cfg in db.query(m.KBRepoConfig).all()}
    items = []
    for name, entry in graph.items():
        cfg = kb_rows[name]
        items.append({
            "name": name, "remote": entry["repo_url"],
            "default_branch": entry["kb_branch"] or "main", "branch": entry["kb_branch"] or "main",
            "has_graph": entry["snapshot_status"] == "ready",
            "snapshot_status": entry["snapshot_status"],
            "graph_updated_at": entry["graph_updated_at"],
            "indexed_commit": entry["indexed_commit"],
            "in_kb": True, "enabled": bool(cfg.enabled),
        })
    for item in kb_catalog.catalog_items():
        name = str(item["name"])
        if name in kb_rows:
            continue
        items.append({
            "name": name, "remote": item["remote"],
            "default_branch": item["default_branch"], "branch": item["default_branch"],
            "has_graph": bool(_meta_updated_at(name)),
            "snapshot_status": "meta_only" if _meta_updated_at(name) else "",
            "graph_updated_at": _meta_updated_at(name),
            "indexed_commit": "", "in_kb": False, "enabled": False,
        })
    return items


def _agent_payload(cfg: m.ReviewAgentSetting) -> dict:
    # 兼容旧调用点；字段口径统一收在 app.agent_settings（平台级，开放 API 同源）
    return agent_settings.payload(cfg)


@router.get("/review-scan/agent")
def get_review_agent(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from tools.agent_review import ensure_settings

    return _agent_payload(ensure_settings(db))


@router.put("/review-scan/agent")
def update_review_agent(
    payload: ReviewAgentUpdate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.agent_review import ensure_settings

    cfg = ensure_settings(db)
    data = payload.model_dump(exclude_unset=True)
    out = agent_settings.apply_update(db, cfg, data, user.get("name", ""))
    audit_event(kind="review_agent_update",
                title="修改代码检视 Agent 配置",
                target="agent",
                operator=user.get("name") or "",
                detail=("改动字段：" + ", ".join(sorted(data))) if data else "")
    return out


@router.get("/review-scan/agent/detect")
def detect_review_agent(
    tool: str = Query("claude", pattern="^(claude|csc)$"),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """一键探测（含登录态）：按 PATH / npm 全局 / 常见安装目录找 CLI，逐个验证版本。

    只读：不写库；界面拿到 recommended 后填进输入框，用户点保存才落配置。
    显式配置了路径时只探测这一条——探测的意义是解释"当前绑定能不能跑"，
    不是再列一堆别的版本让人猜哪个在生效。
    """
    return agent_settings.detect(db, tool)


@router.post("/review-scan/agent/check")
def check_review_agent(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """登录态预检：CLI 是否装了 / 真跑一次冒烟。

    detail 一律透传 CLI 原文（Not logged in、安全插件未安装等），界面不用翻后端日志。
    一键探测已自带这项检测；此端点保留给脚本与外部调用。
    """
    return agent_settings.check(db)


# ---------------------------------------------------------------- 任务与问题

@router.get("/review-scan/tasks", response_model=list[I18nScanTaskResponse])
def list_review_tasks(
    limit: int = Query(100, ge=1, le=200),
    status: str | None = Query(None),
    trigger: str | None = Query(None),
    config_id: int | None = Query(None),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    query = db.query(m.I18nScanTask).filter(
        m.I18nScanTask.pipeline_code == _runner().PIPELINE_CODE)
    if status:
        query = query.filter(m.I18nScanTask.status.in_(_csv(status)))
    if trigger:
        query = query.filter(m.I18nScanTask.trigger == trigger)
    if config_id:
        query = query.filter(m.I18nScanTask.config_id == config_id)
    # 默认按时间倒序：id 自增与 created_at 同序，用它避免文本时间列排序受历史空值干扰
    return query.order_by(m.I18nScanTask.id.desc()).limit(limit).all()


@router.get("/review-scan/tasks/{task_id}")
def get_review_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """任务详情：比列表多一个现取的图谱更新时间（不落库，同一任务两次刷新不会给两个时间）。"""
    task = _review_task(db, task_id)
    payload = I18nScanTaskResponse.model_validate(task).model_dump()
    payload["graph_updated_at"] = _graph_info(db).get(str(task.repo_name or ""), {}).get(
        "graph_updated_at", "")
    return payload


@router.get("/review-scan/tasks/{task_id}/commits")
def list_review_commits(task_id: int, db: Session = Depends(get_db),
                        user: dict = Depends(get_current_user)):
    """窗口父任务拆出的提交单元：界面用它展示“审到第几个提交、各自覆盖多少”。"""
    _review_task(db, task_id)
    return [{
        "id": item.id,
        "task_no": item.task_no,
        "commit_index": item.commit_index,
        "commit_total": item.commit_total,
        "commit_hash": item.commit_hash,
        "commit_subject": item.commit_subject,
        "status": item.status,
        "stage": item.stage,
        "progress": item.progress,
        "scanned_files": item.scanned_files,
        "total_files": item.total_files,
        "coverage_files": item.coverage_files,
        "coverage_total": item.coverage_total,
        "issue_count": item.issue_count,
        "error_message": item.error_message,
        "started_at": item.started_at,
        "finished_at": item.finished_at,
    } for item in _unit_tasks(db, task_id)]


@router.delete("/review-scan/tasks/{task_id}")
def delete_review_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    """运行中的任务不允许直接删：先取消再删，避免把还在跑的执行线程连同归属一起抹掉。"""
    from tools import scan_runtime as rt

    task = _review_task(db, task_id)
    children = _unit_tasks(db, task_id)
    if str(task.status) in rt.ACTIVE_STATUSES or any(
            str(item.status) in rt.ACTIVE_STATUSES for item in children):
        raise HTTPException(status_code=409, detail="任务正在执行，请先取消后再删除")
    ids = [task_id] + [int(item.id) for item in children]
    db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id.in_(ids)).delete(synchronize_session=False)
    for item in children:
        db.delete(item)
    label = task.pipeline_name or f"#{task_id}"
    db.delete(task)
    db.commit()
    # 配置里的"最近一次执行"若指向本任务，引用一并归零，不留悬空 task_id
    db.query(m.ScanConfig).filter(
        m.ScanConfig.pipeline_code == _runner().PIPELINE_CODE,
        m.ScanConfig.last_task_id == task_id,
    ).update({"last_task_id": None}, synchronize_session=False)
    db.commit()
    audit_event(kind="review_task_delete",
                title=f"删除代码检视记录 · {label}",
                target=label,
                operator=user.get("name") or "",
                detail=f"含提交单元 {len(children)} 个")
    return {"success": True}


@router.post("/review-scan/tasks/{task_id}/cancel")
def cancel_review_task(task_id: int, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from tools import scan_runtime as rt

    task = _review_task(db, task_id)
    if task.status not in rt.ACTIVE_STATUSES:
        raise HTTPException(status_code=409, detail="当前任务不能取消")
    # 子任务与父任务共用同一个取消位：父任务点取消时，正在跑的提交单元也要停
    cancel_id = int(task.parent_task_id or task.id)
    rt.cancel(cancel_id)
    if not rt.tracked(cancel_id):
        task.status = "cancelled"
        task.stage = "已取消"
        task.finished_at = datetime.now().isoformat(timespec="seconds")
        task.error_message = ""
        parent = db.get(m.I18nScanTask, cancel_id) if cancel_id != task.id else None
        if parent and str(parent.status) in rt.ACTIVE_STATUSES:
            parent.status = "cancelled"
            parent.stage = "已取消"
            parent.finished_at = datetime.now().isoformat(timespec="seconds")
            parent.error_message = ""
        db.commit()
    return {"success": True}


@router.post("/review-scan/tasks/{task_id}/resume", response_model=I18nScanTaskResponse)
def resume_review_task(task_id: int, db: Session = Depends(get_db),
                       user: dict = Depends(get_current_user)):
    """续跑失败的窗口任务：已成功的提交单元原样保留，只重跑未完成/失败的。

    复用同一条父任务记录（task_no 不变），日志里追加一段续跑记录；窗口终点沿用
    第一次运行时锁定的 head，不会因为快照推进而悄悄换窗口。
    """
    cr = _runner()
    task = _review_task(db, task_id)
    if int(task.parent_task_id or 0):
        raise HTTPException(status_code=409, detail="提交单元不能单独续跑，请续跑其父任务")
    if str(task.status) != "failed":
        raise HTTPException(status_code=409, detail="只有失败的任务可以续跑")
    conflict = cr.active_review_task(db, str(task.repo_name or ""), str(task.scan_branch or ""))
    if conflict:
        raise HTTPException(status_code=409,
                            detail=f"「{task.repo_name} · {task.scan_branch}」已有 review 任务正在执行"
                                   f"（{conflict.task_no}），请等待完成或先取消")
    units = cr.unit_status_summary(db, int(task.id))
    if units["total"] and units["success"] == units["total"]:
        raise HTTPException(status_code=409,
                            detail="该任务的提交单元已全部成功，失败来自窗口覆盖缺口，"
                                   "续跑无法补齐，请重新执行")
    # 条件更新挡住并发双击：只有一个请求能把 failed 改成 queued
    changed = (
        db.query(m.I18nScanTask)
        .filter(m.I18nScanTask.id == int(task.id), m.I18nScanTask.status == "failed")
        .update({
            "status": "queued",
            "stage": "等待续跑",
            "progress": 0,
            "error_message": "",
            "started_at": "",
            "finished_at": "",
        }, synchronize_session=False)
    )
    if not changed:
        db.rollback()
        raise HTTPException(status_code=409, detail="任务状态已变化，请刷新后重试")
    if task.config_id:
        cfg = db.get(m.ScanConfig, int(task.config_id))
        if cfg:
            cfg.last_task_id = task.id
            cfg.last_run_time = datetime.now().isoformat(timespec="seconds")
            cfg.last_run_status = "running"
            cfg.last_error = ""
    db.commit()
    db.refresh(task)
    cr.start_review_task(task.id, resume=True)
    return task


@router.get("/review-scan/tasks/{task_id}/log")
def get_review_task_log(
    task_id: int,
    offset: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=2000),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """JSONL 增量日志：与 /kb/runs/{id}/log 同形态，日志抽屉能同一套轮询代码。"""
    from tools import scan_runtime as rt
    from tools.agent_review import task_log_path

    task = _review_task(db, task_id)
    return rt.read_log(str(task_log_path(str(task.task_no))), offset, limit)


# ---------------------------------------------------------------- 问题详情

def _issue_fingerprint(issue) -> str:
    """同一问题在不同运行里的措辞可能微调，用白名单字段归一后作指纹。

    代码位置去掉行号（同一个问题在后续提交里行号常变），正文去掉空白与常见
    标点，避免 agent 换个措辞就把同一条问题拆成两条。
    """
    location = re.sub(r":\d+(?:-\d+)?$", "", str(getattr(issue, "code_location", "") or ""))
    body = "|".join(
        re.sub(r"[\s`'\"*_()（）【】\[\],，。；;：:]+", "", str(value or ""))[:4000]
        for value in (getattr(issue, "target", ""), location,
                      getattr(issue, "issue_type", ""), getattr(issue, "detail", ""),
                      getattr(issue, "plain_summary", ""))
    )
    return body.casefold()


def _config_run_of(db: Session, config_id: int) -> dict[int, int]:
    """扫描任务下所有父/子任务 → 所属父任务那次运行；子任务的问题归到父运行。"""
    parents = db.query(m.I18nScanTask.id).filter(
        m.I18nScanTask.pipeline_code == _runner().PIPELINE_CODE,
        m.I18nScanTask.config_id == int(config_id),
    ).all()
    parent_ids = [int(row.id) for row in parents]
    if not parent_ids:
        return {}
    run_of = {task_id: task_id for task_id in parent_ids}
    children = db.query(m.I18nScanTask.id, m.I18nScanTask.parent_task_id).filter(
        m.I18nScanTask.parent_task_id.in_(parent_ids)).all()
    run_of.update({int(row.id): int(row.parent_task_id) for row in children})
    return run_of


def _history_occurrences(db: Session, task: m.I18nScanTask, issues: list) -> dict[int, dict]:
    """本次清单里每条问题在该扫描任务历次运行中出现过几次、首次是哪次运行。

    统计口径与「历史问题」页一致（同样的内容指纹、子任务归父运行），所以详情里
    标的「第 N 次」和汇总页能对上；任务还没绑定配置时返回空，前端按「首次」显示。
    """
    config_id = int(task.config_id or 0)
    if not config_id and task.parent_task_id:
        parent = db.get(m.I18nScanTask, int(task.parent_task_id))
        config_id = int(parent.config_id or 0) if parent else 0
    if not config_id:
        return {}
    run_of = _config_run_of(db, config_id)
    if not run_of:
        return {}
    runs_by_fp: dict[str, set[int]] = {}
    for issue in db.query(m.I18nScanIssue).filter(
            m.I18nScanIssue.task_id.in_(list(run_of))).all():
        run_id = run_of.get(int(issue.task_id))
        if run_id is None:
            continue
        runs_by_fp.setdefault(_issue_fingerprint(issue), set()).add(run_id)
    first_ids = {min(runs) for runs in runs_by_fp.values()}
    task_no_of = {
        int(row.id): str(row.task_no)
        for row in db.query(m.I18nScanTask.id, m.I18nScanTask.task_no)
        .filter(m.I18nScanTask.id.in_(list(first_ids))).all()
    } if first_ids else {}
    stats: dict[int, dict] = {}
    for issue in issues:
        runs = runs_by_fp.get(_issue_fingerprint(issue))
        if not runs:
            run_id = run_of.get(int(issue.task_id))
            runs = {run_id} if run_id else set()
        first_id = min(runs) if runs else 0
        stats[int(issue.id)] = {
            "history_occurrences": len(runs) or 1,
            "history_first_run_id": first_id,
            "history_first_task_no": task_no_of.get(first_id, ""),
        }
    return stats


def _issue_query(db: Session, task_id: int, *, issue_type: str | None, severity: str | None,
                 target: str | None, surface_kind: str | None, confidence: str | None,
                 file_path: str | None, page_path: str | None, keyword: str | None):
    """筛选：issue_type 由 agent 自由填写，后端不再做 code↔label 折算，传什么就按库里的字面值筛。"""
    query = db.query(m.I18nScanIssue).filter(
        m.I18nScanIssue.task_id.in_(_issue_scope_ids(db, task_id)))
    if issue_type:
        query = query.filter(m.I18nScanIssue.issue_type.in_(_csv(issue_type)))
    if severity:
        query = query.filter(m.I18nScanIssue.severity.in_(_csv(severity)))
    if target:
        query = query.filter(m.I18nScanIssue.target.in_(_csv(target)))
    if surface_kind:
        query = query.filter(m.I18nScanIssue.surface_kind == surface_kind)
    if confidence:
        query = query.filter(m.I18nScanIssue.confidence.in_(_csv(confidence)))
    if file_path:
        query = query.filter(m.I18nScanIssue.code_location.like(f"%{file_path}%"))
    if page_path:
        query = query.filter(m.I18nScanIssue.page_path == page_path)
    if keyword:
        like = f"%{keyword}%"
        query = query.filter(
            m.I18nScanIssue.detail.like(like) | m.I18nScanIssue.expected_symptom.like(like) |
            m.I18nScanIssue.repro_path.like(like) | m.I18nScanIssue.impact.like(like)
        )
    return query


@router.get("/review-scan/tasks/{task_id}/issues", response_model=I18nScanIssuePageResponse)
def list_review_issues(
    task_id: int,
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    issue_type: str | None = Query(None),
    severity: str | None = Query(None),
    target: str | None = Query(None),
    surface_kind: str | None = Query(None),
    confidence: str | None = Query(None),
    file_path: str | None = Query(None),
    page_path: str | None = Query(None),
    keyword: str | None = Query(None),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = _review_task(db, task_id)
    query = _issue_query(db, task_id, issue_type=issue_type, severity=severity, target=target,
                         surface_kind=surface_kind, confidence=confidence, file_path=file_path,
                         page_path=page_path, keyword=keyword)
    rows = query.order_by(m.I18nScanIssue.seq_no.asc(), m.I18nScanIssue.id.asc()) \
        .offset(offset).limit(limit).all()
    stats = _history_occurrences(db, task, rows)
    for issue in rows:
        extra = stats.get(int(issue.id)) or {}
        issue.history_occurrences = int(extra.get("history_occurrences") or 1)
        issue.history_first_run_id = int(extra.get("history_first_run_id") or 0)
        issue.history_first_task_no = str(extra.get("history_first_task_no") or "")
    return {
        "items": rows,
        "total": query.count(),
        "offset": offset,
        "limit": limit,
    }


@router.get("/review-scan/configs/{config_id}/issue-history")
def review_issue_history(
    config_id: int,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=200),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """该扫描任务历次运行的问题汇总（跨任务去重）。

    每次（每日）运行都会新建一条任务、问题按任务落库，历史本身不会被覆盖；
    这里把同一配置下所有运行的问题按内容指纹归并，回答"这个问题第一次是什么时候
    发现的、最近一次还在不在、一共出现过几次"，界面"历史问题"页据此展示。
    """
    cfg = _review_config(db, config_id)
    tasks = db.query(m.I18nScanTask).filter(
        m.I18nScanTask.pipeline_code == _runner().PIPELINE_CODE,
        m.I18nScanTask.config_id == cfg.id,
    ).order_by(m.I18nScanTask.id.asc()).all()
    if not tasks:
        return {"items": [], "total": 0, "offset": offset, "limit": limit, "runs": 0}

    parents = {int(item.id): item for item in tasks}
    children = db.query(m.I18nScanTask).filter(
        m.I18nScanTask.parent_task_id.in_(list(parents))).all()
    # 子任务（提交单元）的问题归到父任务那次运行上
    run_of = {int(item.id): int(item.id) for item in tasks}
    run_of.update({int(item.id): int(item.parent_task_id) for item in children})
    ids = list(run_of)

    groups: dict[str, dict] = {}
    for issue in db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id.in_(ids)).all():
        run_id = run_of.get(int(issue.task_id))
        if run_id is None:
            continue
        key = _issue_fingerprint(issue)
        group = groups.get(key)
        if not group:
            groups[key] = {"issue": issue, "runs": {run_id: int(issue.id)}, "last_run": run_id}
            continue
        group["runs"].setdefault(run_id, int(issue.id))
        # 代表对象取最近一次运行的记录（措辞/证据更贴近现状）
        if run_id >= group["last_run"]:
            group["issue"] = issue
            group["last_run"] = run_id

    def run_brief(run_id: int) -> dict:
        task = parents.get(run_id)
        return {
            "task_id": run_id,
            "task_no": str(task.task_no if task else ""),
            "time": str((task.finished_at or task.started_at or task.created_at) if task else ""),
            "trigger": str(task.trigger if task else ""),
            "status": str(task.status if task else ""),
        }

    items = []
    for key, group in groups.items():
        runs = group["runs"]
        first_id, last_id = min(runs), max(runs)
        items.append({
            "fingerprint": key,
            "issue": I18nScanIssueResponse.model_validate(group["issue"]).model_dump(),
            "occurrences": len(runs),
            "first_seen": run_brief(first_id),
            "last_seen": run_brief(last_id),
        })
    # 最近还在出现的问题排前面；同一次运行内按首次出现顺序
    items.sort(key=lambda item: (-item["last_seen"]["task_id"], item["first_seen"]["task_id"],
                                 item["issue"].get("seq_no") or 0))
    return {
        "items": items[offset:offset + limit],
        "total": len(items),
        "offset": offset,
        "limit": limit,
        "runs": len(tasks),
    }


@router.get("/review-scan/tasks/{task_id}/facets")
def review_issue_facets(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """筛选下拉的候选值与计数，口径与详情列同源（不另写一份枚举）。"""
    from sqlalchemy import func

    _review_task(db, task_id)
    rows = db.query(
        m.I18nScanIssue.issue_type, m.I18nScanIssue.severity, m.I18nScanIssue.target,
        m.I18nScanIssue.surface_kind, m.I18nScanIssue.confidence, m.I18nScanIssue.page_path,
        func.count(m.I18nScanIssue.id),
    ).filter(m.I18nScanIssue.task_id.in_(_issue_scope_ids(db, task_id))).group_by(
        m.I18nScanIssue.issue_type, m.I18nScanIssue.severity, m.I18nScanIssue.target,
        m.I18nScanIssue.surface_kind, m.I18nScanIssue.confidence,
        m.I18nScanIssue.page_path).all()

    def _bucket(index: int) -> dict[str, int]:
        counts: dict[str, int] = {}
        for row in rows:
            key = (row[index] or "")
            if not key:
                continue
            counts[key] = counts.get(key, 0) + row[6]
        return dict(sorted(counts.items(), key=lambda item: (-item[1], item[0])))

    return {
        "issue_types": [{"value": value, "count": count} for value, count in _bucket(0).items()],
        "severities": [{"value": value, "count": count} for value, count in _bucket(1).items()],
        "targets": [{"value": value, "count": count} for value, count in _bucket(2).items()],
        "surface_kinds": [{"value": value, "count": count} for value, count in _bucket(3).items()],
        "confidences": [{"value": value, "count": count} for value, count in _bucket(4).items()],
        "page_paths": [{"value": value, "count": count} for value, count in _bucket(5).items()],
    }


# ---------------------------------------------------------------- 导出 JSON

@router.get("/review-scan/tasks/{task_id}/export.json")
def export_review_json(
    task_id: int,
    issue_type: str | None = Query(None),
    severity: str | None = Query(None),
    target: str | None = Query(None),
    surface_kind: str | None = Query(None),
    confidence: str | None = Query(None),
    file_path: str | None = Query(None),
    page_path: str | None = Query(None),
    keyword: str | None = Query(None),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """导出=当前任务或当前筛选结果，字段与详情列一一对应；中文不转义、文件名可读。"""
    task = _review_task(db, task_id)
    issues = _issue_query(db, task_id, issue_type=issue_type, severity=severity, target=target,
                          surface_kind=surface_kind, confidence=confidence, file_path=file_path,
                          page_path=page_path, keyword=keyword).order_by(
        m.I18nScanIssue.seq_no.asc(), m.I18nScanIssue.id.asc()).all()

    items = []
    for issue in issues:
        row = {"id": issue.id}
        for field, _label in EXPORT_ISSUE_FIELDS:
            row[field] = getattr(issue, field, "")
        for field in EXPORT_EXTRA_FIELDS:
            row[field] = getattr(issue, field, "")
        items.append(row)

    payload = {
        "task": {
            "id": task.id,
            "task_no": task.task_no,
            "pipeline_name": task.pipeline_name,
            "scan_time": task.started_at or task.created_at,
            "finished_at": task.finished_at,
            "status": task.status,
            "trigger": task.trigger,
            "scope": {
                "repository": task.repository,
                "repository_name": task.repo_name,
                "branch": task.scan_branch,
                "scan_mode": task.scan_mode,
                "include_submodule": bool(int(task.diff_upstream or 0)),
                "diff_local_commits": bool(int(task.diff_local or 0)),
                "diff_upstream_submodule": bool(int(task.diff_upstream or 0)),
            },
            "agent": {"tool": task.agent_tool, "model": task.agent_model},
            "base_commit": task.base_commit,
            "head_commit": task.commit_hash,
            "issue_total": len(items),
        },
        "columns": [{"field": field, "label": label} for field, label in EXPORT_ISSUE_FIELDS],
        "filters": {
            "issue_type": issue_type, "severity": severity, "target": target,
            "surface_kind": surface_kind, "confidence": confidence,
            "file_path": file_path, "page_path": page_path, "keyword": keyword,
        },
        "issues": items,
    }
    stamp = (task.finished_at or task.created_at or "")[:10]
    repo_slug = str(task.repo_name or "agent-builder")
    filename = f"code-review-{repo_slug}-{task.task_no}-{stamp}.json"
    return Response(
        content=json.dumps(payload, ensure_ascii=False, indent=2),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
