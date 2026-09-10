#!/usr/bin/env bash
# Mock 文件库 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_file_server.sh [PORT]   （默认 19097）
set -uo pipefail

PORT="${1:-19097}"
TOKEN="test123"
BASE="http://127.0.0.1:${PORT}"
AUTH="Authorization: Bearer ${TOKEN}"
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致 23 项全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 临时目录必须取 Windows 形式再交给 python：Git Bash 的 `mktemp -d` 给出 /tmp/tmp.XXXX，
# 而 bash 的 /tmp 是 C:/Users/<u>/AppData/Local/Temp、Windows python 的 /tmp 是 D:\tmp ——
# 两边指向不同物理目录，脚本会「断言全绿」却在 D:\tmp 下每次运行泄漏一棵 125 文件的目录树
# （cleanup 删的是 bash 那份）。改成先建目录、再用 pwd -W 取同一份的 Windows 路径。
DATA_DIR="/tmp/mockfile-smoke-$$"
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(cd "$DATA_DIR" && pwd -W)"
# pwd -W 是 MSYS/Git Bash 的扩展；GNU/Linux 的 pwd 不支持它会失败、DATA_DIR_WIN 变空，
# 服务端就会拿到被错误改写的绝对路径并被 build_demo_tree 清空重建——宁可在此直接拒绝。
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 本脚本需在 Git Bash / MSYS 下运行（依赖 pwd -W）"; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASS=0; FAIL=0

cleanup() {
  # wait 不可省：kill 后不问收，bash 会在最后一行之后再吐一行 "Terminated"（stderr），
  # 且端口未必已释放；wait 既消掉噪声也保证脚本返回前端口确实空出来。
  if [ -n "${SRV_PID:-}" ]; then
    kill "$SRV_PID" 2>/dev/null
    wait "$SRV_PID" 2>/dev/null
  fi
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

echo "启动 Mock 文件库 Server @ ${BASE} ..."
# 端口预检：本脚本端口是固定的，任何一次异常退出（SIGKILL、关终端、中断的 CI/agent 会话）
# 都可能留下孤儿实例。不预检的话，下面 23 项会全部打在孤儿身上并报「全绿」，而本次拉起的
# 进程其实早已因端口占用退出——即用别人的进程换来一次假的 PASS。
curl -sf "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或换 PORT"; exit 1; }

python "$ROOT/backend/tools/mock_file_server.py" \
  --host 127.0.0.1 --port "$PORT" --auth-token "$TOKEN" \
  --base-path "" --preview-url-base "http://10.57.1.91:9998" \
  --data-dir "$DATA_DIR_WIN/files" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

READY=0
for _ in $(seq 1 30); do
  curl -sf "$BASE/health" >/dev/null 2>&1 && { READY=1; break; }
  sleep 0.4
done
# 就绪失败必须在此处显式报错：否则下面 23 项会各报一次「期望 X 实际 []」，
# 把真正的根因（启动失败/端口被占）埋进噪声里；而 server.log 会被 cleanup 删掉。
# kill -0 一起判：预检到起服务之间仍有 TOCTOU 窗口，若端口在该窗口被他人抢占，
# 应答 /health 的是别人、READY 仍会为 1，但我们的进程已因 bind 失败退出。
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 服务未在 12s 内就绪（启动失败或端口被占），服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi

jq_get() { python -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "健康检查"
check "/health status" "ok" "$(curl -s "$BASE/health" | jq_get "d['status']")"
check "/api/health 文件数" "125" "$(curl -s "$BASE/api/health" | jq_get "d['file_count']")"

echo "契约端点"
check "根目录顶级项数" "7" \
  "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq_get "len(d['data'])")"

PID_SHARED="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='shared_lib'][0]")"
check "shared_lib 子项" "['common', 'hooks', 'i18n']" \
  "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
    | jq_get "sorted(x['name'] for x in d['data'])")"

check "id 为 24 位 hex" "True" \
  "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
    | jq_get "all(len(x['id'])==24 for x in d['data'])")"

FID="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='common'][0]")"
F2="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$FID\"}" \
  | jq_get "d['data'][0]['id']")"
check "detail 成功" "True" "$(curl -s "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['success']")"
# 断言 rawId 与 id *相等*，而非仅「存在」：只查存在的话，rawId 取任意错值都能通过
check "detail 的 rawId 与 id 一致" "True" "$(curl -s "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['data']['rawId']==d['data']['id']")"
check "content 有 content 字段" "True" "$(curl -s "$BASE/v1/file/content?id=$F2" -H "$AUTH" | jq_get "'content' in d['data']")"
check "read 返回相对 url" "True" \
  "$(curl -s "$BASE/v1/file/read?id=$F2" -H "$AUTH" | jq_get "d['data']['url'].startswith('/api/v1/raw/')")"

echo "文件级权限（回归断言：守住 as_posix 统一口径，见 Task 1 Step 8）"
PFDIR="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='test-file-permission'][0]")"
PFLIST="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PFDIR\"}")"
NOBODY="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='nobody.txt'][0]")"
RWID="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='user1_rw.txt'][0]")"
check "nobody.txt 无任何权限" "[]" \
  "$(curl -s "$BASE/v1/file/detail?id=$NOBODY" -H "$AUTH" | jq_get "d['data']['permissions']")"
check "user1_rw.txt 写权限未被降级为读" "2" \
  "$(curl -s "$BASE/v1/file/detail?id=$RWID" -H "$AUTH" | jq_get "[x['permission'] for x in d['data']['permissions']][0]")"

echo "previewURL 分支"
PVID="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='previewURL'][0]")"
PVID2="$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PVID\"}" \
  | jq_get "d['data'][0]['id']")"
check "previewURL 无 content" "False" "$(curl -s "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "'content' in d['data']")"
check "previewUrl 前缀正确" "True" \
  "$(curl -s "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "d['data']['previewUrl'].startswith('http://10.57.1.91:9998/')")"
RAW="$(curl -s "$BASE/v1/file/read?id=$PVID2" -H "$AUTH" | jq_get "d['data']['url']")"
# previewURL 下是中文文件名：curl 的请求行只能是 ASCII，必须先 percent-encode，
# 否则 h11 在路由前直接回 400；MSYS_NO_PATHCONV=1 防止 Git Bash 把 / 开头参数改写成
# C:/Program Files/Git/...（两者都会让这项断言无端失败）。
RAWENC="$(MSYS_NO_PATHCONV=1 python -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$RAW")"
check "二进制下载 200" "200" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE$RAWENC" -H "$AUTH")"

echo "鉴权与异常"
check "无 token → 401" "401" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/file/list" -H 'Content-Type: application/json' -d '{}')"
check "错 token → 401" "401" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H 'Authorization: Bearer wrong')"
check "未知 id → success=false" "False" "$(curl -s "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H "$AUTH" | jq_get "d['success']")"
check "未知 parentId → 空数组" "[]" "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"parentId":"deadbeefdeadbeefdeadbeef"}' | jq_get "d['data']")"
# 路径穿越：只断言 403/404 是弱断言——目标不存在时，即便守卫被删也只会 404（实测如此：
# 删掉 resolve_path 的 is_relative_to 守卫后，穿越 /etc/passwd 仍返回 404，本行照样通过）。
# 故先在**数据根之外**放一个哨兵文件，再穿越到它：守卫在则 403 拒绝，守卫失效则会把根外
# 文件读出（200）——「根外文件不得泄漏」才是这里真正要守的性质。
# 注意 --path-as-is 是承重的：去掉它 curl 会先规范化掉 `..`，请求变成
# /api/v1/raw/sentinel-outside.txt（根内真实文件），本项立刻退化成恒真的空断言。
echo "decoy-outside-root" > "$DATA_DIR_WIN/sentinel-outside.txt"
check "路径穿越不泄漏根外文件" "True" \
  "$(curl -s --path-as-is -o /dev/null -w '%{http_code}' "$BASE/api/v1/raw/../sentinel-outside.txt" -H "$AUTH" | grep -qE '^(403|404)$' && echo True || echo False)"
check "搜索过滤 test" "True" \
  "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"test"}' | jq_get "all('test' in x['name'].lower() for x in d['data'])")"

echo "留痕与内省"
check "留痕有记录" "True" "$(curl -s "$BASE/log" | jq_get "len(d['entries'])>0")"
check "留痕含 401 条目" "True" "$(curl -s "$BASE/log" | jq_get "any(str(e['status'])=='401' for e in d['entries'])")"
check "/config 文件数" "125" "$(curl -s "$BASE/config" | jq_get "d['file_count']")"

echo
echo "════ 通过 $PASS 项，失败 $FAIL 项 ════"
[ "$FAIL" -eq 0 ] || { echo "服务端日志尾部："; tail -20 "$DATA_DIR/server.log"; exit 1; }
