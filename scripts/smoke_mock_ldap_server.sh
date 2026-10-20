#!/usr/bin/env bash
# Mock LDAP Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_ldap_server.sh [PORT]   （省略 PORT 时自动取一个空闲端口）
#
# 本脚本要证明的性质，按重要性排列：
#   1. **同一个端口既说 LDAP 又说 HTTP**（按首字节分发 0x30=BER / ASCII=方法名）。
#      这是本功能的核心设计：它让 LDAP 实例继续沿用平台既有的端口台账
#      （(host,port) 唯一、就绪门只认 /health、进程收养按 pidfile），
#      不必为"非 HTTP 协议"另立一套规则。所以"两种协议在同一端口上都通"必须被断言，
#      而不是只断言其中一种——只测 LDAP 的话，控制面可能在另一个端口上，
#      平台的就绪门与端口台账假设同时失效，而冒烟照样全绿。
#   2. 目录数据的**协议层**行为：绑定鉴权、Root DSE、三种 scope、
#      过滤器（精确/子串大小写/AND-OR-NOT）、DN 转义、UTF-8 往返、真分页。
#   3. 四种成员关系模式各自都能按模式表取到部门与用户（模式表在 tools/ldap_client.py，
#      与 SSO 的 LDAP_MEMBERSHIP_MODE 逐字对齐）。
#
# 校验者与被测者必须是两套实现：协议断言走 backend/tools/ldap_client.py（自己写的 BER 客户端），
# 而**不 import 服务端**。用服务端自己的码去验它自己的数据等于自证，什么错都能一起圆过去。
set -uo pipefail

# 临时目录必须取「本机 python 认得的绝对路径」再交给 python：
#   - Git Bash / MSYS：mktemp 给出 /tmp/tmp.XXXX，而 bash 的 /tmp 与 Windows python 的 /tmp
#     指向不同物理目录，脚本会「断言全绿」却在另一个盘上每次运行泄漏一棵目录树
#     （cleanup 删的是 bash 那份）。故必须换成 Windows 形式。
#   - GNU/Linux：没有 pwd -W，pwd 本身就是正确形式。
WINPATH() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }

ROOT="$(WINPATH "$(dirname "$0")/..")"

# 解释器选择：与 smoke_mock_site_server.sh 同一套判据（见该脚本注释）。
# 关键点是**实际导入依赖**，而不是 -x：Windows 上 python3 常是 Store 占位存根。
PY=""
for _cand in "${PYTHON:-}" "$ROOT/backend/venv/bin/python" "$ROOT/backend/venv/Scripts/python.exe" \
             "$(command -v python3)" "$(command -v python)"; do
  [ -n "$_cand" ] && [ -x "$_cand" ] || continue
  "$_cand" -c "import socket" >/dev/null 2>&1 && { PY="$_cand"; break; }
done
# 本冒烟的服务端只用标准库，不需要 fastapi；但为了与其它 smoke 一致仍打印解释器。
[ -n "$PY" ] || { echo "❌ 找不到可用的 python 解释器（可用 PYTHON=/path/to/python 指定）"; exit 1; }
echo "使用解释器: $PY"

PORT="${1:-$($PY -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")}"
BASE_DN="dc=smoke,dc=test"
BIND_DN="cn=fastgpt-sync,${BASE_DN}"
BIND_PW="smoke-pass-$$"
# 每次运行一个唯一的实例名：就绪判定靠它证明「应答者确实是本次拉起的进程」。
INSTANCE="smoke-ldap-$$-${RANDOM}"
SEED=20260930
USER_COUNT=20
BASE="http://127.0.0.1:${PORT}"
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
TOOL_CURL="curl -s --connect-timeout 2 --max-time 10"

