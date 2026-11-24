"""Mock 文件库 Server 运行控制（镜像 mock_tools.py）+ 日志代理 + 内网 IP 探测。

地址说明：提供给 FastGPT API 知识库的 URL 需要"具体内网 IP"而非浏览器 host / 0.0.0.0 / 127.0.0.1，
这里在 start / status 响应里用 get_host_ip() 探测平台所在内网 IP，供前端直接拼 URL。
「最近调用日志」经 GET /mock-files/{id}/log 由后端回环读取该实例 /log（避免跨域）。
"""

import json
import urllib.request
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from ..task_runner import audit_action
from .mock_tools import get_host_ip  # 复用内网 IP 探测（纯函数，无副作用）

router = APIRouter()


def _loopback_host(cfg) -> str:
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _decorate(st: dict, cfg) -> dict:
    """运行中补充分发配置所需字段：绑定 host/port + 探测内网 IP + 文件库专属字段。"""
    if st.get("running"):
        st["host"] = cfg.host
        st["port"] = int(cfg.port)
        st["ip"] = get_host_ip(cfg.host)
        st["scheme"] = "http"
        st["auth_token"] = str(getattr(cfg, "auth_token", "") or "")
        st["base_path"] = str(getattr(cfg, "base_path", "") or "")
    return st


@router.get("/mock-files/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 文件库配置的真实运行状态（仅返回运行中的，契约与 mock-tools 一致）"""
    result = {}
    for cfg in db.query(m.MockFile).all():
        st = mm.status_file(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-files/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 文件库 Server 真实运行状态（运行中附带可复制配置所需字段）"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    return _decorate(mm.status_file(cfg), cfg)


@router.post("/mock-files/{config_id}/start")
def start_file(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock 文件库 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    with audit_action(
        kind="mock_file_start",
        title=f"启动 Mock 文件库 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_file(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    # start 已确认 running；补上探测内网 IP 与文件库字段供前端拼配置
    result["ip"] = get_host_ip(cfg.host)
    result["scheme"] = "http"
    result["auth_token"] = str(cfg.auth_token or "")
    result["base_path"] = str(cfg.base_path or "")
    return result


@router.post("/mock-files/{config_id}/stop")
def stop_file(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock 文件库 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    with audit_action(
        kind="mock_file_stop",
        title=f"停止 Mock 文件库 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_file(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/mock-files/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例「最近调用日志」：进程存活时后端回环 fetch 该实例 /log（无跨域）。"""
    cfg = db.query(m.MockFile).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 文件库配置不存在")
    st = mm.status_file(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/log"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}
    return {"running": True, **data}
