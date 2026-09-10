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
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致各项断言全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 探活类 curl 必须带超时：被探测方可能是「accept 了但永不回应」的进程
# （裸 TCP listener 就是这样），没有超时会让整个脚本永远挂住。
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
# 断言行用的 curl 也必须带超时，理由同上：服务端若中途挂住（accept 了却永不回应），
# 裸 `curl -s` 没有时间上限，整个脚本会永久挂起而不是判红——CI 上表现为超时，比失败更难查。
CURL="curl -s --connect-timeout 2 --max-time 10"
# 临时目录必须取 Windows 形式再交给 python：Git Bash 的 `mktemp -d` 给出 /tmp/tmp.XXXX，
# 而 bash 的 /tmp 是 C:/Users/<u>/AppData/Local/Temp、Windows python 的 /tmp 是 D:\tmp ——
# 两边指向不同物理目录，脚本会「断言全绿」却在 D:\tmp 下每次运行泄漏一棵 125 文件的目录树
# （cleanup 删的是 bash 那份）。改成先建目录、再用 pwd -W 取同一份的 Windows 路径。
DATA_DIR="/tmp/mockfile-smoke-$$"
# trap 必须在建目录**之前**注册：否则下面 pwd -W 缺失时的 exit 1 会绕过 trap，留下一个
# 没人删的空目录（实测）。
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
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(cd "$DATA_DIR" && pwd -W)"
# pwd -W 是 MSYS/Git Bash 的扩展；GNU/Linux 的 pwd 不支持它会失败、DATA_DIR_WIN 变空，
# 服务端就会拿到被错误改写的绝对路径并被 build_demo_tree 清空重建——宁可在此直接拒绝。
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 本脚本需在 Git Bash / MSYS 下运行（依赖 pwd -W）"; exit 1; }
# curl 丢弃响应体的输出目标不能用 /dev/null：MSYS 只在未导出 MSYS_NO_PATHCONV 时才把它改写成
# Windows 空设备；一旦调用方导出了该变量（Windows 上为 Docker 等很常见），curl 拿到的是字面量
# /dev/null，打不开输出文件而以退出码 23 结束——但 -w 的 http_code 照常打印。本脚本设了
# pipefail，于是「curl | grep 命中」的管道整体仍判为失败，`&& echo True` 不执行、断言无端变红
# （实测：同一请求单独跑返回 True，走这一行返回 False）。
# 承重的是**路径必须是 Windows 形式**（这里取自 $DATA_DIR_WIN），不是「可写」：同一变量下
# 换成 MSYS 形式的 /tmp/... 同样打不开（实测退出码 23）。谁把它"化简"成 $DATA_DIR/curl-sink，
# 这个修复就会静默回退。
CURL_SINK="$DATA_DIR_WIN/curl-sink"
# ROOT 同样取 Windows 形式：若停留在 MSYS 的 /d/... 形式，只要调用方导出过
# MSYS_NO_PATHCONV=1（Windows 上为了 Docker 等很常见），MSYS 就不再把它改写成 D:\...，
# Windows python 会相对当前盘符解析成 D:\d\... 并报 can't open file。用 pwd -W 后两种环境一致。
ROOT="$(cd "$(dirname "$0")/.." && pwd -W)"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

echo "启动 Mock 文件库 Server @ ${BASE} ..."
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出（SIGKILL、关终端、中断的会话）
# 留下的孤儿。不预检的话，下面各项断言会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实
# 早已因端口占用退出——即用别人的进程换来一次假的 PASS。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

# 前缀故意取一个**非默认值**（模块默认是 http://10.57.1.91:9998）：沿用默认值时，脚本分不清
# 「服务端采纳了 --preview-url-base」与「服务端把默认值写死在代码里」——而按实例参数化正是
# Task 1 要保证的性质。实测「忽略 CLI 参数、回退默认值」这种改法在沿用默认值时能拿到全绿。
PREVIEW_BASE="http://127.0.0.1:19998/pfx"
python "$ROOT/backend/tools/mock_file_server.py" \
  --host 127.0.0.1 --port "$PORT" --auth-token "$TOKEN" \
  --base-path "" --preview-url-base "$PREVIEW_BASE" \
  --data-dir "$DATA_DIR_WIN/files" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸。
