"""Mock OAuth 2.0 IdP 运行控制 + FastGPT SSO 接入说明。

对外只给**具体内网 IP:端口**（get_host_ip() 探测），因为 fastgpt-sso 是从它自己的
网络命名空间访问过来；平台自己读控制端点时走回环地址。

控制端点（/config /log /users）只服务 GET，是平台回环读取的观测面；
被测协议是 /oauth/authorize、/oauth/token、/oauth/userinfo。

本模块只产出文本：接入说明给的是可直接复制的 FastGPT SSO 环境变量、授权 URL 与
curl；平台不 SSH、不 kubectl、不修改任何目标环境。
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
from .mock_tools import get_host_ip  # 复用内网 IP 探测（纯函数，无副作用）

router = APIRouter()


def _loopback_host(cfg) -> str:
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _control_url(cfg, path: str) -> str:
    return f"http://{_loopback_host(cfg)}:{int(cfg.port)}{path}"


def _fetch(cfg, path: str, timeout: float = 5.0) -> dict:
    with urllib.request.urlopen(_control_url(cfg, path), timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _users(cfg) -> list[dict]:
    try:
        data = json.loads(str(getattr(cfg, "users_json", "") or "[]"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _fastgpt_params(cfg, base: str) -> dict:
    """FastGPT SSO 对接的 6 个核心参数（client_secret 是 mock 假凭证，按使用者要求暴露）。"""
    return {
        "OAUTH2_AUTHORIZE_URL": f"{base}/oauth/authorize",
        "OAUTH2_CLIENT_ID": str(getattr(cfg, "client_id", "") or ""),
        "OAUTH2_CLIENT_SECRET": str(getattr(cfg, "client_secret", "") or ""),
        "OAUTH2_TOKEN_URL": f"{base}/oauth/token",
        "OAUTH2_USER_INFO_URL": f"{base}/oauth/userinfo",
        "OAUTH2_USERNAME_MAP": "data.username",
    }


def _decorate(st: dict, cfg, force: bool = False) -> dict:
    """补充可直接复制给 fastgpt-sso 的地址与用户列表。

    force=True 用于 start 的响应：start_* 返回 {status:"started", pid, host, port}
    **不带 running 字段**，而调用方刚拿到 "started" 就要去复制地址。
    """
    if not (force or st.get("running")):
        return st
    ip = get_host_ip(cfg.host)
    base = f"http://{ip}:{int(cfg.port)}"
    st["host"] = cfg.host
    st["port"] = int(cfg.port)
    st["running"] = True          # start 已过 /health 就绪门才返回，此处为事实
    st["ip"] = ip
    st["base_url"] = base
    st["client_id"] = cfg.client_id
    st["default_user"] = cfg.default_user
    st["users"] = [{"username": u.get("username"), "name": u.get("memberName") or u.get("name"),
                    "contact": u.get("contact") or u.get("email")} for u in _users(cfg)]
    st["endpoints"] = {
        "authorize": f"{base}/oauth/authorize",
        "token": f"{base}/oauth/token",
        "userinfo": f"{base}/oauth/userinfo",
    }
    st["fastgpt_sso_config"] = _fastgpt_params(cfg, base)
    st["params_endpoint"] = f"{base}/fastgpt-sso-config"
    # 状态轮询只返回台账信息，不再每次 fetch /config：前端每 3s 轮询一次，
    # 旧实现会持续建立回环连接，曾把 mock 的 keep-alive 线程堆到 170+ 后拖死。
    # 需要用户/端点详情时走 /data（打开数据弹窗时读一次）。
    return st


@router.get("/mock-oauth2s/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock OAuth2 配置的真实运行状态（仅返回运行中的，契约与其它 mock 一致）"""
    result = {}
    for cfg in db.query(m.MockOAuth2).all():
        st = mm.status_oauth2(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-oauth2s/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    return _decorate(mm.status_oauth2(cfg), cfg)


@router.post("/mock-oauth2s/{config_id}/start")
def start_oauth2(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock OAuth2 IdP：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    with audit_action(
        kind="mock_oauth2_start",
        title=f"启动 Mock OAuth2 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_oauth2(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    return _decorate(result, cfg, force=True)


@router.post("/mock-oauth2s/{config_id}/stop")
def stop_oauth2(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    with audit_action(
        kind="mock_oauth2_stop",
        title=f"停止 Mock OAuth2 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_oauth2(cfg)
        except mm.MockError as e:
            raise HTTPException(e.status, e.message)


@router.get("/mock-oauth2s/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例调用留痕：authorize / token / userinfo 的命中情况与本次登录用户。"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    st = mm.status_oauth2(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    try:
        return {"running": True, **_fetch(cfg, "/log", timeout=3.0)}
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}


@router.get("/mock-oauth2s/{config_id}/users")
def get_users(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例当前扮演的 mock 用户（来自 /config；不在平台侧留副本以免漂移）。"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    st = mm.status_oauth2(cfg)
    if not st["running"]:
        return {"running": False, "users": _users(cfg)}
    try:
        return {"running": True, **_fetch(cfg, "/config", timeout=3.0)}
    except Exception as e:
        return {"running": True, "message": f"读取实例配置失败: {e}", "users": _users(cfg)}


@router.get("/mock-oauth2s/{config_id}/params")
def get_params(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """返回 FastGPT SSO 对接所需的 6 个核心参数（含 mock 的 client_secret）。

    平台接口直接给出平台探测到的内网 IP，避免回环地址（127.0.0.1）被复制到目标环境。
    """
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    base = f"http://{get_host_ip(cfg.host)}:{int(cfg.port)}"
    running = bool(mm.status_oauth2(cfg).get("running"))
    return {
        "running": running,
        "base_url": base,
        "params_endpoint": f"{base}/fastgpt-sso-config",
        **_fastgpt_params(cfg, base),
    }


@router.get("/mock-oauth2s/{config_id}/data")
def get_data(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例数据：用户、端点、六项参数、协议留痕，以及每个用户登录后会返回的 userinfo。"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")

    ip = get_host_ip(cfg.host)
    base = f"http://{ip}:{int(cfg.port)}"
    users = _users(cfg)

    def _authorize_url(user: str) -> str:
        from urllib.parse import urlencode
        query = urlencode({
            "redirect_uri": f"{base}/oauth/callback-demo",
            "client_id": cfg.client_id or "",
            "response_type": "code",
            "scope": cfg.scope or "",
            "user": user,
        })
        return f"{base}/oauth/authorize?{query}"

    payload = {
        "running": bool(mm.status_oauth2(cfg).get("running")),
        "instance": {
            "id": cfg.id, "name": cfg.name, "host": cfg.host, "port": int(cfg.port),
            "ip": ip, "base_url": base,
            "client_id": cfg.client_id, "default_user": cfg.default_user,
            "scope": cfg.scope, "token_ttl": cfg.token_ttl, "code_ttl": cfg.code_ttl,
            "require_secret": bool(cfg.require_secret),
        },
        "users": [
            {
                "username": u.get("username"),
                "memberName": u.get("memberName") or u.get("name"),
                "contact": u.get("contact") or u.get("email"),
                "avatar": u.get("avatar") or "",
                "authorize_url": _authorize_url(str(u.get("username") or "")),
            }
            for u in users
        ],
        "endpoints": {
            "authorize": f"{base}/oauth/authorize",
            "token": f"{base}/oauth/token",
            "userinfo": f"{base}/oauth/userinfo",
            "params": f"{base}/fastgpt-sso-config",
        },
        "fastgpt_sso_config": _fastgpt_params(cfg, base),
        "expected": [
            {
                "username": u.get("username"),
                "userinfo": {
                    "sub": u.get("username"),
                    "data": {
                        "username": u.get("username"),
                        "name": u.get("memberName") or u.get("name") or u.get("username"),
                        "email": u.get("contact") or u.get("email"),
                        "avatar": u.get("avatar") or "",
                    },
                },
            }
            for u in users
        ],
        "log": {"entries": [], "counts": {}},
    }

    if payload["running"]:
        try:
            payload["facts"] = _fetch(cfg, "/config", timeout=3.0)
        except Exception as e:
            payload["facts_error"] = str(e)
        try:
            payload["log"] = _fetch(cfg, "/log", timeout=3.0)
        except Exception as e:
            payload["log_error"] = str(e)

    return payload


@router.get("/mock-oauth2s/{config_id}/authorize-url")
def get_authorize_url(
    config_id: int,
    user: str = Query("", description="指定本次登录的 mock 用户名；空=default_user"),
    redirect_uri: str = Query("", description="回调地址；空=使用示例地址"),
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """生成一个可直接在浏览器打开的授权 URL（用于手工验证/联调）。"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")
    ip = get_host_ip(cfg.host)
    callback = redirect_uri.strip() or f"http://{ip}:{int(cfg.port)}/oauth/callback-demo"
    from urllib.parse import urlencode
    params = {
        "redirect_uri": callback,
        "client_id": cfg.client_id or "",
        "response_type": "code",
        "scope": cfg.scope or "",
    }
    chosen = user.strip() or cfg.default_user or ""
    if chosen:
        params["user"] = chosen
    return {
        "url": f"http://{ip}:{int(cfg.port)}/oauth/authorize?{urlencode(params)}",
        "redirect_uri": callback,
        "user": chosen,
    }


@router.get("/mock-oauth2s/{config_id}/guide")
def get_guide(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """生成「把 FastGPT SSO 接到这个 Mock OAuth2」的接入说明（只产出文本）。"""
    cfg = db.query(m.MockOAuth2).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock OAuth2 配置不存在")

    st = mm.status_oauth2(cfg)
    running = bool(st.get("running"))
    ip = get_host_ip(cfg.host)
    base = f"http://{ip}:{int(cfg.port)}"
    users = _users(cfg)

    facts: dict = {}
    if running:
        try:
            facts = _fetch(cfg, "/config", timeout=3.0)
        except Exception as e:
            facts = {"_error": str(e)}

    sso_env = {
        "SSO_PROVIDER": "oauth2",
        "AUTH_TOKEN": "fastgpt-sso",
        "OAUTH2_AUTHORIZE_URL": f"{base}/oauth/authorize",
        "OAUTH2_TOKEN_URL": f"{base}/oauth/token",
        "OAUTH2_USER_INFO_URL": f"{base}/oauth/userinfo",
        "OAUTH2_CLIENT_ID": cfg.client_id or "",
        "OAUTH2_CLIENT_SECRET": cfg.client_secret or "",
        "OAUTH2_SCOPE": cfg.scope or "",
        "OAUTH2_USERNAME_MAP": "data.username",
        "OAUTH2_MEMBER_NAME_MAP": "data.name",
        "OAUTH2_CONTACT_MAP": "data.email",
        "OAUTH2_AVATAR_MAP": "data.avatar",
    }

    authorize_url = (
        f"{base}/oauth/authorize?redirect_uri=<你的回调地址>"
        f"&client_id={cfg.client_id or ''}&response_type=code&scope={cfg.scope or ''}"
    )
    curl_flow = (
        f'# 1) 浏览器打开授权页（自动 302 回 redirect_uri，带 code；追加 &user=<用户名> 可切换账号）\n'
        f'curl -i "{base}/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%2Fcb'
        f'&client_id={cfg.client_id or ""}&response_type=code&user={cfg.default_user or ""}"\n\n'
        f'# 2) 用回调里的 code 换 token\n'
        f'curl -s -X POST "{base}/oauth/token" \\\n'
        f'  -H "Content-Type: application/x-www-form-urlencoded" \\\n'
        f'  -d "grant_type=authorization_code&code=<CODE>&client_id={cfg.client_id or ""}'
        f'&client_secret={cfg.client_secret or ""}&redirect_uri=http%3A%2F%2Flocalhost%2Fcb"\n\n'
        f'# 3) 用 access_token 取用户信息\n'
        f'curl -s "{base}/oauth/userinfo" -H "Authorization: Bearer <ACCESS_TOKEN>"'
    )

    warnings: list[str] = []
    if not running:
        warnings.insert(0, "实例当前未运行：下面的地址暂时不可达，请先启动实例再按说明接入。")
    if cfg.require_secret:
        warnings.append("已开启 client_secret 校验：/oauth/token 必须带 OAUTH2_CLIENT_SECRET。")
    if not users:
        warnings.append("users_json 为空或解析失败：实例会回落到内置的 qa-user / qa-user-2。")

    return {
        "instance": {
            "id": cfg.id, "name": cfg.name, "host": cfg.host, "port": int(cfg.port),
            "running": running, "ip": ip, "base_url": base,
            "client_id": cfg.client_id, "client_secret": cfg.client_secret,
            "scope": cfg.scope, "default_user": cfg.default_user,
            "token_ttl": cfg.token_ttl, "code_ttl": cfg.code_ttl,
            "require_secret": bool(cfg.require_secret),
        },
        "facts": facts,
        "users": users,
        "endpoints": {
            "authorize": f"{base}/oauth/authorize",
            "token": f"{base}/oauth/token",
            "userinfo": f"{base}/oauth/userinfo",
            "userinfo_alias": f"{base}/api/user",
        },
        "fastgpt_sso_env": sso_env,
        "fastgpt_sso_required": _fastgpt_params(cfg, base),
        "mock_params_endpoint": f"{base}/fastgpt-sso-config",
        "authorize_url_template": authorize_url,
        "user_switch_hint": "在授权 URL 上追加 &user=<username> 即可切换本次登录的 mock 用户。",
        "curl_flow": curl_flow,
        "pro_env_command": (
            "kubectl set env deployment/fastgpt-pro -n default "
            "EXTERNAL_USER_SYSTEM_BASE_URL=http://fastgpt-sso.default:3000 "
            "EXTERNAL_USER_SYSTEM_AUTH_TOKEN=fastgpt-sso"
        ),
        "scope_notes": [
            "本 Mock 只覆盖 OAuth2 授权码登录；用户/组织同步接口（/user/list、/org/list）"
            "需另外配置 LDAP/钉钉/企微等同步 provider。",
            "FastGPT 侧由 fastgpt-sso 的 oauth2 provider 消费；把上面的 fastgpt_sso_env "
            "填入 SSO 部署配置（fastgpt-help 的 SSO 向导或 helm values）即可。",
        ],
        "warnings": warnings,
        "generated_at": facts.get("started_at") if isinstance(facts, dict) else None,
    }