DATA_DIR="${TMPDIR:-/tmp}/mockldap-smoke-$$"
# trap 必须在建目录**之前**注册：否则下面任何一步失败退出都会绕过 trap。
cleanup() {
  for _p in ${SRV_PID:-} ${TLS_PID:-}; do
    [ -n "$_p" ] && { kill "$_p" 2>/dev/null; wait "$_p" 2>/dev/null; }
  done
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(WINPATH "$DATA_DIR")"
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 无法解析 $DATA_DIR 的绝对路径"; exit 1; }
# curl 丢弃响应体的输出目标不能用 /dev/null（MSYS_NO_PATHCONV 时 curl 打不开它，退出码 23）。
CURL_SINK="$DATA_DIR_WIN/curl-sink"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

# 内联 python 只写 ASCII（Windows 上 -c 的命令行编码取决于代码页，中文会被转成 GBK/问号）；
# 需要中文时一律走文件（下面的 ASSERT_PY 就是文件），stdout 用 PYTHONIOENCODING=utf-8 兜住。
jq_get() { $PY -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "启动 Mock LDAP Server @ ${BASE} ..."
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出的孤儿。不预检的话，下面各项
# 断言会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实早已因端口占用退出。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

$PY "$ROOT/backend/tools/mock_ldap_server.py" \
  --host 127.0.0.1 --port "$PORT" --instance-name "$INSTANCE" \
  --base-dn "$BASE_DN" --bind-dn "$BIND_DN" --bind-password "$BIND_PW" \
  --user-count "$USER_COUNT" --org-count 0 --org-depth 3 --seed "$SEED" \
  --data-dir "$DATA_DIR_WIN/ldap" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸（同 smoke_mock_site_server.sh 的理由）。
probe_instance() {
  $PROBE_CURL "$BASE/health" 2>/dev/null \
    | $PY -c "import sys,json;print(json.load(sys.stdin).get('instance',''))" 2>/dev/null
}
READY=0
DEADLINE=$((SECONDS + 15))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  [ "$(probe_instance)" = "$INSTANCE" ] && { READY=1; break; }
  sleep 0.4
done
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 服务未在 15s 内就绪（或应答者不是本次进程）。服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi
echo "就绪（身份已核对）"

echo "HTTP 控制面（就绪门依赖它：/health 必须始终可用）"
check "/health status" "ok" "$($TOOL_CURL "$BASE/health" | jq_get "d['status']")"
check "/health 采纳 --instance-name" "$INSTANCE" "$($TOOL_CURL "$BASE/health" | jq_get "d['instance']")"
check "/config 回显 base_dn" "$BASE_DN" "$($TOOL_CURL "$BASE/config" | jq_get "d['base_dn']")"
# 四个检索起点必须都是基于 --base-dn 拼出来的：它们会原样写进 SSO 的 LDAP_*_ORG_BASE_DN，
# 拼错了会表现成"连得上但部门为空"，而清单上看着一切正常。
check "/config user_base_dn" "ou=people,${BASE_DN}" "$($TOOL_CURL "$BASE/config" | jq_get "d['user_base_dn']")"
check "/config org_container_dn" "ou=company,${BASE_DN}" "$($TOOL_CURL "$BASE/config" | jq_get "d['org_container_dn']")"
check "/config group_base_dn" "ou=groups,${BASE_DN}" "$($TOOL_CURL "$BASE/config" | jq_get "d['group_base_dn']")"
# 绑定口令不得回显：它该由平台从自己的库读，实例没必要成为第二个出口。
check "/config 不回显绑定口令" "True" \
  "$($TOOL_CURL "$BASE/config" | grep -qF "$BIND_PW" && echo False || echo True)"
check "GET 未知路径 → 404" "404" "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/nope")"
# 控制面只读：POST 必须被拒。若哪天它变成"什么方法都行"，那就是一个对外可写的端口。
check "POST /config → 405" "405" "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' -X POST "$BASE/config")"

echo "目录数据摘要 /data"
DATA_JSON="$($TOOL_CURL "$BASE/data")"
check "/data 是本次实例（instance 一致）" "True" \
  "$(echo "$DATA_JSON" | grep -qF "$INSTANCE" && echo True || echo False)"
USERS="$(echo "$DATA_JSON" | jq_get "d['counts']['users']")"
IMPORTABLE="$(echo "$DATA_JSON" | jq_get "d['counts']['users_importable']")"
DEPTS="$(echo "$DATA_JSON" | jq_get "d['counts']['departments']")"
DEPTH="$(echo "$DATA_JSON" | jq_get "d['counts']['department_depth_max']")"
TOTAL="$(echo "$DATA_JSON" | jq_get "d['counts']['total_entries']")"
DIRENT="$(echo "$DATA_JSON" | jq_get "d['counts']['directory_entries']")"
NOORG="$(echo "$DATA_JSON" | jq_get "d['counts']['users_without_department']")"
echo "     users=$USERS importable=$IMPORTABLE depts=$DEPTS depth=$DEPTH total=$TOTAL"
# 用户数必须 > --user-count：边界用例是额外生成的，若哪天它们没被算进去，这里会立刻变红。
check "用户数多于 --user-count（边界用例已生成）" "True" \
  "$([ "$USERS" -gt "$USER_COUNT" ] && echo True || echo False)"
# total_entries 必须等于骨架 + 用户：早先这里漏加用户，导致"摘要说 29 个用户、LDAP 搜出 0 条"，
# 而摘要本身完全自洽——没有这条断言就查不出来。
check "total_entries = directory_entries + users" "$TOTAL" "$((DIRENT + USERS))"
check "部门有真实层级（>1 层）" "True" "$([ "$DEPTH" -gt 1 ] && echo True || echo False)"
check "生成了'不属任何部门'的用户（边界用例）" "True" \
  "$([ "$NOORG" -gt 0 ] && echo True || echo False)"
# 落盘留痕：同时证明 --data-dir 被采纳（平台按实例 id 传目录，忽略它就会每实例共用一棵树）。
check "按 --data-dir 落盘 directory.json" "True" \
  "$([ -f "$DATA_DIR_WIN/ldap/directory.json" ] && echo True || echo False)"

echo "协议层断言（校验者 = tools/ldap_client.py，独立实现）"
# ── 断言程序 ────────────────────────────────────────────────────────────
# 写成文件而不是 python -c：中文注释/输出在 Windows 的 -c 里会被代码页转坏。
ASSERT_PY="$DATA_DIR_WIN/assert_ldap.py"
cat > "$ASSERT_PY" <<'PYEOF'
# -*- coding: utf-8 -*-
"""对运行中的 Mock LDAP Server 做协议层断言。

只用标准库 + backend/tools/ldap_client.py（独立实现），不 import 服务端：
校验者与被测者同源的话，"一起错"也会显示全绿。
每条断言打印 `<名称>\tTrue|False\t<实际值>`，最后打印 `DONE\t<条数>`——
条数一并输出是为了让调用方能发现"程序中途挂了、断言少跑了一半"这种假绿。
"""
import os
import sys
from pathlib import Path

PORT = int(sys.argv[1])
BASE_DN = sys.argv[2]
BIND_DN = sys.argv[3]
BIND_PW = sys.argv[4]
BACKEND = Path(sys.argv[5])
TLS = "--tls" in sys.argv
# 由调用方传入的期望值。必须从外面传进来：在程序内部"自己算期望再自己比"，
# 一旦被测对象整体理解错（比如总数漏算用户），期望值会跟着一起错，断言照样全绿。
EXPECT_PORT = int(os.environ.get("EXPECT_PORT", "0"))
EXPECT_TOTAL = int(os.environ.get("EXPECT_TOTAL", "-1"))

sys.path.insert(0, str(BACKEND))
from tools.ldap_client import LdapClient, MEMBERSHIP_MODES, SCOPE_BASE, SCOPE_ONE, SCOPE_SUB  # noqa: E402

_n = 0


def emit(name: str, ok: bool, detail: str = "") -> None:
    global _n
    _n += 1
    print(f"ASSERT\t{name}\t{'True' if ok else 'False'}\t{detail}", flush=True)


def client() -> LdapClient:
    c = LdapClient("127.0.0.1", PORT, timeout=8.0, use_tls=TLS, tls_verify=False)
    c.connect()
    return c


RESULT_INVALID_CREDENTIALS = 49


c = client()
try:
    # ── 连接与绑定 ──
    # "同端口两种协议"是本设计的核心：外层的 curl 已在同一个 $PORT 上断言过 HTTP 侧，
    # 这里断言本程序连的确实是**那个**端口。两半合起来才等于"两种协议同端口"；
    # 少了这一条，程序可能连到别处的 LDAP 上而断言全绿。
    emit("LDAP 侧连的端口 = 外层 curl 断言 HTTP 的端口", PORT == EXPECT_PORT,
         f"LDAP 端口 {PORT} / 期望 {EXPECT_PORT}")
    # bind 的返回值就是 LDAP resultCode（0=success），**失败不抛异常**——
    # 所以必须断言这个码，不能靠 except。早先这里写成"期望抛异常"，结果把一个
    # 正确的拒绝当成了"竟然绑成功了"，报的是假缺陷。
    code_ok = c.bind(BIND_DN, BIND_PW)
    emit("正确 DN/口令：resultCode=0", code_ok == 0, f"code={code_ok}")

    # 口令错必须被拒：否则"能连上"就是空保证——FastGPT 侧配错口令也不会有任何报错，
    # 冒烟全绿而实际没人鉴权。这里断言服务端回的正是 49（invalidCredentials），
    # 而不是"某个非 0 码"：回 53/50 之类的实现问题也要看得见。
    wrong = client()
    try:
        code_bad = wrong.bind(BIND_DN, BIND_PW + "-wrong")
        emit("错误口令被拒且回 49 invalidCredentials",
             code_bad == RESULT_INVALID_CREDENTIALS, f"code={code_bad}")
    finally:
        wrong.close()

    # ── Root DSE ──
    dse = c.root_dse(["namingContexts", "supportedLDAPVersion"])
    ncs = (dse.get("attrs") or {}).get("namingContexts") or []
    emit("Root DSE 含 base_dn", any(BASE_DN.lower() in str(v).lower() for v in ncs),
         f"namingContexts={ncs}")

    # ── 检索范围 ──
    n_base = len(c.search(BASE_DN, SCOPE_BASE, "(objectClass=*)"))
    n_one = len(c.search(BASE_DN, SCOPE_ONE, "(objectClass=*)"))
    n_sub = len(c.search(BASE_DN, SCOPE_SUB, "(objectClass=*)"))
    emit("scope=base 只返回根条目本身", n_base == 1, f"命中 {n_base}")
    # 一层只应返回直接子节点：每个条目的 DN 必须恰好比 base_dn 多一级。
    # 用"未转义逗号个数"来数层级，而不是 `dn.endswith(","+base)` ——
    # 后者对 `cn=a,ou=b,<base>`（深两级的孙节点）也成立，正是要挡掉的错误。
    # 这个计数器必须自己写：ldap_client 是按 DN 拼/解，不导出切分函数。
    ones = c.search(BASE_DN, SCOPE_ONE, "(objectClass=*)")

    def _levels(dn: str) -> int:
        n, esc = 0, False
        for ch in dn:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == ",":
                n += 1
        return n

    depth_ok = all(_levels(r["dn"]) == _levels(BASE_DN) + 1 for r in ones)
    emit("scope=one 只返回直接子节点（层级恰好多 1）",
         depth_ok and n_one > 0, f"命中 {n_one}")
    emit("scope=sub ⊇ scope=one ⊇ scope=base（严格递增）",
         n_sub > n_one > n_base, f"sub={n_sub} one={n_one} base={n_base}")
    # sub 必须把整棵树都返回。期望值从外层传进来（/data 的 total_entries）：
    # 早期这里漏加用户，摘要说 29 个用户而 LDAP 只搜出骨架，两边各自都自洽——
    # 只有"跨实现比对同一个期望值"才查得出来。
    emit("scope=sub 条数与 /data 的 total_entries 一致",
         n_sub == EXPECT_TOTAL, f"sub={n_sub} /data={EXPECT_TOTAL}")

    # ── 过滤器 ──
    people = "ou=people," + BASE_DN
    by_uid = c.search(people, SCOPE_SUB, "(uid=*)")
    by_ic = c.search(people, SCOPE_SUB, "(objectClass=inetOrgPerson)")
    emit("(uid=*) 命中数 > 0", len(by_uid) > 0, f"命中 {len(by_uid)}")
    # 反例记录是 inetOrgPerson 但没有 uid：默认过滤器必须把它挡在外面。
    # 断言"恰好少一条"而不是"少若干条"——这样其它 user 的 uid 一旦漏生成也能看出来。
    emit("无 uid 记录被 (uid=*) 排除（inetOrgPerson 恰好多 1 条）",
         len(by_ic) == len(by_uid) + 1, f"inetOrgPerson={len(by_ic)} uid={len(by_uid)}")

    if by_uid:
        uid = (by_uid[0]["attrs"].get("uid") or [""])[0]
        exact = c.search(people, SCOPE_SUB, f"(uid={uid})")
        emit("精确匹配 (uid=x) 命中 1 条", len(exact) == 1, f"uid={uid} 命中 {len(exact)}")
        # NOT 与 present 一起断言，避免"过滤掉了但没真的求反"这类假通过。
        not_a = c.search(people, SCOPE_SUB, f"(&(uid=*)(!(uid={uid})))")
        emit("NOT 过滤器 (&(uid=*)(!(uid=x))) = 总数-1",
             len(not_a) == len(by_uid) - 1, f"命中 {len(not_a)}，总数 {len(by_uid)}")
        emit("present 过滤器 (mail=*) 命中 > 0",
             len(c.search(people, SCOPE_SUB, "(mail=*)")) > 0, "")

    # 子串匹配必须大小写不敏感（属性是 caseIgnoreMatch 系）。取一个真实 displayName、
    # 用它的**大写前缀**去搜，命中数应与原样小写前缀一致——直接断言"大小写两种写法结果相同"，
    # 而不是断言某个具体数字。
    named = [r for r in by_uid if (r["attrs"].get("displayName") or [""])[0]]
    if named:
        dn_val = (named[0]["attrs"]["displayName"][0])
        prefix = dn_val[:2]
        lo = len(c.search(people, SCOPE_SUB, f"(displayName={prefix}*)"))
        up = len(c.search(people, SCOPE_SUB, f"(displayName={prefix.upper()}*)"))
        emit("子串匹配大小写不敏感（与大写写法命中数一致）",
             lo == up and lo > 0, f"小写 {lo} / 大写 {up}")

        # UTF-8 往返：用完整值做等值匹配能命中同一条，说明 BER 里的字节没被破坏
        # （双字节/emoji 截断会在这里露出来）。
        eq = c.search(people, SCOPE_SUB, f"(displayName={dn_val})")
        emit("Unicode 属性值经 BER 往返无损（完整值等值匹配命中）",
             len(eq) >= 1, f"displayName={dn_val!r} 命中 {len(eq)}")

    # ── DN 转义（本生成器的特色数据）──
    # 部门里有一个名字本身含逗号的（AI, Data & Platform 组）。它的 DN 必须用 \,
    # 转义才是合法 DN；断言"能按转义 DN 精确取回，且名字未被截断"。
    company = "ou=company," + BASE_DN
    depts = c.search(company, SCOPE_SUB, "(objectClass=organizationalUnit)")
    comma_depts = [d for d in depts
                   if "," in ((d["attrs"].get("ou") or [""])[0] or "")]
    emit("存在名字含逗号的部门（转义用例）", len(comma_depts) == 1,
         f"命中 {len(comma_depts)} 个")
    if len(comma_depts) == 1:
        cd = comma_depts[0]
        name = cd["attrs"]["ou"][0]
        got = c.search(cd["dn"], SCOPE_BASE, "(objectClass=*)")
        # 按转义 DN 精确取回：DN 切分若不感知转义，会把这个部门当成两个层级而找不到。
        ok = len(got) == 1 and (got[0]["attrs"].get("ou") or [""])[0] == name
        emit("含逗号的部门可按转义 DN 精确取回且名字完整", ok,
             f"dn={cd['dn']} name={name!r}")

    # ── 真分页 ──
    # page_size=2 与 page_size=500 必须返回**相同**条数：只断言"有分页标记"的话，
    # 「翻了一页就停」也能过，而生产上 page_size 常设 500，一旦真分页坏掉，
    # 表现是"用户只导入了一部分"——最难往回追的那种。
    small = c.search(people, SCOPE_SUB, "(uid=*)", page_size=2)
    pages_small = c.last_pages
    big = c.search(people, SCOPE_SUB, "(uid=*)", page_size=500)
    emit("真分页：page_size=2 与 500 条数相同",
         len(small) == len(big) and len(big) > 2, f"小页 {len(small)} 大页 {len(big)}")
    emit("真分页：page_size=2 时确实翻了多页", pages_small > 1, f"页数 {pages_small}")

    # ── 四种成员关系模式 ──
    # 每个模式都必须能按模式表取到部门与用户：这是「支持对接到指定 FastGPT 环境」的底线，
    # 也是漏配 kind 时最先坏掉的地方。
    for mode, mode_cfg in MEMBERSHIP_MODES.items():
        group_mode = mode_cfg["membership_attr"] != "ou"
        org_base = ("ou=groups," + BASE_DN) if group_mode else company
        try:
            rows = c.mode_entries(base_dn=BASE_DN, org_base_dn=org_base, user_base_dn=people,
                                 mode=mode, page_size=500)
            orgs_n, users_n = len(rows["org_entries"]), len(rows["user_entries"])
            emit(f"模式 {mode}：部门/用户都能取到", orgs_n > 0 and users_n > 0,
                 f"部门 {orgs_n} 用户 {users_n}")
            emit(f"模式 {mode}：过滤器与模式表一致",
                 rows["org_filter"] == mode_cfg["org_filter"]
                 and rows["user_filter"] == mode_cfg["user_filter"],
                 f"{rows['org_filter']} / {rows['user_filter']}")
        except Exception as e:                   # noqa: BLE001
            emit(f"模式 {mode}：部门/用户都能取到", False, str(e))

    # 无成员组（空部门）必须照样被返回：posix 模式下它是一个合法部门，
    # 过滤掉它的话"空部门"这个用例就永远验不到。
    try:
        g = c.mode_entries(base_dn=BASE_DN, org_base_dn="ou=groups," + BASE_DN,
                           user_base_dn=people, mode="posix_member_uid", page_size=500)
        memberless = [o for o in g["org_entries"]
                      if not (o["attrs"].get("memberUid") or o["attrs"].get("member"))]
        emit("posix 模式返回无成员组（空部门用例可见）", len(memberless) > 0,
             f"{len(memberless)} 个")
    except Exception as e:                       # noqa: BLE001
        emit("posix 模式返回无成员组（空部门用例可见）", False, str(e))
finally:
    try:
        c.close()
    except Exception:                            # noqa: BLE001
        pass

print(f"DONE\t{_n}", flush=True)
PYEOF

# 断言程序的输出逐条喂给 check：这样条数统计与其它断言共用一个计数器，
# 失败时也能看到具体哪一条、实际值是多少。
SEEN=0; DONE_N=""
while IFS=$'\t' read -r tag name got detail; do
  # 去掉行尾 CR：Windows 上 python 往管道写文本会把 \n 转成 \r\n（管道不是 tty，
  # 但 CPython 的 stdout 仍是文本模式），于是 DONE 的条数会变成 "28\r" ——
  # 报错信息里显示成「期望 [28] 实际 [28]」，看着像不可能发生的假失败。
  name="${name%$'\r'}"
  case "$tag" in
    ASSERT)
      SEEN=$((SEEN+1))
      if [ "$got" = "True" ]; then check "$name" "True" "True"
      else check "$name" "True" "False（${detail%$'\r'}）"; fi ;;
    DONE) DONE_N="$name" ;;
  esac
