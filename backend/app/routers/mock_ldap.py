"""Mock LDAP Server 运行控制（镜像 mock_sites.py）+ 目录快照 + 接入清单。

地址说明：LDAP_URL 必须写成"具体内网 IP:端口"，不能是 0.0.0.0 / 127.0.0.1 ——
目标环境里的 sso-service 要从它的网络命名空间访问过来。start / status 响应用
get_host_ip() 探测平台所在内网 IP，拼成可直接复制的 ldap:// 与 http:// 地址。

本实例把 **LDAP 与 HTTP 控制面放在同一个端口**（按首字节分发：0x30=BERTLV 走 LDAP，
ASCII 方法名走 HTTP）。所以只要端口通，就同时得到了"能探测 /health"和"能连 LDAP"两件事：
接入清单第 0 步的连通性验证用 curl 就能做，不必在目标环境先装 LDAP 客户端。
HTTP 侧控制端点（/config /data /log）仅供平台回环读取，不是给目标环境用的。

清单与预览的关系（见 routers/mock_ldap.py 的 /checklist）：
清单里的 LDAP_* 值由 ldap_checklist.resolve_dns 算出；预览则用**同一份**取值真去
LDAP 查一遍，再按 SSO 的映射规则推算导入结果。两者同源，所以"清单说会导入 N 个用户"
与"预览说 N 个用户"不可能不一致。
"""

import json
import urllib.request

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from ..task_runner import audit_action
from .. import ldap_checklist as chk
from .mock_tools import get_host_ip  # 复用内网 IP 探测（纯函数，无副作用）

router = APIRouter()


def _loopback_host(cfg) -> str:
    """平台自己访问该实例时用的地址：绑 0.0.0.0/:: 时走 127.0.0.1。"""
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _control_url(cfg, path: str) -> str:
    scheme = "https" if bool(getattr(cfg, "enable_tls", False)) else "http"
    return f"{scheme}://{_loopback_host(cfg)}:{int(cfg.port)}{path}"


