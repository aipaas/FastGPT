"""Mock 站点 Server 运行控制（镜像 mock_files.py）+ 页面清单 + 抓取留痕代理。

地址说明：提供给 FastGPT「网页链接」导入的 URL 需要"具体内网 IP"而非浏览器 host /
0.0.0.0 / 127.0.0.1，这里在 start / status 响应里用 get_host_ip() 探测平台所在内网 IP，
并把该 IP 与实例 /config 回的页面清单拼成**可直接复制的完整 URL**返回给前端。
「最近抓取」经 GET /mock-sites/{id}/log 由后端回环读取该实例 /log（避免跨域）。

与 mock_files 的唯一结构差异：本模块多一步"去实例取页面清单"。清单不在平台侧留副本，
是为了避免"服务端加了验证页、平台却少一条可复制 URL"这种无人会发现的漂移。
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


def _fetch_pages(cfg, ip: str) -> list[dict]:
    """回环取该实例的页面清单，并给每页补上可复制的完整 URL。

    取不到就返回空列表而不是抛错：页面清单只是"方便用户复制"，实例本身是活的、
    页面照样能直接访问。为一个装饰性字段让整个 /status 失败，会把"实例正常但清单没读到"
    显示成"实例异常"，反而误导排查方向。
    """
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/config"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []
    base = f"http://{ip}:{int(cfg.port)}"
    pages = []
    for page in data.get("pages", []):
        pages.append({**page, "url": base + page.get("path", "")})
    return pages


def _decorate(st: dict, cfg) -> dict:
    """运行中补充分发配置所需字段：绑定 host/port + 探测内网 IP + 页面清单。"""
    if st.get("running"):
        ip = get_host_ip(cfg.host)
        st["host"] = cfg.host
        st["port"] = int(cfg.port)
        st["ip"] = ip
        st["scheme"] = "http"
        st["home_url"] = f"http://{ip}:{int(cfg.port)}/"
        st["pages"] = _fetch_pages(cfg, ip)
    return st


@router.get("/mock-sites/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 站点配置的真实运行状态（仅返回运行中的，契约与 mock-files 一致）"""
    result = {}
    for cfg in db.query(m.MockSite).all():
        st = mm.status_site(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-sites/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 站点 Server 真实运行状态（运行中附带可复制 URL 与页面清单）"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    return _decorate(mm.status_site(cfg), cfg)


@router.post("/mock-sites/{config_id}/start")
def start_site(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock 站点 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    with audit_action(
        kind="mock_site_start",
        title=f"启动 Mock 站点 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_site(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    # start 已确认 running；补上探测内网 IP 与页面清单供前端直接复制
    ip = get_host_ip(cfg.host)
    result["ip"] = ip
    result["scheme"] = "http"
    result["home_url"] = f"http://{ip}:{int(cfg.port)}/"
    result["pages"] = _fetch_pages(cfg, ip)
    return result


@router.post("/mock-sites/{config_id}/stop")
def stop_site(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock 站点 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    with audit_action(
        kind="mock_site_stop",
        title=f"停止 Mock 站点 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_site(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/mock-sites/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例「最近抓取」：进程存活时后端回环 fetch 该实例 /log（无跨域）。

    这份留痕是本功能最重要的观测面——User-Agent 字段唯一地暴露了 FastGPT 抓取端的身份。
    """
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    st = mm.status_site(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/log"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}
    return {"running": True, **data}
