#!/usr/bin/env bash
# Mock 企业微信 / 飞书 同步 Server 契约冒烟：起两个实例（同一脚本、不同 --provider）
# → 打控制面 + 厂商协议 → 断言 → 停实例。
# 用法: bash scripts/smoke_mock_sync_server.sh [WECOM_PORT] [FEISHU_PORT]   （省略端口时各取空闲端口）
#
# 本脚本要证明的性质，按重要性排列：
#   1. **一个脚本扮演两家厂商，协议互不串台**：/health 的 provider 与实际路由一致，
#      企微路径在飞书实例上 404、飞书路径在企微实例上 404——否则"能起来"只是假象，
#      一键对接写进去的地址会打到一个说错协议的进程上。
#   2. **凭证作用域**：企微部门列表只认应用 secret、成员列表只认通讯录同步 secret，
#      对调必须得到 40014 / 60011（与真企微一致）。sso-service 正是分别缓存这两个 token，
#      这里若"什么 token 都放行"，线上对调 token 的故障就永远测不出来。
#   3. **可见范围语义**：部门列表只返回可见部门且祖先闭包成立；只属于不可见部门的成员
#      在成员接口里仍然出现（真实企微如此），同步侧负责丢弃——/data 的 expected 给出预期值。
#   4. **登录链路可闭环**：授权页给出的 code 只能一次性使用；企微 code→userid→user_ticket
#      →敏感信息，飞书 code→user_access_token→用户信息，两条链都必须能走通且失败码正确。
#
# 校验者与被测者必须是两套实现：协议断言只用标准库 urllib + 手写断言，
# 而**不 import 服务端**。用服务端自己的码去验它自己的数据等于自证。
set -uo pipefail

# 临时目录必须取「本机 python 认得的绝对路径」再交给 python（见 smoke_mock_ldap_server.sh 注释）。
WINPATH() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }

ROOT="$(WINPATH "$(dirname "$0")/..")"

PY=""
for _cand in "${PYTHON:-}" "$ROOT/backend/venv/bin/python" "$ROOT/backend/venv/Scripts/python.exe" \
             "$(command -v python3)" "$(command -v python)"; do
  [ -n "$_cand" ] && [ -x "$_cand" ] || continue
  "$_cand" -c "import socket" >/dev/null 2>&1 && { PY="$_cand"; break; }
done
[ -n "$PY" ] || { echo "❌ 找不到可用的 python 解释器（可用 PYTHON=/path/to/python 指定）"; exit 1; }
echo "使用解释器: $PY"

