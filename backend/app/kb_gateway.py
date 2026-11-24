"""代码图谱统一网关托管（mcp/kb-gateway，全局单实例 `node src/server.js --http`）。

**为什么要有这一层**：平台里每个开了 MCP 的仓库都会拉起一个独立 gitnexus 网关，而所有
gitnexus 网关暴露的工具名与描述**完全一致**——客户端（Claude Code 等）只能靠 mcpServers
的 key 区分，图谱一多、同仓多分支并存时，模型没有任何依据判断该连哪一个。本模块托管的
网关把这些图谱聚合成**一个** MCP 入口：先 `list_graphs` 看清单（名字/分支/图谱版本/用途
说明），再带 `repo` 参数调用，路由由网关按清单完成。

托管方式与 `defect_mcp_manager` 同构（单实例、状态挂单行、node 子进程脱离进程组、
`--mcp-auth-file` 热读令牌），差异在于：

- **清单是数据，不是代码**：每次建清单都从 `kb_repo_configs` + 磁盘实况重算，写成
  `catalog.json` 交给 node 热读（mtime 变更即重载）。所以**改用途说明、启停某仓网关、
  重建索引都不用重启统一网关进程**；
- **只登记开了 MCP 的仓**：`mcp_enabled=0` 的仓刻意不进清单，尊重每仓的暴露意愿；
  已登记但网关没起的仓照实标 `stopped`，模型会看到"有这个图谱但现在查不了"，
  而不是以为它不存在；
- **不代理写入**：本网关只转发只读工具；用途说明等元数据的写入走平台接口。

清单里的 `token` 是各仓自己的 Bearer——统一网关在服务端 127.0.0.1 上转发，客户端只需要
统一网关这一份服务级令牌，永远拿不到也无需知道各仓令牌。
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

from .config import settings
from .kb_mcp_manager import (
    _serving_dir as kb_serving_dir,
    _terminate_tree,
    detect_local_ip,
    status_mcp as kb_status_mcp,
)
from .mock_manager import _pid_alive, _tcp_open

logger = logging.getLogger(__name__)

_READY_DEADLINE_S = 30.0
_READY_POLL_S = 0.3
_STATE_ID = 1

# 回吐给客户端的本地工具（镜像工具跑在各仓网关里，由 node 侧动态拉取，不在此处维护）
TOOLS: list[dict[str, object]] = [
    {"name": "list_graphs", "title": "列出全部代码图谱（名字/分支/图谱版本/用途）", "readonly": True},
    {"name": "list_repos", "title": "列出全部代码图谱（机读合并视图）", "readonly": True},
]


class KbGatewayError(Exception):
    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- 路径

def _runtime_dir() -> Path:
    """与各仓网关共用 mcp-runtime：pidfile / 日志 / 令牌 / 清单都在这里。"""
    return Path(settings.kb_data_dir).expanduser().resolve() / "mcp-runtime"


def _pidfile() -> Path:
    return _runtime_dir() / "gateway.json"


def _logfile() -> Path:
    return _runtime_dir() / "gateway.log"


def _tokenfile() -> Path:
    return _runtime_dir() / "gateway.token"


def _catalog_path() -> Path:
    return _runtime_dir() / "catalog.json"


def _server_entry() -> Path:
    entry = Path(settings.kb_gateway_dir).expanduser() / "src" / "server.js"
    if not entry.exists():
        raise KbGatewayError(f"未找到统一网关入口 {entry}：请检查 KB_GATEWAY_DIR 配置", 500)
    sdk = entry.parent.parent / "node_modules" / "@modelcontextprotocol" / "sdk"
    if not sdk.exists():
        raise KbGatewayError(
            f"统一网关依赖缺失：请在 {entry.parent.parent} 下执行 npm install", 500)
    return entry


def _log_tail(n: int = 20) -> str:
    try:
        lines = _logfile().read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except Exception:
        return "(无日志)"


# ---------------------------------------------------------------- 状态行 / pidfile

def _state(db):
    """取或建单行状态（id 固定 _STATE_ID）。新建时 enabled=0：看到入口不等于同意常驻。"""
    from . import models as m

    st = db.get(m.KbGatewayState, _STATE_ID)
    if st is None:
        st = m.KbGatewayState(
            id=_STATE_ID, enabled=0,
            port=int(settings.kb_gateway_port), status="stopped")
        db.add(st)
        db.commit()
    return st


def _write_pidfile(pid: int, port: int) -> None:
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    payload = {"pid": pid, "port": int(port), "started_at": time.strftime("%Y-%m-%d %H:%M:%S")}
    tmp = _pidfile().with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, _pidfile())


def _read_pidfile() -> tuple[int | None, int | None]:
    pf = _pidfile()
    if not pf.exists():
        return None, None
    try:
        data = json.loads(pf.read_text(encoding="utf-8"))
        pid, port = int(data["pid"]), int(data.get("port") or 0) or None
    except Exception:
        _remove_pidfile()
        return None, None
    if _pid_alive(pid):
        return pid, port
    _remove_pidfile()
    return None, None


def _remove_pidfile() -> None:
    try:
        _pidfile().unlink()
    except FileNotFoundError:
        pass


def _http_ok(port: int) -> bool:
    """`/health` 200 才算就绪：进程起着但 sdk 没装好会连上不应答，TCP 探测分不出来。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1.5) as resp:
            return resp.status == 200
    except (urllib.error.URLError, OSError):
        return False


def status() -> str:
    """实况：running（pid 活 + /health 通）/ stopped。顺带清脏 pidfile。"""
    pid, port = _read_pidfile()
    if pid is None:
        return "stopped"
    if port and _http_ok(port):
        return "running"
    return "stopped"


# ---------------------------------------------------------------- 令牌

def _ensure_token(db) -> str:
    st = _state(db)
    token = (st.token or "").strip() or secrets.token_urlsafe(24)
    if token != (st.token or "").strip():
        st.token = token
        db.commit()
    _write_token(token)
    return token


def _write_token(token: str) -> None:
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    tmp = _tokenfile().with_suffix(".tmp")
    tmp.write_text(token + "\n", encoding="utf-8")
    os.replace(tmp, _tokenfile())
    try:  # 令牌是唯一凭据，POSIX 下收紧权限（Windows 无此语义）
        os.chmod(_tokenfile(), 0o600)
    except OSError:
        pass


def reset_token(db) -> str:
    """重置服务级令牌：写库 + 写文件即刻生效，不需要重启进程。"""
    st = _state(db)
    st.token = secrets.token_urlsafe(24)
    st.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
    db.commit()
    _write_token(st.token)
    logger.info("[kb-gateway] 令牌已重置")
    return st.token


# ---------------------------------------------------------------- 清单（catalog.json）

def _checkout_dir(cfg) -> Path:
    """构建槽目录（规则与 kb_mcp_manager / kb_pipeline 一致：显式目录优先，否则 checkouts/<name>）。"""
    if (cfg.checkout_dir or "").strip():
        return Path(cfg.checkout_dir).expanduser().resolve()
    return Path(settings.kb_data_dir).expanduser().resolve() / "checkouts" / cfg.name


def _head_commit(checkout: Path) -> str:
    """构建槽当前 HEAD（短）。读不到就留空——并不影响选图，只是少一个"落后于"提示。"""
    try:
        out = subprocess.run(
            ["git", "-C", str(checkout), "rev-parse", "--short=9", "HEAD"],
            capture_output=True, text=True, timeout=5)
        return out.stdout.strip() if out.returncode == 0 else ""
    except Exception:
        return ""


def build_catalog(db) -> dict[str, object]:
    """从库 + 磁盘实况重建清单并原子落盘；返回清单本身供接口直接回吐。

    只登记 `mcp_enabled=1` 且确实有索引（服务目录内含 `.gitnexus/meta.json`）的仓：
    没索引的仓挂上来只会让模型看到一堆查不了的条目。
    """
    from . import models as m

    rows = (db.query(m.KBRepoConfig)
              .filter(m.KBRepoConfig.mcp_enabled == 1)
              .order_by(m.KBRepoConfig.name).all())
    graphs: list[dict[str, object]] = []
    for cfg in rows:
        serving = kb_serving_dir(cfg)
        if not (serving / ".gitnexus" / "meta.json").exists():
            continue
        live = kb_status_mcp(cfg)
        if (cfg.mcp_status or "") != live:
            cfg.mcp_status = live
        snapshot_ready = (cfg.snapshot_status or "") == "ready"
        # 网关实际服务的是快照里的那一版（发布成功才有 snapshot_commit），优先用它；
        # 没有快照时网关直读构建槽，那 last_indexed_commit 就是它服务的版本。
        indexed_commit = (
            cfg.snapshot_commit if snapshot_ready and cfg.snapshot_commit
            else (cfg.last_indexed_commit or ""))
        graphs.append({
            "id": cfg.id,
            "name": cfg.name,
            "server_key": f"gitnexus-{cfg.name}",
            "branch": cfg.branch or "",
            "scene": cfg.scene or "",
            "indexed_commit": indexed_commit,
            "head_commit": _head_commit(_checkout_dir(cfg)),
            "indexed_at": (cfg.snapshot_at if snapshot_ready and cfg.snapshot_at
                           else (cfg.last_run_time or "")),
            "status": live,
            "url": f"http://127.0.0.1:{int(cfg.mcp_port or 0)}/mcp" if cfg.mcp_port else "",
            "token": cfg.mcp_token or "",
            "group": cfg.group_name or "",
            "snapshot": snapshot_ready,
        })
    db.commit()

    catalog = {
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "group_name": settings.kb_group_name,
        "graphs": graphs,
    }
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    tmp = _catalog_path().with_suffix(".tmp")
    tmp.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, _catalog_path())  # 原子替换：node 侧按 mtime 热读，不能看见半截
    return catalog


def refresh_catalog(db) -> dict[str, object]:
    """公共刷新入口：建仓/改仓/启停网关/索引发布后调用，统一网关无需重启即生效。"""
    return build_catalog(db)


# ---------------------------------------------------------------- 启动 / 停止

def _listening_pid_on_port(port: int) -> int | None:
    """Windows: netstat 找监听该端口的 pid；POSIX: lsof。找不到返回 None。"""
    try:
        if os.name == "nt":
            out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True,
                                 text=True, timeout=10).stdout
            for line in out.splitlines():
                parts = line.split()
                if (len(parts) >= 5 and parts[1].endswith(f":{port}")
                        and parts[3].upper() == "LISTENING"):
                    return int(parts[4])
        else:
            out = subprocess.run(["lsof", "-ti", f"tcp:{port}", "-sTCP:LISTEN"],
                                 capture_output=True, text=True, timeout=10).stdout
            first = out.strip().splitlines()
            if first:
                return int(first[0])
    except Exception:
        return None
    return None


def _alloc_port(st) -> int:
    """优先沿用已分配端口（重连稳定）；被非本服务的进程占着就顺延。"""
    port = int(st.port or settings.kb_gateway_port)
    if not _tcp_open("127.0.0.1", port):
        return port
    candidate = int(settings.kb_gateway_port)
    for _ in range(50):
        if not _tcp_open("127.0.0.1", candidate):
            return candidate
        candidate += 1
    raise KbGatewayError("统一网关端口段已耗尽，请调整 KB_GATEWAY_PORT", 503)


def _spawn(cmd: list[str], entry: Path, log_fh):
    """脱离后端进程组（POSIX start_new_session；Windows DETACHED_PROCESS）。

    工作目录固定在网关目录：node 从这里解析 node_modules。
    """
    detach: dict[str, object] = (
        {"creationflags": subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP}
        if os.name == "nt" else {"start_new_session": True})
    return subprocess.Popen(
        cmd, cwd=str(entry.parent.parent), stdout=log_fh, stderr=log_fh,
        env={**os.environ, "NODE_ENV": "production"}, **detach)  # type: ignore[arg-type]


def start(db) -> dict[str, object]:
    """拉起（或收养）统一网关。幂等：已在跑直接返回连接信息。"""
    st = _state(db)
    if not settings.kb_gateway_enabled:
        raise KbGatewayError("统一网关已在配置中关闭（KB_GATEWAY_ENABLED=false）", 409)

    if status() == "running":
        st.enabled, st.status = 1, "running"
        db.commit()
        build_catalog(db)  # 清单可能落后（仓刚改过），顺手刷新
        return connection_info(db)

    entry = _server_entry()
    node = shutil.which(settings.kb_gateway_node) or shutil.which("node")
    if not node:
        raise KbGatewayError("未找到 node：统一网关需要 Node ≥20", 500)

    token = _ensure_token(db)
    catalog = build_catalog(db)  # 先有清单再起进程：node 起手就要读它
    port = _alloc_port(st)

    # 端口被孤儿占着（上次崩溃残留）→ 先回收，避免启动失败 + 端口漂移
    if _tcp_open("127.0.0.1", port):
        owner = _listening_pid_on_port(port)
        if owner:
            logger.info("[kb-gateway] 回收端口 %s 上的残留进程 pid=%s", port, owner)
            _terminate_tree(owner)
            time.sleep(0.2)
        if _tcp_open("127.0.0.1", port):
            port = _alloc_port(st)

    cmd = [node, str(entry), "--http", "--host", settings.kb_gateway_host,
           "--port", str(port), "--catalog", str(_catalog_path()),
           "--mcp-auth-file", str(_tokenfile())]
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    log_fh = open(_logfile(), "ab")
    try:
        proc = _spawn(cmd, entry, log_fh)
    except Exception as exc:
        log_fh.close()
        raise KbGatewayError(f"启动统一网关失败: {exc}", 500) from exc

    deadline = time.time() + _READY_DEADLINE_S
    ready = False
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        if _http_ok(port):
            ready = True
            break
        time.sleep(_READY_POLL_S)

    if not ready:
        tail = _log_tail()
        if proc.poll() is None:
            _terminate_tree(proc.pid)
        log_fh.close()
        st.status = "error"
        db.commit()
        raise KbGatewayError(
            f"统一网关未在 {_READY_DEADLINE_S:.0f}s 内就绪（端口 {port}）。日志尾部:\n{tail}", 500)

    _write_pidfile(proc.pid, port)
    log_fh.close()
    st.enabled, st.status = 1, "running"
    st.port = port
    st.started_at = st.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
    db.commit()
    logger.info("[kb-gateway] 启动 port=%s pid=%s 图谱=%s", port, proc.pid,
                len(catalog.get("graphs") or []))
    return connection_info(db)


