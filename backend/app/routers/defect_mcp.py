"""缺陷单 MCP 接入接口（平台只提供工具，不收任何人的 IPD 凭据）。

端点族：
  GET  /defect/mcp                查状态 + 接入信息（未运行则回吐 stopped 与固定端口）
  GET  /defect/mcp/code-index     可与 create-td 一并挂载的统一网关入口（含图谱清单，只读）
  POST /defect/mcp/start          "接入"按钮：拉起/收养服务后回吐连接信息
  POST /defect/mcp/restart        强拉一次（改配置/换端口后）
  POST /defect/mcp/stop           手动停（运维）
  POST /defect/mcp/token          重置服务级令牌（写文件即刻生效，不重启进程）

设计取舍：令牌是服务级而非按用户签发——它只拦"谁能连这个端口"，
身份由调用方自带的 IPD token 决定，所以平台既不存也不下发任何人的 IPD 凭据。
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .. import defect_mcp_manager as mgr
from ..auth import get_current_user
from ..config import settings
from ..database import get_db
from ..task_runner import audit_action

router = APIRouter()


def _fallback_host(request: Request) -> str:
    """请求 Host 作为末位兜底；优先 public_base 与运行时探测（在 connection_info 内处理）。"""
    host = (request.headers.get("host") or "").split(":")[0].strip()
    return host or (request.url.hostname or "")


def _payload(db: Session, request: Request) -> dict:
    """connection_info 内部已做实况探活（status()），这里不再单独刷库。"""
    return mgr.connection_info(db, settings.defect_mcp_public_base, _fallback_host(request))


@router.get("/defect/mcp")
def get_defect_mcp(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """查看接入信息（含实况探测）。未运行时不自动拉起，避免打开页面就起进程。"""
    return _payload(db, request)


@router.get("/defect/mcp/code-index")
def get_defect_mcp_code_index(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """可与 create-td 一起挂载的代码索引入口：统一网关 `gitnexus-all` 一条 + 图谱清单。

    图谱名与「代码图谱」页的别名一致，客户端靠 list_graphs 选图谱；
    拉起网关不在这里做——用 /kb/mcp/gateway/start，权限与启停逻辑留在代码图谱那一侧。
    """
    return {"items": mgr.code_index_options(db, settings.kb_gateway_public_base,
                                           _fallback_host(request))}


@router.post("/defect/mcp/start")
def start_defect_mcp(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """“接入 MCP”按钮：已在跑则幂等返回，未运行则拉起。"""
    with audit_action(kind="defect_mcp_start", title="启动缺陷 MCP 服务",
                      target="defect-mcp", operator=user.get("name") or ""):
        try:
            mgr.start(db)
        except mgr.DefectMcpError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return _payload(db, request)


@router.post("/defect/mcp/restart")
def restart_defect_mcp(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    with audit_action(kind="defect_mcp_restart", title="重启缺陷 MCP 服务",
                      target="defect-mcp", operator=user.get("name") or ""):
        try:
            mgr.restart(db)
        except mgr.DefectMcpError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return _payload(db, request)


@router.post("/defect/mcp/stop")
def stop_defect_mcp(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    with audit_action(kind="defect_mcp_stop", title="停止缺陷 MCP 服务",
                      target="defect-mcp", operator=user.get("name") or ""):
        mgr.stop(db)
    return _payload(db, request)


@router.post("/defect/mcp/token")
def reset_defect_mcp_token(
    request: Request,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """重置服务级令牌：全员旧配置立即失效（MCP 热读文件，无需重启）。"""
    with audit_action(kind="defect_mcp_token", title="重置缺陷 MCP 令牌",
                      target="defect-mcp", operator=user.get("name") or ""):
        mgr.reset_token(db)
    return _payload(db, request)