# 只看「端口上有人应答 /health」无法区分本次拉起的进程与抢占同端口者：实测首次应答到达时
# 我们的进程可能尚未走到 bind，稍后才死于 10048，而那一刻 kill -0 仍返回成功——于是各项
# 断言全部打在别人身上却报全绿。/config 无鉴权且回显 auth_token（见设计文档），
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
# 就绪失败必须在此处显式报错：否则下面各项断言会各报一次「期望 X 实际 []」，
# 把真正的根因（启动失败/端口被占）埋进噪声里；而 server.log 会被 cleanup 删掉。
# kill -0 作为补充：本次进程已退出则无论 READY 如何都不可信。
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  # 这条分支最常覆盖的其实是**身份不符**：服务端起来了、端口也没被占，只是没采纳 --auth-token
  # （或应答者不是本次进程）。实测那种情况下日志里只有正常启动行、没有任何报错，若文案不提
  # 身份，根因还得人工再推一步。
  echo "❌ 服务未在 12s 内就绪（启动失败／端口被他人抢占／应答者身份不符——即 --auth-token 未被采纳），服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi

jq_get() { python -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "健康检查"
check "/health status" "ok" "$($CURL "$BASE/health" | jq_get "d['status']")"
check "/api/health 文件数" "125" "$($CURL "$BASE/api/health" | jq_get "d['file_count']")"

echo "契约端点"
# list 的信封 success 必须一起断：只断 data 的话，把 success 翻成 False（数据完全正确）仍能
# 全绿（实测如此），而 TC-001 要求每步都返回 {success:true,data:...}。
check "根目录顶级项数" "7" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq_get "d['success'] and len(d['data'])")"

PID_SHARED="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='shared_lib'][0]")"
check "shared_lib 子项" "['common', 'hooks', 'i18n']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
    | jq_get "d['success'] and sorted(x['name'] for x in d['data'])")"

# 必须连字符集一起断：只断长度的话，24 位但非 hex 的 id（如 "zz" + 22 位）照样全绿（实测如此），
# 而 FastGPT 的 ParentIdSchema 是 /^([0-9a-fA-F]{24})?$/，非 hex 直接对接不上。
# 同时显式要求 data 非空：all() 对空序列恒真，正是第 3 轮修掉的那类空洞。
check "id 为 24 位 hex" "True" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
    | jq_get "len(d['data'])>0 and all(len(x['id'])==24 and all(c in '0123456789abcdefABCDEF' for c in x['id']) for x in d['data'])")"

FID="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PID_SHARED\"}" \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='common'][0]")"
F2LIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$FID\"}")"
F2="$(echo "$F2LIST" | jq_get "d['data'][0]['id']")"
F2NAME="$(echo "$F2LIST" | jq_get "d['data'][0]['name']")"
check "detail 成功" "True" "$($CURL "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['success']")"
# 断言 rawId 与 id *相等*，而非仅「存在」：只查存在的话，rawId 取任意错值都能通过
check "detail 的 rawId 与 id 一致" "True" "$($CURL "$BASE/v1/file/detail?id=$F2" -H "$AUTH" | jq_get "d['data']['rawId']==d['data']['id']")"
# 断言正文与磁盘上的文件**逐字节相同**，而不是只断 'content' 键存在：只断键存在的话，
# 把 title/content 两个变量对调、或让 content 恒为空串，都能拿到全绿（实测均如此）。
# 而那段文本正是 FastGPT 要摄取进知识库的载荷（TC-006），也是对下游唯一有意义的部分。
check "content 正文与磁盘文件一致" "True" \
  "$($CURL "$BASE/v1/file/content?id=$F2" -H "$AUTH" | jq_get "d['data']['content'] == open(r'$DATA_DIR_WIN/files/shared_lib/common/$F2NAME', encoding='utf-8').read()")"
