#!/usr/bin/env bash
# Mock 站点 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_site_server.sh [PORT]   （省略 PORT 时自动取一个空闲端口）
set -uo pipefail

# 临时目录必须取「本机 python 认得的绝对路径」再交给 python：
#   - Git Bash / MSYS：mktemp 给出 /tmp/tmp.XXXX，而 bash 的 /tmp 与 Windows python 的 /tmp
#     指向不同物理目录，脚本会「断言全绿」却在另一个盘上每次运行泄漏一棵目录树
#     （cleanup 删的是 bash 那份）。故必须换成 Windows 形式。
#   - GNU/Linux：没有 pwd -W，pwd 本身就是正确形式。
# 两种情形都由 WINPATH 统一处理；早先这里写死 pwd -W 并直接报错退出，
# 结果脚本在目标 Linux 环境上根本跑不起来——而"在目标系统上验证"正是它的意义。
WINPATH() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }

# ROOT 同样要走 WINPATH：MSYS 的 /d/... 在 MSYS_NO_PATHCONV=1 时不会被改写，
# Windows python 会解析成 D:\d\... 并报 can't open file。
ROOT="$(WINPATH "$(dirname "$0")/..")"

# 解释器选择。远端部署的真实解释器是 backend/venv/bin/python（systemd 单元的 ExecStart
# 就是它），而 `python` 在纯 Linux 上常常根本不存在（只有 python3），系统 python3 又未必
# 装了 fastapi/uvicorn。任一环节挑错，表现都是"起不来"，且日志里只说找不到模块。
# 故按「环境变量 PYTHON → 项目 venv → python3 → python」顺序取第一个**真的能跑起来**的。
#
# 判定标准不能用 `[ -x ]`（可执行）而必须**实际导入依赖**：Windows 上 python3 常常是
# Microsoft Store 的占位存根（App Execution Alias），文件存在、可执行位也有，一运行却只
# 打印"Python was not found…"然后失败——`-x` 判据会把它选中，脚本随后死在一个与
# 本功能毫无关系的报错上。导入探针同时保证了选中的解释器确实能拉起本服务。
PY=""
for _cand in "${PYTHON:-}" "$ROOT/backend/venv/bin/python" "$(command -v python3)" "$(command -v python)"; do
  [ -n "$_cand" ] && [ -x "$_cand" ] || continue
  "$_cand" -c "import fastapi, uvicorn" >/dev/null 2>&1 && { PY="$_cand"; break; }
done
[ -n "$PY" ] || { echo "❌ 找不到能导入 fastapi/uvicorn 的 python 解释器（可用 PYTHON=/path/to/python 指定）"; exit 1; }
echo "使用解释器: $PY"

# 默认取空闲端口而不写死：写死端口是「孤儿实例冒充本次服务」的主因——任何一次异常退出
# 留下的孤儿都会长期占着那个端口。显式传 PORT 仍以其为准（便于复现某个端口上的行为）。
PORT="${1:-$($PY -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")}"
# 每次运行一个唯一的站点名：就绪判定靠它证明「应答者确实是本次拉起的进程」。
SITE_NAME="smoke-site-$$-${RANDOM}"
BASE="http://127.0.0.1:${PORT}"
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致各项断言全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 探活类 curl 必须带超时：被探测方可能是「accept 了但永不回应」的进程
# （裸 TCP listener 就是这样），没有超时会让整个脚本永远挂住。
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
TOOL_CURL="curl -s --connect-timeout 2 --max-time 10"

