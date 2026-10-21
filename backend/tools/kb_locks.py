"""代码知识库流水线的文件锁：跨进程互斥 + 僵尸锁自动回收。

不依赖 flock（Windows 无 flock），用 O_CREAT|O_EXCL 原子创建锁文件，内容记录
PID 与心跳时间；持锁方在长循环中调 heartbeat()。抢占条件：心跳超时或 PID 已死，
避免 kill -9 后锁永久残留。
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path


class LockBusy(RuntimeError):
    """锁被另一存活进程持有。"""


STALE_AFTER_SEC = 2 * 3600  # 心跳超过 2 小时视为僵尸锁（全量 analyze 上限 4h，超时前必有心跳）


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)  # Windows/Linux 均可用：仅探测存在性，不发真信号
        return True
    except OSError:
        return False
    except Exception:
        return False


def _read_owner(path: Path) -> dict[str, object] | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _try_create(path: Path, owner: str) -> bool:
    try:
        fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        return False
    try:
        os.write(fd, json.dumps({"pid": os.getpid(), "owner": owner, "heartbeat": _now_iso()}).encode())
    finally:
        os.close(fd)
    return True


def acquire(lock_dir: Path, name: str, owner: str, wait_sec: float = 5.0) -> Path:
    """获取名为 name 的锁，返回锁文件路径。被占用时短暂等待，超时抛 LockBusy。"""
    lock_dir.mkdir(parents=True, exist_ok=True)
    path = lock_dir / f"{name}.lock"
    deadline = time.monotonic() + wait_sec
    while True:
        if _try_create(path, owner):
            return path
        info = _read_owner(path)
        now = time.time()
        stale = False
        if not info:
            stale = True  # 内容损坏，无法判断归属
        else:
            hb = str(info.get("heartbeat", ""))
            try:
                hb_ts = datetime.fromisoformat(hb).timestamp()
            except Exception:
                hb_ts = 0
            try:
                pid = int(str(info.get("pid", "")))
            except ValueError:
                pid = -1
            if now - hb_ts > STALE_AFTER_SEC or not _pid_alive(pid):
                stale = True
        if stale:
            try:
                path.unlink(missing_ok=True)
            except Exception:
                pass
            continue
        if time.monotonic() >= deadline:
            raise LockBusy(f"仓库 {name} 已有流水线在运行 (owner={info.get('owner') if info else '?'})")
        time.sleep(0.5)


def heartbeat(path: Path) -> None:
    """刷新锁心跳，供长循环（子进程输出读取）周期性调用。"""
    info = _read_owner(path) or {}
    info.update({"pid": os.getpid(), "heartbeat": _now_iso()})
    try:
        path.write_text(json.dumps(info), encoding="utf-8")
    except Exception:
        pass  # 心跳失败不致命：僵尸回收兜底


def release(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass
