#!/usr/bin/env bash
# Mock 文件库 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_file_server.sh [PORT]   （默认 19097）
set -uo pipefail

PORT="${1:-19097}"
TOKEN="test123"
BASE="http://127.0.0.1:${PORT}"
AUTH="Authorization: Bearer ${TOKEN}"
# 临时目录必须取 Windows 形式再交给 python：Git Bash 的 `mktemp -d` 给出 /tmp/tmp.XXXX，
# 而 bash 的 /tmp 是 C:/Users/<u>/AppData/Local/Temp、Windows python 的 /tmp 是 D:\tmp ——
# 两边指向不同物理目录，脚本会「断言全绿」却在 D:\tmp 下每次运行泄漏一棵 125 文件的目录树
# （cleanup 删的是 bash 那份）。改成先建目录、再用 pwd -W 取同一份的 Windows 路径。
DATA_DIR="/tmp/mockfile-smoke-$$"
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(cd "$DATA_DIR" && pwd -W)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASS=0; FAIL=0

cleanup() { [ -n "${SRV_PID:-}" ] && kill "$SRV_PID" 2>/dev/null; rm -rf "$DATA_DIR"; }
trap cleanup EXIT

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

echo "启动 Mock 文件库 Server @ ${BASE} ..."
python "$ROOT/backend/tools/mock_file_server.py" \
  --host 127.0.0.1 --port "$PORT" --auth-token "$TOKEN" \
  --base-path "" --preview-url-base "http://10.57.1.91:9998" \
  --data-dir "$DATA_DIR_WIN/files" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

for _ in $(seq 1 30); do
  curl -sf "$BASE/health" >/dev/null 2>&1 && break
  sleep 0.4
done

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
check "detail 含 rawId" "True" "$(curl -s "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "'rawId' in d['data']")"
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