done < <(PYTHONIOENCODING=utf-8 EXPECT_PORT="$PORT" EXPECT_TOTAL="$TOTAL" \
           $PY "$ASSERT_PY" "$PORT" "$BASE_DN" "$BIND_DN" "$BIND_PW" "$ROOT/backend" 2>&1)
# 条数必须对上：程序中途挂掉时会少打若干条，而"少跑一半"看起来和"全绿"一模一样。
check "自检程序完整跑完（断言条数一致）" "$DONE_N" "$SEEN"

echo "参数校验（平台侧也会拦，但服务端必须自己拒绝不真实的目录形态）"
# bind_dn 不落在 base_dn 下：服务端应直接拒绝启动，而不是"起来了但目录树基于一个错根"。
$PY "$ROOT/backend/tools/mock_ldap_server.py" --host 127.0.0.1 --port 0 \
  --base-dn "$BASE_DN" --bind-dn "cn=x,dc=other,dc=com" \
  --data-dir "$DATA_DIR_WIN/bad" > "$DATA_DIR/bad.log" 2>&1
check "bind_dn 不在 base_dn 下时拒绝启动" "True" \
  "$(grep -qiE 'bind|base_dn|拒绝|必须' "$DATA_DIR/bad.log" && echo True || echo False)"

echo "TLS（同端口 ldaps:// + https://）"
CERTS="$ROOT/backend/tools/certs"
if [ -f "$CERTS/cert.pem" ] && [ -f "$CERTS/key.pem" ]; then
  TLS_PORT="$($PY -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")"
  TLS_INSTANCE="${INSTANCE}-tls"
  $PY "$ROOT/backend/tools/mock_ldap_server.py" \
    --host 127.0.0.1 --port "$TLS_PORT" --instance-name "$TLS_INSTANCE" \
    --base-dn "$BASE_DN" --bind-dn "$BIND_DN" --bind-password "$BIND_PW" \
    --user-count "$USER_COUNT" --org-count 0 --org-depth 3 --seed "$SEED" \
    --enable-tls 1 --data-dir "$DATA_DIR_WIN/ldaptls" > "$DATA_DIR/tls.log" 2>&1 &
  TLS_PID=$!
  TLS_READY=0
  DEADLINE=$((SECONDS + 15))
  while [ "$SECONDS" -lt "$DEADLINE" ]; do
    # curl -k：自签证书；这里验的是"HTTPS 也在同一个端口上"，不是证书链。
    if curl -sfk --connect-timeout 2 --max-time 3 "https://127.0.0.1:${TLS_PORT}/health" 2>/dev/null \
       | grep -qF "$TLS_INSTANCE"; then TLS_READY=1; break; fi
    sleep 0.4
  done
  check "TLS 实例就绪（https:// 同端口可用）" "1" "$TLS_READY"
  if [ "$TLS_READY" = "1" ]; then
    # 同一套协议断言再过一遍 TLS 实例（同 seed → 数据相同）：证明 ldaps:// 与 https:// 共存，
    # 且 BER 在 TLS 之上照常工作。
    SEEN_T=0; DONE_T=""
    while IFS=$'\t' read -r tag name got detail; do
      name="${name%$'\r'}"                        # 同上去尾部 CR（python 文本模式写管道）
      case "$tag" in
        ASSERT)
          SEEN_T=$((SEEN_T+1))
          if [ "$got" = "True" ]; then check "TLS: $name" "True" "True"
          else check "TLS: $name" "True" "False（${detail%$'\r'}）"; fi ;;
        DONE) DONE_T="$name" ;;
      esac
    done < <(PYTHONIOENCODING=utf-8 EXPECT_PORT="$TLS_PORT" EXPECT_TOTAL="$TOTAL" \
               $PY "$ASSERT_PY" "$TLS_PORT" "$BASE_DN" "$BIND_DN" "$BIND_PW" \
               "$ROOT/backend" --tls 2>&1)
    check "TLS: 自检程序完整跑完（断言条数一致）" "$DONE_T" "$SEEN_T"
  fi
