"""代码知识库 MCP 接入网关托管（每仓常驻 `gitnexus mcp --http`）。

第一性原则照搬 mock_manager：运行真相落在磁盘 pidfile + 实况 TCP 探测上，不依赖
后端进程内存，故后端重启后仍能认领/重建网关。差异点：

- gitnexus mcp --http 无 `/health` 控制面，就绪判据退化为"进程存活 + 绑定端口 TCP 可达"；
- 端口由平台按 `kb_mcp_port_start + id` 自动分配（用户不选端口），撞占用则顺延；
- Bearer token 首启生成、持久化在 KBRepoConfig.mcp_token，供回吐给远程客户端；
- 不做脆弱的 cmdline 孤儿扫描：pidfile 命中即收养；pidfile 不在但端口被外部进程占用则换端口重启。

服务目录按“快照优先”解析（见 kb_serve）：有可用快照时网关 cwd 落在 serve 槽、GITNEXUS_HOME
落在 serve HOME，于是 analyze 重写构建槽时网关完全不受影响、索引期间也不需要停；无快照时（首轮
索引前或快照从未成功）回落构建槽 + 构建 HOME，此时索引窗口仍沿用“analyze 前暂停网关”的老保护。
pidfile 同时记目录与 HOME，两者任一变了就不可收养、由 start_mcp 按端口回收旧进程再按新配对重拉，
所以“首次快照发布”与“快照被删后回落”都会自动把网关搬到正确的一侧。

本模块不 import kb_pipeline（kb_pipeline 反向依赖本模块做快照后的网关重拉），import
方向必须单向；checkout 目录解析规则与 kb_pipeline._checkout_dir 保持一致。
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import shutil
import socket
import subprocess
import time
from pathlib import Path

from .config import settings
from . import kb_serve
from .gitnexus_home import gitnexus_home_dir, gitnexus_home_env
from .mock_manager import _tcp_open, _pid_alive

logger = logging.getLogger(__name__)

# 就绪等待：node 起 MCP HTTP 服务通常 <1s，给 30s 兜冷启动/大索引加载
_READY_DEADLINE_S = 30.0
_READY_POLL_S = 0.3
# 优雅停止等待（POSIX 进程组 SIGTERM → SIGKILL 之间的宽限）
_STOP_GRACE_S = 5.0


class KbMcpError(Exception):
    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- 路径 / pidfile

def _data_dir() -> Path:
    return Path(settings.kb_data_dir).expanduser().resolve()


def _runtime_dir() -> Path:
    return _data_dir() / "mcp-runtime"


def _checkout_dir(cfg) -> Path:
    """构建槽目录（与 kb_pipeline._checkout_dir 同规则：显式目录优先，否则 checkouts/<name>）。"""
    if (cfg.checkout_dir or "").strip():
        return Path(cfg.checkout_dir).expanduser().resolve()
    return _data_dir() / "checkouts" / cfg.name


def _serving_dir(cfg) -> Path:
    """网关该在哪个目录服务：快照优先，无快照回落构建槽（规则全在 kb_serve）。"""
    if settings.kb_serve_enabled:
        slot = kb_serve.slot_dir(cfg)
        if kb_serve.slot_ready(slot):
            return slot
    return _checkout_dir(cfg)


def _serving_env(cfg) -> dict[str, str]:
    """与 _serving_dir 成对的 GITNEXUS_HOME。

    构建侧分支必须调用本模块属性 `gitnexus_home_env()`（而非 kb_serve 里那份），否则测试
    monkeypatch mgr.gitnexus_home_env 打不中，网关 env 的真实来源就没人验了。
    """
    if settings.kb_serve_enabled and kb_serve.slot_ready(kb_serve.slot_dir(cfg)):
        return kb_serve.serve_home_env()
    return gitnexus_home_env()


def _serving_home(cfg) -> str:
    """与 _serving_dir 成对的 GITNEXUS_HOME（pidfile 落位与校验同一口径）。

    构建侧走本模块的 `gitnexus_home_dir()`（不是 _serving_env 里那份 env），保持既有
    可编程点；两者在生产里同源，只是测试可以各自替换。
    """
    if settings.kb_serve_enabled and kb_serve.slot_ready(kb_serve.slot_dir(cfg)):
        return str(kb_serve.serve_home_dir())
    return str(gitnexus_home_dir())


def _pidfile(cfg) -> Path:
    return _runtime_dir() / f"kb-mcp-{cfg.id}.json"


def _logfile(cfg) -> Path:
    return _runtime_dir() / f"kb-mcp-{cfg.id}.log"


def _write_pidfile(cfg, pid: int, port: int) -> None:
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    payload = {
        "pid": pid, "repo": cfg.name, "port": int(port),
        "checkout": str(_serving_dir(cfg)),
        "gitnexusHome": _serving_home(cfg),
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


def _read_pidfile(cfg) -> tuple[int | None, int | None]:
    """返回 (pid, port)。进程已死或 pidfile 脏（id 复用）→ 清理并返回 (None, None)。"""
    pf = _pidfile(cfg)
    if not pf.exists():
        return None, None
    try:
        data = json.loads(pf.read_text(encoding="utf-8"))
        pid = int(data["pid"])
        port = int(data.get("port") or 0) or None
    except Exception:
        _remove_pidfile(cfg)
        return None, None
    # id 复用防护：pidfile 记的检出目录与当前服务目录不一致 → 脏文件
    recorded = str(data.get("checkout") or "")
    if recorded and recorded != str(_serving_dir(cfg)):
        _remove_pidfile(cfg)
        return None, None
    # GITNEXUS_HOME 隔离升级前的旧网关（无/异 home 字段）服务的是另一本注册表 → 不可收养；
    # 同理，快照发布后服务目录与 HOME 都换了，旧的构建槽网关必须被回收重拉 —— 清 pidfile 后由
    # start_mcp 按端口回收旧进程、按新 env 重拉
    recorded_home = str(data.get("gitnexusHome") or "")
    if recorded_home != _serving_home(cfg):
        _remove_pidfile(cfg)
        return None, None
    if _pid_alive(pid):
        return pid, port
    _remove_pidfile(cfg)
    return None, None


# ---------------------------------------------------------------- gitnexus 命令

def _gitnexus_base(checkout: Path) -> list[str]:
    """全局 gitnexus CLI 优先，回落仓内 .gitnexus/run.cjs（与 kb_pipeline 同款解析）。"""
    exe = shutil.which(settings.kb_gitnexus_cmd)
    if exe:
        return [exe]
    node = shutil.which("node")
    runner = checkout / ".gitnexus" / "run.cjs"
    if node and runner.exists():
        return [node, str(runner)]
    raise KbMcpError(
        "GitNexus CLI 不可用：安装全局 gitnexus（npm i -g gitnexus）或确保检出内含 .gitnexus/run.cjs",
        500,
    )


def _alloc_port(cfg) -> int:
    """确定式优先（已分配且可用），否则 kb_mcp_port_start + id 起逐个探空闲。"""
    base = int(settings.kb_mcp_port_start)
    host = settings.kb_mcp_host
    # 已分配过端口：仍归本仓（pidfile 命中）或端口空闲 → 复用，保证重连稳定
    allocated = int(cfg.mcp_port or 0)
    if allocated:
        pid, _ = _read_pidfile(cfg)
        if pid is not None or not _tcp_open(host, allocated):
            return allocated
    candidate = base + int(cfg.id)
    for _ in range(200):  # 端口段内顺延，避开被外部进程占用的端口
        if not _tcp_open(host, candidate):
            return candidate
        candidate += 1
    raise KbMcpError("MCP 端口段已耗尽，请调整 KB_MCP_PORT_START", 503)


def _read_pidfile_raw(cfg) -> tuple[int | None, int | None]:
    """不校验服务配对地读 pidfile：不管配对对不对，都得先把那个进程杀掉。

    换槽（构建槽↔快照槽）后旧进程记录的 checkout / GITNEXUS_HOME 已与新配对不一致，
    走 _read_pidfile 会先当脏文件把 pidfile 删掉，于是那个仍占着端口的进程就永远杀不掉了。
    """
    pf = _pidfile(cfg)
    if not pf.exists():
        return None, None
    try:
        data = json.loads(pf.read_text(encoding="utf-8"))
        return int(data["pid"]), int(data.get("port") or 0) or None
    except Exception:
        return None, None


# ---------------------------------------------------------------- 进程树终止

def _terminate_tree(pid: int) -> None:
    """杀死 pid 及其全部子进程。

    `gitnexus` 在 Windows 上是 .CMD 启动器，会 fork 出真正服务的 node.exe；
    单杀启动器（os.kill 只作用一个 pid）会留下孤儿 node 继续占端口，导致反复
    启停泄漏进程与端口、下次 start 端口漂移。故必须按进程树终止。
    """
    if not _pid_alive(pid):
        # 启动器可能已退出但 node 子进程仍活（历史孤儿）；交由端口兜底回收处理。
        return
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                           capture_output=True, timeout=15)
        except Exception as exc:
            logger.warning("[kb-mcp] taskkill pid=%s 失败: %s", pid, exc)
        return
    # POSIX：start_new_session=True 使子进程自成进程组，可整组终止
    import signal
    try:
        os.killpg(os.getpgid(pid), signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        return
    deadline = time.time() + _STOP_GRACE_S
    while time.time() < deadline:
        if not _pid_alive(pid):
            return
        time.sleep(0.2)
    try:
        os.killpg(os.getpgid(pid), signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def _listening_pid_on_port(port: int) -> int | None:
    """返回在该 TCP 端口 LISTENING 的进程 pid（用于回收启动器已死/崩溃残留的 node 孤儿）。"""
    if os.name != "nt":
        return None  # POSIX 下进程组终止已覆盖孤儿场景，无需 netstat 解析
    try:
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"],
                             capture_output=True, text=True, timeout=15).stdout
    except Exception:
        return None
    suffix = f":{port}"
    for line in out.splitlines():
        parts = line.split()
        # 形如： TCP  0.0.0.0:4802  0.0.0.0:0  LISTENING  45724
        if (len(parts) >= 5 and parts[0].upper() == "TCP"
                and parts[1].endswith(suffix) and parts[3].upper() == "LISTENING"):
            try:
                return int(parts[4])
            except ValueError:
                pass
    return None


def _reclaim_port(port: int) -> None:
    """端口仍被占（孤儿/崩溃残留）→ 找出占用进程按树杀死，避免下次 start 端口漂移。"""
    if not port or not _tcp_open(settings.kb_mcp_host, port):
        return
    owner = _listening_pid_on_port(port)
    if owner:
        logger.info("[kb-mcp] 回收端口 %s 上的残留进程 pid=%s", port, owner)
        _terminate_tree(owner)


# ---------------------------------------------------------------- 对外：状态

def status_mcp(cfg) -> str:
    """实况：running（pid 活 + 端口通）/ stopped。顺带清脏 pidfile。"""
    pid, port = _read_pidfile(cfg)
    if pid is None:
        return "stopped"
    probe_port = int(port or cfg.mcp_port or 0)
    if probe_port and _tcp_open(settings.kb_mcp_host, probe_port):
        return "running"
    return "stopped"


# ---------------------------------------------------------------- 对外：启动 / 停止

def start_mcp(db, cfg) -> dict[str, object]:
    """拉起（或收养）该仓的 MCP HTTP 网关。幂等：已在跑则直接返回。

    要求服务目录（快照优先）内含 .gitnexus/meta.json，否则无从服务。
    """
    checkout = _serving_dir(cfg)
    if not (checkout / ".gitnexus" / "meta.json").exists():
        raise KbMcpError("该仓库尚未建立索引，无法接入 MCP（请先创建/运行同步任务）", 409)

    # 已运行（pidfile 命中 + 端口通）→ 幂等
    if status_mcp(cfg) == "running":
        _persist(db, cfg, enabled=1, status="running")
        return connection_info(cfg)

    env = _serving_env(cfg)
    port = _alloc_port(cfg)
    # 旧版（非隔离 GITNEXUS_HOME）网关仍占着端口 → 先回收再按新 env 拉起
    if _tcp_open(settings.kb_mcp_host, port):
        _reclaim_port(port)
    token = (cfg.mcp_token or "").strip() or secrets.token_urlsafe(24)
    base = _gitnexus_base(checkout)
    cmd = base + ["mcp", "--http", "--host", settings.kb_mcp_host,
                  "--port", str(port), "--auth-token", token]

    _runtime_dir().mkdir(parents=True, exist_ok=True)
    cfg.mcp_token = token
    cfg.mcp_port = port
    log_fh = open(_logfile(cfg), "ab")
    try:
        proc = subprocess.Popen(
            cmd, cwd=str(checkout), stdout=log_fh, stderr=log_fh,
            start_new_session=True, env={**os.environ, **env},
        )
    except Exception as exc:
        log_fh.close()
        raise KbMcpError(f"启动 MCP 网关失败: {exc}", 500) from exc

    # 就绪：进程存活 + 绑定端口 TCP 可达（gitnexus mcp 无 /health）
    deadline = time.time() + _READY_DEADLINE_S
    ready = False
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        if _tcp_open(settings.kb_mcp_host, port):
            ready = True
            break
        time.sleep(_READY_POLL_S)

    if not ready:
        tail = _log_tail(cfg)
        if proc.poll() is None:
            _terminate_tree(proc.pid)
        log_fh.close()
        cfg.mcp_status = "error"
        db.commit()
        raise KbMcpError(
            f"MCP 网关未在 {_READY_DEADLINE_S:.0f}s 内就绪（端口 {port}）。日志尾部:\n{tail}", 500)

    _write_pidfile(cfg, proc.pid, port)
    log_fh.close()
    _persist(db, cfg, enabled=1, status="running")
    logger.info("[kb-mcp] 启动网关 repo=%s port=%s pid=%s slot=%s%s", cfg.name, port,
                proc.pid, checkout.name,
                "（快照）" if kb_serve.slot_ready(checkout) else "（构建槽）")
    return connection_info(cfg)


def stop_mcp(db, cfg) -> dict[str, object]:
    """停止该仓网关：按进程树杀启动器+node 子进程，删 pidfile，置 mcp_enabled=0。"""
    _kill_gateway(cfg)
    _persist(db, cfg, enabled=0, status="stopped")
    return {"success": True, "status": "stopped"}


def restart_mcp(db, cfg) -> dict[str, object]:
    """换槽切换：杀掉在跑的网关后按当前服务目录重拉，**不动常驻期望**。

    不复用 stop_mcp——它把 mcp_enabled 写成 0，而“快照换新了要重指”不是“用户关掉了”：
    一旦重拉失败，reconcile 就再也不会管这仓，网关从此静默下线。
    """
    _kill_gateway(cfg)
    return start_mcp(db, cfg)


def _kill_gateway(cfg) -> None:
    """终止网关进程 + 清 pidfile + 端口兜底回收；不回写 mcp_enabled，由调用方决定。"""
    pid, port = _read_pidfile_raw(cfg)
    if pid is not None:
        try:
            _terminate_tree(pid)
        except KbMcpError:
            raise
        except Exception as exc:
            logger.warning("[kb-mcp] 停止进程 %s 异常: %s", pid, exc)
    _remove_pidfile(cfg)
    # 兜底：启动器已死但 node 孤儿仍占端口（历史泄漏/崩溃）→ 按端口回收，避免下次 start 漂移
    _reclaim_port(int(port or cfg.mcp_port or 0))


# ---------------------------------------------------------------- 连接信息回吐


def serve_state(cfg) -> dict[str, object]:
    """网关现在服务的是哪一份（快照槽 / 构建槽），供 UI 与接入提示回吐。

    不进 connection_info：那个函数被多处拿 fake cfg 直接调，保持窄接口；这里单独算。
    """
    slot = _serving_dir(cfg)
    serving_snapshot = kb_serve.slot_ready(slot) and slot != _checkout_dir(cfg)
    return {
        "serve_enabled": bool(settings.kb_serve_enabled),
        "serves_snapshot": serving_snapshot,
        "serving_dir": str(slot),
        "build_dir": str(_checkout_dir(cfg)),
    }


def detect_local_ip() -> str:
    """运行时探测本机对外网卡 IP（云主机场景）。

    靠一个不会实际发包的 UDP “连”外部地址后取 getsockname，得到路由选定的本地地址；
    异常回落 gethostbyname，再失败返回空串（由调用方决定兜底）。
    """
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.settimeout(0.5)
        s.connect(("10.255.255.255", 1))  # 不发包，仅让内核选出出口网卡
        ip = s.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        try:
            s.close()
        except Exception:
            pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    return ""


def connection_info(cfg, public_base: str = "", req_host: str = "",
                    group_name: str = "", group_members: int = 0) -> dict[str, object]:
    """给"MCP接入"对话框：远程可达 URL + Bearer + Streamable/SSE 端点 + 可直接粘贴的 JSON。

    host 优先级：kb_mcp_public_base（部署显式配置）→ 运行时探测本机网卡 IP →
    请求 Host → 127.0.0.1（末位兜底）。不再默认用 localhost。
    """
    host = (public_base or "").strip()
    host_source = "config"
    if not host:
        host = detect_local_ip()
        host_source = "auto"
    if not host:
        host = (req_host or "").strip()
        host_source = "request"
    if not host:
        host = "127.0.0.1"
        host_source = "fallback"
    port = int(cfg.mcp_port or 0)
    token = cfg.mcp_token or ""
    url = f"http://{host}:{port}"
    messages_endpoint = f"{url}/mcp"
    repo_entry: dict[str, object] = {
        "type": "streamable-http", "url": messages_endpoint,
        "headers": {"Authorization": f"Bearer {token}"},
    }
    servers: dict[str, object] = {f"gitnexus-{cfg.name}": repo_entry}
    # 跨库组≥两成员时，仅当组网关端点与仓级不同才另附一段组级条目。
    # 单一共享网关下（url+token 与仓级一致）组工具（group_query/impact）本就随仓级条目可达，
    # 再追加一段只差分隔符、内容完全相同的条目纯属冗余，反而让“复制 JSON”显得没用。
    if group_name and group_members >= 2:
        group_entry: dict[str, object] = {
            "type": "streamable-http", "url": messages_endpoint,
            "headers": {"Authorization": f"Bearer {token}"},
        }
        if group_entry != repo_entry:
            servers[f"gitnexus-{group_name}"] = group_entry
    json_config = json.dumps({"mcpServers": servers}, ensure_ascii=False, indent=2)
    return {
        "repo": cfg.name,
        "status": cfg.mcp_status or "stopped",
        "host": host,
        "host_source": host_source,
        "port": port,
        "transport": "streamable-http",
        "url": url,
        "messages_endpoint": messages_endpoint,
        "sse_endpoint": f"{url}/sse",
        "headers": {"Authorization": f"Bearer {token}"},
        "json_config": json_config,
    }


def _persist(db, cfg, enabled: int | None = None, status: str | None = None) -> None:
    if enabled is not None:
        cfg.mcp_enabled = 1 if enabled else 0
    if status is not None:
        cfg.mcp_status = status
    db.commit()


def _log_tail(cfg, n: int = 15) -> str:
    try:
        lines = _logfile(cfg).read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except Exception:
        return "(无日志)"


# ---------------------------------------------------------------- 开机收养

def reconcile_kb_mcp_servers(db) -> dict[str, int]:
    """启动自愈：对 mcp_enabled=1 且已建索引的仓确保网关在跑，回写实况。

    已在跑（含可收养 pidfile）→ 幂等；pidfile 丢失但期望常驻 → 重新拉起。
    """
    from . import models as m

    summary = {"adopted": 0, "started": 0, "stopped": 0, "skipped": 0}
    if not settings.kb_mcp_enabled:
        return summary
    for cfg in db.query(m.KBRepoConfig).filter(m.KBRepoConfig.mcp_enabled == 1).all():
        checkout = _serving_dir(cfg)
        if not (checkout / ".gitnexus" / "meta.json").exists():
            cfg.mcp_status = "stopped"
            summary["skipped"] += 1
            continue
        # pidfile 命中即收养，否则拉起
        try:
            if status_mcp(cfg) == "running":
                cfg.mcp_status = "running"
                summary["adopted"] += 1
            else:
                start_mcp(db, cfg)
                summary["started"] += 1
        except Exception as exc:
            logger.warning("[kb-mcp] reconcile repo=%s 失败: %s", cfg.name, exc)
            cfg.mcp_status = "error"
            summary["stopped"] += 1
    db.commit()
    return summary
