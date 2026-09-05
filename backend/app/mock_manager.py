"""Mock Server 进程托管（Mock 模型模块重构核心）。

第一性原则：Mock Server 是"跨重启、独立存活"的系统资源，其运行真相必须
可落盘、可反查、可与实况对账，而不能只存在后端进程的内存里。

因此本模块：
  - 不维护任何进程内运行状态表（内存状态只允许作为缓存）；
  - 以「pidfile + 实况探测(/health / TCP / 进程 cmdline)」为唯一真相源；
  - 提供孤儿收养 reconcile：无论上次后端怎么退出，启动后都能认领现存 mock；
  - start 就绪校验（/health），失败如实报错并保留日志；撞端口直接拒绝；
  - stop 通过 pidfile/扫描拿到真实 pid 发信号，不再依赖"内存里有没有它"。

对外只暴露薄函数：start_mock / stop_mock / status_mock / reconcile_mock_servers。
本模块不 import FastAPI 与 models，避免循环依赖；cfg 为鸭子类型（有 id/host/port/keep_running）。
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

# ---- 路径（以本文件位置推导，不依赖 CWD） ----
_APP_DIR = Path(__file__).resolve().parent          # backend/app
_BACKEND_DIR = _APP_DIR.parent                       # backend
_REPO_ROOT = _BACKEND_DIR.parent                     # 项目根

MOCK_SCRIPT = _BACKEND_DIR / "tools" / "mock_llm_server.py"

# 运行目录可用环境变量覆盖（默认 data/runtime/mock，与数据库文件同层级但独立）
_RUNTIME_DIR = Path(
    os.environ.get("MOCK_RUNTIME_DIR", str(_REPO_ROOT / "data" / "runtime" / "mock"))
)

# uvicorn 启动后 mock server /health 就绪的最大等待
_START_DEADLINE_S = 12.0
_START_POLL_S = 0.4
_STOP_GRACE_S = 5.0

# 每配置一把锁，串行化同一配置的 start/stop，避免双进程/状态错乱
_locks: dict[int, threading.Lock] = defaultdict(threading.Lock)


class MockError(Exception):
    """业务异常：message 可直接展示给用户；status 建议 HTTP 状态码。"""

    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.message = message
        self.status = status


# ---------- 运行时目录与 pidfile ----------

def runtime_dir() -> Path:
    return _RUNTIME_DIR


def _pidfile(cfg) -> Path:
    return runtime_dir() / f"mock-{cfg.id}.json"


def _logfile(cfg) -> Path:
    return runtime_dir() / f"mock-{cfg.id}.log"


def _ensure_runtime_dir() -> None:
    runtime_dir().mkdir(parents=True, exist_ok=True)


def _write_pidfile(cfg, pid: int) -> None:
    _ensure_runtime_dir()
    payload = {
        "pid": pid,
        "host": cfg.host,
        "port": int(cfg.port),
        "script": str(MOCK_SCRIPT),
        "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    tmp = _pidfile(cfg).with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, _pidfile(cfg))  # 原子替换，避免读到半截


def _remove_pidfile(cfg) -> None:
    try:
        _pidfile(cfg).unlink()
    except FileNotFoundError:
        pass


def _read_pidfile(cfg) -> int | None:
    """读 pidfile；进程已死则顺手清理并返回 None。"""
    pf = _pidfile(cfg)
    if not pf.exists():
        return None
    try:
        data = json.loads(pf.read_text(encoding="utf-8"))
        pid = int(data["pid"])
    except Exception:
        _remove_pidfile(cfg)
        return None
    if _pid_alive(pid):
        return pid
    _remove_pidfile(cfg)
    return None


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


# ---------- 实况探测 ----------

def _probe_addr(host: str) -> str:
    """0.0.0.0 之类绑定到回环可探，其余按 host 探。"""
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _tcp_open(host: str, port: int, timeout: float = 0.6) -> bool:
    addr = _probe_addr(host)
    try:
        with socket.create_connection((addr, port), timeout=timeout):
            return True
    except OSError:
        return False


def _health_ok(host: str, port: int, timeout: float = 0.8) -> bool:
    addr = _probe_addr(host)
    url = f"http://{addr}:{port}/health"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _parse_mock_argv(pid: int) -> tuple[str, int] | None:
    """读取进程 argv；若是本 mock 脚本则返回 (host, port)，否则 None。"""
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            raw = f.read()
    except Exception:
        return None
    args = raw.split(b"\x00")
    if len(args) < 2:
        return None
    argv = [a.decode("utf-8", "replace") for a in args if a]
    # 确认是本 mock 脚本
    if not any(a == str(MOCK_SCRIPT) or a.endswith("mock_llm_server.py") for a in argv):
        return None
    host = port = None
    for i, a in enumerate(argv):
        if a == "--host" and i + 1 < len(argv):
            host = argv[i + 1]
        elif a == "--port" and i + 1 < len(argv):
            try:
                port = int(argv[i + 1])
            except ValueError:
                port = None
    if host is None or port is None:
        return None
    return host, port


def _scan_mock(host: str, port: int) -> int | None:
    """扫描 /proc 找与配置 (host, port) 精确匹配的 mock 进程（用于收养孤儿/停止/状态）。"""
    try:
        entries = os.listdir("/proc")
    except Exception:
        return None
    for ent in entries:
        if not ent.isdigit():
            continue
        pid = int(ent)
        try:
            parsed = _parse_mock_argv(pid)
        except Exception:
            continue
        if parsed is None:
            continue
        phost, pport = parsed
        if int(pport) == int(port) and (phost == host or host in ("0.0.0.0", "::")):
            return pid
    return None


# ---------- 进程控制 ----------

def _terminate_pid(pid: int) -> None:
    if not _pid_alive(pid):
        return
    try:
        os.kill(pid, 2)  # SIGINT 更接近 uvicorn 优雅退出
    except ProcessLookupError:
        return
    except PermissionError:
        raise MockError(f"无权限停止进程 {pid}", 403)
    deadline = time.time() + _STOP_GRACE_S
    while time.time() < deadline:
        if not _pid_alive(pid):
            return
        time.sleep(0.2)
    # 优雅退出超时，升级 SIGKILL
    try:
        os.kill(pid, 9)
    except ProcessLookupError:
        return
    time.sleep(0.3)


def _tail(path: Path, n: int = 12) -> str:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except Exception:
        return "(无日志)"


def _log_tail(cfg) -> str:
    return _tail(_logfile(cfg))


# ---------- 对外：状态 ----------

def status_mock(cfg) -> dict:
    """真实状态：pidfile 优先，其次扫描收养；两者皆无则 stopped。"""
    pid = _read_pidfile(cfg)
    if pid is not None:
        return {"running": True, "pid": pid}
    orphan = _scan_mock(cfg.host, int(cfg.port))
    if orphan is not None:
        _write_pidfile(cfg, orphan)  # 补一份身份，便于后续 stop
        return {"running": True, "pid": orphan}
    return {"running": False}


# ---------- 对外：启动 ----------

def start_mock(cfg) -> dict:
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_mock_locked(cfg)


def _start_mock_locked(cfg) -> dict:
    host = cfg.host or "0.0.0.0"
    port = int(cfg.port)
    if not MOCK_SCRIPT.exists():
        raise MockError(f"Mock 脚本缺失: {MOCK_SCRIPT}", 500)

    # 已在运行（含可收养孤儿）→ 幂等返回
    pid = _read_pidfile(cfg)
    if pid is not None:
        return {"status": "running", "pid": pid, "host": host, "port": port}
    orphan = _scan_mock(host, port)
    if orphan is not None:
        _write_pidfile(cfg, orphan)
        return {"status": "started", "pid": orphan, "host": host, "port": port}

    # 端口被"非本项目"进程占用 → 直接拒绝，不做无谓 spawn
    if _tcp_open(host, port):
        raise MockError(f"端口 {host}:{port} 已被其他进程占用，无法启动", 409)

    _ensure_runtime_dir()
    log_fh = open(_logfile(cfg), "ab")
    try:
        proc = subprocess.Popen(
            [sys.executable, str(MOCK_SCRIPT), "--host", host, "--port", str(port)],
            cwd=str(MOCK_SCRIPT.parent),
            stdout=log_fh,
            stderr=log_fh,
            start_new_session=True,
        )
    except Exception as e:
        log_fh.close()
        raise MockError(f"启动进程失败: {e}", 500)

    # 就绪校验：进程存活 + /health 可达，二者都满足才认为启动成功
    deadline = time.time() + _START_DEADLINE_S
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        if _health_ok(host, port):
            _write_pidfile(cfg, proc.pid)
            return {"status": "started", "pid": proc.pid, "host": host, "port": port}
        time.sleep(_START_POLL_S)

    # 未就绪/已退出：如实报错（把日志尾部带出来），并清理
    if proc.poll() is None:
        try:
            os.kill(proc.pid, 9)
        except Exception:
            pass
    tail = _log_tail(cfg)
    log_fh.close()
    raise MockError(f"启动失败：Mock Server 未在 {_START_DEADLINE_S:.0f}s 内就绪。日志尾部:\n{tail}", 500)


# ---------- 对外：停止 ----------

def stop_mock(cfg) -> dict:
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_mock_locked(cfg)


def _stop_mock_locked(cfg) -> dict:
    port = int(cfg.port)
    pid = _read_pidfile(cfg)
    if pid is None:
        pid = _scan_mock(cfg.host or "0.0.0.0", port)  # 收养后再停
    if pid is None:
        return {"status": "not_running"}
    _terminate_pid(pid)
    _remove_pidfile(cfg)
    return {"status": "stopped", "pid": pid}


# ---------- 对外：启动收养 / 对账 ----------

def reconcile_mock_servers(db=None) -> dict:
    """启动时调用：对账 mock_models 与真实进程。

    - pidfile 指向的进程已死 → 清理 pidfile；
    - 端口上有本模块孤儿 → 补写 pidfile 收养；
    - keep_running=1 且未运行 → 尝试拉起（默认所有配置 keep_running=0，仅收养）。
    """
    if db is None:
        from .database import SessionLocal  # 延迟导入避免循环
        own_session = True
        db = SessionLocal()
    else:
        own_session = False

    from . import models as m  # 延迟导入避免循环
    summary = {"total": 0, "running": 0, "adopted": 0, "started": 0, "errors": []}
    try:
        for cfg in db.query(m.MockModel).all():
            summary["total"] += 1
            pid = _read_pidfile(cfg)
            if pid is not None:
                summary["running"] += 1
                continue
            orphan = _scan_mock(cfg.host or "0.0.0.0", int(cfg.port))
            if orphan is not None:
                _write_pidfile(cfg, orphan)
                summary["running"] += 1
                summary["adopted"] += 1
                continue
            # keep_running=1 的自愈：未运行则拉起
            if bool(getattr(cfg, "keep_running", 0)):
                try:
                    start_mock(cfg)
                    summary["running"] += 1
                    summary["started"] += 1
                except MockError as e:
                    summary["errors"].append(f"mock-{cfg.id}: {e.message}")
    finally:
        if own_session:
            db.close()
    return summary