# 断 url 指向的是**这个文件**，而不是「以 /api/v1/raw/ 开头」：只断前缀的话，read 指向根内
# 任意另一个文件都能全绿（实测如此），而 FastGPT 正是拿这个 url 去取正文的。
check "read 的 url 指向该文件" "/api/v1/raw/shared_lib/common/$F2NAME" \
  "$($CURL "$BASE/v1/file/read?id=$F2" -H "$AUTH" | jq_get "d['data']['url']")"

echo "文件级权限（回归断言：守住 as_posix 统一口径，见 Task 1 Step 8）"
PFDIR="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='test-file-permission'][0]")"
PFLIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PFDIR\"}")"
NOBODY="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='nobody.txt'][0]")"
RWID="$(echo "$PFLIST" | jq_get "[x['id'] for x in d['data'] if x['name']=='user1_rw.txt'][0]")"
check "nobody.txt 无任何权限" "[]" \
  "$($CURL "$BASE/v1/file/detail?id=$NOBODY" -H "$AUTH" | jq_get "d['data']['permissions']")"
check "user1_rw.txt 写权限未被降级为读" "2" \
  "$($CURL "$BASE/v1/file/detail?id=$RWID" -H "$AUTH" | jq_get "[x['permission'] for x in d['data']['permissions']][0]")"

echo "previewURL 分支"
PVID="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  | jq_get "[x['id'] for x in d['data'] if x['name']=='previewURL'][0]")"
PVID2LIST="$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d "{\"parentId\":\"$PVID\"}")"
PVID2="$(echo "$PVID2LIST" | jq_get "d['data'][0]['id']")"
PVID2NAME="$(echo "$PVID2LIST" | jq_get "d['data'][0]['name']")"
check "previewURL 无 content" "False" "$($CURL "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "'content' in d['data']")"
# 断言**完整 URL 相等**（配置前缀 + 文件名），而不是「以某前缀开头」：只断前缀的话，丢掉
# 文件名或丢掉扩展名都能通过（实测均全绿），等于没验证这个 URL 指向真实文件。断言整个串
# 还顺带钉住「前缀来自 --preview-url-base」——它取的是非默认的 $PREVIEW_BASE。
check "previewUrl = 配置前缀 + 文件名" "$PREVIEW_BASE/$PVID2NAME" \
  "$($CURL "$BASE/v1/file/content?id=$PVID2" -H "$AUTH" | jq_get "d['data']['previewUrl']")"
RAW="$($CURL "$BASE/v1/file/read?id=$PVID2" -H "$AUTH" | jq_get "d['data']['url']")"
# previewURL 下是中文文件名：curl 的请求行只能是 ASCII，必须先 percent-encode，
# 否则 h11 在路由前直接回 400；MSYS_NO_PATHCONV=1 防止 Git Bash 把 / 开头参数改写成
# C:/Program Files/Git/...（两者都会让这项断言无端失败）。
RAWENC="$(MSYS_NO_PATHCONV=1 python -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$RAW")"
DLCODE="$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$RAWENC" -H "$AUTH")"
check "二进制下载 200" "200" "$DLCODE"
# 正文身份必须单独断：只断 200 的话，把 raw 改成返回根内任意另一个文件的字节仍能全绿（实测
# 如此），而这个端点是 previewURL 目录下文件的**唯一**正文通道（/v1/file/content 对该目录
# 不返回正文），正是 FastGPT 真去取内容的地方。这里与磁盘上那份二进制逐字节比对。
check "下载正文与磁盘文件逐字节一致" "True" \
  "$(cmp -s "$CURL_SINK" "$DATA_DIR_WIN/files/previewURL/$PVID2NAME" && echo True || echo False)"

