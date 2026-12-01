"""后台任务统一执行器（部署 / 更新 / 监控注入 / LDAP 对接 / 释放环境）。

过去这些长任务直接挂在请求的 SSE 流上：浏览器刷新、合盖断网或代理超时都会让
FastAPI 关闭生成器，部署随之中止。现在改成：

1. 请求只做参数校验 → `create_task()` 建一条 task_runs → 起 daemon 线程 → 立刻返回 task_id；
2. 线程消费原有的同步生成器（或普通函数），逐条写 `data/task_logs/task_<id>.jsonl`
   并回写 task_runs 的 status/message/phase/percent；
3. 页面（含右下角「后台任务」面板）按 offset 轮询日志，断开/刷新都不影响执行。

日志行结构与 SSE 事件一致（level/message/code/urls/...），前端渲染逻辑无需重写。
"""
from __future__ import annotations

import json
import logging
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Callable, Iterator, Optional

from fastapi import HTTPException

from . import models as m
from .config import settings
from .database import SessionLocal

logger = logging.getLogger(__name__)

TERMINAL_STATUSES = {"success", "failed", "interrupted", "cancelled"}

_LOG_DIR = Path(settings.database_path).parent / "task_logs"


def log_path_for(task_id: int) -> Path:
    return _LOG_DIR / f"task_{task_id}.jsonl"


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _ts() -> str:
    return datetime.now().isoformat(timespec="seconds")


def create_task(*, kind: str, title: str, target: str = "", operator: str = "",
                payload: Optional[str] = None, parent_task_id: Optional[int] = None,
                checkpoint: Optional[dict] = None) -> int:
    """建任务行并返回 id；日志文件在第一次写日志时创建。

    复用 id（清库后自增归零、测试库重建）时先把旧日志截断，
    否则新任务会读到上一轮的 RESULT/END，前端拿到的结果就是错的。

    ``payload``（原始请求 JSON）与 ``checkpoint``（阶段断点）供「重试」重建流水线；
    ``parent_task_id`` 标记这是谁的重试。
    """
    _LOG_DIR.mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    try:
        row = m.TaskRun(
            kind=kind,
            title=title,
            target=target,
            operator=operator,
            status="queued",
            created_at=_now(),
            payload=payload or "",
            parent_task_id=parent_task_id,
            checkpoint=json.dumps(checkpoint, ensure_ascii=False) if checkpoint else "",
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        path = log_path_for(row.id)
        try:
            path.write_text("", encoding="utf-8")
        except Exception:
            logger.exception("重置任务日志失败（task=%s）", row.id)
        row.log_path = str(path)
        db.commit()
        return row.id
    finally:
        db.close()


def _update_task(task_id: int, **fields) -> None:
    if not fields:
        return
    db = SessionLocal()
    try:
        db.query(m.TaskRun).filter(m.TaskRun.id == task_id).update(fields)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("回写后台任务失败（task=%s, fields=%s）", task_id, list(fields))
    finally:
        db.close()


def persist_task_checkpoint(task_id: int, checkpoint: dict) -> None:
    """把阶段断点写进任务行（每阶段完成即落库，失败后「重试」按它续跑）。"""
    if not checkpoint:
        return
    _update_task(task_id, checkpoint=json.dumps(checkpoint, ensure_ascii=False))


def _append_raw(task_id: int, event: dict) -> None:
    try:
        _LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(log_path_for(task_id), "a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False) + "\n")
    except Exception:
        logger.exception("写任务日志失败（task=%s）", task_id)


class TaskHandle:
    """任务函数拿到的日志/进度出口（只在执行线程里写文件）。"""

    def __init__(self, task_id: int):
        self.task_id = task_id
        self._fp = open(log_path_for(task_id), "a", encoding="utf-8")

    def emit(self, event: dict) -> None:
        evt = dict(event)
        evt.setdefault("ts", _ts())
        try:
            self._fp.write(json.dumps(evt, ensure_ascii=False) + "\n")
            self._fp.flush()
        except Exception:
            logger.exception("写任务日志失败（task=%s）", self.task_id)

        fields: dict = {"message": str(evt.get("message") or "")[:2000]}
        if evt.get("phase"):
            fields["phase"] = str(evt["phase"])
        if evt.get("percent") is not None:
            try:
                fields["percent"] = max(0, min(100, int(evt["percent"])))
            except (TypeError, ValueError):
                pass
        _update_task(self.task_id, **fields)

    def log(self, level: str, message: str) -> None:
        self.emit({"level": level, "message": message})

    def close(self) -> None:
        try:
            self._fp.close()
        except Exception:
            pass


def _finish(task_id: int, ok: bool, error: str = "") -> None:
    fields: dict = {
        "status": "success" if ok else "failed",
        "finished_at": _now(),
        "error": (error or "")[:2000],
    }
    if ok:
        fields["percent"] = 100
    _update_task(task_id, **fields)


def _mark_running(task_id: int) -> None:
    _update_task(task_id, status="running", started_at=_now(), message="任务已启动")


def _spawn(task_id: int, target: Callable[[], None], name: str) -> None:
    threading.Thread(target=target, daemon=True, name=f"{name}-{task_id}").start()


# ---------------------------------------------------------------- 生成器任务


def _consume_generator(
    task_id: int,
    factory: Callable[[], object],
    on_end: Optional[Callable[[Optional[int]], None]] = None,
) -> None:
    """在当前线程消费生成器；start_generator_task 与定时任务内联执行共用。"""
    handle = TaskHandle(task_id)
    ended: Optional[int] = None
    last_error = ""
    ok = False
    try:
        gen = factory()
        try:
            for event in gen:
                if not isinstance(event, dict):
                    continue
                level = str(event.get("level") or "INFO")
                # 以下划线开头的 level 是内部事件（如 _CLEANUP_INFO），不写日志
                if level.startswith("_"):
                    continue
                if level == "END":
                    raw = event.get("code")
                    try:
                        ended = int(raw) if raw is not None else None
                    except (TypeError, ValueError):
                        ended = None
                if level == "ERROR":
                    last_error = str(event.get("message") or last_error)
                handle.emit(event)
        finally:
            close = getattr(gen, "close", None)
            if callable(close):
                try:
                    close()
                except Exception:
                    pass

        ok = (ended == 0) if ended is not None else not last_error
        if ended is None:
            handle.emit({
                "level": "END",
                "message": "任务完成" if ok else (last_error or "任务失败"),
                "code": 0 if ok else 1,
            })
        _finish(task_id, ok, "" if ok else last_error)
    except Exception as exc:
        logger.exception("后台任务异常（task=%s）", task_id)
        msg = f"任务异常: {exc}"
        try:
            handle.emit({"level": "ERROR", "message": msg})
            handle.emit({"level": "END", "message": "任务失败", "code": 1})
        except Exception:
            pass
        _finish(task_id, False, str(exc))
        ended = 1
    finally:
        handle.close()
        if on_end is not None:
            try:
                on_end(ended)
            except Exception:
                logger.exception("任务收尾回调失败（task=%s）", task_id)


def start_generator_task(
    task_id: int,
    factory: Callable[[], object],
    *,
    on_end: Optional[Callable[[Optional[int]], None]] = None,
) -> None:
    """在后台线程消费同步生成器；factory 在子线程里调用（可含阻塞 IO）。"""
    _mark_running(task_id)

    def _run() -> None:
        _consume_generator(task_id, factory, on_end)

    _spawn(task_id, _run, "task-gen")


def run_generator_task_inline(
    task_id: int,
    factory: Callable[[], object],
    *,
    on_end: Optional[Callable[[Optional[int]], None]] = None,
) -> None:
    """在当前线程内联消费生成器（供 APScheduler 执行器线程使用）。"""
    _mark_running(task_id)
    _consume_generator(task_id, factory, on_end)



# ---------------------------------------------------------------- 普通函数任务


def start_callable_task(
    task_id: int,
    fn: Callable[[TaskHandle], None],
    *,
    append_end: bool = True,
) -> None:
    """在后台线程执行 `fn(handle)`；正常返回=成功，异常=失败。

    append_end=False 用于任务函数自己已经输出 END 的流水线（如知识库迁移），
    避免日志里出现两个 END、前端按最后一个 END 清空结果。
    """
    _mark_running(task_id)

    def _run() -> None:
        handle = TaskHandle(task_id)
        try:
            fn(handle)
            if append_end:
                handle.emit({"level": "END", "message": "任务完成", "code": 0})
            _finish(task_id, True)
        except HTTPException as exc:
            detail = str(exc.detail)
            handle.emit({"level": "ERROR", "message": detail})
            handle.emit({"level": "END", "message": "任务失败", "code": 1})
            _finish(task_id, False, detail)
        except Exception as exc:
            logger.exception("后台任务异常（task=%s）", task_id)
            msg = f"任务异常: {exc}"
            handle.emit({"level": "ERROR", "message": msg})
            handle.emit({"level": "END", "message": "任务失败", "code": 1})
            _finish(task_id, False, str(exc))
        finally:
            handle.close()

    _spawn(task_id, _run, "task-fn")


# ---------------------------------------------------------------- 短操作留痕


def _audit_line(task_id: int, level: str, message: str, code: Optional[int] = None) -> None:
    event = {"ts": _ts(), "level": level, "message": message}
    if code is not None:
        event["code"] = code
    _append_raw(task_id, event)


@contextmanager
def audit_action(
    *,
    kind: str,
    title: str,
    target: str = "",
    operator: str = "",
    detail: str = "",
) -> Iterator[int]:
    """给秒级同步操作留一条审计记录（如 Mock/MCP 服务启停、资源增删改）。

    操作本身仍在请求内同步完成；这里只负责把「谁、什么时候、做了什么、结果如何」
    写进 task_runs + JSONL 日志，让短操作也能在操作审计面板里回看。
    `detail` 只在成功时写一行明细（例如改动了哪些字段名，不写字段值以免泄露凭证）。
    """
    task_id = create_task(kind=kind, title=title, target=target, operator=operator)
    _mark_running(task_id)
    try:
        yield task_id
    except Exception as exc:
        detail_text = str(getattr(exc, "detail", "") or exc or "操作失败")
        _audit_line(task_id, "ERROR", detail_text)
        _audit_line(task_id, "END", "操作失败", code=1)
        _finish(task_id, False, detail_text)
        raise
    else:
        if detail:
            _audit_line(task_id, "INFO", detail)
        _audit_line(task_id, "INFO", "操作完成")
        _audit_line(task_id, "END", "操作完成", code=0)
        _finish(task_id, True)


def audit_event(
    *,
    kind: str,
    title: str,
    target: str = "",
    operator: str = "",
    detail: str = "",
) -> None:
    """给已经成功的同步操作补一条审计记录（轻量版 audit_action）。

    配置类接口的成功分支用它：逻辑跑完、行已落库后再补记，审计写失败只打日志，
    绝不让业务返回因为「记不上账」而失败。
    """
    try:
        with audit_action(kind=kind, title=title, target=target,
                          operator=operator, detail=detail):
            pass
    except Exception:
        logger.exception("写审计记录失败（kind=%s, title=%s）", kind, title)



# ---------------------------------------------------------------- 启停自愈


def finalize_interrupted_tasks() -> int:
    """启动时把上次进程退出时仍在跑的任务标为 interrupted（线程已随进程消失）。"""
    db = SessionLocal()
    ids: list[int] = []
    try:
        rows = (
            db.query(m.TaskRun)
            .filter(m.TaskRun.status.in_(("queued", "running")))
            .all()
        )
        for row in rows:
            ids.append(row.id)
            row.status = "interrupted"
            row.finished_at = _now()
            row.error = "backend restarted while task was running"
            row.message = "服务重启，任务已中断"
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("标记中断任务失败")
    finally:
        db.close()

    for task_id in ids:
        _append_raw(task_id, {
            "ts": _ts(),
            "level": "ERROR",
            "message": "服务重启，任务已中断（进程退出时任务尚未完成，请重新发起）",
        })
    return len(ids)


__all__ = [
    "TERMINAL_STATUSES",
    "TaskHandle",
    "audit_action",
    "audit_event",
    "create_task",
    "finalize_interrupted_tasks",
    "log_path_for",
    "run_generator_task_inline",
    "start_callable_task",
    "start_generator_task",
]
