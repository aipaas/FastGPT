"""扫描任务运行时共用件：进度写入、取消、子进程登记与回收、僵尸兜底、流式子进程。

i18n 扫描与代码 review 扫描共用同一张任务表与同一套状态机，取消/清理语义必须同源：
否则修好一边，另一边照旧留残留子进程和临时检出。

review 侧的 agent 检视（claude -p）是分钟级长任务且会派生孙进程，所以这里额外提供
`stream()`：逐行进日志 + 取消/超时整树 kill，对外只返回一个结果对象，不让调用方
各自拼 Popen 排空线程。
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import threading
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable

# 运行中状态：两条流水线的阶段名不同，但"未终结即不可删除"的口径一致。
ACTIVE_STATUSES = frozenset({
    "queued", "cloning", "scanning", "resolving", "ui_testing", "ai_analyzing",
    "preparing", "diffing", "matching", "agent_reviewing", "parsing",
})
TERMINAL_STATUSES = frozenset({"success", "failed", "cancelled"})

_cancel_events: dict[int, threading.Event] = {}
_cancel_lock = threading.Lock()
# task_id -> 该任务执行线程当前在跑的子进程；取消时逐个终止。
_procs: dict[int, set] = {}
_procs_lock = threading.Lock()
# 自成会话（start_new_session）的 pid：POSIX 下只有这类进程能安全 killpg，
# 否则 getpgid 会拿到服务进程自己的组，整组 kill 等于自杀。
_own_session_pids: set[int] = set()
_thread_local = threading.local()


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def bind(task_id: int) -> None:
    """把当前执行线程绑定到任务，run() 起的子进程据此登记（调用点无需传参）。"""
    _thread_local.task_id = task_id


def current_task_id() -> int | None:
    return getattr(_thread_local, "task_id", None)


def register(task_id: int) -> None:
    with _cancel_lock:
        _cancel_events[task_id] = threading.Event()


def release(task_id: int) -> None:
    with _cancel_lock:
        _cancel_events.pop(task_id, None)
    with _procs_lock:
        _procs.pop(task_id, None)


def tracked(task_id: int) -> bool:
    """本进程是否有该任务的执行线程：区分"真在跑"与"重启遗留的 active 行"。"""
    with _cancel_lock:
        return task_id in _cancel_events


def cancelled(task_id: int) -> bool:
    with _cancel_lock:
        event = _cancel_events.get(task_id)
        return bool(event and event.is_set())


def cancel_event(task_id: int) -> threading.Event | None:
    """取该任务的取消事件对象（供 stream() 轮询）；未登记则返回 None。"""
    with _cancel_lock:
        return _cancel_events.get(task_id)


def cancel(task_id: int) -> None:
    """置取消位并终止在跑的子进程。

    只 set 事件的话，git clone/fetch 会把临时 worktree 一路跑到自然结束，
    "取消"就成了"等它自己完"，用户看到的停止按钮不解决问题。
    """
    with _cancel_lock:
        event = _cancel_events.get(task_id)
        if event:
            event.set()
    with _procs_lock:
        running = list(_procs.get(task_id, ()))
    for proc in running:
        _terminate(proc)


def _terminate(proc) -> None:
    try:
        if proc.poll() is None:
            _kill_tree(proc)
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                _kill_tree(proc, force=True)
                proc.wait(timeout=5)
    except Exception:
        pass


def _kill_tree(proc, force: bool = False) -> None:
    """终止子进程及其后代。

    claude / npm 壳都是“直接子是壳、真正干活的是孙进程”的形态，proc.terminate()
    只停掉壳，孙进程被孤儿化后继续跑并握住 cwd——取消看起来没生效。
    POSIX 下只对自成会话的进程 killpg（否则会误伤服务自身进程组）。
    """
    try:
        if os.name == "nt":
            # Windows 无“优雅停整树”手段，与 kb_pipeline 同口径：直接 /T /F
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=10)
            return
        if proc.pid in _own_session_pids:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL if force else signal.SIGTERM)
            return
        proc.kill() if force else proc.terminate()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def run(cmd: list[str], cwd=None, timeout: int = 180) -> str:
    """同步执行取 stdout；语义与原 subprocess.run 版一致，另具备可取消性。"""
    proc = subprocess.Popen(
        cmd, cwd=str(cwd) if cwd else None, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace",
    )
    task_id = current_task_id()
    if task_id is not None:
        with _procs_lock:
            _procs.setdefault(task_id, set()).add(proc)
    try:
        try:
            out, err = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            _terminate(proc)
            out, err = proc.communicate()
            raise RuntimeError(f"命令执行超时（{timeout}s）：{' '.join(cmd[:3])}")
    finally:
        if task_id is not None:
            with _procs_lock:
                _procs.get(task_id, set()).discard(proc)
    if proc.returncode != 0:
        raise RuntimeError((err or out or "命令执行失败").strip())
    return (out or "").strip()


def set_progress(db, task, *, status: str | None = None, stage: str | None = None,
                 progress: int | None = None, scanned: int | None = None,
                 total: int | None = None, issues: int | None = None,
                 coverage: str | None = None, error: str | None = None) -> None:
    if status is not None:
        task.status = status
    if stage is not None:
        task.stage = stage
    if progress is not None:
        task.progress = max(0, min(100, int(progress)))
    if scanned is not None:
        task.scanned_files = scanned
    if total is not None:
        task.total_files = total
    if issues is not None:
        task.issue_count = issues
    if coverage is not None:
        task.page_coverage = coverage
    if error is not None:
        task.error_message = error
    db.commit()


def prune_worktrees(repo_dir) -> None:
    """回收上次进程被杀时留下的 worktree 注册（句柄随进程消失，注册表不会自己清）。"""
    try:
        run(["git", "-C", str(repo_dir), "worktree", "prune"], timeout=60)
    except Exception:
        pass


# ---------------------------------------------------------------- 日志与流式执行

class JsonlLog:
    """JSONL 逐行日志：与代码图谱的 run 日志同构，日志抽屉能同一套口径读。"""

    def __init__(self, path: Path, append: bool = False):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        # 默认 "w" not "a"：文件按任务号命名，而任务可被删除后同名重建，追加会把上一代日志混进来。
        # append=True 只给「同一提交单元的分批调用」用：一次检视拆成多批时，
        # 前几批的原始日志不能被后一批覆盖掉，否则排查超时只剩最后一批的证据。
        self._fh = path.open("a" if append else "w", encoding="utf-8")
        self._lock = threading.Lock()

    def log(self, level: str, message: str) -> None:
        line = {"ts": now(), "level": level, "message": str(message)[:500]}
        with self._lock:
            self._fh.write(json.dumps(line, ensure_ascii=False) + "\n")
            self._fh.flush()

    def close(self) -> None:
        try:
            with self._lock:
                self._fh.close()
        except Exception:
            pass


def read_log(log_path: str, offset: int = 0, limit: int = 200) -> dict:
    """按行偏移读增量日志（与 /kb/runs/{id}/log 同形态，前端轮询代码可同一口径）。"""
    path = Path(log_path or "")
    if not log_path or not path.exists():
        return {"lines": [], "offset": offset}
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    chunk = lines[offset:offset + limit]
    parsed = []
    for raw in chunk:
        try:
            parsed.append(json.loads(raw))
        except Exception:
            parsed.append({"ts": "", "level": "INFO", "message": raw})
    return {"lines": parsed, "offset": min(offset + len(chunk), len(lines))}


@dataclass
class StreamResult:
    """stream() 的结果：aborted 非空代表未自然跑完（cancelled|timeout）。"""
    returncode: int
    tail: str
    aborted: str = ""
    # collect=True 时的完整输出（尾部保留，供需要从 stdout 兜底解析的调用方使用）
    full_output: str = ""

    @property
    def ok(self) -> bool:
        return not self.aborted and self.returncode == 0


def stream(cmd: list[str], cwd, *, log: JsonlLog, timeout: int,
           cancel: threading.Event | None = None,
           extra_env: dict[str, str] | None = None,
           on_line: Callable[[str], None] | None = None,
           collect: bool = False) -> StreamResult:
    """流式执行长子进程：逐行入日志，支持取消与超时，均整树 kill。

    子进程自成会话（POSIX start_new_session），所以取消/超时可以安全 killpg 拿到它
    拉起的全部孙进程；同时登记进 _procs，即使它一行输出都不产生（挂住），界面
    “取消”也能立即打断它，而不是等到超时。

    超时靠看门狗而不是逐行检查 deadline：agent 在长时间读文件/等模型时根本不输出，
    只看 deadline 的循环会卡在 readline 上，超时形同不存在。
    """
    env = {**os.environ, **{k: v for k, v in (extra_env or {}).items() if v is not None}}
    own_session = os.name != "nt"
    proc = subprocess.Popen(
        cmd, cwd=str(cwd) if cwd else None, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace", bufsize=1, env=env,
        start_new_session=own_session,
    )
    if own_session:
        _own_session_pids.add(proc.pid)
    task_id = current_task_id()
    if task_id is not None:
        with _procs_lock:
            _procs.setdefault(task_id, set()).add(proc)
    assert proc.stdout is not None
    state = {"timed_out": False}

    def _watchdog() -> None:
        # 只在还活着时打标并 kill：进程已自然收尾时定时器照样会触发，不能把正常退出说成超时
        if proc.poll() is None:
            state["timed_out"] = True
            _kill_tree(proc, force=True)

    timer = threading.Timer(max(1, int(timeout)), _watchdog)
    timer.daemon = True
    timer.start()
    tail = ""
    aborted = ""
    collected: list[str] = []
    collected_chars = 0
    try:
        for raw in proc.stdout:
            line = raw.rstrip()
            if line:
                log.log("INFO", line)
                tail = (tail + "\n" + line)[-4000:]
                if collect:
                    collected.append(line)
                    collected_chars += len(line) + 1
                    # 完整输出只留尾部 1MB：报告/结论都在最后，前面是工具调用噪声
                    while collected_chars > 1_000_000 and len(collected) > 1:
                        collected_chars -= len(collected.pop(0)) + 1
                if on_line:
                    try:
                        on_line(line)
                    except Exception:
                        pass
            if cancel is not None and cancel.is_set():
                _kill_tree(proc, force=True)
                aborted = "cancelled"
                break
        if not aborted:
            # 输出流结束可能是取消/看门狗带来的 EOF，也可能是自然收尾
            if cancel is not None and cancel.is_set():
                aborted = "cancelled"
            elif state["timed_out"]:
                aborted = "timeout"
            else:
                try:
                    proc.wait(timeout=120)
                except subprocess.TimeoutExpired:
                    _kill_tree(proc, force=True)
                    aborted = "timeout"
    finally:
        timer.cancel()
        try:
            proc.stdout.close()
        except Exception:
            pass
        if proc.poll() is None:
            _kill_tree(proc, force=True)
        if own_session:
            _own_session_pids.discard(proc.pid)
        if task_id is not None:
            with _procs_lock:
                _procs.get(task_id, set()).discard(proc)
    return StreamResult(returncode=proc.returncode if proc.returncode is not None else -1,
                         tail=tail, aborted=aborted,
                         full_output="\n".join(collected) if collect else "")


def reconcile_interrupted(db, task_model, repo_dir=None) -> int:
    """把 DB 仍标 active、但本进程没有执行线程的任务判为中断。

    执行线程是 daemon，进程退出不会走 finally：临时目录与 worktree 注册留在原地，
    任务行永久停在"扫描中"且因 active 而被删除入口挡住。
    """
    stale = db.query(task_model).filter(
        task_model.status.in_(sorted(ACTIVE_STATUSES))
    ).all()
    count = 0
    for task in stale:
        if tracked(task.id):
            continue
        task.status = "failed"
        task.stage = "已中断"
        task.error_message = "后端服务重启导致任务中断"
        task.finished_at = now()
        count += 1
    if count:
        db.commit()
        if repo_dir:
            prune_worktrees(repo_dir)
    return count


__all__ = [
    "ACTIVE_STATUSES", "TERMINAL_STATUSES", "JsonlLog", "StreamResult",
    "now", "bind", "current_task_id", "register", "release", "tracked", "cancelled",
    "cancel", "cancel_event", "run", "stream", "read_log", "set_progress",
    "prune_worktrees", "reconcile_interrupted",
]