else
  # 缺证书时明确说"没验"，不能默默跳过：这条路径（自签证书 + ldaps + https 同端口）
  # 在缺证书的机器上就是没被验证过，报告里必须能看出这个缺口。
  echo "  ⚠️  跳过 TLS 断言：$CERTS 下没有证书（可先跑 scripts/gen_mock_certs.sh）"
  echo "     —— 本次运行**未验证** ldaps:// 与 https:// 同端口共存这条路径"
fi

echo "抓取留痕（唯一能看出目标环境发了什么的黑盒观测面）"
LOG_JSON="$($TOOL_CURL "$BASE/log")"
check "/log 有记录" "True" "$(echo "$LOG_JSON" | jq_get "len(d['entries'])>0")"
check "/log 含 bind 留痕" "True" "$(echo "$LOG_JSON" | jq_get "d['counts'].get('bind_ok',0)>0")"
# 拒绝留痕只能由服务端自己记：客户端看到的 49 也可能只是它自己算出来的，
# 两边对上才说明"口令错了"这件事是服务端判的、并且它没把这笔算成成功。
check "/log 记下了被拒的绑定（口令错是服务端判的）" "True" \
  "$(echo "$LOG_JSON" | jq_get "d['counts'].get('bind_fail',0)>0")"
check "/log 含 search 留痕" "True" "$(echo "$LOG_JSON" | jq_get "d['counts'].get('search',0)>0")"
# 留痕里必须能看到**检索起点**：LDAP 客户端不会告诉你它发了什么，排查"导入为空"时
# 第一个要看的就是"它到底搜的哪个 base"。这条断言把它钉住。
check "/log 记下了 search 的 base（可排查 empty 结果）" "True" \
  "$(echo "$LOG_JSON" | grep -qE 'base=[^ ]+' && echo True || echo False)"
