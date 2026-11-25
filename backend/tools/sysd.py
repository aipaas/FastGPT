"""systemd --user cgroup 隔离：把重活 / 常驻进程从 API 的 unit 里挪出去。

背景（2026-11-24 155 现网实测）：
    ai-builder-env.service 用 KillMode=process 托管 uvicorn，mock 工具服务 / MCP 网关都是
    它的子进程，全在**同一个 cgroup** 里。KB 全量索引（gitnexus analyze --workers 8）把 node
    内存顶到 unit 的 MemoryMax 附近后，systemd-oomd 按 user slice 的内存压力（实测 79% > 50%
    持续 20s）把**整个 unit** 杀掉——一次带走 31~38 个进程，平台 502、所有 mock 一起消失，
    然后 Restart=on-failure 3 秒后拉起，看起来就是"平台自己闪退重启"。

这里提供两件事：
    1. `scope_command()`：把一次性重活（analyze）放进独立 transient scope，带自己的
       MemoryMax / MemorySwapMax / PartOf=本服务。超限时内核只在 scope 内 OOM，
       API unit 不受牵连；API 被停/重启时 scope 跟着停，不会留下没人管的孤儿 analyze。
    2. `service_command()`：把常驻 mock 放进独立 transient service（Type=simple），
       平台重启不会再连带它们，oomd 也只按各自 cgroup 记账。

不可用环境（Windows 本地开发、非 user-manager、dbus 不通、显式 AI_BUILDER_NO_SYSD=1）
下所有构造函数返回 None，调用方回落原来的 subprocess.Popen 路径，行为与改动前一致。
"""

from __future__ import annotations

import os
import shutil
import subprocess
import threading
import uuid

_PROBE_LOCK = threading.Lock()
_PROBE_RESULT: bool | None = None

# 允许显式关闭：排障时想确认"是不是隔离导致的"可以直接关掉，不必改代码
_DISABLE_ENV = "AI_BUILDER_NO_SYSD"


def available() -> bool:
    """systemd --user transient unit 是否可用（进程内只探测一次）。"""
    global _PROBE_RESULT
    with _PROBE_LOCK:
        if _PROBE_RESULT is not None:
            return _PROBE_RESULT
        if os.environ.get(_DISABLE_ENV, "").strip() in ("1", "true", "yes"):
            _PROBE_RESULT = False
            return False
        if os.name != "posix" or not shutil.which("systemd-run"):
            _PROBE_RESULT = False
            return False
        # 非 systemd 会话（本地直接 python 起服务）没有 XDG_RUNTIME_DIR，systemd-run --user 必然失败
        if not os.environ.get("XDG_RUNTIME_DIR"):
            _PROBE_RESULT = False
            return False
        try:
            probe = subprocess.run(
                ["systemd-run", "--user", "--scope", "--quiet", "--", "/bin/true"],
                capture_output=True, timeout=10,
            )
        except Exception:  # noqa: BLE001 - 探测失败一律视为不可用
            _PROBE_RESULT = False
        else:
            _PROBE_RESULT = probe.returncode == 0
        return _PROBE_RESULT


def new_unit_name(prefix: str) -> str:
    """生成不撞车的 transient unit 名（systemd 会补 .scope/.service 后缀）。"""
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def _mem_props(memory_max_mb: int = 0, swap_max_mb: int | None = None) -> list[str]:
    args: list[str] = []
    if memory_max_mb and int(memory_max_mb) > 0:
        args.append(f"--property=MemoryMax={int(memory_max_mb)}M")
    if swap_max_mb is not None:
        args.append(f"--property=MemorySwapMax={int(swap_max_mb)}M")
    return args


