"""流式执行会话注册表：run_id → 会话（进程/channel + 输出缓冲）。

全局注册表不区分执行器（run_id 由 uuid 保证唯一）；会话完成后保留 TTL 供
客户端回看流，到期随新会话启动时懒清理。语义与 webtop 的 ExecSession 一致：
drain/finish/kill、done/timed_out/stopped 标记、stop 优先于自然结束（结果 -1）。
"""
import threading
import time
from typing import Optional


class ExecSession:
    """一次流式执行：后台线程泵输出到缓冲，多个请求可共享消费/中止。"""

    def __init__(self, run_id: str, container: str, timeout_sec: int):
        self.run_id = run_id
        self.container = container
        self.timeout_sec = timeout_sec
        self.started_at = time.monotonic()
        self.deadline = self.started_at + timeout_sec
        self._lock = threading.Lock()
        self._chunks: list[bytes] = []
        self.exit_code: Optional[int] = None
        self.done = False
        self.timed_out = False
        self.stopped = False
        self.disconnected = False   # ssh 断线标记（仅 SshExecutor 置位）

    def append(self, data: bytes) -> None:
        with self._lock:
            self._chunks.append(data)

    def drain(self, offset: int) -> list[bytes]:
        with self._lock:
            return list(self._chunks[offset:])

    def finish(self, code: int) -> None:
        """只允许第一次 finish 生效；stopped 标记优先（stop 与自然结束竞争时结果为 -1）。"""
        with self._lock:
            if not self.done:
                self.exit_code = -1 if self.stopped else code
                self.done = True


# 模块级全局注册表
_EXEC_SESSIONS: dict[str, ExecSession] = {}
_EXEC_SESSIONS_LOCK = threading.Lock()


def register(session: ExecSession, ttl: int) -> None:
    with _EXEC_SESSIONS_LOCK:
        _EXEC_SESSIONS[session.run_id] = session
        _prune_sessions(ttl)


def get_session(run_id: str) -> Optional[ExecSession]:
    with _EXEC_SESSIONS_LOCK:
        return _EXEC_SESSIONS.get(run_id)


def _prune_sessions(ttl: int) -> None:
    """清理已结束且超过 TTL 的会话（随新会话启动时懒清理）。"""
    now = time.monotonic()
    expired = [rid for rid, s in _EXEC_SESSIONS.items()
               if s.done and now - s.started_at > ttl]
    for rid in expired:
        del _EXEC_SESSIONS[rid]
