"""固定 agent-builder 中英文扫描任务接口。"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models as m
from ..auth import get_current_user
from ..database import get_db
from ..schemas import I18nScanIssuePageResponse, I18nScanIssueResponse, I18nScanTaskResponse
from ..task_runner import audit_event

router = APIRouter()


def _active_statuses() -> frozenset:
    """“未终结即不可删/可取消”的口径与 scan_runtime 同源，两条流水线不分叉。"""
    from tools import scan_runtime as rt

    return rt.ACTIVE_STATUSES


def _scan_tracked(task_id: int) -> bool:
    from tools import scan_runtime as rt

    return rt.tracked(task_id)


class I18nScanTaskCreate(BaseModel):
    task_name: str = Field(default="FastGPT中英文扫描", max_length=100)
    branch: str = Field(default="main", max_length=100)
    languages: list[str] = Field(default_factory=lambda: ["zh-CN", "zh-Hant", "en"])
    ai_enabled: bool = False
    ai_model_id: int | None = None
    # 本次启用的排除规则 id；None=沿用全部（历史行为），[]=不启用任何排除
    exclusion_rules: list[str] | None = None

PIPELINE_CONFIG = {
    "code": "agent-builder-i18n",
    "name": "agent-builder 中英文扫描",
    "repository": "https://git.sangfor.com/aipaas/apps/agent-builder",
    "source_root": "projects/ui",
    "locale_root": "projects/ui/packages/web/i18n",
    "languages": ["zh-CN", "zh-Hant", "en"],
}


def _task_payload(task: m.I18nScanTask) -> dict:
    return I18nScanTaskResponse.model_validate(task).model_dump()


@router.get("/i18n-scan/config")
def get_i18n_scan_config(user: dict = Depends(get_current_user)):
    from tools.i18n_scan_runner import EXCLUSION_RULES, SCAN_SCOPES

    # exclusion_rules：可选的降噪排除规则；scan_scopes：精确扫描范围，供界面展示。
    return {**PIPELINE_CONFIG, "exclusion_rules": EXCLUSION_RULES, "scan_scopes": SCAN_SCOPES}


@router.post("/i18n-scan/tasks", response_model=I18nScanTaskResponse)
def create_i18n_scan_task(
    payload: I18nScanTaskCreate,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.i18n_scan_runner import PIPELINE_CODE, PIPELINE_NAME, REPOSITORY, start_scan_task

    if payload.ai_enabled:
        if payload.ai_model_id is None:
            raise HTTPException(status_code=400, detail="启用 AI 分析时必须选择环境中的 LLM 模型")
        model = db.query(m.Model).filter(
            m.Model.id == payload.ai_model_id,
            m.Model.model_type == "LLM",
        ).first()
        if not model:
            raise HTTPException(status_code=400, detail="所选模型不存在或不是 LLM 模型")

    active = db.query(m.I18nScanTask).filter(
        m.I18nScanTask.pipeline_code == PIPELINE_CODE,
        m.I18nScanTask.status.in_(sorted(_active_statuses())),
    ).first()
    if active:
        raise HTTPException(status_code=409, detail="已有中英文扫描任务正在执行，请等待任务完成")

    now = datetime.now().isoformat(timespec="seconds")
    if payload.exclusion_rules is None:
        enabled_exclusions = ""
    else:
        _ids = [r.strip() for r in payload.exclusion_rules if r and r.strip()]
        enabled_exclusions = ",".join(_ids) if _ids else "__none__"
    task = m.I18nScanTask(
        task_no=f"I18N-{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}",
        pipeline_code=PIPELINE_CODE,
        pipeline_name=payload.task_name.strip() or PIPELINE_NAME,
        repository=REPOSITORY,
        scan_branch=payload.branch.strip() or "main",
        scan_languages=','.join(language for language in payload.languages if language in {"zh-CN", "zh-Hant", "en"}) or "zh-CN,zh-Hant,en",
        enabled_exclusions=enabled_exclusions,
        ai_enabled=payload.ai_enabled,
        ai_model_id=payload.ai_model_id if payload.ai_enabled else None,
        status="queued",
        stage="等待执行",
        progress=0,
        created_at=now,
        creator=user.get("name", ""),
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    start_scan_task(task.id)
    return task


@router.delete("/i18n-scan/tasks/{task_id}")
def delete_i18n_scan_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    # 与 review 扫描同口径：运行中的任务不能“一删了之”。静默取消再删会让执行线程
    # 带着已消失的任务行继续跑，子进程与临时 worktree 无人回收。
    if task.status in _active_statuses():
        raise HTTPException(status_code=409, detail="任务正在执行，请先取消后再删除")
    db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id == task_id).delete(synchronize_session=False)
    label = task.pipeline_name or f"#{task_id}"
    db.delete(task)
    db.commit()
    audit_event(kind="scan_task_delete",
                title=f"删除扫描任务 · {label}",
                target=label,
                operator=user.get("name") or "")
    return {"success": True}


@router.get("/i18n-scan/tasks", response_model=list[I18nScanTaskResponse])
def list_i18n_scan_tasks(
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.i18n_scan_runner import PIPELINE_CODE

    # 两张表同库同构：不加 pipeline_code 隔离，中英文扫描列表会把 review 任务一起列出来。
    return (
        db.query(m.I18nScanTask)
        .filter(m.I18nScanTask.pipeline_code == PIPELINE_CODE)
        .order_by(m.I18nScanTask.id.desc()).limit(limit).all()
    )


@router.get("/i18n-scan/tasks/{task_id}", response_model=I18nScanTaskResponse)
def get_i18n_scan_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    return task


@router.get("/i18n-scan/tasks/{task_id}/issues", response_model=I18nScanIssuePageResponse)
def list_i18n_scan_issues(
    task_id: int,
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    page_path: str | None = Query(None),
    page_paths: str | None = Query(None),
    target: str | None = Query(None),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if not db.query(m.I18nScanTask.id).filter(m.I18nScanTask.id == task_id).first():
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    query = db.query(m.I18nScanIssue).filter(
        m.I18nScanIssue.task_id == task_id
    )
    if target:
        query = query.filter(m.I18nScanIssue.target == target)
    selected_paths = [item for item in (page_paths or '').split('\n') if item]
    if selected_paths:
        query = query.filter(m.I18nScanIssue.page_path.in_(selected_paths))
    elif page_path:
        query = query.filter(m.I18nScanIssue.page_path == page_path)
    return {
        "items": query.order_by(m.I18nScanIssue.id.asc()).offset(offset).limit(limit).all(),
        "total": query.count(),
        "offset": offset,
        "limit": limit,
    }


@router.get("/i18n-scan/tasks/{task_id}/targets")
def list_i18n_scan_targets(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """返回本次任务命中的扫描来源分组及计数，供界面「来源」分段筛选。"""
    from tools.i18n_scan_runner import SCAN_TARGETS

    if not db.query(m.I18nScanTask.id).filter(m.I18nScanTask.id == task_id).first():
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    from sqlalchemy import func

    rows = db.query(m.I18nScanIssue.target, func.count(m.I18nScanIssue.id)).filter(
        m.I18nScanIssue.task_id == task_id
    ).group_by(m.I18nScanIssue.target).all()
    counts = {target: count for target, count in rows}
    label_by_target = {t["name"]: t["label"] for t in SCAN_TARGETS}
    result = []
    for cfg in SCAN_TARGETS:
        count = counts.pop(cfg["name"], 0)
        if count == 0:
            continue
        result.append({"target": cfg["name"], "label": cfg["label"], "count": count})
    # 兼容历史/未知 target 名（标签缺失时回退原名）
    for target, count in counts.items():
        result.append({"target": target, "label": label_by_target.get(target, target), "count": count})
    return result


@router.get("/i18n-scan/tasks/{task_id}/pages")
def list_i18n_scan_pages(
    task_id: int,
    target: str | None = Query(None),
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if not db.query(m.I18nScanTask.id).filter(m.I18nScanTask.id == task_id).first():
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    query = db.query(m.I18nScanIssue.page_path, m.I18nScanIssue.id).filter(
        m.I18nScanIssue.task_id == task_id
    )
    if target:
        query = query.filter(m.I18nScanIssue.target == target)
    rows = query.all()
    counts: dict[str, int] = {}
    for page_path, _ in rows:
        key = page_path or "无法静态确定页面"
        counts[key] = counts.get(key, 0) + 1
    return [{"path": path, "count": count} for path, count in sorted(counts.items())]


@router.get("/i18n-scan/tasks/{task_id}/export.yaml", response_class=PlainTextResponse)
def export_i18n_scan_yaml(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    import yaml

    task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    issues = db.query(m.I18nScanIssue).filter(m.I18nScanIssue.task_id == task_id).order_by(m.I18nScanIssue.id.asc()).all()
    payload = {
        "task": {"id": task.id, "task_no": task.task_no, "name": task.pipeline_name,
                 "repository": task.repository, "branch": task.scan_branch, "status": task.status,
                 "progress": task.progress, "issue_count": task.issue_count, "ai_enabled": task.ai_enabled,
                 "ai_model_id": task.ai_model_id, "created_at": task.created_at, "finished_at": task.finished_at},
        "issues": [{"id": issue.id, "target": getattr(issue, "target", "agent-builder"),
                    "type": issue.issue_type, "detail": issue.detail,
                    "scan_result": issue.scan_result, "page": issue.page_path,
                    "import_chain": getattr(issue, "import_chain", ""),
                    "code_location": issue.code_location, "translation_key": issue.translation_key,
                    "zh": issue.zh_value, "en": issue.en_value, "zh_hant": issue.zh_hant_value,
                    "ai_result": issue.ai_result} for issue in issues],
    }
    return PlainTextResponse(yaml.safe_dump(payload, allow_unicode=True, sort_keys=False), media_type="text/yaml")


@router.post("/i18n-scan/tasks/{task_id}/cancel")
def cancel_i18n_scan_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    from tools.i18n_scan_runner import cancel_task

    task = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="扫描任务不存在")
    if task.status not in _active_statuses():
        raise HTTPException(status_code=409, detail="当前任务不能取消")
    # cancel_task 会置取消位并终止在跑的子进程；任务行由执行线程自己收尾，
    # 只在“本进程无执行线程”（重启遗留的僵尸行）时当场写终态。
    cancel_task(task_id)
    if not _scan_tracked(task_id):
        task.status = "cancelled"
        task.stage = "已取消"
        task.finished_at = datetime.now().isoformat(timespec="seconds")
        task.error_message = ""
        db.commit()
    audit_event(kind="scan_task_cancel",
                title=f"取消扫描任务 · {task.pipeline_name or f'#{task_id}'}",
                target=task.pipeline_name or f"#{task_id}",
                operator=user.get("name") or "")
    return {"success": True}


@router.get("/i18n-scan/tasks/{task_id}/events")
async def i18n_scan_events(
    task_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    if not db.query(m.I18nScanTask.id).filter(m.I18nScanTask.id == task_id).first():
        raise HTTPException(status_code=404, detail="扫描任务不存在")

    async def event_stream():
        while True:
            if await request.is_disconnected():
                break
            current = db.query(m.I18nScanTask).filter(m.I18nScanTask.id == task_id).first()
            if not current:
                break
            yield f"data: {json.dumps(_task_payload(current), ensure_ascii=False)}\n\n"
            if current.status in {"success", "failed", "cancelled"}:
                break
            await asyncio.sleep(1)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )
