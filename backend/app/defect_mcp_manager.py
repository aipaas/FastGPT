"""缺陷单 MCP（create-td/mcp）托管：全局单实例常驻 `node src/server.js --http`。

与 `kb_mcp_manager`（每仓一个网关）的三点差异：

- **单例**：整个平台一个服务，状态挂 `DefectMcpState(id=1)` 单行，端口固定不漂移；
- **令牌不区分用户**：`X-MCP-Auth` 只拦"谁能连这个端口"，身份由调用方自带的 IPD token 决定，
  故无需按用户签发/存储（平台不持有任何人的 IPD 凭据）；
- **令牌走文件**：`--mcp-auth-file` 让 MCP 每次请求热读，重置令牌不需要重启进程。

运行真相仍落在 pidfile + 实况探测上（与 mock/kb 同款），后端重启后可收养。

提缺陷要定位根因，光有环境证据不够：接入配置允许把代码索引网关（gitnexus-*）与 create-td
一并下发到本地客户端（见 code_index_options），两者各自鉴权，平台不代持任何人的凭据。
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
from .kb_mcp_manager import _terminate_tree, detect_local_ip
from .mock_manager import _pid_alive, _tcp_open

logger = logging.getLogger(__name__)

_READY_DEADLINE_S = 30.0
_READY_POLL_S = 0.3
_STATE_ID = 1

# 回吐给客户端的工具清单（与 src/server.js 的 registerTool 保持同源；变了要一起改）
TOOLS: list[dict[str, object]] = [
    {"name": "td_env_probe", "title": "连接环境并采集版本证据", "readonly": True},
    {"name": "td_env_inspect", "title": "只读巡检（Pod/节点/事件/文件/端口）", "readonly": True},
    {"name": "td_env_logs", "title": "读 Pod / systemd 日志并本地过滤脱敏", "readonly": True},
    {"name": "td_draft_defect", "title": "生成缺陷草案（不提交）", "readonly": True},
    {"name": "td_submit_defect", "title": "提交 TD 缺陷（唯一不可逆动作）", "readonly": False},
    {"name": "td_env_close", "title": "关闭 SSH 会话", "readonly": True},
]


class DefectMcpError(Exception):
    def __init__(self, message: str, status: int = 500):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- 路径

def _runtime_dir() -> Path:
    """与数据库同根的运行目录：pidfile / 日志 / 令牌文件。"""
    return Path(settings.database_path).parent / "defect-mcp"


def _pidfile() -> Path:
    return _runtime_dir() / "server.json"


def _logfile() -> Path:
    return _runtime_dir() / "server.log"


def _tokenfile() -> Path:
    return _runtime_dir() / "token.txt"


def _server_entry() -> Path:
    entry = Path(settings.defect_mcp_dir).expanduser() / "src" / "server.js"
    if not entry.exists():
        raise DefectMcpError(
            f"未找到 MCP 入口 {entry}：请检查 DEFECT_MCP_DIR 配置", 500)
    return entry


def _log_tail(n: int = 20) -> str:
    try:
        lines = _logfile().read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except Exception:
        return "(无日志)"


# ---------------------------------------------------------------- 状态行 / pidfile

def _state(db):
    """取或建单行状态（id 固定 _STATE_ID）。

    新建时 enabled=0：打开过接入页不等于同意常驻，必须显式点过「启动服务」才开机自愈。
    """
    from . import models as m

    st = db.get(m.DefectMcpState, _STATE_ID)
    if st is None:
        st = m.DefectMcpState(
            id=_STATE_ID, enabled=0,
            port=int(settings.defect_mcp_port), status="stopped")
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
    """`/health` 200 才算真就绪（比 TCP 可达更可靠：进程起着但 MCP 没装好会连上不响应）。"""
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
    """取库里的服务级令牌；没有就生成并落盘（文件给 MCP 热读）。"""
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


def reset_token(db) -> str:
    """重置服务级令牌：写库 + 写文件即刻生效，不需要重启进程。"""
    st = _state(db)
    st.token = secrets.token_urlsafe(24)
    st.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
    db.commit()
    _write_token(st.token)
    logger.info("[defect-mcp] 令牌已重置")
    return st.token


# ---------------------------------------------------------------- 启动 / 停止

def start(db) -> dict[str, object]:
    """拉起（或收养）缺陷单 MCP。幂等：已在跑直接返回连接信息。"""
    st = _state(db)
    token = _ensure_token(db)
    port = int(st.port or settings.defect_mcp_port)
    host = settings.defect_mcp_host

    if status() == "running":
        st.enabled, st.status = 1, "running"
        db.commit()
        return connection_info(db)

    entry = _server_entry()
    node = shutil.which(settings.defect_mcp_node) or shutil.which("node")
    if not node:
        raise DefectMcpError("未找到 node：缺陷单 MCP 需要 Node ≥20", 500)

    # 端口被孤儿占着（上次崩溃残留）→ 先回收，避免启动失败。
    # 探回环而不是绑定的 host（0.0.0.0）：Windows 上 connect("0.0.0.0") 不可靠，会漏掉真实孤儿。
    if _tcp_open("127.0.0.1", port):
        owner_pid, _ = _read_pidfile()
        if owner_pid:
            _terminate_tree(owner_pid)
            _remove_pidfile()
        time.sleep(0.2)

    cmd = [node, str(entry), "--http", "--host", host, "--port", str(port),
           "--mcp-auth-file", str(_tokenfile())]
    _runtime_dir().mkdir(parents=True, exist_ok=True)
    log_fh = open(_logfile(), "ab")
    try:
        proc = _spawn(cmd, entry, log_fh)
    except Exception as exc:
        log_fh.close()
        raise DefectMcpError(f"启动缺陷单 MCP 失败: {exc}", 500) from exc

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
        raise DefectMcpError(
            f"缺陷单 MCP 未在 {_READY_DEADLINE_S:.0f}s 内就绪（端口 {port}）。日志尾部:\n{tail}", 500)

    _write_pidfile(proc.pid, port)
    log_fh.close()
    st.enabled, st.status = 1, "running"
    st.started_at = time.strftime("%Y-%m-%d %H:%M:%S")
    st.updated_at = st.started_at
    db.commit()
    logger.info("[defect-mcp] 启动 port=%s pid=%s token=%s…", port, proc.pid, token[:6])
    return connection_info(db)


def _spawn(cmd: list[str], entry: Path, log_fh):
    """单独抽出便于测试打桩；工作目录固定在 MCP 源码目录（node_modules 解析需要）。

    必须真正脱离后端进程组：`start_new_session` 是 POSIX-only，Windows 上会被忽略，
    于是 `--reload` 杀 worker 时把 node 一并带走（实测 4920 随即释放）。
    """
    detach: dict[str, object] = (
        {"creationflags": subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP}
        if os.name == "nt" else {"start_new_session": True})
    return subprocess.Popen(
        cmd, cwd=str(entry.parent.parent), stdout=log_fh, stderr=log_fh,
        env={**os.environ, "NODE_ENV": "production"}, **detach)  # type: ignore[arg-type]


def stop(db) -> dict[str, object]:
    st = _state(db)
    pid, port = _read_pidfile()
    if pid is not None:
        try:
            _terminate_tree(pid)
        except Exception as exc:
            logger.warning("[defect-mcp] 停止进程 %s 异常: %s", pid, exc)
    _remove_pidfile()

    # pidfile 可能早已丢（上次崩溃）但 node 还占着端口。探回环而不是绑定的 host：
    # 绑 0.0.0.0 时 connect("0.0.0.0") 在 Windows 上不可靠，会漏掉真实孤儿。
    port = int(port or st.port or settings.defect_mcp_port)
    if port and _tcp_open("127.0.0.1", port):
        orphan = _listening_pid_on_port(port)
        if orphan:
            _terminate_tree(orphan)
            _remove_pidfile()
    st.enabled, st.status = 0, "stopped"
    db.commit()
    return {"success": True, "status": "stopped"}


def restart(db) -> dict[str, object]:
    """停后重拉，并重新标记为期望常驻（改配置/换端口后使用）。"""
    stop(db)
    st = _state(db)
    st.enabled = 1
    db.commit()
    return start(db)


def _listening_pid_on_port(port: int) -> int | None:
    """Windows: netstat 找监听该端口的 pid；其他平台用 lsof。找不到返回 None。"""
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


# ---------------------------------------------------------------- 连接信息

def connection_info(db, public_base: str = "", req_host: str = "") -> dict[str, object]:
    """给"MCP 接入"面板：远程可达 URL + 服务级令牌 + 可直接粘贴的 JSON。"""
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

    port = int(st.port or settings.defect_mcp_port)
    token = (st.token or "").strip()
    url = f"http://{host}:{port}"
    endpoint = f"{url}/mcp"
    headers = {"X-MCP-Auth": token, "Authorization": "Bearer <你自己的 IPD token>"}
    json_config = json.dumps(
        {"mcpServers": {"create-td": {"type": "streamable-http", "url": endpoint, "headers": headers}}},
        ensure_ascii=False, indent=2)
    return {
        "status": status(),
        "host": host,
        "host_source": host_source,
        "port": port,
        "endpoint": endpoint,
        "transport": "streamable-http",
        "token": token,
        "headers": headers,
        "json_config": json_config,
        "tools": TOOLS,
        "dir": str(Path(settings.defect_mcp_dir).expanduser()),
    }


def code_index_options(db, public_base: str = "", req_host: str = "") -> list[dict[str, object]]:
    """可与缺陷 MCP 一并挂载的代码索引入口：只给统一网关 `gitnexus-all` 一条。

    早期做法是按仓库逐个下发 `gitnexus-<别名>`：客户端的 mcpServers 里会出现一长串
    工具完全相同、只差前缀的条目，而且名字和「代码图谱」页的图谱别名对不上，人和模型
    都很难对应。统一网关本来就是为这件事做的——客户端只配一条，先 `list_graphs` 拿
    图谱别名（与页面同名）+ 分支 + 用途说明，再带 `repo` 参数调用。

    所以这里只回吐网关这一条，并附上它当前的图谱清单供界面直接展示对应关系。
    未运行的网关照实返回 stopped：界面据此提示先启动，避免把连不上的配置粘给客户端。
    """
    from . import kb_gateway

    conn = kb_gateway.connection_info(db, public_base, req_host)
    server = str(conn.get("server_name") or "gitnexus-all")
    entry = json.loads(str(conn.get("json_config") or "{}")).get("mcpServers", {}).get(server)
    if not entry:  # connection_info 结构与预期不符 → 宁缺勿错，不猜配置
        return []
    try:
        rows = kb_gateway.graph_rows(db)
    except Exception as exc:  # 清单建不出来不该拖垮整个接入面板
        logger.warning("[defect-mcp] 读取统一网关图谱清单失败: %s", exc)
        rows = []
    graphs = [
        {
            "name": g.get("name") or "",
            "branch": g.get("branch") or "",
            "indexed_commit": g.get("indexed_commit") or "",
            "status": g.get("status") or "stopped",
            "scene": g.get("scene") or "",
        }
        for g in rows
    ]
    return [{
        "server_name": server,
        "status": conn.get("status") or "stopped",
        "endpoint": conn.get("endpoint") or "",
        "entry": entry,
        "graphs": graphs,
        "global_enabled": bool(settings.kb_gateway_enabled),
    }]


# ---------------------------------------------------------------- 开机收养

def reconcile(db) -> dict[str, int]:
    """启动自愈：enabled=1 时确保服务在跑，回写实况（契约同 reconcile_kb_mcp_servers）。"""
    summary = {"adopted": 0, "started": 0, "stopped": 0, "skipped": 0}
    if not settings.defect_mcp_enabled:
        return summary
    st = _state(db)
    if not st.enabled:
        summary["skipped"] += 1
        return summary
    try:
        if status() == "running":
            st.status = "running"
            summary["adopted"] += 1
        else:
            start(db)
            summary["started"] += 1
    except Exception as exc:
        logger.warning("[defect-mcp] reconcile 失败: %s", exc)
        st.status = "error"
        summary["stopped"] += 1
    db.commit()
    return summary