free_port() { $PY -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()"; }
WECOM_PORT="${1:-$(free_port)}"
FEISHU_PORT="${2:-$(free_port)}"
CORP_ID="smokecorp"
AGENT_ID="1000001"
APP_SECRET="wecom-app-$$"
SYNC_SECRET="wecom-sync-$$"
FEISHU_APP_ID="cli_smoke_$$"
FEISHU_APP_SECRET="feishu-$$"
INSTANCE_W="smoke-wecom-$$-${RANDOM}"
INSTANCE_F="smoke-feishu-$$-${RANDOM}"
USER_COUNT=20
DEPT_COUNT=10
DEPT_DEPTH=3
SEED=20261117
WECOM_VISIBLE=0.6
WBASE="http://127.0.0.1:${WECOM_PORT}"
FBASE="http://127.0.0.1:${FEISHU_PORT}"
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
TOOL_CURL="curl -s --connect-timeout 2 --max-time 10"

DATA_DIR="${TMPDIR:-/tmp}/mocksync-smoke-$$"
cleanup() {
  for _p in ${SRV_W_PID:-} ${SRV_F_PID:-}; do
    [ -n "$_p" ] && { kill "$_p" 2>/dev/null; wait "$_p" 2>/dev/null; }
  done
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(WINPATH "$DATA_DIR")"
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 无法解析 $DATA_DIR 的绝对路径"; exit 1; }
CURL_SINK="$DATA_DIR_WIN/curl-sink"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}
jq_get() { $PY -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

# 端口预检：残留的孤儿会让下面所有断言打在旧进程上却显示全绿。
for _base in "$WBASE" "$FBASE"; do
  $PROBE_CURL "$_base/health" >/dev/null 2>&1 && {
    echo "❌ ${_base} 已有服务在应答（端口被占），本次冒烟结果不可信"; exit 1; }
done

start_instance() { # start_instance <provider> <port> <instance> <log> <data-dir> <extra args...>
  local provider="$1" port="$2" instance="$3" log="$4" ddir="$5"; shift 5
  $PY "$ROOT/backend/tools/mock_sync_server.py" \
    --provider "$provider" --host 127.0.0.1 --port "$port" --instance-name "$instance" \
    --root-name "冒烟科技(集团)有限公司" --user-count "$USER_COUNT" --dept-count "$DEPT_COUNT" \
    --dept-depth "$DEPT_DEPTH" --multi-dept-ratio 0.2 --inactive-ratio 0.1 --seed "$SEED" \
    --require-token 1 --page-size 5 --max-page-size 100 --data-dir "$ddir" "$@" \
    > "$log" 2>&1 &
  echo $!
}

wait_ready() { # wait_ready <base> <instance> <pid> <log>  → 0/1
  local base="$1" instance="$2" pid="$3" log="$4" deadline=$((SECONDS + 15))
  while [ "$SECONDS" -lt "$deadline" ]; do
    local got
    got="$($PROBE_CURL "$base/health" 2>/dev/null \
      | $PY -c "import sys,json;print(json.load(sys.stdin).get('instance',''))" 2>/dev/null)"
    [ "$got" = "$instance" ] && kill -0 "$pid" 2>/dev/null && return 0
    sleep 0.4
  done
  echo "服务端日志："; cat "$log"
  return 1
}

# ══════════════════════════════════════════════════════════════════════
# 企业微信
# ══════════════════════════════════════════════════════════════════════
echo "启动 Mock 企业微信同步 Server @ ${WBASE} ..."
SRV_W_PID="$(start_instance wecom "$WECOM_PORT" "$INSTANCE_W" "$DATA_DIR/wecom.log" \
  "$DATA_DIR_WIN/wecom" --corp-id "$CORP_ID" --agent-id "$AGENT_ID" \
  --app-secret "$APP_SECRET" --sync-secret "$SYNC_SECRET" --visible-ratio "$WECOM_VISIBLE")"
wait_ready "$WBASE" "$INSTANCE_W" "$SRV_W_PID" "$DATA_DIR/wecom.log" \
  || { echo "❌ 企微实例未在 15s 内就绪"; exit 1; }
echo "就绪（身份已核对）"

echo "企微控制面"
check "/health provider" "wecom" "$($TOOL_CURL "$WBASE/health" | jq_get "d['provider']")"
check "/config provider" "wecom" "$($TOOL_CURL "$WBASE/config" | jq_get "d['provider']")"
# 凭证不得回显：平台从自己的库读，实例没必要成为第二个出口。
check "/config 不回显 app_secret" "True" \
  "$($TOOL_CURL "$WBASE/config" | grep -qF "$APP_SECRET" && echo False || echo True)"
check "/config 不回显 sync_secret" "True" \
  "$($TOOL_CURL "$WBASE/config" | grep -qF "$SYNC_SECRET" && echo False || echo True)"
check "GET 未知路径 → 404" "404" "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$WBASE/nope")"
# 协议串台：飞书路径打到企微实例上必须是 404，而不是被当成未知控制端点随便应答。
check "飞书路径在企微实例上不认（404）" "True" \
  "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' -X POST \
     "$WBASE/open-apis/auth/v3/tenant_access_token/internal" | grep -qx 404 && echo True || echo False)"

W_DATA="$($TOOL_CURL "$WBASE/data")"
W_USERS="$(echo "$W_DATA" | jq_get "d['counts']['users']")"
W_VISIBLE="$(echo "$W_DATA" | jq_get "d['counts']['departments_visible']")"
W_HIDDEN="$(echo "$W_DATA" | jq_get "d['counts']['departments_hidden']")"
W_DROPPED="$(echo "$W_DATA" | jq_get "d['counts']['users_dropped']")"
echo "     users=$W_USERS visible_depts=$W_VISIBLE hidden_depts=$W_HIDDEN dropped_users=$W_DROPPED"
# visible_ratio=0.6 时必须真的隐藏了子树、并且真的有成员被排除在同步之外：
# 这两个数若为 0，"可见范围"这条用例实际上没被覆盖，后面的断言会白跑。
check "生成了不可见部门（可见范围用例生效）" "True" "$([ "$W_HIDDEN" -gt 0 ] && echo True || echo False)"
check "生成了会被丢弃的成员" "True" "$([ "$W_DROPPED" -gt 0 ] && echo True || echo False)"
check "/users total 与 /data users 一致" "$W_USERS" "$($TOOL_CURL "$WBASE/users?page=1&size=1" | jq_get "d['total']")"
check "按 --data-dir 落盘 sync.json" "True" \
  "$([ -f "$DATA_DIR_WIN/wecom/sync.json" ] && echo True || echo False)"

# ══════════════════════════════════════════════════════════════════════
# 飞书
# ══════════════════════════════════════════════════════════════════════
echo "启动 Mock 飞书同步 Server @ ${FBASE} ..."
SRV_F_PID="$(start_instance feishu "$FEISHU_PORT" "$INSTANCE_F" "$DATA_DIR/feishu.log" \
  "$DATA_DIR_WIN/feishu" --app-id "$FEISHU_APP_ID" --app-secret "$FEISHU_APP_SECRET")"
wait_ready "$FBASE" "$INSTANCE_F" "$SRV_F_PID" "$DATA_DIR/feishu.log" \
  || { echo "❌ 飞书实例未在 15s 内就绪"; exit 1; }
echo "就绪（身份已核对）"

check "/health provider" "feishu" "$($TOOL_CURL "$FBASE/health" | jq_get "d['provider']")"
check "企微路径在飞书实例上不认（404）" "True" \
  "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' -X POST "$FBASE/cgi-bin/gettoken" \
     | grep -qx 404 && echo True || echo False)"
F_DATA="$($TOOL_CURL "$FBASE/data")"
F_USERS="$(echo "$F_DATA" | jq_get "d['counts']['users']")"
F_DEPTS="$(echo "$F_DATA" | jq_get "d['counts']['departments']")"
echo "     users=$F_USERS depts=$F_DEPTS"
# 飞书没有"应用可见范围"这个概念（同步走的是应用权限），隐藏数必须恒为 0。
check "飞书无隐藏部门" "0" "$(echo "$F_DATA" | jq_get "d['counts']['departments_hidden']")"

# ══════════════════════════════════════════════════════════════════════
# 协议层断言（校验者 = 标准库 urllib，不 import 服务端）
# ══════════════════════════════════════════════════════════════════════
ASSERT_PY="$DATA_DIR_WIN/assert_sync.py"
cat > "$ASSERT_PY" <<'PYEOF'
# -*- coding: utf-8 -*-
"""对运行中的 Mock 企微/飞书同步实例做协议层断言（只用标准库）。

每条断言打印 `<名称>\tTrue|False\t<实际值>`，最后打印 `DONE\t<条数>`——
条数一并输出，调用方才能发现"程序中途挂了、断言少跑一半"这种假绿。
"""
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

PROVIDER, BASE = sys.argv[1], sys.argv[2].rstrip("/")
CORP_ID, AGENT_ID, APP_SECRET, SYNC_SECRET, APP_ID, FEISHU_SECRET = sys.argv[3:9]
EXPECT_USERS = int(os.environ["EXPECT_USERS"])
EXPECT_DEPTS = int(os.environ["EXPECT_DEPTS"])

_n = 0


def emit(name, ok, detail=""):
    global _n
    _n += 1
    print(f"ASSERT\t{name}\t{'True' if ok else 'False'}\t{detail}", flush=True)


def http(method, path, body=None, token=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = resp.read()
            return resp.status, (payload.decode() if raw else json.loads(payload))
    except urllib.error.HTTPError as e:
        payload = e.read()
        try:
            return e.code, json.loads(payload)
        except ValueError:
            return e.code, payload.decode(errors="replace")


def get(path, token=None, raw=False):
    return http("GET", path, token=token, raw=raw)


def post(path, body, token=None):
    return http("POST", path, body=body, token=token)


def pick_code(page_html, redirect_uri):
    """从授权页里取回跳链接：必须是指向 redirect_uri 且带一次性 code 的那个。"""
    m = re.search(r'href="([^"]*code=[^"]+)"', page_html)
    if not m:
        return None, None
    href = html.unescape(m.group(1))
    q = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
    return href, q.get("code", [None])[0]


status, data = get("/data")
depts = data.get("departments") or []
users = data.get("users_sample") or []
emit("/data 部门数与断言输入一致", len(depts) == data.get("counts", {}).get("departments"),
     f"{len(depts)} vs {data.get('counts', {}).get('departments')}")

if PROVIDER == "wecom":
    # ── 凭证作用域 ──
    _, bad = post("/cgi-bin/gettoken", {"corpid": CORP_ID, "corpsecret": "wrong"})
    emit("错误 secret → errcode 40001", bad.get("errcode") == 40001, bad)
    _, tok = post("/cgi-bin/gettoken", {"corpid": CORP_ID, "corpsecret": APP_SECRET})
    app_token = tok.get("access_token")
    emit("应用 secret 换到 access_token", bool(app_token), tok)
    _, tok2 = post("/cgi-bin/gettoken", {"corpid": CORP_ID, "corpsecret": SYNC_SECRET})
    sync_token = tok2.get("access_token")
    emit("同步 secret 换到 access_token", bool(sync_token), tok2)

    _, dl = get(f"/cgi-bin/department/list?access_token={app_token}")
    ids = {str(d["id"]) for d in dl.get("department", [])}
    visible_ids = {d["deptId"] for d in depts if d.get("visible")}
    emit("部门列表 = 可见部门集合（不可见整棵子树都不返回）", ids == visible_ids,
         f"api={len(ids)} visible={len(visible_ids)}")
    parent_of = {d["deptId"]: d.get("parentId") for d in depts}
    closed = all(not parent_of.get(i) or parent_of.get(i) in ids for i in ids)
    emit("可见范围祖先闭包（可见部门的父链也在列表里）", closed,
         f"缺父节点的部门: {[i for i in ids if parent_of.get(i) and parent_of.get(i) not in ids][:5]}")
    emit("部门列表条数 = /data 的 departments_visible", len(ids) == EXPECT_DEPTS,
         f"{len(ids)} vs {EXPECT_DEPTS}")

    # 同步 token 才能拉成员；游标分页必须能翻到底且总对数 = 所有 (userid, dept) 对
    status, denied = get(f"/cgi-bin/department/list?access_token={sync_token}")
    emit("同步 token 拉部门 → 40014（作用域不可放宽）", denied.get("errcode") == 40014, denied)
    status, denied = post(f"/cgi-bin/user/list_id?access_token={app_token}", {})
    emit("应用 token 拉成员 → 60011（作用域不可放宽）", denied.get("errcode") == 60011, denied)

    pairs, cursor, pages, seen_tokens = [], 0, 0, set()
    while True:
        _, page = post(f"/cgi-bin/user/list_id?access_token={sync_token}",
                       {"cursor": cursor, "limit": 3})
        rows = page.get("dept_user") or []
        pairs += [(r["userid"], r["department"]) for r in rows]
        pages += 1
        nxt = page.get("next_cursor") or ""
        if not nxt or nxt in seen_tokens or pages > 200:
            break
        seen_tokens.add(nxt)
        cursor = int(nxt)
    emit("成员列表翻页到底（next_cursor 最终为空）", pages > 1 and pages <= 200, f"翻页 {pages} 次")
    emit("成员列表条数 > 0", len(pairs) > 0, f"{len(pairs)} 对 (userid, dept)")
    emit("成员列表出现一人多部门（同一 userid 多条）",
         len({u for u, _ in pairs}) < len(pairs),
         f"userid 去重 {len({u for u, _ in pairs})} / 记录 {len(pairs)}")
    # 只属于不可见部门的成员仍然出现在成员接口里（真企微如此，丢弃是同步方的责任）
    emit("成员列表不按可见范围过滤（由同步侧丢弃）",
         len({u for u, _ in pairs}) == EXPECT_USERS,
         f"成员 {len({u for u, _ in pairs})} / 生成 {EXPECT_USERS}")

    # ── 登录链路 ──
    redirect = "http://127.0.0.1:9/callback?from=smoke"
    st, page_html = get("/connect/oauth2/authorize?" + urllib.parse.urlencode(
        {"appid": CORP_ID, "agentid": AGENT_ID, "redirect_uri": redirect,
         "response_type": "code", "scope": "snsapi_privateinfo", "state": "xyz"}), raw=True)
    href, code = pick_code(page_html, redirect)
    emit("授权页给出指向 redirect_uri 的 code", bool(code), f"status={st} href={'有' if href else '无'}")
    emit("授权页保留 redirect_uri 原有 query 与 state", bool(href and "from=smoke" in href and "state=xyz" in href),
         href)
    _, info = get(f"/cgi-bin/auth/getuserinfo?access_token={app_token}&code={code}")
    emit("code 换 userid 成功", info.get("errcode") == 0 and bool(info.get("userid")), info)
    userid, ticket = info.get("userid"), info.get("user_ticket")
    _, again = get(f"/cgi-bin/auth/getuserinfo?access_token={app_token}&code={code}")
    emit("code 一次性（复用 → 40029）", again.get("errcode") == 40029, again)
    _, detail = post(f"/cgi-bin/auth/getuserdetail?access_token={app_token}",
                     {"user_ticket": ticket})
    avatar = detail.get("avatar") or ""
    emit("user_ticket 换敏感信息（mobile/email/avatar）",
         detail.get("errcode") == 0 and bool(detail.get("mobile"))
         and bool(detail.get("email")) and avatar.startswith(BASE + "/avatars/"), detail)
    _, reused = post(f"/cgi-bin/auth/getuserdetail?access_token={app_token}",
                     {"user_ticket": ticket})
    emit("user_ticket 一次性（复用 → 40003）", reused.get("errcode") == 40003, reused)
    _, basic = get(f"/cgi-bin/user/get?access_token={app_token}&userid={userid}")
    emit("user/get 取到姓名", basic.get("errcode") == 0 and bool(basic.get("name")), basic)
    if avatar:
        st, body = get(avatar[len(BASE):], raw=True)
        emit("头像 URL 可用（image/svg+xml）", st == 200 and "<svg" in body, f"status={st}")
    # redirect_uri 不是 http(s) 时授权页必须明确报错，而不是产出一个不可用的链接
    _, bad_page = get("/connect/oauth2/authorize?" + urllib.parse.urlencode(
        {"redirect_uri": "javascript:alert(1)"}), raw=True)
    emit("非法 redirect_uri 被拒绝（不产出 code）",
         "redirect_uri" in bad_page and "code=" not in bad_page, "")

else:
    # ── token 与分页 ──
    st, bad = get("/open-apis/contact/v3/departments/0/children")
    emit("缺 token → 400 + 99991663", st == 400 and bad.get("code") == 99991663, f"{st} {bad}")
    _, tok = post("/open-apis/auth/v3/tenant_access_token/internal",
                  {"app_id": APP_ID, "app_secret": FEISHU_SECRET})
    tenant = tok.get("tenant_access_token")
    emit("tenant_access_token 换取成功", tok.get("code") == 0 and bool(tenant), tok)

    items, page_token, pages = [], "", 0
    while True:
        q = urllib.parse.urlencode({"page_size": 2, **({"page_token": page_token} if page_token else {})})
        st, page = get(f"/open-apis/contact/v3/departments/0/children?{q}", token=tenant)
        d = (page.get("data") or {})
        items += d.get("items") or []
        pages += 1
        nxt = d.get("page_token") or ""
        if not d.get("has_more") or pages > 200:
            break
        page_token = nxt
    emit("部门列表 page_size=2 真分页（翻多页）", pages > 1, f"翻页 {pages} 次")
    # departments/0/children 返回的是根的子节点，不含根本身（/data 里根标了 isRoot）
    roots = sum(1 for d in depts if d.get("isRoot"))
    emit("部门列表总数 = /data departments - 根", len(items) == EXPECT_DEPTS - roots,
         f"{len(items)} vs {EXPECT_DEPTS} - {roots}")
    ids = {i["open_department_id"] for i in items}
    emit("部门列表父子关系完整（父 id 都在列表里或根 0）",
         all((i.get("parent_department_id") in ids) or i.get("parent_department_id") == "0" for i in items),
         f"items={len(items)}")

    # 成员：挑一个样例成员所在的部门，接口返回必须包含他，且字段与 /data 一致
    sample = users[0]
    dept_id = (sample.get("deptIds") or [None])[0]
    q = urllib.parse.urlencode({"department_id": dept_id, "page_size": 100})
    st, members = get(f"/open-apis/contact/v3/users/find_by_department?{q}", token=tenant)
    rows = (members.get("data") or {}).get("items") or []
    emit("按部门取成员（department_id 生效）",
         members.get("code") == 0 and any(r["user_id"] == sample["userId"] for r in rows)
         and all(dept_id in r["department_ids"] for r in rows),
         f"dept={dept_id} 成员 {len(rows)}")
    hit = next((r for r in rows if r["user_id"] == sample["userId"]), {})
    emit("成员字段与 /data 一致（email/mobile/avatar）",
         hit.get("email") == sample.get("email") and hit.get("mobile") == sample.get("mobile")
         and (hit.get("avatar") or {}).get("avatar_origin", "").startswith(BASE + "/avatars/"), hit)

    # ── 登录链路 ──
    redirect = "http://127.0.0.1:9/callback?from=smoke"
    st, page_html = get("/open-apis/authen/v1/authorize?" + urllib.parse.urlencode(
        {"client_id": APP_ID, "redirect_uri": redirect,
         "state": "xyz", "response_type": "code"}), raw=True)
    href, code = pick_code(page_html, redirect)
    emit("授权页给出指向 redirect_uri 的 code", bool(code), f"status={st} href={'有' if href else '无'}")
    emit("授权页保留 redirect_uri 原有 query 与 state", bool(href and "from=smoke" in href and "state=xyz" in href), href)
    _, otok = post("/open-apis/authen/v2/oauth/token",
                   {"grant_type": "authorization_code", "client_id": APP_ID,
                    "client_secret": FEISHU_SECRET, "redirect_uri": redirect,
                    "code": urllib.parse.unquote(code or "")})
    user_token = otok.get("access_token")
    emit("code 换 user_access_token 成功", otok.get("code") == 0 and bool(user_token), otok)
    st, uinfo = get("/open-apis/authen/v1/user_info", token=user_token)
    emit("user_access_token 取到用户信息", uinfo.get("code") == 0 and bool((uinfo.get("data") or {}).get("user_id")), uinfo)
    _, again = post("/open-apis/authen/v2/oauth/token",
                    {"grant_type": "authorization_code", "client_id": APP_ID,
                     "client_secret": FEISHU_SECRET, "code": urllib.parse.unquote(code or "")})
    emit("code 一次性（复用 → code 20003）", again.get("code") == 20003, again)

print(f"DONE\t{_n}", flush=True)
PYEOF

run_asserts() { # run_asserts <provider> <base> <prefix 中文标签> <log-assert-args...>
  local provider="$1" base="$2" label="$3" expect_users="$4" expect_depts="$5"
  local seen=0 done_n=""
  while IFS=$'\t' read -r tag name got detail; do
    name="${name%$'\r'}"
    case "$tag" in
      ASSERT)
        seen=$((seen+1))
        if [ "$got" = "True" ]; then check "$label: $name" "True" "True"
        else check "$label: $name" "True" "False（${detail%$'\r'}）"; fi ;;
      DONE) done_n="$name" ;;
    esac
  done < <(PYTHONIOENCODING=utf-8 EXPECT_USERS="$expect_users" EXPECT_DEPTS="$expect_depts" \
             $PY "$ASSERT_PY" "$provider" "$base" "$CORP_ID" "$AGENT_ID" "$APP_SECRET" \
             "$SYNC_SECRET" "$FEISHU_APP_ID" "$FEISHU_APP_SECRET" 2>&1)
  check "$label: 自检程序完整跑完（断言条数一致）" "$done_n" "$seen"
}

