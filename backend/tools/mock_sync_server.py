#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FastGPT Mock 企业微信 / 飞书 通讯录同步 Server —— SSO「成员同步」验证服务。

一个服务、两种 provider（`--provider wecom|feishu`），各自扮演**厂商原生开放平台**：

  provider=wecom（企业微信）       provider=feishu（飞书）
  ── 同步（sso-service 会调）──    ── 同步（sso-service 会调）──
  POST /cgi-bin/gettoken           POST /open-apis/auth/v3/tenant_access_token/internal
  GET  /cgi-bin/department/list    GET  /open-apis/contact/v3/departments/0/children
  POST /cgi-bin/user/list_id       GET  /open-apis/contact/v3/users/find_by_department
  ── 登录（浏览器/服务端会调）──   ── 登录 ──
  GET  /wwlogin/sso/login          GET  /open-apis/authen/v1/authorize
  GET  /connect/oauth2/authorize   POST /open-apis/authen/v2/oauth/token
  GET  /cgi-bin/auth/getuserinfo   GET  /open-apis/authen/v1/user_info
  POST /cgi-bin/auth/getuserdetail
  GET  /cgi-bin/user/get
  ── 控制面（平台回环读取）──
  GET /health /config /data /log /users /avatars/<id>.svg

━━ 为什么两种 provider 共用一个文件
  同步链路在两家厂商是**同一件事**：拿 token → 拉可见部门 → 拉成员（含部门归属）→
  被测程序按部门建组织、按成员建人。差异只在路径、字段名与可见范围规则上。
  数据生成直接复用 mock_dingtalk_server.build_dingtalk()（同 seed 同数据、同一套
  边界用例），本文件只做「组织树 → 厂商协议字段」的映射，避免第三份数据生成器。

━━ 可见范围（与 sso-service 的 wecom.ts / feishu.ts 逐行对齐）
  · 飞书应用默认全员可见：部门/成员全量下发。
  · 企微按**应用可见范围**取通讯录：
      - `/cgi-bin/department/list` 只返回可见部门（应用 secret 换的 token）；
      - `/cgi-bin/user/list_id` 用**通讯录同步 secret** 换的 token 拉全量成员；
      - sso-service 再把成员 orgs 过滤到可见部门、丢掉只属于不可见部门的成员。
    因此把「一整棵子树」设为不可见（父不可见则子也不可见），visible_ratio 控制比例；
    /data 里的 expected 给出过滤后的预期条数——Mock 若漏了过滤，断言立刻转红。

━━ 与 sso-service 的一处硬限制（飞书同步）
  feishu.ts 里通讯录接口地址是**写死**的（open.feishu.cn），只有登录侧
  SSO_TARGET_URL / FEISHU_TOKEN_URL / FEISHU_GET_USER_INFO_URL 可配。
  所以「一键对接」对企微可同时接管同步与登录，对飞书只能接管登录链路；
  飞书同步接口在本 Mock 上供 curl / 自建脚本做契约对拍（见 /config /data）。
  这是上游代码的事实，不是本 Mock 的取舍。

━━ 入参（平台按配置行逐项透传，`ps` 里能看出这个实例生成的是哪套数据）
  --provider wecom|feishu   --host/--port   --instance-name   --data-dir
  --seed --user-count --dept-count --dept-depth --multi-dept-ratio --inactive-ratio
  --root-name --no-edge-cases
  --page-size --max-page-size --latency-ms --error-rate --require-token
  --visible-ratio            企微可见部门比例（飞书忽略）
  --corp-id --agent-id --sync-secret   企微凭证
  --app-id                   飞书凭证（app secret 共用 --app-secret）
"""

from __future__ import annotations

import argparse
import json
import random
import secrets
import shutil
import sys
import threading
import time
from collections import deque
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import (
    parse_qs, parse_qsl, quote, unquote, urlencode, urlparse, urlunparse,
)

# 复用钉钉 mock 的确定性组织生成器（同 seed 同数据 + 边界用例），
# 本文件只做字段映射。两者同目录，平台启动时 cwd 就是 tools/。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mock_dingtalk_server import build_dingtalk  # noqa: E402

_SERVICE_NAMES = {
    "wecom": "FastGPT Mock 企业微信同步 Server",
    "feishu": "FastGPT Mock 飞书同步 Server",
}
_PROVIDER_LABELS = {"wecom": "企业微信", "feishu": "飞书"}
_VERSION = "1.0.0"
DEFAULT_PORTS = {"wecom": 19006, "feishu": 19007}
_LOG_MAX = 200
_CODE_TTL_S = 300
_TOKEN_TTL_S = 7200

WECOM_PATHS = {
    "token": "/cgi-bin/gettoken",
    "department_list": "/cgi-bin/department/list",
    "user_list": "/cgi-bin/user/list_id",
    "user_id": "/cgi-bin/auth/getuserinfo",
    "user_detail": "/cgi-bin/auth/getuserdetail",
    "user_get": "/cgi-bin/user/get",
    "authorize_oauth": "/connect/oauth2/authorize",
    "authorize_sso": "/wwlogin/sso/login",
}
FEISHU_PATHS = {
    "token": "/open-apis/auth/v3/tenant_access_token/internal",
    "department_list": "/open-apis/contact/v3/departments/0/children",
    "user_list": "/open-apis/contact/v3/users/find_by_department",
    "authorize": "/open-apis/authen/v1/authorize",
    "oauth_token": "/open-apis/authen/v2/oauth/token",
    "user_info": "/open-apis/authen/v1/user_info",
}

# ══════════════════════════════════════════════════════════════════════
# 运行时状态
# ══════════════════════════════════════════════════════════════════════

_ARGS: dict = {}
# 多租户（多企业）配置：由 main() 按 --corp-id 等参数的逗号列表展开。
# 同一 mock 端点服务多个企微租户——与真实企微所有租户共用 qyapi 同一端点的语义一致。
_TENANTS: list = []
_DEPTS: list[dict] = []      # 统一内部形态（deptId/parentId 为厂商字符串 id）
_USERS: list[dict] = []      # 统一内部形态（已剔除离职人员）
_SUMMARY: dict = {}
_PARENT_RAW: dict[str, int] = {}   # 企微部门字符串 id → 数字父部门 id
_INSTANCE = "Mock 同步"
_PORT = 0

_LOG: deque = deque(maxlen=_LOG_MAX)
_LOG_COUNTS: dict[str, int] = {}
_LOG_LOCK = threading.Lock()

# access_token → {"scope": app|sync|both, "expires": ts}
_TOKENS: dict[str, dict] = {}
# 一次性 code / user_ticket → {"userid", "expires"}
_CODES: dict[str, dict] = {}
# 登录换来的 user access_token → userid
_USER_TOKENS: dict[str, dict] = {}
_STATE_LOCK = threading.Lock()


def _service_name() -> str:
    return _SERVICE_NAMES.get(_ARGS.get("provider", "wecom"), "FastGPT Mock 同步 Server")


def _log_event(api: str, method: str, path: str, params: str, status: int,
               count=None, duration_ms: int = 0) -> None:
    entry = {
        "ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "api": api, "method": method, "path": path,
        "params": params[:300] if params else "",
        "status": status, "count": count, "duration_ms": duration_ms,
    }
    with _LOG_LOCK:
        _LOG.append(entry)
        _LOG_COUNTS[api] = _LOG_COUNTS.get(api, 0) + 1


def _log_snapshot() -> dict:
    with _LOG_LOCK:
        return {"running": True, "entries": list(_LOG), "counts": dict(_LOG_COUNTS)}


# ══════════════════════════════════════════════════════════════════════
# 组织数据 → 厂商协议映射
# ══════════════════════════════════════════════════════════════════════

def _subtree_ids(depts: list[dict], root_id: int) -> set[int]:
    ids = {root_id}
    changed = True
    while changed:
        changed = False
        for d in depts:
            if d["parentId"] in ids and d["deptId"] not in ids:
                ids.add(d["deptId"])
                changed = True
    return ids


def _wecom_visible_ids(depts: list[dict], visible_ratio: float, seed: int) -> set[int]:
    """按 visible_ratio 隐藏若干**顶层子树**，保证可见集合对祖先闭合。

    真实企微的应用可见范围总是一棵（或若干棵）完整的子树，不会出现
    「子部门可见、父部门不可见」。这里用整棵子树为单位隐藏，正是为了不让
    被测程序在别的 mock 上养成「父部门可能缺失」的坏假设。
    """
    all_ids = {d["deptId"] for d in depts}
    if visible_ratio >= 1.0 or len(depts) <= 1:
        return all_ids
    top_children = [d for d in depts if d["parentId"] == 1]
    target_hidden = int(round((1.0 - max(0.0, visible_ratio)) * (len(depts) - 1)))
    if target_hidden <= 0 or not top_children:
        return all_ids
    rnd = random.Random(seed + 991)
    rnd.shuffle(top_children)
    hidden: set[int] = set()
    for child in top_children:
        if len(hidden) >= target_hidden:
            break
        hidden.update(_subtree_ids(depts, child["deptId"]))
    hidden.discard(1)   # 根部门永远可见
    return {i for i in all_ids if i not in hidden}


def _build_dataset(provider: str, args: dict) -> tuple[list[dict], list[dict], dict]:
    built = build_dingtalk(
        seed=args["seed"],
        user_count=args["user_count"],
        dept_count=args["dept_count"],
        dept_depth=args["dept_depth"],
        multi_dept_ratio=args["multi_dept_ratio"],
        inactive_ratio=args["inactive_ratio"],
        root_name=args["root_name"],
        edge_cases=args["edge_cases"],
        userid_format=args.get("userid_format", "mock"),
    )
    raw_depts = built["departments"]
    # 两家厂商的通讯录接口都不返回离职/停用人员，故这里直接剔除，避免 Mock 比真实
    # 环境"多出人"。inactive_ratio 仍然保留：它让数据里存在"本应不存在"的账号，
    # 用来验证我们确实没把它们下发。
    raw_users = [u for u in built["users"] if u["active"]]

    if provider == "wecom":
        visible = _wecom_visible_ids(raw_depts, args["visible_ratio"], args["seed"])
        id_map = {d["deptId"]: str(d["deptId"]) for d in raw_depts}
    else:
        visible = {d["deptId"] for d in raw_depts}
        # 飞书根部门的 open_department_id 就是 "0"；sso-service 还会自己补一个
        # id=0 / parentId='' 的「虚拟根部门」，故子部门的 parent 指向 "0"。
        id_map = {d["deptId"]: ("0" if d["deptId"] == 1 else f"od_{d['deptId']}")
                  for d in raw_depts}

    def id_of(raw_id: int) -> str:
        return id_map.get(raw_id, "")

    depts: list[dict] = []
    for d in raw_depts:
        depts.append({
            "deptId": id_of(d["deptId"]),
            "rawId": d["deptId"],
            "rawParent": d["parentId"],
            "name": d["name"],
            "parentId": id_of(d["parentId"]) if d["parentId"] else "",
            "depth": d["depth"],
            "visible": d["deptId"] in visible,
            "isRoot": d["deptId"] == 1,
            "direct": d.get("owningCount", 0),
            "total": d.get("memberCount", 0),
        })

    users: list[dict] = []
    for u in raw_users:
        raw_list = list(u["deptIdList"])
        mapped = [id_of(x) for x in raw_list if x in id_map]
        visible_mapped = [id_of(x) for x in raw_list if x in visible]
        if provider == "wecom":
            user_id = u["userId"]
            # sso-service 的 UserPrefix.WECOM：成员名是 wecom-<userid>
            username = f"wecom-{user_id}"
            will_sync = bool(visible_mapped)
        else:
            # 飞书入口的 user_id 是 open_id 形态
            user_id = "ou_" + u["userId"].replace("mock", "")
            username = f"feishu-{user_id}"    # sso-service 的 UserPrefix.FEISHU
            will_sync = bool(mapped)
        users.append({
            "userId": user_id,
            "rawId": u["userId"],
            "rawDeptIds": raw_list,
            "username": username,
            "name": u["name"],
            "mobile": u["mobile"],
            "email": u["email"],
            "title": u["title"],
            "deptIds": mapped,
            "visibleDeptIds": visible_mapped,
            "will_sync": will_sync,
        })

    dept_name = {d["deptId"]: d["name"] for d in depts}
    synced_users = [u for u in users if u["will_sync"]]
    hidden_depts = [d for d in depts if not d["visible"]]
    counts = {
        "departments": len(depts),
        "departments_visible": sum(1 for d in depts if d["visible"]),
        "departments_hidden": len(hidden_depts),
        "users": len(users),
        "users_synced": len(synced_users),
        "users_dropped": len(users) - len(synced_users),
        "multi_dept_users": sum(1 for u in users if len(u["deptIds"]) > 1),
        "root_only_users": sum(1 for u in users if u["deptIds"] == [id_of(1)]),
        "department_depth_max": max((d["depth"] for d in depts), default=0),
    }
    expected = {
        # 组织数：企微 = 可见部门；飞书 = 除根部门外的部门 + sso 自补的虚拟根部门
        "orgs": counts["departments_visible"] if provider == "wecom" else len(depts),
        "users": counts["users_synced"],
        "hidden_org_ids": [d["deptId"] for d in hidden_depts],
        "dropped_user_ids": [u["username"] for u in users if not u["will_sync"]],
        "username_prefix": "wecom-" if provider == "wecom" else "feishu-",
        "member_name_note": (
            "企微同步走 user/list_id，接口只给 userid，sso-service 的 memberName 也是 "
            "wecom-<userid>；姓名要登录链路取（本 Mock 已实现登录接口）。"
            if provider == "wecom" else
            "飞书同步走 find_by_department，memberName 取接口里的 name，contact 取 "
            "email/mobile，avatar 取 avatar_origin。"
        ),
    }
    summary = {
        "service": _service_name(),
        "version": _VERSION,
        "provider": provider,
        "provider_label": _PROVIDER_LABELS[provider],
        "instance": _INSTANCE,
        "port": _PORT,
        "seed": args["seed"],
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "endpoints": WECOM_PATHS if provider == "wecom" else FEISHU_PATHS,
        "config": {
            "root_name": args["root_name"],
            "user_count": args["user_count"],
            "dept_count": args["dept_count"],
            "dept_depth": args["dept_depth"],
            "multi_dept_ratio": args["multi_dept_ratio"],
            "inactive_ratio": args["inactive_ratio"],
            "edge_cases": args["edge_cases"],
            "visible_ratio": args["visible_ratio"] if provider == "wecom" else 1.0,
            "page_size": args["page_size"],
            "max_page_size": args["max_page_size"],
            "latency_ms": args["latency_ms"],
            "error_rate": args["error_rate"],
            "require_token": args["require_token"],
            "corp_id": args["corp_id"] if provider == "wecom" else "",
            "agent_id": args["agent_id"] if provider == "wecom" else "",
            "app_id": args["app_id"] if provider == "feishu" else "",
        },
        "counts": counts,
        "expected": expected,
        "departments": depts,
        "top_departments": sorted(
            ({"deptId": d["deptId"], "name": d["name"], "total": d["total"]}
             for d in depts),
            key=lambda x: -x["total"],
        )[:10],
        "users_sample": [
            {
                "userId": u["userId"], "username": u["username"], "name": u["name"],
                "mobile": u["mobile"], "email": u["email"], "title": u["title"],
                "deptIds": u["deptIds"],
                "deptNames": [dept_name.get(d, d) for d in u["deptIds"]],
                "will_sync": u["will_sync"],
            }
            for u in users[:20]
        ],
        "edge_cases": [
            "只挂根部门的「无部门」用户（企微仍同步；飞书落在虚拟根部门 0）",
            "无手机号 / 超长姓名 / Unicode+emoji 姓名",
            "同名部门（按名字匹配成员关系的程序会踩到）",
            f"离职人员已不下发（生成比例 {args['inactive_ratio']:.0%}）",
        ] + ([f"应用可见范围 {args['visible_ratio']:.0%}：只属于不可见部门的成员不下发"]
             if provider == "wecom" else []),
        "protocol_notes": _protocol_notes(provider),
    }
    return depts, users, summary


def _protocol_notes(provider: str) -> list[str]:
    if provider == "wecom":
        return [
            "企微部门列表用**应用 secret** 换的 token；成员列表用**通讯录同步 secret** "
            "换的 token（sso-service 分别缓存，不能对调，否则真企微报 40014/60011）。",
            "成员列表是游标分页（next_cursor 为真值继续翻），空串表示最后一页。",
            "所有错误都是 HTTP 200 + errcode ≠ 0（真企微的约定），不用 4xx/5xx 表达业务失败。",
        ]
    return [
        "飞书先取 tenant_access_token，再用 Bearer 调通讯录接口。",
        "部门列表接口 departments/0/children 带 fetch_child=true，一次拿全树，page_token 翻页。",
        "部门 id 用 open_department_id；根部门是 0，子部门形如 od_2。",
        "业务失败是 HTTP 200 + code ≠ 0；token 无效是真 HTTP 400 + code 99991663。",
    ]


# ══════════════════════════════════════════════════════════════════════
# token / code 管理
# ══════════════════════════════════════════════════════════════════════

def _tenant_of_secret(secret: str) -> dict | None:
    """secret → 所属租户（app/sync 两个 secret 均在该租户内才算）。"""
    if not secret:
        return None
    for t in _TENANTS:
        if secret == t["app_secret"] or secret == t["sync_secret"]:
            return t
    return None


def _secret_scope(secret: str) -> str:
    t = _tenant_of_secret(secret)
    if not t:
        return ""
    if secret == t["app_secret"] and secret == t["sync_secret"]:
        return "both"
    if secret == t["sync_secret"]:
        return "sync"
    return "app"


def _issue_token(secret: str) -> str:
    t = _tenant_of_secret(secret) or _TENANTS[0] if _TENANTS else None
    token = f"mock-{_ARGS['provider']}-{secrets.token_hex(8)}"
    with _STATE_LOCK:
        _TOKENS[token] = {"scope": _secret_scope(secret),
                          "tenant": (t or {}).get("corpid", ""),
                          "expires": time.time() + _TOKEN_TTL_S}
    return token


def _token_scope(provided: str) -> str | None:
    with _STATE_LOCK:
        info = _TOKENS.get(provided or "")
        if not info or info["expires"] < time.time():
            return None
        return info["scope"]


def _token_ok(provided: str, need: str = "") -> bool:
    if not _ARGS["require_token"]:
        return True
    scope = _token_scope(provided)
    if not scope:     # 未签发 / 已过期 / 用错 secret 换来的
        return False
    return not need or scope in (need, "both")


def _issue_code(userid: str) -> str:
    code = secrets.token_urlsafe(18)
    with _STATE_LOCK:
        _CODES[code] = {"userid": userid, "expires": time.time() + _CODE_TTL_S}
    return code


def _consume_code(code: str) -> str | None:
    """一次性消费：无论成功与否都立即失效（与真实 OAuth 一致）。"""
    with _STATE_LOCK:
        info = _CODES.pop(code or "", None)
    if not info or info["expires"] < time.time():
        return None
    return info["userid"]


def _issue_user_token(userid: str) -> str:
    token = f"mock-{_ARGS['provider']}-user-{secrets.token_hex(8)}"
    with _STATE_LOCK:
        _USER_TOKENS[token] = {"userid": userid, "expires": time.time() + _TOKEN_TTL_S}
    return token


def _user_of_token(token: str) -> str | None:
    with _STATE_LOCK:
        info = _USER_TOKENS.get(token or "")
        if not info or info["expires"] < time.time():
            return None
        return info["userid"]


def _user_by_id(user_id: str) -> dict | None:
    return next((u for u in _USERS if u["userId"] == user_id), None)


# ══════════════════════════════════════════════════════════════════════
# 成员动态管理面（/admin/members）——模拟入职/离职/调部门后再次同步
# ══════════════════════════════════════════════════════════════════════
# 变更以「覆盖层」落盘到 data_dir/members-overrides.json：seed 重建数据后按
# added/removed/updated 顺序回放，容器重启后变更依然生效（emptyDir 卷内）。

def _overrides_path() -> Path:
    return Path(_ARGS.get("_data_root") or ".") / "members-overrides.json"


def _load_overrides() -> dict:
    p = _overrides_path()
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"added": [], "removed": [], "updated": {}}


def _save_overrides(ov: dict) -> None:
    _overrides_path().write_text(json.dumps(ov, ensure_ascii=False, indent=2), encoding="utf-8")


def _apply_overrides(ov: dict) -> None:
    """seed 重建后回放覆盖层（顺序：removed → updated → added）。"""
    for uid in ov.get("removed", []):
        _USERS[:] = [u for u in _USERS if u["userId"] != uid]
    for uid, fields in (ov.get("updated") or {}).items():
        user = _user_by_id(uid)
        if user:
            user.update(fields)
    for u in ov.get("added", []):
        if not _user_by_id(u["userId"]):
            _USERS.append(dict(u))


def _next_userid() -> str:
    if _ARGS.get("userid_format") == "workcode":
        seq = max((int(u["userId"]) for u in _USERS
                   if u["userId"].isdigit() and len(u["userId"]) == 8), default=77000000)
        return str(seq + 1)
    seqs = [int(u["userId"][4:]) for u in _USERS
            if u["userId"].startswith("mock") and u["userId"][4:].isdigit()]
    return f"mock{max(seqs, default=0) + 1:06d}"


def _recompute_summary() -> None:
    """成员变更后重算 counts/expected 的用户侧字段并重写数据快照。"""
    counts = _SUMMARY.get("counts") or {}
    synced = [u for u in _USERS if u.get("will_sync")]
    counts["users"] = len(_USERS)
    counts["users_synced"] = len(synced)
    counts["users_dropped"] = counts.get("users", 0) - counts.get("users_synced", 0)
    counts["multi_dept_users"] = sum(1 for u in _USERS if len(u.get("deptIds", [])) > 1)
    _SUMMARY["counts"] = counts
    expected = _SUMMARY.get("expected") or {}
    expected["users"] = len(synced)
    expected["dropped_user_ids"] = [u["username"] for u in _USERS if not u.get("will_sync")]
    _SUMMARY["expected"] = expected
    try:
        p = _overrides_path().parent / "sync.json"
        p.write_text(json.dumps(_SUMMARY, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass


def _admin_members(method: str, userid: str, body: dict) -> tuple[int, dict]:
    """POST /admin/members（入职）| PATCH /admin/members/<userid>（调部门/改字段/复职）
    | DELETE /admin/members/<userid>（离职，名单即消失）。"""
    with _STATE_LOCK:
        ov = _load_overrides()
        if method == "POST":
            dept_ids = [str(d) for d in (body.get("deptIds") or [])]
            visible = {d["deptId"] for d in _DEPTS if d["visible"]}
            raw_by_dept = {d["deptId"]: d["rawId"] for d in _DEPTS}
            unknown = [d for d in dept_ids if d not in raw_by_dept]
            if not dept_ids or unknown:
                return 400, {"error": f"deptIds 必须是存在的数字部门 id（rawId），未知: {unknown}"}
            user = {
                "userId": str(body.get("userid") or "").strip() or _next_userid(),
                "rawId": None,
                "rawDeptIds": [raw_by_dept[d] for d in dept_ids],
                "username": f"wecom-{body.get('userid') or ''}",
                "name": str(body.get("name") or body.get("userid") or "新成员"),
                "mobile": str(body.get("mobile") or ""),
                "email": str(body.get("email") or ""),
                "title": str(body.get("title") or ""),
                "deptIds": dept_ids,
                "visibleDeptIds": [d for d in dept_ids if d in visible],
                "will_sync": any(d in visible for d in dept_ids),
            }
            user["username"] = f"wecom-{user['userId']}"
            if _user_by_id(user["userId"]):
                return 409, {"error": f"userid {user['userId']} 已存在"}
            _USERS.append(user)
            ov.setdefault("added", []).append(user)
            ov["removed"] = [x for x in ov.get("removed", []) if x != user["userId"]]
            _recompute_summary()
            _save_overrides(ov)
            return 200, {"ok": True, "user": {k: user[k] for k in ("userId", "username", "name", "mobile", "deptIds", "will_sync")}}

        if not userid:
            return 400, {"error": "缺少 userid"}
        user = _user_by_id(userid)
        if method == "DELETE":
            if not user:
                return 404, {"error": f"userid {userid} 不存在"}
            _USERS[:] = [u for u in _USERS if u["userId"] != userid]
            ov.setdefault("removed", []).append(userid)
            ov["added"] = [a for a in ov.get("added", []) if a.get("userId") != userid]
            ov.get("updated", {}).pop(userid, None)
            _recompute_summary()
            _save_overrides(ov)
            return 200, {"ok": True, "removed": userid, "note": "该成员已从名单消失，再次同步应触发离岗"}

        if method == "PATCH":
            if not user:
                return 404, {"error": f"userid {userid} 不存在"}
            fields = {}
            if "name" in body:
                fields["name"] = str(body["name"])
            if "mobile" in body:
                fields["mobile"] = str(body["mobile"])
            if "email" in body:
                fields["email"] = str(body["email"])
            if "title" in body:
                fields["title"] = str(body["title"])
            if "deptIds" in body:
                dept_ids = [str(d) for d in (body.get("deptIds") or [])]
                raw_by_dept = {d["deptId"]: d["rawId"] for d in _DEPTS}
                unknown = [d for d in dept_ids if d not in raw_by_dept]
                if not dept_ids or unknown:
                    return 400, {"error": f"deptIds 必须是存在的数字部门 id，未知: {unknown}"}
                visible = {d["deptId"] for d in _DEPTS if d["visible"]}
                fields["rawDeptIds"] = [raw_by_dept[d] for d in dept_ids]
                fields["deptIds"] = dept_ids
                fields["visibleDeptIds"] = [d for d in dept_ids if d in visible]
                fields["will_sync"] = any(d in visible for d in dept_ids)
            user.update(fields)
            ov.setdefault("updated", {})[userid] = {
                **(ov.get("updated", {}).get(userid) or {}), **fields}
            ov["added"] = [
                ({**a, **fields} if a.get("userId") == userid else a)
                for a in ov.get("added", []) if a.get("userId") != userid or True
            ]
            _recompute_summary()
            _save_overrides(ov)
            return 200, {"ok": True, "user": {k: user.get(k) for k in ("userId", "username", "name", "mobile", "deptIds", "will_sync")}}

    return 405, {"error": "method not allowed"}


# ══════════════════════════════════════════════════════════════════════
# 分页
# ══════════════════════════════════════════════════════════════════════

def _clamp_size(raw, default: int) -> int:
    try:
        size = int(raw)
    except (TypeError, ValueError):
        size = default
    return max(1, min(size, _ARGS["max_page_size"]))


def _page(items: list, cursor_raw, size_raw) -> tuple[list, str]:
    """游标分页：cursor 是「下一条的偏移量」，返回 "" 表示没有下一页。"""
    try:
        start = max(0, int(cursor_raw or 0))
    except (TypeError, ValueError):
        start = 0
    size = _clamp_size(size_raw, _ARGS["page_size"])
    page = items[start:start + size]
    nxt = str(start + len(page)) if start + len(page) < len(items) else ""
    return page, nxt


def _q(query: dict, key: str, default=None):
    v = query.get(key)
    if isinstance(v, list):
        return v[0] if v else default
    return v if v is not None else default


# ══════════════════════════════════════════════════════════════════════
# 协议路由
# ══════════════════════════════════════════════════════════════════════

def _wecom_route(method: str, path: str, query: dict, body: dict,
                 auth_header: str, avatar_of) -> tuple | None:
    if path == "/cgi-bin/gettoken":
        corpid = str(body.get("corpid") or _q(query, "corpid") or "")
        secret = str(body.get("corpsecret") or _q(query, "corpsecret") or "")
        # 多租户：corpid 命中任一租户，且 secret 属于同一租户
        tenant = next((t for t in _TENANTS if t["corpid"] == corpid), None)
        secret_scope = ""
        if tenant and (secret == tenant["app_secret"] or secret == tenant["sync_secret"]):
            secret_scope = _secret_scope(secret)
        if _ARGS["require_token"] and (tenant is None or not secret_scope):
            # 真企微：HTTP 200 + errcode 40001
            return 200, {"errcode": 40001, "errmsg": "invalid credential, hint: [mock]"}, \
                "获取 access_token", None
        return 200, {
            "errcode": 0, "errmsg": "ok",
            "access_token": _issue_token(secret), "expires_in": _TOKEN_TTL_S,
        }, "获取 access_token", None

    if path == "/cgi-bin/department/list":
        token = str(_q(query, "access_token") or body.get("access_token") or "")
        if not _token_ok(token, "app"):
            return 200, {"errcode": 40014, "errmsg": "invalid access_token"}, \
                "获取部门列表", None
        rows = [{
            "id": d["rawId"],
            "name": d["name"],
            "parentid": _PARENT_RAW.get(d["deptId"], 0),
            "order": i,
        } for i, d in enumerate(d for d in _DEPTS if d["visible"])]
        return 200, {"errcode": 0, "errmsg": "ok", "department": rows}, \
            "获取部门列表", len(rows)

    if path == "/cgi-bin/user/list_id":
        token = str(_q(query, "access_token") or body.get("access_token") or "")
        if not _token_ok(token, "sync"):
            return 200, {"errcode": 60011,
                         "errmsg": "no privilege to access/modify contact/party/agent"}, \
                "获取成员列表（游标分页）", None
        # 真实接口按 (userid, department) 逐条返回，一人多部门会出现多条，
        # sso-service 自己按 userid 聚合成 orgs。
        pairs = [{"userid": u["userId"], "department": raw}
                 for u in _USERS for raw in u["rawDeptIds"]]
        cursor = body.get("cursor") if body.get("cursor") is not None else _q(query, "cursor")
        page, nxt = _page(pairs, cursor, body.get("limit") or _q(query, "limit"))
        return 200, {"errcode": 0, "errmsg": "ok", "dept_user": page,
                     "next_cursor": nxt}, "获取成员列表（游标分页）", len(page)

    # ---- 登录链路 ----
    if path == "/cgi-bin/auth/getuserinfo":
        token = str(_q(query, "access_token") or "")
        if not _token_ok(token, "app"):
            return 200, {"errcode": 40014, "errmsg": "invalid access_token"}, \
                "登录：code 换 userid", None
        userid = _consume_code(str(_q(query, "code") or ""))
        if not userid:
            return 200, {"errcode": 40029, "errmsg": "invalid code"}, \
                "登录：code 换 userid", None
        ticket = f"ticket-{secrets.token_hex(8)}"
        with _STATE_LOCK:
            _CODES[ticket] = {"userid": userid, "expires": time.time() + _CODE_TTL_S}
        return 200, {"errcode": 0, "errmsg": "ok", "userid": userid,
                     "user_ticket": ticket}, "登录：code 换 userid", 1

    if path == "/cgi-bin/auth/getuserdetail":
        token = str(_q(query, "access_token") or "")
        if not _token_ok(token, "app"):
            return 200, {"errcode": 40014, "errmsg": "invalid access_token"}, \
                "登录：取敏感信息", None
        ticket = str(body.get("user_ticket") or "")
        with _STATE_LOCK:
            info = _CODES.pop(ticket, None) if ticket else None
        if not info:
            return 200, {"errcode": 40003, "errmsg": "invalid user_ticket"}, \
                "登录：取敏感信息", None
        user = _user_by_id(info["userid"])
        if not user:
            return 200, {"errcode": 60111, "errmsg": "userid not found"}, \
                "登录：取敏感信息", None
        return 200, {"errcode": 0, "errmsg": "ok", "userid": user["userId"],
                     "mobile": user["mobile"], "email": user["email"],
                     "avatar": avatar_of(user)}, "登录：取敏感信息", 1

    if path == "/cgi-bin/user/get":
        token = str(_q(query, "access_token") or "")
        if not _token_ok(token, "app"):
            return 200, {"errcode": 40014, "errmsg": "invalid access_token"}, \
                "登录：取用户基本信息", None
        user = _user_by_id(str(_q(query, "userid") or ""))
        if not user:
            return 200, {"errcode": 60111, "errmsg": "userid not found"}, \
                "登录：取用户基本信息", None
        return 200, {"errcode": 0, "errmsg": "ok", "userid": user["userId"],
                     "name": user["name"]}, "登录：取用户基本信息", 1

    return None


def _feishu_route(method: str, path: str, query: dict, body: dict,
                  auth_header: str, avatar_of) -> tuple | None:
    def bearer() -> str:
        return auth_header[7:].strip() if auth_header[:7].lower() == "bearer " else ""

    if path == "/open-apis/auth/v3/tenant_access_token/internal":
        app_id = str(body.get("app_id") or "")
        app_secret = str(body.get("app_secret") or "")
        if _ARGS["require_token"] and (
            app_id != _ARGS["app_id"] or app_secret != _ARGS["app_secret"]
        ):
            return 200, {"code": 10014, "msg": "app secret invalid"}, \
                "获取 tenant_access_token", None
        return 200, {
            "code": 0, "msg": "ok",
            "tenant_access_token": _issue_token(app_secret), "expires": _TOKEN_TTL_S,
        }, "获取 tenant_access_token", None

    if path == "/open-apis/contact/v3/departments/0/children":
        if not _token_ok(bearer()):
            return 400, {"code": 99991663,
                         "msg": "Invalid access token for authorization"}, \
                "获取部门列表", None
        items = [d for d in _DEPTS if not d["isRoot"]]
        page, nxt = _page(items, _q(query, "page_token"), _q(query, "page_size"))
        return 200, {
            "code": 0, "msg": "success",
            "data": {
                "has_more": bool(nxt),
                "page_token": nxt or None,
                "items": [{
                    "name": d["name"],
                    "i18n_name": {"zh_cn": d["name"]},
                    "open_department_id": d["deptId"],
                    "parent_department_id": d["parentId"] or "0",
                } for d in page],
            },
        }, "获取部门列表", len(page)

    if path == "/open-apis/contact/v3/users/find_by_department":
        if not _token_ok(bearer()):
            return 400, {"code": 99991663,
                         "msg": "Invalid access token for authorization"}, \
                "获取部门成员", None
        dept = str(_q(query, "department_id") or "")
        members = [u for u in _USERS if dept in u["deptIds"]]
        page, nxt = _page(members, _q(query, "page_token"), _q(query, "page_size"))
        return 200, {
            "code": 0, "msg": "success",
            "data": {
                "has_more": bool(nxt),
                "page_token": nxt or None,
                "items": [{
                    "user_id": u["userId"],
                    "name": u["name"],
                    "en_name": u["name"],
                    "avatar": {"avatar_origin": avatar_of(u)},
                    "email": u["email"],
                    "mobile": u["mobile"],
                    "department_ids": u["deptIds"],
                } for u in page],
            },
        }, "获取部门成员", len(page)

    # ---- 登录链路 ----
    if path == "/open-apis/authen/v2/oauth/token":
        userid = _consume_code(str(body.get("code") or ""))
        if not userid:
            return 200, {"code": 20003, "error": "invalid_grant",
                         "error_description": "code 无效或已使用"}, \
                "登录：code 换 user_access_token", None
        return 200, {
            "code": 0, "msg": "success",
            "access_token": _issue_user_token(userid), "expires_in": _TOKEN_TTL_S,
            "token_type": "Bearer",
        }, "登录：code 换 user_access_token", 1

    if path == "/open-apis/authen/v1/user_info":
        userid = _user_of_token(bearer())
        if not userid:
            return 400, {"code": 99991663,
                         "msg": "Invalid access token for authorization"}, \
                "登录：取用户信息", None
        user = _user_by_id(userid)
        if not user:
            return 200, {"code": 20001, "msg": "user not found"}, "登录：取用户信息", None
        return 200, {"code": 0, "msg": "success", "data": {
            "user_id": user["userId"], "name": user["name"], "en_name": user["name"],
            "avatar_url": avatar_of(user), "email": user["email"],
            "mobile": user["mobile"],
        }}, "登录：取用户信息", 1

    return None


# ══════════════════════════════════════════════════════════════════════
# HTTP handler
# ══════════════════════════════════════════════════════════════════════

_AUTHORIZE_PATHS = (
    "/wwlogin/sso/login",              # 企微：非企微终端扫码登录
    "/connect/oauth2/authorize",       # 企微：企微终端内 OAuth
    "/open-apis/authen/v1/authorize",  # 飞书：网页登录
)


class SyncHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "MockSync/1.0"

    def log_message(self, fmt: str, *args) -> None:  # 静音访问日志（留痕走 /log）
        return

    # ---- 小工具 ----
    def _self_base(self) -> str:
        host = self.headers.get("Host") or f"127.0.0.1:{_PORT}"
        return f"http://{host}"

    def _avatar_of(self, user: dict) -> str:
        # 头像走本服务：确定性首字图。同步到 FastGPT 后能验证 avatar 字段确实取到了图。
        return f"{self._self_base()}/avatars/{quote(user['userId'])}.svg"

    def _handle(self, method: str) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)
        auth_header = self.headers.get("Authorization") or ""

        body: dict = {}
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            raw = self.rfile.read(length)
            try:
                body = json.loads(raw.decode("utf-8"))
                if not isinstance(body, dict):
                    body = {}
            except Exception:
                body = {}

        # ── 控制面 ──
        if path in ("/health", "/"):
            return self._json(200, {
                "status": "ok", "service": _service_name(),
                "provider": _ARGS["provider"], "instance": _INSTANCE,
            })
        if path == "/config":
            return self._json(200, {
                "service": _service_name(), "version": _VERSION,
                "provider": _ARGS["provider"], "instance": _INSTANCE, "port": _PORT,
                "seed": _SUMMARY.get("seed"), "config": _SUMMARY.get("config"),
                "counts": _SUMMARY.get("counts"), "expected": _SUMMARY.get("expected"),
                "endpoints": _SUMMARY.get("endpoints"),
                "page_size": _ARGS["page_size"], "max_page_size": _ARGS["max_page_size"],
                "require_token": _ARGS["require_token"],
                # secret 刻意不回显：平台从自己的库读，实例不必成为第二个出口
                "note": "app_secret / sync_secret 不在本端点回显；用 /gettoken 换 access_token",
            })
        if path == "/data":
            return self._json(200, _SUMMARY)
        if path == "/log":
            return self._json(200, _log_snapshot())
        if path == "/users":
            return self._control_users(query)
        if path == "/admin/members" and method == "POST":
            return self._json(*_admin_members("POST", "", body))
        if path.startswith("/admin/members/") and method in ("PATCH", "DELETE"):
            return self._json(*_admin_members(method, unquote(path.rstrip("/").rsplit("/", 1)[-1]), body))
        if path.startswith("/avatars/"):
            return self._avatar(path)

        # ── 授权页（浏览器打开）──
        if path in _AUTHORIZE_PATHS:
            return self._authorize_page(query)

        # ── 厂商协议 ──
        if _is_protocol_path(path):
            return self._protocol(method, path, query, body, auth_header)

        return self._json(404, {
            "error": "not found",
            "routes": ["/health", "/config", "/data", "/log", "/users",
                       *_AUTHORIZE_PATHS],
        })

    # ---- 控制面 ----
    def _control_users(self, query: dict) -> None:
        try:
            page = max(1, int((query.get("page") or ["1"])[0]))
        except (TypeError, ValueError):
            page = 1
        try:
            size = max(1, min(200, int((query.get("size") or ["20"])[0])))
        except (TypeError, ValueError):
            size = 20
        keyword = ((query.get("keyword") or [""])[0] or "").strip().lower()
        dept_id = (query.get("dept_id") or [""])[0] or ""

        items = _USERS
        if dept_id:
            items = [u for u in items if dept_id in u["deptIds"]]
        if keyword:
            items = [u for u in items if keyword in " ".join(
                [u["userId"], u["username"], u["name"], u["mobile"],
                 u["email"], u["title"]]
            ).lower()]
        total = len(items)
        start = (page - 1) * size
        name_of = {d["deptId"]: d["name"] for d in _DEPTS}
        return self._json(200, {
            "total": total, "page": page, "size": size,
            "list": [{
                "userId": u["userId"], "username": u["username"], "name": u["name"],
                "mobile": u["mobile"], "email": u["email"], "title": u["title"],
                "deptIds": u["deptIds"],
                "deptNames": [name_of.get(d, d) for d in u["deptIds"]],
                "will_sync": u["will_sync"],
            } for u in items[start:start + size]],
        })

    def _avatar(self, path: str) -> None:
        raw = path[len("/avatars/"):]
        user_id = raw[:-4] if raw.endswith(".svg") else raw
        user = _user_by_id(unquote(user_id))
        if not user:
            return self._json(404, {"error": "user not found"})
        text = (user["name"] or user["userId"])[:1] or "?"
        palette = ["#4f46e5", "#0ea5e9", "#059669", "#d97706", "#dc2626", "#7c3aed"]
        color = palette[sum(ord(c) for c in user["userId"]) % len(palette)]
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">'
            f'<rect width="120" height="120" rx="16" fill="{color}"/>'
            '<text x="60" y="76" font-size="56" text-anchor="middle" fill="#fff" '
            f'font-family="sans-serif">{_xml_escape(text)}</text></svg>'
        )
        return self._bytes(200, svg.encode("utf-8"), "image/svg+xml; charset=utf-8")

    def _authorize_page(self, query: dict) -> None:
        redirect_uri = str((query.get("redirect_uri") or [""])[0] or "")
        state = str((query.get("state") or [""])[0] or "")
        error = ""
        if not redirect_uri.lower().startswith(("http://", "https://")):
            error = "redirect_uri 必须是 http(s) 绝对地址"
        elif "\r" in redirect_uri or "\n" in redirect_uri:
            error = "redirect_uri 含非法字符（CR/LF）"

        rows = []
        note = ""
        if not error:
            # 可见成员排在前面；不可见成员也能登录（真实环境也允许），只是同步时会被丢掉
            visible = sorted(_USERS, key=lambda u: not u["will_sync"])
            for u in visible[:100]:
                href = _append_query(redirect_uri,
                                     {"code": _issue_code(u["userId"]), "state": state})
                rows.append(
                    f'<a class="user" href="{_html_escape(href)}">'
                    f'<b>{_html_escape(u["name"])}</b>'
                    f'<span>{_html_escape(u["userId"])}'
                    f' · {_html_escape("、".join(u["deptIds"]) or "无部门")}</span></a>'
                )
            more = len(visible) - len(rows)
            if more > 0:
                note = f"仅列出前 100 个成员（共 {len(visible)} 个）"

        title = f"Mock {_PROVIDER_LABELS[_ARGS['provider']]} 授权"
        body = f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>{_html_escape(title)}</title>
<style>
body{{font-family:-apple-system,Segoe UI,Microsoft YaHei,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}}
.wrap{{max-width:760px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px 24px}}
h1{{font-size:18px;margin:0 0 4px}} .sub{{color:#64748b;font-size:13px;margin-bottom:16px}}
.user{{display:flex;justify-content:space-between;gap:16px;padding:10px 12px;border:1px solid #e2e8f0;
border-radius:8px;margin-bottom:8px;text-decoration:none;color:inherit}}
.user:hover{{border-color:#6366f1;background:#eef2ff}}
.user span{{color:#64748b;font-size:12px}}
.err{{color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;padding:10px 12px;border-radius:8px}}
.note{{color:#64748b;font-size:12px;margin-top:12px}}
</style></head><body><div class="wrap">
<h1>{_html_escape(title)}</h1>
<div class="sub">实例 {_html_escape(_INSTANCE)} · provider {_ARGS['provider']} · 选一个成员完成登录</div>
{('<div class="err">' + _html_escape(error) + '</div>') if error else ''.join(rows)}
<div class="note">{_html_escape(note) or 'code 一次性有效，300 秒后过期；点击后回到调用方 redirect_uri。'}</div>
</div></body></html>"""
        return self._bytes(200, body.encode("utf-8"), "text/html; charset=utf-8")

    # ---- 厂商协议 ----
    def _protocol(self, method: str, path: str, query: dict, body: dict,
                  auth_header: str) -> None:
        started = time.time()
        params = json.dumps(query, ensure_ascii=False) if query else ""
        if body:
            params = (params + " " if params else "") + json.dumps(body, ensure_ascii=False)

        # 故障注入（测重试）：企微按约定 HTTP 200 + errcode；飞书用 HTTP 500
        if _ARGS["error_rate"] > 0 and random.random() < _ARGS["error_rate"]:
            payload = ({"errcode": 45009, "errmsg": "mock 服务注入的随机故障"}
                       if _ARGS["provider"] == "wecom" else
                       {"code": 99991400, "msg": "mock 服务注入的随机故障"})
            status = 200 if _ARGS["provider"] == "wecom" else 500
            _log_event("故障注入", method, path, params, status, None,
                       int((time.time() - started) * 1000))
            return self._json(status, payload)

        if _ARGS["latency_ms"] > 0:
            time.sleep(_ARGS["latency_ms"] / 1000.0)

        router = _wecom_route if _ARGS["provider"] == "wecom" else _feishu_route
        matched = router(method, path, query, body, auth_header, self._avatar_of)
        if matched is None:
            payload = {
                "errcode": 404, "errmsg": f"mock 服务未实现该接口：{method} {path}",
                "code": "mock.notImplemented",
                "message": f"mock 服务未实现该接口：{method} {path}",
            }
            _log_event("未实现接口", method, path, params, 404, None,
                       int((time.time() - started) * 1000))
            return self._json(404, payload)

        status, payload, api_name, count = matched
        _log_event(api_name, method, path, params, status, count,
                   int((time.time() - started) * 1000))
        return self._json(status, payload)

    # ---- 输出 ----
    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        return self._bytes(status, body, "application/json; charset=utf-8")

    def _bytes(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_PATCH(self) -> None:
        self._handle("PATCH")

    def do_DELETE(self) -> None:
        self._handle("DELETE")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
        self.end_headers()


# ══════════════════════════════════════════════════════════════════════
# 工具函数 / 路由分类
# ══════════════════════════════════════════════════════════════════════

def _is_protocol_path(path: str) -> bool:
    return (path.startswith("/cgi-bin/") or path.startswith("/open-apis/")) \
        and path not in _AUTHORIZE_PATHS


def _append_query(url: str, extra: dict) -> str:
    """在保留原 query 的前提下追加参数（回调地址自带的 ?foo=1 不能丢）。"""
    parts = urlparse(url)
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    pairs.extend((k, v) for k, v in extra.items() if v is not None)
    return urlunparse(parts._replace(query=urlencode(pairs)))


def _xml_escape(value: str) -> str:
    return (value.replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def _html_escape(value: str) -> str:
    return _xml_escape(value).replace("'", "&#39;")


# ══════════════════════════════════════════════════════════════════════
# 入口
# ══════════════════════════════════════════════════════════════════════

def main() -> None:
    parser = argparse.ArgumentParser(description="FastGPT Mock 企业微信 / 飞书 同步 Server")
    parser.add_argument("--provider", choices=["wecom", "feishu"], default="wecom")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--instance-name", default="Mock 同步")
    parser.add_argument("--data-dir", default="")
    parser.add_argument("--seed", type=int, default=20261010)
    parser.add_argument("--user-count", type=int, default=20)
    parser.add_argument("--dept-count", type=int, default=10)
    parser.add_argument("--dept-depth", type=int, default=3)
    parser.add_argument("--multi-dept-ratio", type=float, default=0.1)
    parser.add_argument("--inactive-ratio", type=float, default=0.05)
    parser.add_argument("--root-name", default="Mock 科技有限公司")
    parser.add_argument("--visible-ratio", type=float, default=0.7)
    parser.add_argument("--page-size", type=int, default=20)
    parser.add_argument("--max-page-size", type=int, default=100)
    parser.add_argument("--latency-ms", type=int, default=0)
    parser.add_argument("--error-rate", type=float, default=0.0)
    parser.add_argument("--require-token", type=int, default=1)
    # 企微
    parser.add_argument("--corp-id", default="mockcorp")
    parser.add_argument("--agent-id", default="1000002")
    parser.add_argument("--sync-secret", default="mock-sync-secret")
    # 飞书
    parser.add_argument("--app-id", default="mockfeishuappid")
    # 共同
    parser.add_argument("--app-secret", default="mock-app-secret")
    parser.add_argument("--no-edge-cases", action="store_true")
    parser.add_argument("--userid-format", choices=["mock", "workcode"], default="mock",
                        help="成员 userid 形态：mock=mock<seq>；workcode=77<seq>（工号形态，"
                             "模拟客户「企微 userid 本身是泛微工号」的存量——切泛微同步后"
                             "同名认领的主载体）")
    args = parser.parse_args()

    global _ARGS, _DEPTS, _USERS, _SUMMARY, _INSTANCE, _PORT, _PARENT_RAW

    _INSTANCE = args.instance_name or "Mock 同步"
    _PORT = args.port
    _ARGS = {
        "provider": args.provider,
        "seed": args.seed,
        "user_count": max(0, args.user_count),
        "dept_count": max(0, args.dept_count),
        "dept_depth": max(1, args.dept_depth),
        "multi_dept_ratio": min(1.0, max(0.0, args.multi_dept_ratio)),
        "inactive_ratio": min(1.0, max(0.0, args.inactive_ratio)),
        "root_name": args.root_name.strip() or "Mock 科技有限公司",
        "edge_cases": not args.no_edge_cases,
        "visible_ratio": min(1.0, max(0.0, args.visible_ratio)),
        "page_size": max(1, args.page_size),
        "max_page_size": max(1, args.max_page_size),
        "latency_ms": max(0, args.latency_ms),
        "error_rate": min(1.0, max(0.0, args.error_rate)),
        "require_token": bool(args.require_token),
        "corp_id": args.corp_id,
        "agent_id": str(args.agent_id),
        "app_secret": args.app_secret,
        "sync_secret": args.sync_secret,
        "app_id": args.app_id,
        "userid_format": args.userid_format,
    }

    # 多租户展开：--corp-id/--agent-id/--app-secret/--sync-secret 支持逗号分隔多值，
    # 同一 mock 端点服务多个企微租户（对齐真实企微所有租户共用 qyapi 同一端点的语义）。
    _TENANTS.clear()
    _corp_list = [c.strip() for c in str(_ARGS.get("corp_id", "")).split(",") if c.strip()]
    _agent_list = [a.strip() for a in str(_ARGS.get("agent_id", "")).split(",") if a.strip()]
    _app_list = [s.strip() for s in str(_ARGS.get("app_secret", "")).split(",") if s.strip()]
    _sync_list = [s.strip() for s in str(_ARGS.get("sync_secret", "")).split(",") if s.strip()]
    for _i, _cid in enumerate(_corp_list):
        _TENANTS.append({
            "corpid": _cid,
            "agentid": _agent_list[_i] if _i < len(_agent_list) else (_agent_list[0] if _agent_list else ""),
            "app_secret": _app_list[_i] if _i < len(_app_list) else (_app_list[0] if _app_list else ""),
            "sync_secret": _sync_list[_i] if _i < len(_sync_list) else (_sync_list[0] if _sync_list else ""),
        })

    _DEPTS, _USERS, _SUMMARY = _build_dataset(args.provider, _ARGS)
    _PARENT_RAW = {d["deptId"]: d["rawParent"] for d in _DEPTS}

    # 落盘一份数据快照（清空重建，与 mock_dingtalk_server 同一套路）
    data_dir = args.data_dir or str(
        Path(__file__).resolve().parent / ".data" / f"sync-{args.provider}")
    data_root = Path(data_dir).resolve()
    # 覆盖层要跨重启生效，必须赶在 rmtree 清目录**之前**读出来
    _ARGS["_data_root"] = str(data_root)
    overrides = _load_overrides()
    if data_root.exists():
        shutil.rmtree(data_root)
    data_root.mkdir(parents=True, exist_ok=True)
    _apply_overrides(overrides)
    _recompute_summary()
    (data_root / "sync.json").write_text(
        json.dumps(_SUMMARY, ensure_ascii=False, indent=2), encoding="utf-8")

    server = ThreadingHTTPServer((args.host, args.port), SyncHandler)
    server.daemon_threads = True
    counts = _SUMMARY["counts"]
    print(f"{_service_name()} v{_VERSION} 实例 {_INSTANCE!r} "
          f"监听 http://{args.host}:{args.port} (provider={args.provider}, "
          f"成员 {counts['users_synced']}/{counts['users']} 可同步, "
          f"部门 {counts['departments_visible']}/{counts['departments']} 可见, "
          f"seed={args.seed})", flush=True)
    print(f"控制面: http://{args.host}:{args.port}/health "
          f"（另有 /config /data /log /users）", flush=True)
    print(f"数据快照: {data_root / 'sync.json'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