# 绑定用的 DN 也要留痕：配错 DN 时（比如漏了 ou）就看这一行。
check "/log 记下了绑定 DN" "True" \
  "$(echo "$LOG_JSON" | grep -qF "dn=${BIND_DN}" && echo True || echo False)"

echo "启停（本脚本自身依赖的停机路径：能被 shell 终止且端口归还）"
# 这里验的是 **shell 终止**（本脚本 cleanup 与其它 smoke 脚本都走这条路）：
# 停不掉就会每次运行泄漏一个进程占着端口，下一次跑到这个端口上会直接失败。
# 注意**不**在这里断言"收到 SIGINT 后优雅退出"：Git Bash 的 kill -INT 传不到原生
# Windows 进程上（要对它有 console 才行），在 Windows 上命令本身就不成立，
# 断言只会得到一个与环境有关的假失败。平台的停机路径（mock_manager 先发 SIGINT、
# 超时再升级 SIGKILL）由 e2e 走真实的 stop 接口验证过，不在这里重复。
kill "$SRV_PID" 2>/dev/null
wait "$SRV_PID" 2>/dev/null
DEADLINE=$((SECONDS + 10))
while [ "$SECONDS" -lt "$DEADLINE" ] && kill -0 "$SRV_PID" 2>/dev/null; do sleep 0.3; done
check "被终止后进程退出" "True" \
  "$(kill -0 "$SRV_PID" 2>/dev/null && echo False || echo True)"
# 端口必须归还：进程没了但监听还在（比如交给子进程继承）会让下次启动失败，
# 而"进程已退出"这条断言正好看不出来。
check "退出后端口不再应答（无残留监听）" "False" \
  "$($PROBE_CURL "$BASE/health" >/dev/null 2>&1 && echo True || echo False)"
SRV_PID=""

echo
echo "════ 通过 $PASS 项，失败 $FAIL 项 ════"
[ "$FAIL" -eq 0 ] || { echo "服务端日志尾部："; tail -20 "$DATA_DIR/server.log"; exit 1; }
