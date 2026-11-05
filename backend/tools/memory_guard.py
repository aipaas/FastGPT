"""同机重活（review agent / 图谱索引）的内存护栏。

155 现网机 16GB 内存，review 的 csc 子进程和 gitnexus analyze 同时跑时被打爆过：
端口还通、用户态什么都不回，最后整机重启。这里集中四件事：

1. **给 node 子进程钉堆上限**（NODE_OPTIONS）：超限时是子进程自己 abort，
   配合 review 的单元失败隔离，代价只有一个单元，而不是整机。
2. **analyze 必须同时关掉 gitnexus 的堆自适应**（GITNEXUS_MEMORY=off）：它的
   ensureHeap() 看到 NODE_OPTIONS 钉的值低于本机自适应值（16GB 机器上是 8192MB）
   时会忽略这个值并重新 spawn 一个 8GB 子进程——不关自适应，注入的堆上限等于没写。
3. **跨仓库 analyze 串行**：同一仓库靠文件锁互斥，但不同仓库的定时任务互不相识，
   6 个仓同一时刻各起一个 analyze 是真实存在的最坏情况。
4. **起跑前看可用内存**（MemAvailable）：低于水位先等，等不到就跳过本轮，
   把"整机卡死"换成"这一轮索引/这一个单元失败"。

拿不到 /proc/meminfo 的平台（Windows 本机开发）一律放行，不拦本地调试。
"""

from __future__ import annotations

import contextlib
import os
import re
import threading
import time
from typing import Any

# 等待期间的重查间隔；短到不会拖过水文位恢复，长到不会把日志刷满
_POLL_SECONDS = 5.0

_HEAP_FLAG_RE = re.compile(r"--max-old-space-size(?:=|\s+)\d+")
_MEMAVAIL_RE = re.compile(r"^MemAvailable:\s+(\d+)\s*kB", re.MULTILINE)


def node_heap_env(heap_mb: int, base: dict[str, str] | None = None) -> dict[str, str]:
    """把 `--max-old-space-size=<heap_mb>` 并进 NODE_OPTIONS，其余标志原样保留。

    heap_mb<=0 表示不干预，返回空 dict（调用方直接并入 env 即可）。
    已有堆上限时替换而不是追加：NODE_OPTIONS 里重复的 V8 标志行为依赖 Node 版本，
    不该靠"后者覆盖前者"这种隐式规则。
    """
    if not heap_mb or int(heap_mb) <= 0:
        return {}
    current = (base or {}).get("NODE_OPTIONS", os.environ.get("NODE_OPTIONS", "")) or ""
    rest = _HEAP_FLAG_RE.sub(" ", current).strip()
    pinned = f"--max-old-space-size={int(heap_mb)}"
    return {"NODE_OPTIONS": f"{rest} {pinned}".strip()}


def _parse_meminfo(text: str) -> int | None:
    """从 /proc/meminfo 文本里取 MemAvailable（MB）。缺失返回 None。"""
    found = _MEMAVAIL_RE.search(text)
    if not found:
        return None
    return int(found.group(1)) // 1024


def available_mb() -> int | None:
    """本机可用内存（MB）；非 Linux / 无 /proc 时返回 None（调用方按"不拦"处理）。"""
    try:
        with open("/proc/meminfo", "r", encoding="utf-8", errors="replace") as fh:
            return _parse_meminfo(fh.read())
    except OSError:
        return None


def log_line(log: Any, level: str, message: str) -> None:
    """往调用方的 JSONL 日志里写一行；日志对象缺失或接口不同都不该打断主流程。"""
    try:
        log.log(level, message)
    except Exception:  # noqa: BLE001 - 护栏自身的日志失败不能影响重活
        pass


def wait_for_headroom(*, need_mb: int, timeout_s: float, log: Any = None,
                      cancel: threading.Event | None = None) -> bool:
    """等到可用内存 >= need_mb，最多等 timeout_s 秒。

    - need_mb<=0：不检查，直接放行；
    - 读不到内存信息（Windows）：直接放行；
    - 等待期间响应 cancel；
    - 超时返回 False，由调用方决定记失败还是硬上。
    """
    if not need_mb or int(need_mb) <= 0:
        return True
    deadline = time.monotonic() + max(0.0, float(timeout_s or 0))
    while True:
        avail = available_mb()
        if avail is None or avail >= int(need_mb):
            return True
        if cancel is not None and cancel.is_set():
            return False
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            log_line(log, "WARN",
                     f"可用内存 {avail}MB 仍低于 {need_mb}MB，等待 {timeout_s}s 后放弃")
            return False
        log_line(log, "WARN", f"可用内存 {avail}MB < {need_mb}MB，等待其他重活让出内存")
        time.sleep(min(_POLL_SECONDS, remaining))


# ---------------------------------------------------------------- 跨仓库 analyze 闸门

_gate_lock = threading.Lock()
_gate_sem: threading.BoundedSemaphore | None = None
_gate_size = -1


def _semaphore(size: int) -> threading.BoundedSemaphore:
    global _gate_sem, _gate_size
    size = max(1, int(size or 1))
    with _gate_lock:
        if _gate_sem is None or _gate_size != size:
            _gate_sem = threading.BoundedSemaphore(size)
            _gate_size = size
        return _gate_sem


@contextlib.contextmanager
def analyze_slot(size: int):
    """analyze 的跨仓库并发闸门；size 变化时换一个新信号量（老的在跑完前照旧持有）。

    同一仓库已有文件锁互斥，这里挡的是"不同仓库的定时任务同时起 analyze"：
    它们由 APScheduler 各自调度，彼此不知道对方存在。
    """
    sem = _semaphore(size)
    sem.acquire()
    try:
        yield
    finally:
        sem.release()


def _reset_for_tests() -> None:
    """测试用：清掉进程级信号量，避免用例间互相影响。"""
    global _gate_sem, _gate_size
    with _gate_lock:
        _gate_sem = None
        _gate_size = -1


__all__ = [
    "analyze_slot",
    "available_mb",
    "log_line",
    "node_heap_env",
    "wait_for_headroom",
]
