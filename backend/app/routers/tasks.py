"""操作审计统一接口：右下角「操作审计」面板 + 各业务弹窗共用。

数据来源不止 task_runs：
- t:<id>    task_runs 里由 task_runner 执行的后台任务（部署/更新/监控注入/
            LDAP 对接/释放环境/迁移/探针等），日志是 data/task_logs/task_<id>.jsonl；
- kb:<id>   kb_run_records 的代码图谱索引流水线（含 cron 触发），日志是
            <kb_data_dir>/logs/run-<id>.jsonl（同样是 JSONL，可直接按字节增量读）；
- scan:<id> i18n_scan_tasks 的中英文扫描 / 代码 review 任务（含 cron 触发）。
            这两条流水线没有独立日志文件，按 stage/progress 合成为状态流。

统一成同一个 TaskRun 形状后，面板只认一个列表、一个日志弹窗；
`uid` 前缀决定日志从哪来，`offset` 对 JSONL 是字节偏移，对扫描任务是状态指纹。
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException

from .. import models as m
from ..auth import get_current_user
from ..database import SessionLocal
from ..task_runner import TERMINAL_STATUSES, log_path_for
from tools.deploy_stages import stages_view

router = APIRouter(dependencies=[Depends(get_current_user)])

# 单次最多读 1MB：部署日志再长也不会把一次轮询撑爆
_MAX_CHUNK = 1024 * 1024
# kb 的 partial（部分成功）也视为终态
_DONE_STATUSES = set(TERMINAL_STATUSES) | {"partial"}


# ---------------------------------------------------------------- 序列化


def _native_entry(row: m.TaskRun) -> dict:
    uid = f"t:{row.id}"
    try:
        checkpoint = json.loads(row.checkpoint or "{}")
    except ValueError:
        checkpoint = {}
    stages = stages_view(checkpoint)
    status = row.status or "queued"
    if status not in ("running", "queued"):
        # 任务已终态而阶段还挂 running 的（进程被杀/中断），按任务状态收敛
        for s in stages:
            if s.get("status") == "running":
                s["status"] = "interrupted" if status == "interrupted" else "failed"
    return {
        "id": uid,
        "uid": uid,
        "source": "task",
        "ref_id": row.id,
        "kind": row.kind or "",
        "title": row.title or "",
        "target": row.target or "",
        "operator": row.operator or "",
        "status": status,
        "phase": row.phase or "",
        "percent": row.percent or 0,
        "message": row.message or "",
        "error": row.error or "",
        "created_at": row.created_at or "",
        "started_at": row.started_at or "",
        "finished_at": row.finished_at or "",
        "parent_task_id": row.parent_task_id,
        # 阶段机断点：阶段列表（key/title/status/error）供「重试」面板展示
        "stages": stages,
    }


def _kb_status(raw: str) -> str:
    return {
        "pending": "queued",
        "running": "running",
        "success": "success",
        "partial": "partial",
        "failed": "failed",
    }.get(raw or "", "running")


def _kb_entry(row: m.KBRunRecord, repo_name: str) -> dict:
    uid = f"kb:{row.id}"
    trigger = (row.trigger or "").strip()
    return {
        "id": uid,
        "uid": uid,
        "source": "kb",
        "ref_id": row.id,
        "kind": "kb_index",
        "title": f"知识库索引 · {repo_name or f'仓库#{row.repo_id}'}",
        "target": repo_name or "",
        "operator": row.creator or ("系统" if trigger in ("cron", "retry") else "手动触发"),
        "status": _kb_status(row.status or ""),
        "phase": row.phase or "",
        "percent": row.percent or 0,
        "message": row.detail or row.error_message or (row.phase or ""),
        "error": row.error_message or "",
        "created_at": row.created_at or "",
        "started_at": row.started_at or "",
        "finished_at": row.finished_at or "",
    }


def _scan_status(raw: str) -> str:
    value = raw or "queued"
    if value in ("success", "failed", "cancelled"):
        return value
    if value == "queued":
        return "queued"
    return "running"


def _scan_entry(row: m.I18nScanTask) -> dict:
    uid = f"scan:{row.id}"
    review = "review" in (row.pipeline_code or "")
    creator = (row.creator or "").strip()
    if creator and creator != "auto":
        operator = creator
    elif (row.trigger or "") == "cron":
        operator = "系统"
    elif creator == "auto":
        operator = "自动"
    else:
        operator = "手动触发"
    title = row.pipeline_name or ("代码检视" if review else "中英文扫描")
    tail = (row.repo_name or "") if review else (row.scan_branch or "")
    return {
        "id": uid,
        "uid": uid,
        "source": "scan",
        "ref_id": row.id,
        "kind": "code_review" if review else "i18n_scan",
        "title": f"{title} · {tail}" if tail else title,
        "target": row.repo_name or row.scan_branch or "",
        "operator": operator,
        "status": _scan_status(row.status or ""),
        "phase": row.stage or "",
        "percent": row.progress or 0,
        "message": row.error_message or (row.stage or ""),
        "error": row.error_message or "",
        "created_at": row.created_at or "",
        "started_at": row.started_at or "",
        "finished_at": row.finished_at or "",
    }


def _sort_key(value: str) -> str:
    """三种来源的时间格式不同（空格 / ISO、带不带时区），统一成可比较的前 19 位。"""
    return (value or "").strip().replace("T", " ")[:19]


# ---------------------------------------------------------------- 列表 / 详情


def _collect(db, limit: int) -> list[dict]:
    entries: list[dict] = []

    for row in db.query(m.TaskRun).order_by(m.TaskRun.id.desc()).limit(limit).all():
        entries.append(_native_entry(row))

    names = dict(db.query(m.KBRepoConfig.id, m.KBRepoConfig.name).all())
    for row in db.query(m.KBRunRecord).order_by(m.KBRunRecord.id.desc()).limit(limit).all():
        entries.append(_kb_entry(row, names.get(row.repo_id, "")))

    scan_rows = (
        db.query(m.I18nScanTask)
        .filter(m.I18nScanTask.parent_task_id.is_(None))
        .order_by(m.I18nScanTask.id.desc())
        .limit(limit)
        .all()
    )
    for row in scan_rows:
        entries.append(_scan_entry(row))

    entries.sort(key=lambda item: _sort_key(item.get("created_at", "")), reverse=True)
    return entries


def _parse_uid(uid: str) -> tuple[str, int]:
    prefix, sep, raw = (uid or "").partition(":")
    if not sep:
        # 兼容只传数字的旧调用方（部署弹窗的 task_id）
        try:
            return "t", int(uid)
        except (TypeError, ValueError):
            raise HTTPException(status_code=404, detail="任务不存在")
    if prefix not in ("t", "kb", "scan"):
        raise HTTPException(status_code=404, detail="任务不存在")
    try:
        return prefix, int(raw)
    except (TypeError, ValueError):
        raise HTTPException(status_code=404, detail="任务不存在")


def _load_entry(db, uid: str) -> dict:
    prefix, ref_id = _parse_uid(uid)
    if prefix == "t":
        row = db.query(m.TaskRun).get(ref_id)
        if not row:
            raise HTTPException(status_code=404, detail="任务不存在")
        return _native_entry(row)
    if prefix == "kb":
        row = db.query(m.KBRunRecord).get(ref_id)
        if not row:
            raise HTTPException(status_code=404, detail="任务不存在")
        name = db.query(m.KBRepoConfig.name).filter(m.KBRepoConfig.id == row.repo_id).scalar() or ""
        return _kb_entry(row, name)
    row = db.query(m.I18nScanTask).get(ref_id)
    if not row:
        raise HTTPException(status_code=404, detail="任务不存在")
    return _scan_entry(row)


@router.get("/tasks")
def list_tasks(limit: int = 30, kind: str = "", status: str = ""):
    """最近的后台任务（默认 30 条，最多 200；多来源合并后按时间倒序）。"""
    size = max(1, min(int(limit or 30), 200))
    db = SessionLocal()
    try:
        entries = _collect(db, size)
    finally:
        db.close()
    if kind:
        entries = [item for item in entries if item.get("kind") == kind]
    if status:
        entries = [item for item in entries if item.get("status") == status]
    return entries[:size]


@router.get("/tasks/{uid}")
def get_task(uid: str):
    db = SessionLocal()
    try:
        return _load_entry(db, uid)
    finally:
        db.close()


@router.post("/tasks/{uid}/retry")
def retry_task(uid: str, body: dict | None = None, user: dict = Depends(get_current_user)):
    """断点重试：从失败阶段续跑（目前支持 bello_deploy 部署任务）。

    body: {"from_stage": "bello_boot"} 可选——缺省=第一个未完成阶段；
    对成功任务重试需显式指定阶段。返回新任务的 task_id（日志/进度照常轮询）。
    """
    prefix, ref_id = _parse_uid(uid)
    if prefix != "t":
        raise HTTPException(status_code=400, detail="该任务不支持断点重试")
    from app.routers.deploy import retry_bello_deploy_task

    new_id = retry_bello_deploy_task(
        ref_id,
        from_stage=str((body or {}).get("from_stage") or "").strip() or None,
        operator=str(user.get("name") or ""),
    )
    return {"task_id": new_id, "message": "重试任务已启动"}


# ---------------------------------------------------------------- 日志


def _read_jsonl_chunk(path: Path, offset: int) -> tuple[list[dict], int]:
    next_offset = max(0, int(offset or 0))
    try:
        size = path.stat().st_size
    except OSError:
        size = 0
    if next_offset > size:
        next_offset = 0

    events: list[dict] = []
    if size > next_offset:
        try:
            with open(path, "rb") as f:
                f.seek(next_offset)
                chunk = f.read(_MAX_CHUNK)
        except OSError:
            chunk = b""
        # 只消费完整行，避免把写到一半的 JSON 解析坏
        cut = chunk.rfind(b"\n")
        if cut >= 0:
            payload = chunk[: cut + 1]
            next_offset += len(payload)
            for line in payload.decode("utf-8", "replace").splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    parsed = json.loads(line)
                    if isinstance(parsed, dict):
                        events.append(parsed)
                    else:
                        events.append({"level": "INFO", "message": line})
                except ValueError:
                    events.append({"level": "INFO", "message": line})
    return events, next_offset


def _scan_log(row: m.I18nScanTask, entry: dict, offset: str) -> tuple[list[dict], str, bool]:
    """扫描任务没有独立日志文件：按状态/阶段指纹合成一条状态流。

    offset 就是上一次返回的指纹。只要 stage/progress/状态没变，本次不再重复输出；
    变化时补一行，任务终结时补一行 END。这样日志弹窗既能实时刷新，也不会刷屏。
    """
    done = entry["status"] in _DONE_STATUSES
    state = {
        "status": entry["status"],
        "stage": row.stage or "",
        "progress": int(row.progress or 0),
        "scanned": int(row.scanned_files or 0),
        "total": int(row.total_files or 0),
        "error": (row.error_message or "")[:200],
    }
    fingerprint = json.dumps(state, ensure_ascii=False, sort_keys=True)
    if str(offset or "") == fingerprint:
        return [], fingerprint, done

    now = datetime.now().isoformat(timespec="seconds")
    if done:
        ok = entry["status"] == "success"
        return [{
            "ts": now,
            "level": "END",
            "code": 0 if ok else 1,
            "message": row.error_message or ("扫描完成" if ok else f"扫描{entry['status']}"),
        }], fingerprint, True

    parts = [row.stage or entry["status"]]
    if row.progress:
        parts.append(f"{row.progress}%")
    if row.total_files:
        parts.append(f"{row.scanned_files or 0}/{row.total_files} 文件")
    if row.error_message:
        parts.append(row.error_message)
    return [{
        "ts": now,
        "level": "ERROR" if row.error_message else "INFO",
        "message": " · ".join(parts),
        "percent": row.progress or 0,
    }], fingerprint, False


@router.get("/tasks/{uid}/log")
def get_task_log(uid: str, offset: str = "0"):
    """增量读取任务日志。

    - t:/kb: JSONL 文件，offset 是字节位置，返回 `next_offset` 供下次原样带回；
    - scan: 无文件，offset 是状态指纹，变化时返回一条状态事件。
    """
    prefix, ref_id = _parse_uid(uid)
    db = SessionLocal()
    try:
        entry = _load_entry(db, uid)
        path: Path | None
        if prefix == "t":
            row = db.query(m.TaskRun).get(ref_id)
            path = Path(row.log_path or log_path_for(ref_id))
        elif prefix == "kb":
            row = db.query(m.KBRunRecord).get(ref_id)
            path = Path(row.log_path) if (row.log_path or "").strip() else None
        else:
            row = db.query(m.I18nScanTask).get(ref_id)
            events, next_offset, done = _scan_log(row, entry, offset)
            return {"events": events, "next_offset": next_offset, "done": done, "task": entry}
    finally:
        db.close()

    try:
        offset_int = int(offset or 0)
    except (TypeError, ValueError):
        offset_int = 0
    if path is not None:
        events, next_offset = _read_jsonl_chunk(path, offset_int)
    else:
        events, next_offset = [], offset_int
    return {
        "events": events,
        "next_offset": next_offset,
        "done": entry["status"] in _DONE_STATUSES,
        "task": entry,
    }