def _fetch(cfg, path: str, timeout: float = 5.0) -> dict:
    """回环读取实例的控制端点。实例带 TLS 时用自签证书，故不校验证书。

    注意：这里**不吞异常**（与 mock_sites 的 _fetch_pages 不同）。页面清单只是装饰，
    取不到不该让整个响应失败；而这里的 /config /data 是「接入清单」的事实来源——
    拿不到就说明清单会基于猜的值生成，那比重试失败严重得多，必须如实报错。
    """
    ctx = None
    if bool(getattr(cfg, "enable_tls", False)):
        import ssl
        ctx = ssl._create_unverified_context()
    with urllib.request.urlopen(_control_url(cfg, path), timeout=timeout, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _instance_facts(cfg) -> dict:
    """取实例的目录形态事实（/config 回显），供拼清单与地址用。"""
    return _fetch(cfg, "/config")


def _decorate(st: dict, cfg, force: bool = False) -> dict:
    """补充可直接复制的地址：LDAP URL / 控制面 URL / 绑定 DN / 目录快照。

    force=True 用于 start 的响应：start_* 返回的契约是 {status:"started", pid, host, port}
    **不带 running 字段**（与 mock-sites 一致）。若只认 st["running"]，start 的响应就补不上
    地址，前端得再打一次 /status 才能拿到——而调用方刚拿到 "started" 就会去复制地址。
    """
    if not (force or st.get("running")):
        return st
    ip = get_host_ip(cfg.host)
    scheme = "ldaps" if bool(getattr(cfg, "enable_tls", False)) else "ldap"
    st["host"] = cfg.host
    st["port"] = int(cfg.port)
    st["running"] = True          # start 已过 /health 就绪门才返回，此处为事实
    st["ip"] = ip
    st["scheme"] = scheme
    st["ldap_url"] = f"{scheme}://{ip}:{int(cfg.port)}"
    st["base_dn"] = cfg.base_dn
    st["bind_dn"] = cfg.bind_dn
    # 顺带把目录快照带回去：前端列表页要显示"生成了几个部门/用户"，
    # 这份摘要只有实例自己知道（数据是它生成的），不在平台侧留副本以免漂移。
    try:
        st["data"] = _fetch(cfg, "/data", timeout=5.0)
    except Exception as e:
        st["data_error"] = str(e)
    return st


@router.get("/mock-ldaps/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock LDAP 配置的真实运行状态（仅返回运行中的，契约与其它 mock 一致）"""
    result = {}
    for cfg in db.query(m.MockLdap).all():
        st = mm.status_ldap(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-ldaps/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock LDAP Server 的真实运行状态（运行中附带 LDAP URL 与目录快照）"""
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    return _decorate(mm.status_ldap(cfg), cfg)


@router.post("/mock-ldaps/{config_id}/start")
def start_ldap(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock LDAP Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    with audit_action(
        kind="mock_ldap_start",
        title=f"启动 Mock LDAP · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_ldap(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    # start 已过 /health 就绪门，故 force：把地址与目录快照一并带回去
    return _decorate(result, cfg, force=True)


@router.post("/mock-ldaps/{config_id}/stop")
def stop_ldap(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock LDAP Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    with audit_action(
        kind="mock_ldap_stop",
        title=f"停止 Mock LDAP · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_ldap(cfg)
        except mm.MockError as e:
            raise HTTPException(e.status, e.message)


@router.get("/mock-ldaps/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例的协议留痕：LDAP 侧记 bind/search 的 base 与过滤器，HTTP 侧记控制请求。

    这是本功能唯一的"黑盒观测面"：目标环境到底有没有连上来、用的是什么 base/filter，
    只能从这里看出来（LDAP 客户端不会告诉你它发了什么）。
    """
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    st = mm.status_ldap(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    try:
        return {"running": True, **_fetch(cfg, "/log", timeout=3.0)}
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}


@router.get("/mock-ldaps/{config_id}/data")
def get_data(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取目录快照（生成了哪些部门/用户/边界用例），供前端展示与自查。

    刻意**不落库**：数据是实例按 seed 生成的，平台侧存一份副本就会有"库里说是 29 个、
    实例里其实是 30 个"的漂移，而这种漂移只能靠人去比对才发现。
    """
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    st = mm.status_ldap(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无法读取目录快照"}
    try:
        return {"running": True, **_fetch(cfg, "/data")}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取目录快照失败: {e}")


@router.get("/mock-ldaps/{config_id}/checklist")
def get_checklist(
    config_id: int,
    mode: str = Query("user_attribute", description="LDAP_MEMBERSHIP_MODE"),
    env_id: int | None = Query(None, description="目标 FastGPT 环境 id（仅用于回显与命名）"),
    sso_image: str = Query("", description="FastGPT 侧 fastgpt-sso-service 镜像引用"),
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """生成「把这台 Mock LDAP 接到某个 FastGPT 环境」的人工接入清单。

    **只产出文本，不碰目标环境**（平台不 SSH 到目标环境、不执行 kubectl/helm）：
    这一步改的是生产环境的认证入口，顺序与回滚必须由人掌握。

    清单里的 LDAP_* 取值与预览（预计导入成什么）用同一份 resolve_dns 结果，
    所以两者不会互相矛盾。实例未运行时预览为"不可用 + 原因"，而不是编一个数字。
    """
    cfg = db.query(m.MockLdap).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock LDAP 配置不存在")
    if mode not in chk.MEMBERSHIP_MODES:
        raise HTTPException(
            status_code=400,
            detail=f"未知成员关系模式：{mode}（可选 {', '.join(chk.MEMBERSHIP_MODES)}）",
        )

    # 目标环境：只取 FastGPTEnv 上有的字段（env_ip / env_version）。FastGPTEnv 里**没有**
    # SSH 凭证，本流程也不需要——清单是给人执行的文本，平台不代连。
    target: dict = {"env_id": env_id}
    if env_id:
        env = db.query(m.FastGPTEnv).get(env_id)
        if not env:
            raise HTTPException(status_code=404, detail="目标 FastGPT 环境不存在")
        target["env_ip"] = env.env_ip or ""
        target["env_version"] = env.env_version or ""

    platform_ip = get_host_ip(cfg.host)
    st = mm.status_ldap(cfg)

    instance: dict = {}
    preview = None
    data_summary = None
    if st.get("running"):
        try:
            instance = _instance_facts(cfg)
        except Exception as e:
            # 实例在跑却读不到 /config：不能退回"用库里的值猜"，那会让清单里的 DN
            # 与实例实际提供的目录不一致。如实降级。
            instance = {}
            preview = {"available": False, "reason": f"实例运行中但读取 /config 失败：{e}"}
        try:
            data_summary = _fetch(cfg, "/data", timeout=3.0)
        except Exception:
            data_summary = None

        if preview is None:
            preview = _build_preview(cfg, mode, instance, platform_ip)
    else:
        preview = {
            "available": False,
            "reason": "实例未运行：无法自检数据会被导入成什么。请先启动实例，"
                      "再生成清单（清单里的连接参数在实例起来后才可验证）。",
        }

    result = chk.build_checklist(
        cfg=cfg, mode=mode, instance=instance, target=target,
        preview=preview, data_summary=data_summary,
        platform_ip=platform_ip, sso_image=sso_image,
    )
    if not st.get("running"):
        result["warnings"].insert(
            0, "实例当前未运行：清单中的地址暂时不可达，请先启动实例再按清单执行。")
    return result


def _build_preview(cfg, mode: str, instance: dict, platform_ip: str) -> dict:
    """用本实例真跑一遍该模式的检索，再按 SSO 规则推算导入结果。

    走真实 LDAP（tools/ldap_client）而不是直接读生成器的内存数据：这样"过滤"这一步
    由被测协议本身完成，避免"用生成器的规则验证生成器"。
    """
    import sys
    from pathlib import Path
    backend_dir = Path(__file__).resolve().parent.parent.parent
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))
    from tools.ldap_client import LdapClient
    from .. import ldap_preview as lp

    dns = chk.resolve_dns(cfg, mode, instance)
    client = LdapClient(
        host=_loopback_host(cfg), port=int(cfg.port), timeout=8.0,
        use_tls=bool(getattr(cfg, "enable_tls", False)), tls_verify=False,
    )
    try:
        client.connect()
        # 实例未配 bind_dn 时走匿名绑定（与 SSO 侧配空 LDAP_BIND_DN 的行为一致）
        if cfg.bind_dn:
            client.bind(cfg.bind_dn, cfg.bind_password or "")
        entries = client.mode_entries(
            base_dn=dns["base_dn"], org_base_dn=dns["org_base_dn"],
            user_base_dn=dns["user_base_dn"], mode=mode,
            user_filter=dns["user_filter"], org_filter=dns["org_filter"],
            page_size=500,
        )
    except Exception as e:
        return {"available": False, "reason": f"按 {mode} 模式检索本实例失败：{e}"}
    finally:
        try:
            client.close()
        except Exception:
            pass

    preview = lp.preview_from_entries(
        mode, entries["org_entries"], entries["user_entries"],
        org_filters={"org_base_dn": dns["org_base_dn"], "org_filter": entries["org_filter"],
                     "user_base_dn": dns["user_base_dn"], "user_filter": entries["user_filter"]},
    )
    preview["available"] = True
    return preview
