#!/usr/bin/env bash
# Mock 钉钉「登录 + 同步同源」冒烟：起一个实例，走完整 OAuth 用户流，
# 再确认登录拿到的 userid 就在同步数据里（这一步就是过去 40035 的根因）。
# 用法: bash scripts/smoke_mock_dingtalk_login.sh [PORT]   （省略端口时取空闲端口）
#
# 要证明的性质：
#   1. 授权页能出 code，且 code 只能一次性使用；
#   2. code → 用户级 accessToken → users/me 能拿到 unionId；
#   3. unionId → getbyunionid → userid，且该 userid 存在于同一实例的通讯录里；
#   4. 非法 redirect_uri 被拒绝、错误用户 token 被拒绝（不是"永远绿"）。
#
# 校验者与被测者保持两套实现：只用标准库 urllib + 手写断言，不 import 服务端。
set -uo pipefail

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
PORT="${1:-$(free_port)}"
BASE="http://127.0.0.1:${PORT}"
INSTANCE="smoke-dingtalk-login-$$-${RANDOM}"
APP_KEY="dingmockappkey"
APP_SECRET="dingmockappsecret"
SEED=20261118
LOG="${TMPDIR:-/tmp}/mock-dingtalk-login-smoke-$$.log"
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
TOOL_CURL="curl -s --connect-timeout 2 --max-time 10"

SRV_PID=""
cleanup() {
  [ -n "$SRV_PID" ] && { kill "$SRV_PID" 2>/dev/null; wait "$SRV_PID" 2>/dev/null; }
  rm -f "$LOG"
}
trap cleanup EXIT

PASS=0; FAIL=0
check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}
jq_get() { $PY -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信"; exit 1; }

echo "启动 Mock 钉钉 Server @ ${BASE} ..."
$PY "$ROOT/backend/tools/mock_dingtalk_server.py" \
  --host 127.0.0.1 --port "$PORT" --instance-name "$INSTANCE" \
  --seed "$SEED" --user-count 8 --dept-count 4 --require-token 1 \
  --app-key "$APP_KEY" --app-secret "$APP_SECRET" > "$LOG" 2>&1 &
SRV_PID=$!

deadline=$((SECONDS + 15))
until $PROBE_CURL "$BASE/health" >/dev/null 2>&1; do
  [ "$SECONDS" -ge "$deadline" ] && { echo "❌ 实例未在 15s 内就绪"; cat "$LOG"; exit 1; }
  sleep 0.3
done
echo "就绪"

echo "1) 授权页"
PAGE="$($TOOL_CURL "${BASE}/oauth2/auth?client_id=${APP_KEY}&redirect_uri=http%3A%2F%2F127.0.0.1%3A9%2Fcb&response_type=code&state=st-1&scope=openid")"
check "页面标题" "True" "$(echo "$PAGE" | grep -qF 'Mock 钉钉 授权登录' && echo True || echo False)"
CODE="$($PY - "$PAGE" <<'EOF'
import html, sys
from urllib.parse import urlparse, parse_qs
page = sys.argv[1] if len(sys.argv) > 1 else ""
# 取第一个 <a class="user" href="...">：href 里 & 被转义成 &amp;
import re
m = re.search(r'<a class="user" href="([^"]+)"', page)
if not m:
    print(""); raise SystemExit
q = parse_qs(urlparse(html.unescape(m.group(1))).query)
print((q.get("code") or [""])[0])
EOF
)"
check "授权页给出 code" "True" "$([ -n "$CODE" ] && echo True || echo False)"

BAD="$($TOOL_CURL "${BASE}/oauth2/auth?redirect_uri=file%3A%2F%2F%2Fetc%2Fpasswd&state=x")"
check "非法 redirect_uri 被拒" "True" "$(echo "$BAD" | grep -qF 'redirect_uri 必须是 http(s) 绝对地址' && echo True || echo False)"

echo "2) code → 用户级 accessToken"
TOKEN="$($TOOL_CURL -X POST "${BASE}/v1.0/oauth2/userAccessToken" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"${APP_KEY}\",\"clientSecret\":\"${APP_SECRET}\",\"code\":\"${CODE}\",\"grantType\":\"authorization_code\"}" \
  | jq_get "d.get('accessToken','')")"
check "换到 accessToken" "True" "$([ -n "$TOKEN" ] && echo True || echo False)"

REUSE_CODE="$($TOOL_CURL -o /dev/null -w '%{http_code}' -X POST "${BASE}/v1.0/oauth2/userAccessToken" \
  -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"${APP_KEY}\",\"clientSecret\":\"${APP_SECRET}\",\"code\":\"${CODE}\",\"grantType\":\"authorization_code\"}")"
check "code 不能二次使用（400）" "400" "$REUSE_CODE"

echo "3) users/me → unionId"
ME="$($TOOL_CURL "${BASE}/v1.0/contact/users/me" -H "x-acs-dingtalk-access-token: ${TOKEN}")"
UNION_ID="$(echo "$ME" | jq_get "d.get('unionId','')")"
check "users/me 返回 unionId" "True" "$([ -n "$UNION_ID" ] && echo True || echo False)"
check "错误用户 token 被拒（401）" "401" "$($TOOL_CURL -o /dev/null -w '%{http_code}' \
  "${BASE}/v1.0/contact/users/me" -H 'x-acs-dingtalk-access-token: bogus')"

echo "4) unionId → userid，且 userid 在同步数据里"
# 业务接口（getbyunionid / user/list）要企业 access_token；与登录用的用户级 token 是两回事。
APP_TOKEN="$($TOOL_CURL "${BASE}/gettoken?appkey=${APP_KEY}&appsecret=${APP_SECRET}" \
  | jq_get "d.get('access_token','')")"
[ -n "$APP_TOKEN" ] || { echo "❌ /gettoken 未返回 access_token"; exit 1; }

BYUNION="$($TOOL_CURL -X POST "${BASE}/topapi/user/getbyunionid?access_token=${APP_TOKEN}" \
  -H 'Content-Type: application/json' -d "{\"unionid\":\"${UNION_ID}\"}")"
USER_ID="$(echo "$BYUNION" | jq_get "d.get('result',{}).get('userid','')")"
check "getbyunionid 成功（errcode=0）" "0" "$(echo "$BYUNION" | jq_get "d.get('errcode')")"
check "反解出 userid" "True" "$([ -n "$USER_ID" ] && echo True || echo False)"

USERS="$($TOOL_CURL "${BASE}/users?size=200")"
check "登录用户存在于同一实例的通讯录" "True" \
  "$(if [ -n "$USER_ID" ] && printf '%s' "$USERS" | grep -qF "\"${USER_ID}\""; then echo True; else echo False; fi)"

echo "5) 错误 unionId 仍按真钉钉报 40035"
check "未知 unionid → 40035" "40035" \
  "$($TOOL_CURL -X POST "${BASE}/topapi/user/getbyunionid?access_token=${APP_TOKEN}" \
     -H 'Content-Type: application/json' -d '{"unionid":"not-in-this-org"}' | jq_get "d.get('errcode')")"

echo
if [ "$FAIL" -eq 0 ]; then echo "✅ 全部通过（${PASS} 项）"; else echo "❌ ${FAIL} 项失败（通过 ${PASS} 项）"; exit 1; fi