echo "企微协议断言"
run_asserts wecom "$WBASE" "企微" "$W_USERS" "$W_VISIBLE"
echo "飞书协议断言"
run_asserts feishu "$FBASE" "飞书" "$F_USERS" "$F_DEPTS"

echo "抓取留痕"
W_LOG="$($TOOL_CURL "$WBASE/log")"
check "企微 /log 有记录" "True" "$(echo "$W_LOG" | jq_get "len(d['entries'])>0")"
# 按 path 断言而不是按中文 api 标签：标签会被改文案，path 是契约。
check "企微 /log 记下了登录链路" "True" \
  "$(echo "$W_LOG" | grep -qF '/cgi-bin/auth/getuserinfo' && echo True || echo False)"
F_LOG="$($TOOL_CURL "$FBASE/log")"
check "飞书 /log 有记录" "True" "$(echo "$F_LOG" | jq_get "len(d['entries'])>0")"
check "飞书 /log 记下了成员接口" "True" \
  "$(echo "$F_LOG" | grep -qF '/users/find_by_department' && echo True || echo False)"

echo "启停（本脚本自身依赖的停机路径：能被 shell 终止且端口归还）"
for _pid_var in SRV_W_PID SRV_F_PID; do
  eval "_pid=\$$_pid_var"
  kill "$_pid" 2>/dev/null; wait "$_pid" 2>/dev/null
  eval "$_pid_var=''"
done
for _base in "$WBASE" "$FBASE"; do
  check "退出后 ${_base} 不再应答" "False" \
    "$($PROBE_CURL "$_base/health" >/dev/null 2>&1 && echo True || echo False)"
done

echo
echo "════ 通过 $PASS 项，失败 $FAIL 项 ════"
[ "$FAIL" -eq 0 ] || { echo "企微服务端日志尾部："; tail -20 "$DATA_DIR/wecom.log"
                       echo "飞书服务端日志尾部："; tail -20 "$DATA_DIR/feishu.log"; exit 1; }