def stop(db) -> dict[str, object]:
    st = _state(db)
    pid, port = _read_pidfile()
    if pid is not None:
        try:
            _terminate_tree(pid)
        except Exception as exc:
            logger.warning("[kb-gateway] 停止进程 %s 异常: %s", pid, exc)
    _remove_pidfile()

    # pidfile 可能已丢但 node 还占着端口（崩溃/强杀残留）→ 按端口兜底回收。
    # 探回环而不是绑定的 host（0.0.0.0）：Windows 上 connect("0.0.0.0") 不可靠。
    port = int(port or st.port or settings.kb_gateway_port)
    if port and _tcp_open("127.0.0.1", port):
        owner = _listening_pid_on_port(port)
        if owner:
            _terminate_tree(owner)
    st.enabled, st.status = 0, "stopped"
    st.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
    db.commit()
    return {"success": True, "status": "stopped"}


def restart(db) -> dict[str, object]:
    """停后重拉（改端口/换 node/清坏状态时用），保持"期望常驻"。"""
    st = _state(db)
    want_enabled = bool(st.enabled)
    stop(db)
    if not want_enabled:
        st.enabled = 1  # 手动重启 = 明确要它跑
        db.commit()
    return start(db)


# ---------------------------------------------------------------- 连接信息

def connection_info(db, public_base: str = "", req_host: str = "") -> dict[str, object]:
    """给"统一网关"面板：**一条** MCP 配置 + 当前清单（含用途说明，界面可编辑）。"""
    st = _state(db)
    host = (public_base or "").strip()
    host_source = "config"
    if not host:
        host = detect_local_ip()
        host_source = "auto"
    if not host:
        host = (req_host or "").strip()
        host_source = "request"
    if not host:
        host, host_source = "127.0.0.1", "fallback"

    port = int(st.port or settings.kb_gateway_port)
    token = (st.token or "").strip()
    url = f"http://{host}:{port}"
    endpoint = f"{url}/mcp"
    headers = {"Authorization": f"Bearer {token}"}
    json_config = json.dumps(
        {"mcpServers": {"gitnexus-all": {
            "type": "streamable-http", "url": endpoint, "headers": headers}}},
        ensure_ascii=False, indent=2)
    return {
        "status": status(),
        "host": host,
        "host_source": host_source,
        "port": port,
        "endpoint": endpoint,
        "transport": "streamable-http",
        "headers": headers,
        "json_config": json_config,
        "server_name": "gitnexus-all",
        "tools": TOOLS,
        "dir": str(Path(settings.kb_gateway_dir).expanduser()),
        "catalog_path": str(_catalog_path()),
    }


def graph_rows(db) -> list[dict[str, object]]:
    """界面用的图谱表：清单内容原样回吐（name/branch/scene/indexed_commit/status/…）。"""
    return list(build_catalog(db).get("graphs") or [])


# ---------------------------------------------------------------- 开机收养

def reconcile(db) -> dict[str, int]:
    """启动自愈：enabled=1 时确保在跑并刷新清单（契约同 defect reconcile）。"""
    summary = {"adopted": 0, "started": 0, "stopped": 0, "skipped": 0}
    if not settings.kb_gateway_enabled:
        return summary
    st = _state(db)
    if not st.enabled:
        summary["skipped"] += 1
        return summary
    try:
        if status() == "running":
            build_catalog(db)
            summary["adopted"] += 1
        else:
            start(db)
            summary["started"] += 1
    except Exception as exc:
        logger.warning("[kb-gateway] reconcile 失败: %s", exc)
        st.status = "error"
        db.commit()
        summary["stopped"] += 1
    return summary