echo "鉴权与异常"
check "无 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' -X POST "$BASE/v1/file/list" -H 'Content-Type: application/json' -d '{}')"
check "错 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H 'Authorization: Bearer wrong')"
# 下载端点也要验鉴权：它带 Authorization 且是 FastGPT 真正去取正文的端点，把它自己的
# get_username 删掉会让该端点完全公开，而其余断言照样全绿（实测如此）。
check "下载端点无 token → 401" "401" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$RAWENC")"
check "未知 id → success=false" "False" "$($CURL "$BASE/v1/file/detail?id=deadbeefdeadbeefdeadbeef" -H "$AUTH" | jq_get "d['success']")"
check "未知 parentId → 空数组" "[]" "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"parentId":"deadbeefdeadbeefdeadbeef"}' | jq_get "d['success'] and d['data']")"
# 路径穿越：只断言 403/404 是弱断言——目标不存在时，即便守卫被删也只会 404（实测如此：
# 删掉 resolve_path 的 is_relative_to 守卫后，穿越 /etc/passwd 仍返回 404，本行照样通过）。
# 故先在**数据根之外**放一个哨兵文件，再穿越到它：守卫在则 403 拒绝，守卫失效则会把根外
# 文件读出（200）——「根外文件不得泄漏」才是这里真正要守的性质。
# 注意 --path-as-is 是承重的：去掉它 curl 会先规范化掉 `..`，请求变成
# /api/v1/raw/sentinel-outside.txt（根内真实文件），本项立刻退化成恒真的空断言。
echo "decoy-outside-root" > "$DATA_DIR_WIN/sentinel-outside.txt"
check "路径穿越不泄漏根外文件" "True" \
  "$($CURL --path-as-is -o "$CURL_SINK" -w '%{http_code}' "$BASE/api/v1/raw/../sentinel-outside.txt" -H "$AUTH" | grep -qE '^(403|404)$' && echo True || echo False)"
# 断言精确集合，而不是 all('test' in name)：all 对空序列恒为真，于是「搜索返回空集」和
# 「把子串匹配误写成相等匹配」两种改法都能拿到全绿（实测均如此）。
check "搜索过滤 test" "['test-file-permission']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"test"}' | jq_get "sorted(x['name'] for x in d['data'])")"
# 大小写不敏感必须**单独**一项：上面那项的查询串与命中文件名都是小写，case-sensitive 的
# 实现照样通过（实测如此），而 ET-009 明确要求不区分大小写——两条语义各要一项才钉得住。
check "搜索过滤 大小写不敏感" "['test-file-permission']" \
  "$($CURL -X POST "$BASE/v1/file/list" -H "$AUTH" -H 'Content-Type: application/json' -d '{"searchKey":"TEST"}' | jq_get "sorted(x['name'] for x in d['data'])")"

echo "留痕与内省"
check "留痕有记录" "True" "$($CURL "$BASE/log" | jq_get "len(d['entries'])>0")"
check "留痕含 401 条目" "True" "$($CURL "$BASE/log" | jq_get "any(str(e['status'])=='401' for e in d['entries'])")"
check "/config 文件数" "125" "$($CURL "$BASE/config" | jq_get "d['file_count']")"
# 证明服务端确实采纳了 --data-dir：在**请求的数据根内**新增一个文件，再用 /config 的
# file_count 读回。这里只能用 /config：count_files 是实时遍历、不走缓存，而列表端点走的
# _all_paths 带缓存，看不到中途新增的文件。若服务端忽略该参数、另建了一棵树，这里仍是 125，
# 本项即变红——而「忽略 --data-dir」正是让路径穿越那项退化成恒真 404 的前提条件。
MARKER="$DATA_DIR_WIN/files/zz-marker-$$.txt"
echo "marker" > "$MARKER"
check "data-dir 被采纳（根内新增文件可见）" "126" "$($CURL "$BASE/config" | jq_get "d['file_count']")"
rm -f "$MARKER"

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