def scope_command(unit: str, cmd: list[str], *, memory_max_mb: int = 0,
                  swap_max_mb: int | None = None,
                  part_of: str | None = None) -> list[str] | None:
    """把 cmd 包成 `systemd-run --user --scope` 的 argv；不可用时返回 None。

    - MemoryMax/MemorySwapMax 直接进 scope 的 cgroup；超限时只有 scope 里的进程被杀；
    - PartOf=<调用方 unit>：本服务停/重启时 scope 一起停（避免父进程没了、analyze 还在写库）；
    - --collect：scope 结束后自动卸载 unit，不会在 systemctl 里越堆越多。
    """
    if not available():
        return None
    argv = ["systemd-run", "--user", "--scope", "--quiet", "--collect",
            f"--unit={unit}"]
    argv += _mem_props(memory_max_mb, swap_max_mb)
    if part_of:
        argv.append(f"--property=PartOf={part_of}")
    argv += ["--", *cmd]
    return argv


def service_command(unit: str, cmd: list[str], *, cwd: str | None = None,
                    log_path: str | None = None, memory_max_mb: int = 0,
                    swap_max_mb: int | None = None) -> list[str] | None:
    """把 cmd 包成常驻 transient service（detach 到 user manager）；不可用时返回 None。

    日志用 StandardOutput=append:<file> 直接追加到原 mock 日志文件，保持 `_log_tail`
    与排障习惯不变。返回值是 systemd-run 的 argv——它启动完就退出，真正的 pid 用
    `unit_main_pid()` 取。
    """
    if not available():
        return None
    argv = ["systemd-run", "--user", "--quiet", "--collect",
            f"--unit={unit}", "--property=Type=simple"]
    if cwd:
        argv.append(f"--property=WorkingDirectory={cwd}")
    if log_path:
        argv.append(f"--property=StandardOutput=append:{log_path}")
        argv.append(f"--property=StandardError=append:{log_path}")
    argv += _mem_props(memory_max_mb, swap_max_mb)
    argv += ["--", *cmd]
    return argv


def _unit_ref(unit: str, kind: str) -> str:
    return unit if unit.endswith(".scope") or unit.endswith(".service") else f"{unit}.{kind}"


def unit_main_pid(unit: str, kind: str = "service") -> int | None:
    try:
        out = subprocess.run(
            ["systemctl", "--user", "show", _unit_ref(unit, kind), "-p", "MainPID", "--value"],
            capture_output=True, text=True, timeout=5,
        ).stdout.strip()
        pid = int(out)
    except Exception:  # noqa: BLE001
        return None
    return pid or None


def unit_active(unit: str, kind: str = "service") -> bool:
    try:
        out = subprocess.run(
            ["systemctl", "--user", "is-active", _unit_ref(unit, kind)],
            capture_output=True, text=True, timeout=5,
        ).stdout.strip()
    except Exception:  # noqa: BLE001
        return False
    return out == "active"


def stop_unit(unit: str, kind: str = "service") -> None:
    """停掉整个 unit（scope 里的进程 / service 的整个 cgroup），失败静默。

    注意 `systemctl show/stop` 的参数是带后缀的完整 unit 名，`systemd-run --unit=X`
    建出来的是 X.scope / X.service——只写 X 会被当成 X.service 解析，找不到 scope。
    """
    try:
        subprocess.run(["systemctl", "--user", "stop", _unit_ref(unit, kind)],
                       capture_output=True, timeout=15)
    except Exception:  # noqa: BLE001
        pass


def reset_failed(unit: str, kind: str = "service") -> None:
    try:
        subprocess.run(["systemctl", "--user", "reset-failed", _unit_ref(unit, kind)],
                       capture_output=True, timeout=5)
    except Exception:  # noqa: BLE001
        pass


def own_unit_name() -> str | None:
    """从 /proc/self/cgroup 反查本进程所属的 .service unit 名（scope 的 PartOf 用）。"""
    try:
        with open("/proc/self/cgroup", "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                path = line.rstrip("\n").split(":", 2)[-1]
                for comp in reversed(path.split("/")):
                    if comp.endswith(".service"):
                        return comp
    except OSError:
        return None
    return None