DATA_DIR="${TMPDIR:-/tmp}/mocksite-smoke-$$"
# trap 必须在建目录**之前**注册：否则下面任何一步失败退出都会绕过 trap。
cleanup() {
  # wait 不可省：kill 后不问收，bash 会在最后一行之后再吐一行 "Terminated"（stderr），
  # 且端口未必已释放。
  if [ -n "${SRV_PID:-}" ]; then
    kill "$SRV_PID" 2>/dev/null
    wait "$SRV_PID" 2>/dev/null
  fi
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT
mkdir -p "$DATA_DIR"
DATA_DIR_WIN="$(WINPATH "$DATA_DIR")"
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 无法解析 $DATA_DIR 的绝对路径"; exit 1; }
# curl 丢弃响应体的输出目标不能用 /dev/null：一旦调用方导出了 MSYS_NO_PATHCONV，
# curl 会把 /dev/null 当字面量路径而打不开（退出码 23），但 -w 的 http_code 照常打印，
# 于是「curl | grep 命中」的管道仍判失败、断言无端变红。承重的是**路径必须能被本机 curl 打开**。
CURL_SINK="$DATA_DIR_WIN/curl-sink"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

# 内联 python 一律只写 ASCII：Windows 上 `$PY -c` 的命令行编码取决于系统代码页，
# 把中文写进 -c 的字符串里可能被转成 GBK 或问号。需要中文时用 \uXXXX 转义，
# stdout 一律打印 True/False，由 check 比对。
jq_get() { $PY -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "启动 Mock 站点 Server @ ${BASE} ..."
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出的孤儿。不预检的话，下面各项
# 断言会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实早已因端口占用退出。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

$PY "$ROOT/backend/tools/mock_site_server.py" \
  --host 127.0.0.1 --port "$PORT" --site-name "$SITE_NAME" \
  --data-dir "$DATA_DIR_WIN/site/www" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸。只看「端口上有人应答 /health」无法区分本次拉起的进程与
# 抢占同端口者：实测首次应答到达时我们的进程可能尚未走到 bind，稍后才死于端口占用，
# 而那一刻 kill -0 仍返回成功。用本次运行唯一的站点名证明应答者身份。
probe_site_name() {
  $PROBE_CURL "$BASE/health" 2>/dev/null \
    | $PY -c "import sys,json;print(json.load(sys.stdin).get('site_name',''))" 2>/dev/null
}

READY=0
DEADLINE=$((SECONDS + 12))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  [ "$(probe_site_name)" = "$SITE_NAME" ] && { READY=1; break; }
  sleep 0.4
done
if [ "$READY" -ne 1 ] || ! kill -0 "$SRV_PID" 2>/dev/null; then
  echo "❌ 服务未在 12s 内就绪（或应答者不是本次进程）。服务端日志："
  cat "$DATA_DIR/server.log"
  exit 1
fi
echo "就绪（身份已核对）"

echo "健康检查与常量端点"
check "/health status" "ok" "$($TOOL_CURL "$BASE/health" | jq_get "d['status']")"
# page_count 断言成 6（5 个静态页 + 动态渲染的首页）：若哪天首页忘了算进去，
# 这里会立刻变红，而不是等到用户发现首页上的 URL 少了一行。
check "/api/health 页面数" "6" "$($TOOL_CURL "$BASE/api/health" | jq_get "d['page_count']")"
check "/config 页面数" "6" "$($TOOL_CURL "$BASE/config" | jq_get "d['page_count']")"
check "/config 采纳 --site-name" "$SITE_NAME" "$($TOOL_CURL "$BASE/config" | jq_get "d['site_name']")"
# robots.txt 的放行必须断言：它存在的唯一理由就是排除「被 robots 拦了」这个干扰变量，
# 若它其实禁止抓取，等于给验证埋了一个反向的坑，而页面上完全看不出来。
check "robots.txt 放行" "True" \
  "$($TOOL_CURL "$BASE/robots.txt" | grep -q 'Allow: /' && echo True || echo False)"

echo "六个页面可达"
for p in / /basic.html /with-selector.html /elements.html /dynamic.html /gbk.html; do
  check "GET $p → 200" "200" "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$p")"
done

echo "正文与验证标记"
check "basic 含标记" "True" \
  "$($TOOL_CURL "$BASE/basic.html" | grep -q 'MOCK-WEB-MARKER: basic' && echo True || echo False)"
# 噪音与正文必须分别落在各自的容器里：只断言「三段噪音文字存在」是不够的——
# 那样把正文也一并塞进 nav 里照样全绿，而选择器场景恰恰依赖"正文在 main-content 内"。
check "selector 三段噪音齐全" "3" \
  "$($TOOL_CURL "$BASE/with-selector.html" | grep -o 'NOISE-START' | wc -l | tr -d ' ')"
check "selector 正文在 main-content 内" "True" \
  "$($TOOL_CURL "$BASE/with-selector.html" \
     | $PY -c "
import re,sys
h = sys.stdin.buffer.read().decode('utf-8')
m = re.search(r'(?s)<div class=\"main-content\">(.*?)</div>', h)
print('True' if m and 'MOCK-WEB-MARKER: with-selector' in m.group(1) else 'False')
")"
# 元素齐全：逐个断言而不是只看总数。只数标签个数的话，把 table 写成 div 也能凑够数量。
# table 只匹配到 `<table`（不带 `>`）：正文里它是 `<table border="1">`，写全角闭合会在
# 带上任何属性时落空——而"顺手给 table 加个 border 属性"是完全正常的改动。
for tag in '<h1>' '<h2>' '<h3>' '<h4>' '<ul>' '<ol>' '<table' '<pre>' '<code>' '<blockquote>' '<a href=' '<img '; do
  check "elements 含 $tag" "True" \
    "$($TOOL_CURL "$BASE/elements.html" | grep -qF "$tag" && echo True || echo False)"
done
check "elements 图片真实可取" "200" \
  "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/assets/marker.png")"
