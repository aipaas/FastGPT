"""Mock 企业微信 / 飞书 通讯录同步 Server 运行控制 + 本次 mock 数据 + 接入说明。

与 mock_dingtalk.py / mock_ldap.py 同构：平台只做「启停 + 回环读实例控制面 + 文本说明」，
不 SSH、不 helm、不改目标环境（真正的"一键对接"在 sync_apply.py）。

地址说明：被测的同步程序（fastgpt-sso-service）从它自己的网络命名空间访问过来，
因此对外只能给**具体内网 IP:端口**（get_host_ip() 探测），不能是 0.0.0.0 / 127.0.0.1。
平台自己读实例控制端点时走 _loopback_host（绑 0.0.0.0 时用 127.0.0.1）。

provider 差异只体现在「接入说明」的接口清单、凭证字段与能力边界上，控制面完全一致：
  · wecom  —— 同步与登录两条链路都能指向本 Mock（sso-service 的地址全部可由环境变量覆盖）
  · feishu —— 通讯录地址写死在 open.feishu.cn，本 Mock 只供契约对拍；登录链路可接管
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

# 被测程序最常用的接口（接入说明里按它生成 curl；路径与服务端常量同源）
from tools.mock_sync_server import FEISHU_PATHS, WECOM_PATHS  # noqa: E402

_GUIDE_APIS = {
    "wecom": [
        ("POST", WECOM_PATHS["token"], "获取 access_token", "body: {corpid, corpsecret}；应用 secret 与同步 secret 各换各的"),
        ("GET", WECOM_PATHS["department_list"], "获取部门列表（仅可见范围）", "?access_token=<应用 token>"),
        ("POST", WECOM_PATHS["user_list"], "获取成员列表（游标分页）", "?access_token=<同步 token>；body: {cursor}"),
        ("GET", WECOM_PATHS["user_id"], "登录：code 换 userid", "?access_token=<应用 token>&code=<一次性 code>"),
        ("POST", WECOM_PATHS["user_detail"], "登录：取手机号/邮箱/头像", "?access_token=<应用 token>；body: {user_ticket}"),
        ("GET", WECOM_PATHS["user_get"], "登录：取姓名", "?access_token=<应用 token>&userid=<userid>"),
        ("GET", WECOM_PATHS["authorize_oauth"], "登录：企微终端内授权页", "?appid=&agentid=&redirect_uri=&state="),
        ("GET", WECOM_PATHS["authorize_sso"], "登录：扫码授权页", "?login_type=CorpApp&appid=&agentid=&redirect_uri=&state="),
    ],
    "feishu": [
        ("POST", FEISHU_PATHS["token"], "获取 tenant_access_token", "body: {app_id, app_secret}"),
        ("GET", FEISHU_PATHS["department_list"], "获取部门列表", "?page_size=&page_token=；Authorization: Bearer <token>"),
        ("GET", FEISHU_PATHS["user_list"], "获取部门成员", "?department_id=&page_size=&page_token=；Bearer <token>"),
        ("GET", FEISHU_PATHS["authorize"], "登录：授权页", "?client_id=&redirect_uri=&state=&response_type=code"),
        ("POST", FEISHU_PATHS["oauth_token"], "登录：code 换 access_token", "body: {grant_type, client_id, client_secret, redirect_uri, code}"),
        ("GET", FEISHU_PATHS["user_info"], "登录：取用户信息", "Authorization: Bearer <user_access_token>"),
    ],
}


def _loopback_host(cfg) -> str:
    """平台自己访问该实例时用的地址：绑 0.0.0.0/:: 时走 127.0.0.1。"""
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _public_ip(cfg) -> str:
    """被测程序该用的地址：绑 127.x 时如实给 127.x（给内网 IP 反而连不上）。"""
    host = (cfg.host or "").strip()
    if host.startswith("127.") or host == "localhost":
        return "127.0.0.1"
    return get_host_ip(cfg.host)


def _control_url(cfg, path: str, query: str = "") -> str:
    return f"http://{_loopback_host(cfg)}:{int(cfg.port)}{path}{query}"


def _fetch(cfg, path: str, query: str = "", timeout: float = 5.0) -> dict:
    """回环读取实例的控制端点（不吞异常：拿不到就让界面显示失败，而不是猜）。"""
    with urllib.request.urlopen(_control_url(cfg, path, query), timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _get_cfg(db: Session, config_id: int) -> m.MockSync:
    cfg = db.query(m.MockSync).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 同步配置不存在")
    return cfg


def _decorate(st: dict, cfg, force: bool = False) -> dict:
    """补充可直接复制的地址与本次 mock 数据摘要（force 用于 start 的响应）。"""
    if not (force or st.get("running")):
        return st
    ip = _public_ip(cfg)
    st.update({
        "host": cfg.host,
        "port": int(cfg.port),
        "running": True,          # start 已过 /health 就绪门才返回，此处为事实
        "ip": ip,
        "provider": cfg.provider,
        "base_url": f"http://{ip}:{int(cfg.port)}",
        "root_name": cfg.root_name,
    })
    try:
        st["data"] = _fetch(cfg, "/data", timeout=5.0)
    except Exception as e:
        st["data_error"] = str(e)
    return st


@router.get("/mock-syncs/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 企微/飞书配置的真实运行状态（仅返回运行中的，契约与其它 mock 一致）"""
    result = {}
    for cfg in db.query(m.MockSync).all():
        st = mm.status_sync(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-syncs/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    cfg = _get_cfg(db, config_id)
    return _decorate(mm.status_sync(cfg), cfg)


@router.post("/mock-syncs/{config_id}/start")
def start_sync(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动实例：就绪(/health)后才算成功，失败如实报错"""
    cfg = _get_cfg(db, config_id)
    with audit_action(
        kind="mock_sync_start",
        title=f"启动 Mock {cfg.provider} · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_sync(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    return _decorate(result, cfg, force=True)


@router.post("/mock-syncs/{config_id}/stop")
def stop_sync(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = _get_cfg(db, config_id)
    with audit_action(
        kind="mock_sync_stop",
        title=f"停止 Mock {cfg.provider} · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_sync(cfg)
        except mm.MockError as e:
            raise HTTPException(e.status, e.message)


@router.get("/mock-syncs/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例的调用留痕：被测程序打过哪些接口、带什么参数、返回几条、耗时多少。"""
    cfg = _get_cfg(db, config_id)
    if not mm.status_sync(cfg)["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    try:
        return {"running": True, **_fetch(cfg, "/log", timeout=3.0)}
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}


@router.get("/mock-syncs/{config_id}/data")
def get_data(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取**本次 mock 出来的数据**（部门树、人员样例、计数、预期同步结果）。"""
    cfg = _get_cfg(db, config_id)
    if not mm.status_sync(cfg)["running"]:
        return {"running": False, "message": "实例未运行，无法读取本次 mock 数据"}
    try:
        return {"running": True, **_fetch(cfg, "/data")}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取本次 mock 数据失败: {e}")


@router.get("/mock-syncs/{config_id}/users")
def get_users(
    config_id: int,
    page: int = 1,
    size: int = 20,
    keyword: str = "",
    dept_id: str = "",
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """分页浏览本次 mock 出来的人员（后端代理，避免浏览器直连实例产生跨域）。"""
    cfg = _get_cfg(db, config_id)
    if not mm.status_sync(cfg)["running"]:
        return {"running": False, "total": 0, "page": page, "size": size, "list": [],
                "message": "实例未运行"}
    query = f"?page={page}&size={size}&keyword={keyword}&dept_id={dept_id}"
    try:
        return {"running": True, **_fetch(cfg, "/users", query)}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取人员列表失败: {e}")


@router.get("/mock-syncs/{config_id}/guide")
def get_guide(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """生成「把 sso-service 接到这个 Mock」的接入说明（只产出文本）。"""
    cfg = _get_cfg(db, config_id)
    provider = str(cfg.provider or "wecom")
    label = "企业微信" if provider == "wecom" else "飞书"

    st = mm.status_sync(cfg)
    running = bool(st.get("running"))
    ip = _public_ip(cfg)
    base = f"http://{ip}:{int(cfg.port)}"

    facts: dict = {}
    if running:
        try:
            facts = _fetch(cfg, "/config", timeout=3.0)
        except Exception as e:
            facts = {"_error": str(e)}

    apis = []
    for method, path, name, note in _GUIDE_APIS.get(provider, []):
        curl = (f'curl -X POST "{base}{path}" -H "Content-Type: application/json" -d \'{{}}\''
                if method == "POST" else f'curl "{base}{path}"')
        apis.append({"method": method, "path": path, "name": name, "note": note, "curl": curl})

    if provider == "wecom":
        token_curl = (
            f'curl -X POST "{base}{WECOM_PATHS["token"]}" -H "Content-Type: application/json" '
            f'-d \'{{"corpid":"{cfg.corp_id}","corpsecret":"{cfg.app_secret}"}}\'   # 应用 token（拉部门）\n'
            f'curl -X POST "{base}{WECOM_PATHS["token"]}" -H "Content-Type: application/json" '
            f'-d \'{{"corpid":"{cfg.corp_id}","corpsecret":"{cfg.sync_secret}"}}\'   # 同步 token（拉成员）'
        )
        replace_hint = (
            "把 sso-service 里的企微接口地址全部换到本实例（注意是 http）：\n"
            f"  https://qyapi.weixin.qq.com         →  {base}\n"
            f"  https://open.weixin.qq.com          →  {base}\n"
            f"  https://login.work.weixin.qq.com    →  {base}\n"
            "对应环境变量：WECOM_TOKEN_URL / WECOM_GET_DEPARTMENT_LIST_URL / "
            "WECOM_GET_USER_LIST_URL / WECOM_GET_USER_ID_URL / WECOM_GET_USER_INFO_URL / "
            "WECOM_GET_USER_NAME_URL / WECOM_TARGET_URL_OAUTH / WECOM_TARGET_URL_SSO"
        )
    else:
        token_curl = (
            f'curl -X POST "{base}{FEISHU_PATHS["token"]}" -H "Content-Type: application/json" '
            f'-d \'{{"app_id":"{cfg.app_id}","app_secret":"{cfg.app_secret}"}}\''
        )
        replace_hint = (
            "登录链路可换到本实例：\n"
            f"  SSO_TARGET_URL            →  {base}{FEISHU_PATHS['authorize']}\n"
            f"  FEISHU_TOKEN_URL          →  {base}{FEISHU_PATHS['oauth_token']}\n"
            f"  FEISHU_GET_USER_INFO_URL  →  {base}{FEISHU_PATHS['user_info']}\n"
            "⚠ 通讯录同步**不可**改指向：sso-service 的飞书同步接口地址写死在 open.feishu.cn，"
            "本 Mock 的部门/成员接口只能用 curl 或自建脚本做契约对拍。"
        )

    warnings: list[str] = []
    if not running:
        warnings.insert(0, "实例当前未运行：下面的地址暂时不可达，请先启动实例再按说明接入。")
    if provider == "feishu":
        warnings.append("飞书目录同步仍会访问真实飞书：sso-service 的 feishu.ts 把通讯录地址写死了，"
                        "本实例只可接管登录链路（或用于对拍接口形状）。")
    if cfg.require_token:
        shown = "corpsecret / access_token" if provider == "wecom" else "app_secret / Bearer token"
        warnings.append(f"已开启凭证校验：业务接口必须带合法 {shown}，否则按厂商约定报错。")
    if (cfg.error_rate or 0) > 0:
        warnings.append(f"故障注入已开启（{cfg.error_rate:.0%}）：接口会随机失败，用于验证重试；"
                        "对拍数据正确性前请先关掉。")
    if (cfg.latency_ms or 0) > 0:
        warnings.append(f"已注入 {cfg.latency_ms}ms 延迟：用于验证超时，不是真实性能。")
    if provider == "wecom" and (cfg.visible_ratio or 1) < 1:
        warnings.append(f"应用可见范围 {cfg.visible_ratio:.0%}：部门列表只返回可见部门，"
                        "只属于不可见部门的成员在同步时会被丢弃（/data 的 expected 给出预期值）。")

    scope_notes = ([
        "模拟的是企业微信「通讯录 + 登录」原生接口，sso-service 的 wecom provider 可直接指向本实例。",
        "两类凭证不可对调：应用 secret 换的 token 只能拉**可见部门**，通讯录同步 secret 换的 token "
        "才能拉**全量成员**；对调会得到 40014 / 60011（本 Mock 与真企微一致）。",
        "错误一律 HTTP 200 + errcode ≠ 0（真企微的约定）；连续调 /gettoken 不会限流。",
        "未实现：通讯录变更回调、应用管理、外部联系人、消息推送——这些不影响成员同步。",
    ] if provider == "wecom" else [
        "登录链路是 sso-service feishu provider 的原生接口，可直接指向本实例。",
        "同步链路**不能**指向本实例（feishu.ts 写死 open.feishu.cn），仅用于契约对拍："
        "token/部门/成员三个接口的形状与分页语义与真实飞书一致。",
        "业务错误为 HTTP 200 + code ≠ 0；tenant/user access_token 无效是 HTTP 400 + code 99991663，"
        "与真实飞书一致，可用于验证被测程序的错误分支。",
        "未实现：事件订阅、通讯录权限申请、批量接口——不影响登录与对拍。",
    ])

    return {
        "instance": {
            "id": cfg.id, "name": cfg.name, "provider": provider, "provider_label": label,
            "host": cfg.host, "port": int(cfg.port), "running": running, "ip": ip,
            "base_url": base, "root_name": cfg.root_name,
            "user_count": cfg.user_count, "dept_count": cfg.dept_count,
            "dept_depth": cfg.dept_depth, "seed": cfg.seed,
            "corp_id": cfg.corp_id if provider == "wecom" else "",
            "agent_id": cfg.agent_id if provider == "wecom" else "",
            "app_id": cfg.app_id if provider == "feishu" else "",
        },
        "facts": facts,
        "replace_hint": replace_hint,
        "token_curl": token_curl,
        "apis": apis,
        "counts": (facts.get("counts") or {}),
        "expected": (facts.get("expected") or {}),
        "scope_notes": scope_notes,
        "warnings": warnings,
        "generated_at": facts.get("generated_at", ""),
    }
