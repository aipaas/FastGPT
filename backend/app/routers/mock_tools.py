"""Mock 工具 Server 运行控制（镜像 mock_llm.py）+ 日志代理 + 内网 IP 探测。

地址说明：提供给 FastGPT 的 URL 需要"具体内网 IP"而非浏览器 host / 0.0.0.0 / 127.0.0.1，
这里在 start / status 响应里用 get_host_ip() 探测平台所在内网 IP，供前端直接拼 URL。
「最近调用日志」经 GET /mock-tools/{id}/log 由后端回环读取该实例 /log（避免跨域）。
"""

import json
import socket
import urllib.request
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from ..task_runner import audit_action

router = APIRouter()


def get_host_ip(bind_host: str | None = None) -> str:
    """返回对外可达的内网 IP。优先级：实例绑定的具体 IP > 默认路由探测 > 主机名解析。

    实例绑定了具体 IP（非 0.0.0.0/::/127.x）时必须用它：服务实际监听在哪，哪个地址
    才一定可达。多网卡机器上默认路由探测可能选中另一块网卡的 IP，那个地址虽然
    本机存在，但目标环境不一定能路由过来（对接后 ECONNREFUSED 的真实案例）。
    """
    bind = (bind_host or "").strip()
    if bind and bind not in ("0.0.0.0", "::") and not bind.startswith("127."):
        return bind
    ip = ""
    s = None
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        s.connect(("1.1.1.1", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = ""
    finally:
        if s is not None:
            try:
                s.close()
            except Exception:
                pass
    if not ip:
        try:
            ip = socket.gethostbyname(socket.gethostname())
        except Exception:
            ip = "127.0.0.1"
    return ip


def _loopback_host(cfg) -> str:
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _instance_scheme(cfg) -> str:
    return "https" if bool(getattr(cfg, "enable_https", False)) else "http"


def _decorate(st: dict, cfg) -> dict:
    """运行中补充分发地址所需字段：绑定 host/port + 探测内网 IP + 形态开关。"""
    if st.get("running"):
        st["host"] = cfg.host
        st["port"] = int(cfg.port)
        st["ip"] = get_host_ip(cfg.host)
        st["scheme"] = _instance_scheme(cfg)
        st["enable_mcp"] = bool(getattr(cfg, "enable_mcp", True))
        st["enable_http"] = bool(getattr(cfg, "enable_http", True))
        st["enable_https"] = bool(getattr(cfg, "enable_https", False))
        st["mcp_auth"] = str(getattr(cfg, "mcp_auth", "none") or "none")
    return st


@router.get("/mock-tools/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 工具配置的真实运行状态（仅返回运行中的，契约与 mock-llm 一致）"""
    result = {}
    for cfg in db.query(m.MockTool).all():
        st = mm.status_tool(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-tools/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 工具 Server 真实运行状态（运行中附带可复制地址所需字段）"""
    cfg = db.query(m.MockTool).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 工具配置不存在")
    return _decorate(mm.status_tool(cfg), cfg)


@router.post("/mock-tools/{config_id}/start")
def start_tool(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock 工具 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockTool).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 工具配置不存在")
    with audit_action(
        kind="mock_tool_start",
        title=f"启动 Mock 工具 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_tool(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    # start 已确认 running；补上探测内网 IP 供前端拼 URL
    result["ip"] = get_host_ip(cfg.host)
    result["scheme"] = _instance_scheme(cfg)
    result["enable_mcp"] = bool(cfg.enable_mcp)
    result["enable_http"] = bool(cfg.enable_http)
    result["enable_https"] = bool(getattr(cfg, "enable_https", False))
    result["mcp_auth"] = str(getattr(cfg, "mcp_auth", "none") or "none")
    return result


@router.post("/mock-tools/{config_id}/stop")
def stop_tool(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock 工具 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockTool).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 工具配置不存在")
    with audit_action(
        kind="mock_tool_stop",
        title=f"停止 Mock 工具 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_tool(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/mock-tools/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例「最近调用日志」：进程存活时后端回环 fetch 该实例 /log（无跨域）。"""
    cfg = db.query(m.MockTool).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 工具配置不存在")
    st = mm.status_tool(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    url = f"{_instance_scheme(cfg)}://{_loopback_host(cfg)}:{int(cfg.port)}/log"
    try:
        if _instance_scheme(cfg) == "https":
            # 实例 https 用自签证书：日志代理关闭校验
            import ssl
            with urllib.request.urlopen(url, timeout=3, context=ssl._create_unverified_context()) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        else:
            with urllib.request.urlopen(url, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}
    return {"running": True, **data}
