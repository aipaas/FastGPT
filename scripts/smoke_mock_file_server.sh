#!/usr/bin/env bash
# Mock 文件库 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_file_server.sh [PORT]   （省略 PORT 时自动取一个空闲端口）
set -uo pipefail

# 默认取空闲端口而不写死：写死端口是「孤儿实例冒充本次服务」的主因——任何一次异常退出
# 留下的孤儿都会长期占着那个端口。显式传 PORT 仍以其为准（便于复现某个端口上的行为）。
PORT="${1:-$(python -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")}"
# 每次运行一个唯一 token：就绪判定靠它证明「应答者确实是本次拉起的进程」。
# 详见下方 /config 身份校验处的说明——单靠 kill -0 证明不了这一点。
TOKEN="test123-$$-${RANDOM}"
BASE="http://127.0.0.1:${PORT}"
AUTH="Authorization: Bearer ${TOKEN}"
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致 23 项全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 探活类 curl 必须带超时：被探测方可能是「accept 了但永不回应」的进程
# （裸 TCP listener 就是这样），没有超时会让整个脚本永远挂住。
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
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
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出（SIGKILL、关终端、中断的会话）
# 留下的孤儿。不预检的话，下面 23 项会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实
# 早已因端口占用退出——即用别人的进程换来一次假的 PASS。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

python "$ROOT/backend/tools/mock_file_server.py" \
  --host 127.0.0.1 --port "$PORT" --auth-token "$TOKEN" \
  --base-path "" --preview-url-base "http://10.57.1.91:9998" \
  --data-dir "$DATA_DIR_WIN/files" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸。
# 只看「端口上有人应答 /health」无法区分本次拉起的进程与抢占同端口者：实测首次应答到达时
# 我们的进程可能尚未走到 bind，稍后才死于 10048，而那一刻 kill -0 仍返回成功——于是 23 项
# 全部打在别人身上却报全绿。/config 无鉴权且回显 auth_token（见设计文档），
# 故用本次运行唯一的 token 证明应答者身份：身份不对就永远不算就绪。
probe_auth_token() {
  $PROBE_CURL "$BASE/config" 2>/dev/null \
    | python -c "import sys,json;print(json.load(sys.stdin).get('auth_token',''))" 2>/dev/null
}

# 用墙钟而不是迭代次数限定等待：探活被 --max-time 3 封顶，若被探测方「accept 了却不回应」
# （裸 TCP listener 便是如此），30 次迭代会拖到约 100s，长于下面报错文案声称的 12s。
READY=0
DEADLINE=$((SECONDS + 12))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  [ "$(probe_auth_token)" = "$TOKEN" ] && { READY=1; break; }
  sleep 0.4
done
# 就绪失败必须在此处显式报错：否则下面 23 项会各报一次「期望 X 实际 []」，
# 把真正的根因（启动失败/端口被占）埋进噪声里；而 server.log 会被 cleanup 删掉。
# kill -0 作为补充：本次进程已退出则无论 READY 如何都不可信。
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 服务未在 12s 内就绪（启动失败，或端口被他人抢占），服务端日志："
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
# 断言精确集合，而不是 all('test' in name)：all 对空序列恒为真，于是「搜索返回空集」和
# 「把子串匹配误写成相等匹配」两种改法都能拿到 23/23 全绿（实测均如此）。精确集合同时钉住
# 设计文档 ET-009 的两条语义：仅返回名称含 test 的条目、不区分大小写。
check "搜索过滤 test" "['test-file-permission']" \
  "$(curl -s -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"test"}' | jq_get "sorted(x['name'] for x in d['data'])")"

echo "留痕与内省"
check "留痕有记录" "True" "$(curl -s "$BASE/log" | jq_get "len(d['entries'])>0")"
check "留痕含 401 条目" "True" "$(curl -s "$BASE/log" | jq_get "any(str(e['status'])=='401' for e in d['entries'])")"
check "/config 文件数" "125" "$(curl -s "$BASE/config" | jq_get "d['file_count']")"

echo
# 收尾再确认一次身份与存活：断言期间本次进程若已退出，PASS 同样不可信——那只能说明
# 中途有别的进程在应答（就绪判断只覆盖了启动那一刻）。
if ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 冒烟期间本次服务进程已退出，结果不可信，服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi
echo "════ 通过 $PASS 项，失败 $FAIL 项 ════"
[ "$FAIL" -eq 0 ] || { echo "服务端日志尾部："; tail -20 "$DATA_DIR/server.log"; exit 1; }