# 动态页：断言"剥掉 <script> 之后正文标记不存在"。
# 不能写成"响应体里搜不到标记"——标记字面量就在 <script> 源码里，那样写恒为假（实测）。
# 也不能只断言"容器存在"——容器里塞满静态正文同样能通过，而那正好推翻了本页的验证点。
check "dynamic 静态壳中无正文" "True" \
  "$($TOOL_CURL "$BASE/dynamic.html" | $PY -c "
import re,sys
h = sys.stdin.buffer.read().decode('utf-8')
print('True' if 'MOCK-WEB-MARKER: dynamic' not in re.sub(r'(?is)<script.*?</script>', '', h) else 'False')
")"
check "dynamic 正文容器为空" "True" \
  "$($TOOL_CURL "$BASE/dynamic.html" | grep -qF '<div id="content"></div>' && echo True || echo False)"

echo "字符编码"
check "gbk 响应头 charset" "gbk" \
  "$($TOOL_CURL -o "$CURL_SINK" -D - "$BASE/gbk.html" | tr -d '\r' \
     | awk -F': ' 'tolower($1)=="content-type"{print tolower($2)}' \
     | grep -o 'charset=[^;]*' | cut -d= -f2)"
# 用**中文标题**判断编码，不能用 MOCK-WEB-MARKER：标记是纯 ASCII，任何单字节编码都能解出来，
# GBK/UTF-8 写错时它照样命中——那样本行就退化成了恒真断言（实测如此）。
check "gbk 按 GBK 可还原中文标题" "True" \
  "$($PY -c "
raw = open(r'$CURL_SINK','rb').read()
print('True' if '\u5b57\u7b26\u7f16\u7801\u9a8c\u8bc1\u9875' in raw.decode('gbk') else 'False')
")"
check "gbk 按 UTF-8 解码会失败" "True" \
  "$($PY -c "
raw = open(r'$CURL_SINK','rb').read()
try:
    raw.decode('utf-8'); print('False')
except UnicodeDecodeError: print('True')
")"

echo "抓取留痕"
check "留痕有记录" "True" "$($TOOL_CURL "$BASE/log" | jq_get "len(d['entries'])>0")"
# UA 是本功能最重要的一个字段：它唯一地暴露抓取端身份。断言它被记下来，
# 而不是只看条数——条数对了但 ua 恒为 '-' 的话，这条留痕就失去了核心价值。
check "留痕含 User-Agent" "True" \
  "$($TOOL_CURL "$BASE/log" | jq_get "any(e['ua'] not in ('', '-') for e in d['entries'])")"
check "留痕含 404 条目" "True" \
  "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/nope.html" >/dev/null; $TOOL_CURL "$BASE/log" | jq_get "any(e['status']==404 for e in d['entries'])")"

echo "路径守卫与人工投放"
# 路径穿越：只断言 403/404 是弱断言——目标不存在时即便守卫被删也只会 404。
# 故先在**站点根之外**放一个哨兵文件，再穿越到它：守卫在则拒绝，守卫失效则会把根外文件
# 读出来（200）。「根外文件不得泄漏」才是这里真正要守的性质。
# --path-as-is 是承重的：去掉它 curl 会先规范化掉 `..`，请求变成根内真实路径，本项立刻
# 退化成恒真的空断言。
echo "decoy-outside-root" > "$DATA_DIR_WIN/site/www-sentinel-outside.txt"
check "路径穿越不泄漏根外文件" "True" \
  "$($TOOL_CURL --path-as-is -o "$CURL_SINK" -w '%{http_code}' "$BASE/../www-sentinel-outside.txt" \
     | grep -qE '^(403|404)$' && echo True || echo False)"
check "反斜杠路径被拒" "404" \
  "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' --path-as-is "$BASE/..%5Cwww-sentinel-outside.txt")"
# 人工投放：往站点根里丢一个不在清单里的文件，它应当按扩展名兜底正常返回。
# 这一项同时证明了 --data-dir 确实被采纳——若服务端忽略该参数、另建了一棵树，
# 这个文件不可能被访问到。
echo "<html><body>manual</body></html>" > "$DATA_DIR_WIN/site/www/manual.html"
check "人工投放的页面可访问" "200" "$($TOOL_CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/manual.html")"
check "人工投放的页面按扩展名给类型" "text/html" \
  "$($TOOL_CURL -o "$CURL_SINK" -D - "$BASE/manual.html" | tr -d '\r' \
     | awk -F': ' 'tolower($1)=="content-type"{print $2}' | grep -o 'text/html')"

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
