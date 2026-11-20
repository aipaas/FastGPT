"""Mock 钉钉 Server 运行控制（镜像 mock_ldap.py）+ 本次 mock 数据 + 接入说明。

地址说明：被测的同步程序必须从它自己的网络命名空间访问过来，因此对外只能给
**具体内网 IP:端口**（get_host_ip() 探测），不能是 0.0.0.0 / 127.0.0.1。
平台自己读实例控制端点时走 _loopback_host（绑 0.0.0.0 时用 127.0.0.1）。

控制端点（/config /data /log /users）只服务 GET，是平台回环读取的观测面，
不参与被测协议；被测协议是另一组路径（/v1.0/*、/topapi/*、/gettoken）。

本模块**只产出文本**：接入说明给的是「把哪两个域名换成什么」与可直接复制的 curl，
平台不 SSH、不 kubectl、不 helm、不修改任何目标环境。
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

# 被测程序最常用的几个接口（接入说明里按它生成 curl；与服务端 route_dingtalk 同源）
# 2026-10-10 按真实钉钉对拍校准：删掉了 3 个**真钉钉并不存在**的 v1.0 路径
# （/v1.0/contact/departments、/v1.0/contact/users、/v1.0/contact/users/count，
#  实测均返回 InvalidAction.NotFound），并补上同步一定会调的 getbyunionid。
_GUIDE_APIS = [
    ("GET", "/gettoken?appkey={app_key}&appsecret={app_secret}", "获取 access_token（旧版）", "返回 access_token / expires_in"),
    ("POST", "/v1.0/oauth2/accessToken", "获取 access_token（v1.0）", "body: {appKey, appSecret}"),
    ("POST", "/topapi/v2/department/listsub", "获取子部门列表（旧版）", "body: {dept_id}；每项只有 5 个字段"),
    ("POST", "/topapi/v2/department/get", "获取部门详情（旧版）", "body: {dept_id}；19 字段，与 listsub 不同形状"),
    ("POST", "/topapi/v2/user/list", "获取部门用户详情（旧版）", "body: {dept_id, cursor, size}；cursor 必填，缺了报 errcode 40"),
    ("POST", "/topapi/v2/user/get", "获取用户详情（旧版）", "body: {userid}；比 user/list 多 create_time/role_list/leader_in_dept"),
    ("POST", "/topapi/user/getbyunionid", "unionid 换 userid（旧版）", "body: {unionid}；result 是扁平 {contact_type, userid}"),
    ("POST", "/topapi/user/listid", "获取部门 userid 列表（旧版）", "body: {dept_id}"),
    ("POST", "/topapi/user/count", "获取员工人数（旧版）", "body: {only_active}"),
    ("GET", "/v1.0/contact/users/{unionId}", "获取用户详情（v1.0）", "按 unionId 查（不是 userId）"),
    ("GET", "/oauth2/auth?client_id={app_key}&redirect_uri=&state=", "登录授权页（浏览器打开）",
     "选一个 mock 成员 → 302 回 redirect_uri 并带 code + state"),
    ("POST", "/v1.0/oauth2/userAccessToken", "code 换用户级 accessToken",
     "body: {clientId, clientSecret, code, grantType}；code 一次性，5 分钟过期"),
    ("GET", "/v1.0/contact/users/me", "取当前登录用户信息",
     "头 x-acs-dingtalk-access-token（用户级 token）；返回 unionId/nick/mobile/email"),
]


def _loopback_host(cfg) -> str:
    """平台自己访问该实例时用的地址：绑 0.0.0.0/:: 时走 127.0.0.1。"""
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _control_url(cfg, path: str, query: str = "") -> str:
    return f"http://{_loopback_host(cfg)}:{int(cfg.port)}{path}{query}"


def _fetch(cfg, path: str, query: str = "", timeout: float = 5.0) -> dict:
    """回环读取实例的控制端点。

    与 mock_ldap 一致：**不吞异常**。/config /data 是「接入说明」与「本次 mock 数据」
    的事实来源，拿不到就说明界面会基于猜的值展示，那比重试失败严重得多。
    """
    with urllib.request.urlopen(_control_url(cfg, path, query), timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _decorate(st: dict, cfg, force: bool = False) -> dict:
    """补充可直接复制的地址与本次 mock 数据摘要。

    force=True 用于 start 的响应：start_* 返回的契约是 {status:"started", pid, host, port}
    **不带 running 字段**。调用方刚拿到 "started" 就要去复制地址，故这里补上。
    """
    if not (force or st.get("running")):
        return st
    ip = get_host_ip(cfg.host)
    st["host"] = cfg.host
    st["port"] = int(cfg.port)
    st["running"] = True          # start 已过 /health 就绪门才返回，此处为事实
    st["ip"] = ip
    st["base_url"] = f"http://{ip}:{int(cfg.port)}"
    st["app_key"] = cfg.app_key
    st["root_name"] = cfg.root_name
    # 顺带把本次 mock 的数据摘要带回去：界面要显示"生成了几个部门/用户"，
    # 这份摘要只有实例自己知道（数据是它按 seed 生成的），平台不留副本以免漂移。
    try:
        st["data"] = _fetch(cfg, "/data", timeout=5.0)
    except Exception as e:
        st["data_error"] = str(e)
    return st


@router.get("/mock-dingtalks/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 钉钉配置的真实运行状态（仅返回运行中的，契约与其它 mock 一致）"""
    result = {}
    for cfg in db.query(m.MockDingtalk).all():
        st = mm.status_dingtalk(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-dingtalks/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 钉钉 Server 的真实运行状态（运行中附带可复制地址与数据摘要）"""
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    return _decorate(mm.status_dingtalk(cfg), cfg)


@router.post("/mock-dingtalks/{config_id}/start")
def start_dingtalk(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """启动 Mock 钉钉 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    with audit_action(
        kind="mock_dingtalk_start",
        title=f"启动 Mock 钉钉 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            result = mm.start_dingtalk(cfg)
        except mm.MockError as e:
            raise HTTPException(status_code=e.status, detail=e.message)
    return _decorate(result, cfg, force=True)


@router.post("/mock-dingtalks/{config_id}/stop")
def stop_dingtalk(
    config_id: int,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
):
    """停止 Mock 钉钉 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    with audit_action(
        kind="mock_dingtalk_stop",
        title=f"停止 Mock 钉钉 · {cfg.name or cfg.id}",
        target=str(cfg.name or cfg.id),
        operator=user.get("name") or "",
    ):
        try:
            return mm.stop_dingtalk(cfg)
        except mm.MockError as e:
            raise HTTPException(e.status, e.message)


@router.get("/mock-dingtalks/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例的调用留痕：被测程序打过哪些接口、带什么参数、返回几条、耗时多少。

    这是本功能唯一的"黑盒观测面"：同步程序到底连上来没有、翻了几页、有没有走到
    「获取 access_token」，只能从这里看出来（客户端不会告诉你它发了什么）。
    """
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    st = mm.status_dingtalk(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    try:
        return {"running": True, **_fetch(cfg, "/log", timeout=3.0)}
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}


@router.get("/mock-dingtalks/{config_id}/data")
def get_data(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取**本次 mock 出来的数据**（部门树、人员样例、计数、边界用例）。

    刻意不落库：数据是实例按 seed 生成的，平台侧存一份副本就会出现
    "库里说 20 个、实例里其实是 21 个"的漂移，而这种漂移只能靠人比对才发现。
    """
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    st = mm.status_dingtalk(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无法读取本次 mock 数据"}
    try:
        return {"running": True, **_fetch(cfg, "/data")}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取本次 mock 数据失败: {e}")


@router.get("/mock-dingtalks/{config_id}/users")
def get_users(
    config_id: int,
    page: int = 1,
    size: int = 20,
    keyword: str = "",
    dept_id: str = "",
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """分页浏览本次 mock 出来的人员（后端代理，避免浏览器直连实例产生跨域）。

    与 /data 的关系：/data 给摘要（计数 + 前 20 条样例），/users 给全量翻页。
    """
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")
    if not mm.status_dingtalk(cfg)["running"]:
        return {"running": False, "total": 0, "page": page, "size": size, "list": [],
                "message": "实例未运行"}
    query = f"?page={page}&size={size}&keyword={keyword}&dept_id={dept_id}"
    try:
        return {"running": True, **_fetch(cfg, "/users", query)}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"读取人员列表失败: {e}")


@router.get("/mock-dingtalks/{config_id}/guide")
def get_guide(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """生成「把被测同步程序接到这个 Mock 钉钉」的接入说明（只产出文本）。

    内容：可复制的 Base URL、域名替换规则、主要接口的 curl、以及覆盖范围
    （通讯录同步 + OAuth 登录闭环；真实钉钉的事件回调不在本 mock 内）。
    平台不连接、不修改、不部署任何目标环境。
    """
    cfg = db.query(m.MockDingtalk).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 钉钉配置不存在")

    st = mm.status_dingtalk(cfg)
    running = bool(st.get("running"))
    ip = get_host_ip(cfg.host)
    base = f"http://{ip}:{int(cfg.port)}"

    facts: dict = {}
    if running:
        try:
            facts = _fetch(cfg, "/config", timeout=3.0)
        except Exception as e:
            facts = {"_error": str(e)}

    apis = []
    for method, path, name, note in _GUIDE_APIS:
        full = path.replace("{app_key}", cfg.app_key or "").replace("{app_secret}", cfg.app_secret or "")
        curl = (f'curl -X POST "{base}{full}" -H "Content-Type: application/json" -d \'{{}}\''
                if method == "POST" else f'curl "{base}{full}"')
        apis.append({"method": method, "path": full, "name": name, "note": note, "curl": curl})

    warnings: list[str] = []
    if not running:
        warnings.insert(0, "实例当前未运行：下面的地址暂时不可达，请先启动实例再按说明接入。")
    if cfg.require_token:
        warnings.append("已开启 access_token 校验：业务接口必须带 /gettoken 返回的那串 token"
                        "（?access_token= 或 x-acs-dingtalk-access-token），否则一律 401。")
    if (cfg.error_rate or 0) > 0:
        warnings.append(f"故障注入已开启（{cfg.error_rate:.0%}）：接口会随机失败，用于验证重试；"
                        "对拍数据正确性前请先关掉。")
    if (cfg.latency_ms or 0) > 0:
        warnings.append(f"已注入 {cfg.latency_ms}ms 延迟：用于验证超时，不是真实性能。")

    return {
        "instance": {
            "id": cfg.id, "name": cfg.name, "host": cfg.host, "port": int(cfg.port),
            "running": running, "ip": ip, "base_url": base,
            "app_key": cfg.app_key, "root_name": cfg.root_name,
            "user_count": cfg.user_count, "dept_count": cfg.dept_count,
            "dept_depth": cfg.dept_depth, "seed": cfg.seed,
        },
        "facts": facts,
        "replace_hint": (
            "把同步程序里的钉钉域名换成上面的 Base URL（注意是 http，不是 https）：\n"
            f"  https://oapi.dingtalk.com  →  {base}\n"
            f"  https://api.dingtalk.com   →  {base}\n"
            f"  https://login.dingtalk.com →  {base}   （登录授权页）"
        ),
        "token_curl": f'curl "{base}/gettoken?appkey={cfg.app_key}&appsecret={cfg.app_secret}"',
        "apis": apis,
        "counts": (facts.get("counts") or {}),
        "scope_notes": [
            "模拟两段：①「通讯录同步」类接口：部门列表/详情、部门成员、用户详情、员工数、"
            "access_token；②「登录」类接口：授权页、code 换用户 token、users/me。",
            "登录与同步在同一个实例内闭环：授权页签发的 code 换到的用户，与 /user/list "
            "同步出来的是同一批 mock 成员，最终身份都是 dingtalk-<userid>，不会 40035。",
            "登录的前提是**浏览器能直连 Mock 端口**：授权页由浏览器加载。若浏览器不在内网、"
            "或只放行了平台端口，登录页会打不开——这不是 mock 的问题，真钉钉授权页是公网可达的。",
            "一键对接会同时改这 5 个变量并指向同一个实例：SSO_TARGET_URL（选人页）、"
            "DINGTALK_OAUTH_TOKEN_URL / DINGTALK_TOKEN_URL（code 换 token）、"
            "DINGTALK_GET_USER_INFO_URL（users/me）、DINGTALK_APP_ACCESS_TOKEN_URL（同步 token）、"
            "DINGTALK_TOPAPI_BASE_URL（通讯录）。",
            "真实钉钉的事件回调（通讯录变更回调）不在范围内。",
            "未实现的接口会返回 404 且带 mock.notImplemented，并在「调用留痕」里留一条，"
            "正好用来看同步程序还依赖了哪些接口。",
        ],
        "warnings": warnings,
        "generated_at": facts.get("generated_at", ""),
    }
