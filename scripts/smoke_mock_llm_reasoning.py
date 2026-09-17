#!/usr/bin/env python3
"""Mock LLM Server 思考段（reasoning）契约冒烟脚本。

起一个临时端口的 Mock LLM Server 子进程 → 执行设计文档
`changelogs/202609/20260916-Mock模型支持思考字段响应设计.md` §5 的全部测试点
（TC-001..TC-013 / RT-001..RT-004 / ET-001..ET-008）→ 停服务。

为什么是 Python 而不是 bash：本特性要断言的是"某 JSON 字段必须不存在"
"reasoning 分片必须先于 content 分片""非法配置整请求拒绝不部分写入"这类
结构性质，bash 里只能靠 grep 近似，无法可靠表达。

用法:
    python scripts/smoke_mock_llm_reasoning.py

退出码：0 = 全绿；1 = 存在失败断言（末尾打印失败清单）；2 = 服务未就绪等基础设施故障
（此时没有失败清单，只有服务日志尾部）。
"""

import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.request

# Windows 控制台默认编码是 cp936，而本脚本的产出（✅/❌/⏭ 与中文断言标签）在首次 print
# 时就会抛 UnicodeEncodeError 并中断整份脚本——失败清单是它的核心产出，不能因为控制台
# 编码而丢掉。显式重配成 UTF-8；reconfigure 在极老解释器上不存在，故 try 兜底，
# errors="replace" 保证即便重配失败也宁可显示成问号而不崩。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, "backend", "tools", "mock_llm_server.py")

# ─── 探针常量 ────────────────────────────────────────────────────────────────

# 四种思考段形态；none 为默认值（不返回思考段）
MODES = ("none", "reasoning_content", "reasoning", "think_tag")
# 形态 → 期望的承载通道（空串 = 不发思考段）
EXPECTED_CHANNEL = {
    "none": "",
    "reasoning_content": "reasoning_content",
    "reasoning": "reasoning",
    "think_tag": "content",
}
# 两个「独立字段」形态；think_tag 走 content 通道，不在此列
REASONING_KEYS = ("reasoning_content", "reasoning")
THINK_OPEN, THINK_CLOSE = "<think>", "</think>"
# 探针用的固定 reasoning_text 与真实问题（问题: 前缀会被 _extract_real_query 识别）
RT = "先看问题，再定位依据。"
QUERY = "冒烟测试"
# 16 组合 → 设计文档 §5.1 的测试点编号
TC_TABLE = {
    ("none", False, False): "TC-001", ("none", False, True): "TC-001",
    ("none", True, False): "TC-001", ("none", True, True): "TC-001",
    ("reasoning_content", False, False): "TC-002", ("reasoning_content", False, True): "TC-005",
    ("reasoning_content", True, False): "TC-008", ("reasoning_content", True, True): "TC-008",
    ("reasoning", False, False): "TC-003", ("reasoning", False, True): "TC-006",
    ("reasoning", True, False): "TC-009", ("reasoning", True, True): "TC-009",
    ("think_tag", False, False): "TC-004", ("think_tag", False, True): "TC-007",
    ("think_tag", True, False): "TC-010", ("think_tag", True, True): "TC-010",
}

_failures: list = []
_checks = 0
_skips = 0
BASE = ""  # 由 main() 填入 http://127.0.0.1:<port>

# /parse/file 走 multipart，需要 python-multipart。它是「服务端」的可选依赖，
# 而服务端由本脚本用同一个解释器拉起，所以直接在本进程探测即可——探测不到就跳过
# 该端点（本地 Windows 环境通常没装，远程目标环境有）。
try:
    import multipart as _multipart_probe  # noqa: F401
    HAS_MULTIPART = True
except ImportError:
    HAS_MULTIPART = False


# ─── 输出与断言 ──────────────────────────────────────────────────────────────

def section(title: str) -> None:
    print(f"\n── {title} " + "─" * max(0, 62 - len(title)))


def _record(ok, label: str, detail: str = "", quiet: bool = False) -> bool:
    """记录一条断言。quiet=True 时成功不打印（用于在循环里被调用几十次的检查）。"""
    global _checks
    _checks += 1
    if ok:
        if not quiet:
            print(f"  ✅ {label}")
    else:
        msg = f"{label} — {detail}" if detail else label
        print(f"  ❌ {msg}")
        _failures.append(msg)
    return bool(ok)


def check(cond, label: str, detail: str = "") -> bool:
    """记录一条断言并返回其真假，便于 `if not check(...): return`。"""
    return _record(cond, label, detail)


def _why(status: int, choice: dict) -> str:
    """HTTP 200 断言的失败详情：状态码 + `_request` 记录的原因串。

    只写 `HTTP 0` 区分不了拒绝连接 / 超时 / 响应截断，排障时等于没有信息。
    """
    note = choice.get("_note")
    return f"HTTP {status}" + (f" {note}" if note else "")


def skip(label: str, reason: str) -> None:
    """记一条"本次不适用"的检查。

    与 ❌ 的区别很重要：环境缺依赖导致的失败不是本特性的失败，标成 ❌ 会训练人忽略红。
    """
    global _skips
    _skips += 1
    print(f"  ⏭ {label} — {reason}")


# ─── HTTP ────────────────────────────────────────────────────────────────────

# 公司代理环境会把 127.0.0.1 也送去代理，导致断言全部无端失败。
# 用空 ProxyHandler 显式绕开，比依赖 no_proxy 环境变量可靠。
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _request(method: str, path: str, data=None, headers=None, timeout: float = 10.0):
    """发一次请求，返回 (status, body_text)。

    "服务端返回错误状态"与"请求失败"都走返回值（前者是真状态码、后者是 0），交给调用方断言
    ——**除编程错误（如 BASE 为空）外，本函数不向外抛异常**。

    异常面必须一次收齐，且要收齐**四类互不相关**的东西：
      - HTTPError 单独接：它带状态码，是正常业务分支；**其内部的 exc.read() 还得再兜一层**——
        在 except 处理器里抛出的异常不会被同一个 try 的后续 except 子句接住，而响应体长度
        与 `Content-Length` 不符时 `exc.read()` 会抛 `IncompleteRead`，那仍会穿出本函数；
      - OSError：`URLError` 与 `TimeoutError` 是**兄弟**而非父子关系（`TimeoutError`
        不是 `URLError` 的子类），只写 `except URLError` 会让一个卡住的请求把整份脚本
        掀掉，而不是报一条可读的红；
      - `http.client.HTTPException`（`IncompleteRead` / `BadStatusLine`）：它的基类是
        `Exception` 而**不是** `OSError`，所以只接 OSError 接不住"响应中途断掉"——而那
        正是服务端抛未捕获异常（例如本计划 Task 5 预判的参数不匹配 TypeError）时的表现，
        会让矩阵在第一格流式用例就炸掉，后面十几格与失败清单一起丢失。
    """
    req = urllib.request.Request(BASE + path, data=data, headers=headers or {}, method=method)
    try:
        with _opener.open(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        # 就地兜住：见 docstring——在 except 处理器内抛出的异常不会被兄弟 except 子句接住。
        try:
            return exc.code, exc.read().decode("utf-8", "replace")
        except Exception as exc2:  # noqa: BLE001
            return exc.code, f"<错误响应体不可读: {exc2!r}>"
    except (OSError, http.client.HTTPException) as exc:
        return 0, f"<请求失败: {exc!r}>"


def post_json(path: str, payload: dict, timeout: float = 10.0):
    return _request("POST", path, json.dumps(payload).encode("utf-8"),
                    {"Content-Type": "application/json"}, timeout)


def get_json(path: str, timeout: float = 5.0):
    return _request("GET", path, None, None, timeout)


def _json(raw: str) -> dict:
    """尽力解析 JSON 响应体；失败返回空 dict，让调用方的断言自己变红。

    不可直接 `json.loads`：FastAPI/Starlette 对未捕获异常返回的是**纯文本**
    `Internal Server Error`（不是 JSON），裸调用会抛 JSONDecodeError 把整份脚本掀掉、
    连失败清单一起丢掉——而那（实现被改坏）恰恰是最需要清单的时候。
    """
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _arr(raw: str, key: str) -> list:
    """取响应体里 key 对应的数组；缺失或类型不对一律当空数组。

    `_json` 只保证顶层是 dict，再往下的形状问题也要挡住：让"服务端返回了形状不对的 JSON"
    表现为一条**可读的红**，而不是让某一节在下标/`.get` 上崩掉——兜底 try/except 虽然接得住，
    但会连带吃掉该节其余的断言（实测：`{"choices": [["x"]]}` 会让 4 个小节整体丢失，
    182 条只跑出 25 条）。**本函数只管到"顶层 key 是数组"这一层**，元素是不是对象由
    `_first_dict` / `_choice` 继续挡。
    """
    value = _json(raw).get(key)
    return value if isinstance(value, list) else []


def _first_dict(items) -> dict:
    """取数组里的第一个元素，前提是"非空数组且首元素是 dict"；否则返回空 dict。"""
    if not isinstance(items, list) or not items or not isinstance(items[0], dict):
        return {}
    return items[0]


def _choice(obj) -> dict:
    """取 OpenAI 响应 / SSE chunk 的 `choices[0]`；形状不对（缺键、非数组、元素非对象）返回空 dict。"""
    return _first_dict(obj.get("choices") if isinstance(obj, dict) else None)


def set_config(**kwargs) -> None:
    """写入配置。

    成功时**静默**——它在 16 组合循环里会被调用几十次，逐次打印会淹没真正的信号。
    失败时记一条 ❌ 但**不中止脚本**：配置没写进去时后续断言会连带变红，那些红本身
    就是"配置没生效"的直接证据，比在中途 SystemExit 掉、连汇总都看不到要好。
    """
    status, raw = post_json("/mock/config", kwargs)
    _record(status == 200, f"写入配置 {kwargs}", f"HTTP {status} {raw[:120]}", quiet=True)


def _multipart(field: str, filename: str, content: bytes):
    """构造单文件 multipart/form-data 请求体，返回 (body, content_type)。"""
    boundary = "----smoke-boundary-8f2a91"
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
        f"Content-Type: application/pdf\r\n\r\n"
    ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}"


# ─── SSE 解析与分片合并 ──────────────────────────────────────────────────────

def _parse_sse(raw: str) -> list:
    """把 SSE 响应体解析成 chunk 列表。

    丢弃空行、`[DONE]`，以及**解析不出 dict 的载荷**（不可解析的 JSON、非 dict 的 JSON、
    空 dict）——后三类是 `_json` 兜底的直接后果，写在这里以免再被误读成"只丢空行"。
    """
    out = []
    for line in raw.splitlines():
        if not line.startswith("data:"):
            continue
        payload = line[len("data:"):].strip()
        if not payload or payload == "[DONE]":
            continue
        data = _json(payload)
        if data:
            out.append(data)
    return out


def _delta_of(chunk: dict) -> dict:
    delta = _choice(chunk).get("delta")
    return delta if isinstance(delta, dict) else {}


def _merge_delta(chunks: list) -> dict:
    """把流式增量分片合并成与非流式 message 同形的 dict，使两种形态可用同一组断言。

    字符串按出现顺序拼接；tool_calls 收集为列表；其余非 None 值**后覆盖前**。当前 SUT 只在
    首块带 role，故 role 实际等价于"取首个"——但机制是覆盖，不是"取首个非空值"。
    content 为 null 的 role 占位块不会污染后续字符串拼接（用 isinstance 守卫）。
    """
    merged: dict = {}
    for chunk in chunks:
        for key, value in _delta_of(chunk).items():
            if key == "tool_calls":
                merged.setdefault("tool_calls", []).extend(value)
            elif isinstance(value, str):
                prev = merged.get(key)
                merged[key] = (prev if isinstance(prev, str) else "") + value
            elif value is not None:
                merged[key] = value
    return merged


def _channel_fragments(chunks: list, channel: str) -> list:
    """按顺序取出指定通道的流式分片文本（跳过 role 声明块）。"""
    out = []
    for chunk in chunks:
        delta = _delta_of(chunk)
        if "role" in delta:
            continue
        if channel in delta:
            value = delta[channel]
            out.append(value if isinstance(value, str) else "")
    return out


def _merged_tool_arguments(chunks: list) -> str:
    """把流式 tool_calls 分片的 `function.arguments` 按序拼接（跳过 role 声明块）。

    只看**合并后的语义**，不写死分片数——分几片取决于切片实现，而"载荷不丢"
    与分片数无关。形状不对的分片一律跳过（`_first_dict` 兜住）。
    """
    parts = []
    for chunk in chunks:
        call = _first_dict(_delta_of(chunk).get("tool_calls"))
        fn = call.get("function")
        if isinstance(fn, dict) and isinstance(fn.get("arguments"), str):
            parts.append(fn["arguments"])
    return "".join(parts)


def _channels_in_order(chunks: list) -> list:
    """按顺序列出每个分片携带载荷的通道名，供「先于」断言使用。

    role 声明块被跳过：文本分支首块是 {"role","content":""}、tool_call 分支首块是
    {"role","content":null}，两者虽然都含 content 键，但都不是正文载荷。
    """
    out = []
    for chunk in chunks:
        delta = _delta_of(chunk)
        if "role" in delta:
            continue
        for key in ("reasoning_content", "reasoning", "content", "tool_calls"):
            if key in delta:
                out.append(key)
    return out


def _precedes(order: list, first: str, second: str) -> bool:
    """order 中**所有** first 是否都排在第一个 second 之前。first 不存在时返回 False。"""
    if first not in order:
        return False
    if second not in order:
        return True
    last_first = len(order) - 1 - order[::-1].index(first)
    return last_first < order.index(second)


def _fragments(text: str) -> list:
    """复刻服务端的 4 字符切片规则，用于逐片比对。"""
    return [text[i:i + 4] for i in range(0, len(text), 4)]


# ─── 请求构造 ────────────────────────────────────────────────────────────────

def _body(with_tools: bool = False, stream: bool = False, extra: dict = None) -> dict:
    body = {"model": "gpt-4o", "messages": [{"role": "user", "content": f"问题: {QUERY}"}]}
    if stream:
        body["stream"] = True
    if with_tools:
        body["tools"] = [{
            "type": "function",
            "function": {"name": "get_weather", "description": "查天气", "parameters": {}},
        }]
    body.update(extra or {})
    return body


def chat(stream: bool = False, with_tools: bool = False, extra: dict = None):
    """发一次 chat/completions，返回 (status, choice)。

    choice 形态统一为 {"message": ..., "finish_reason": ...}：
      非流式取 choices[0] 原样；流式由分片合成（message = 各 delta 合并结果）。
    这样一来"非流式/流式"只是取数方式不同，断言逻辑完全共用。
    """
    status, raw = post_json("/v1/chat/completions", _body(with_tools, stream, extra))
    if status != 200:
        # 把 _request 记录的原因带出去：调用方的 detail 若只写 "HTTP {status}"，
        # "HTTP 0" 区分不了拒绝连接 / 超时 / 响应截断，排障时等于没有信息。
        return status, {"message": {}, "finish_reason": None, "_chunks": [], "_note": raw[:160]}
    if not stream:
        choice = _choice(_json(raw))
        if not choice:
            # 响应是 200 但体不是合法 JSON / 缺 choices：与上面的失败分支同形返回，
            # 让各条断言自己变红，而不是在这里 KeyError 掀掉整节。
            return status, {"message": {}, "finish_reason": None, "_chunks": []}
        choice["_chunks"] = []
        return status, choice
    chunks = _parse_sse(raw)
    reasons = [r for r in _finish_reasons(chunks) if r]
    return status, {
        "message": _merge_delta(chunks),
        "finish_reason": reasons[-1] if reasons else None,
        "_chunks": chunks,
    }


def _finish_reasons(chunks: list) -> list:
    return [_choice(c).get("finish_reason") for c in chunks]


def _free_port() -> int:
    """取一个空闲端口（有 TOCTOU 竞态，冒烟脚本可接受）。"""
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port
# ─── 测试点 ──────────────────────────────────────────────────────────────────

def section_config() -> None:
    """RT-003 / ET-001 / ET-002 / ET-008：配置端点的默认值与校验。

    必须在任何 POST /mock/config 之前调用：否则旧实现里 `_config.update()` 会把
    探测值写进去，"默认值存在"这条断言就变成了假绿。
    """
    section("配置端点（RT-003 / ET-001 / ET-002 / ET-008）")
    status, raw = get_json("/mock/config")
    cfg = _json(raw)
    check(status == 200, "GET /mock/config 可用", f"HTTP {status}")
    check(cfg.get("reasoning_mode") == "none",
          "新增项 reasoning_mode 未写入即存在且默认 none", f"实得 {cfg.get('reasoning_mode')!r}")
    check("reasoning_text" in cfg, "新增项 reasoning_text 存在")
    check(cfg.get("stream_delay_ms") == 10 and cfg.get("embedding_dim") == 1536
          and cfg.get("tool_call_enabled") is True,
          "既有配置项默认值未被破坏", f"实得 {cfg}")

    # RT-003：四个既有配置项都要能写（新增的 400 校验不得误伤它们）。
    # stream_delay_ms 调 0 让后续流式用例快速跑完，它同时是 ET-008 的观测对象。
    # 另外三项刻意写回**默认值**：chat_response 影响正文基线、embedding_dim 影响 RT-004 的
    # 1536 维断言，写成别的值会把后续用例连带弄红。
    status, raw = post_json("/mock/config", {
        "stream_delay_ms": 0, "chat_response": None,
        "tool_call_enabled": True, "embedding_dim": 1536,
    })
    check(status == 200, "RT-003 四个既有配置项同写不因新增校验被拒", f"HTTP {status} {raw[:120]}")

    # ET-001：非法值 400 且不落库
    status, _ = post_json("/mock/config", {"reasoning_mode": "reasoning-content"})
    check(status == 400, "ET-001 非法 reasoning_mode（连字符）返回 400", f"HTTP {status}")
    _, raw = get_json("/mock/config")
    check(_json(raw).get("reasoning_mode") == "none", "ET-001 非法值未被写入")

    # ET-008：原子性——非法字段不得连累同请求里的合法字段
    status, _ = post_json("/mock/config", {"reasoning_mode": "bogus", "stream_delay_ms": 99})
    check(status == 400, "ET-008 非法 mode + 合法字段 → 400", f"HTTP {status}")
    _, raw = get_json("/mock/config")
    check(_json(raw).get("stream_delay_ms") == 0,
          "ET-008 整请求拒绝，stream_delay_ms 未被部分写入", f"实得 {_json(raw).get('stream_delay_ms')}")

    # ET-002：显式 none 是合法值，且设成 none 后确实不返回任何思考段
    status, _ = post_json("/mock/config", {"reasoning_mode": "none"})
    check(status == 200, "ET-002 显式写 none 合法", f"HTTP {status}")
    set_config(reasoning_text=RT)
    status, choice = chat()
    # 下面那条是纯否定式断言：请求失败时 message 是空字典，它会**空过**变绿。所以必须**闸住**
    # 而不是仅仅并列一条 status 断言——并列时它照样会跑、照样会绿。
    if check(status == 200, "ET-002 显式 none 下请求成功", _why(status, choice)):
        check(not any(k in choice["message"] for k in REASONING_KEYS),
              "ET-002 显式 none 下不返回任何思考段键", f"实得 {sorted(choice['message'])}")

    # ET-006：reasoning_text 空串视为未配置 → 回落自动生成
    set_config(reasoning_mode="reasoning_content", reasoning_text="")
    _, choice = chat()
    auto = choice["message"].get("reasoning_content") or ""
    check(auto and QUERY in auto,
          "ET-006 空串 reasoning_text 回落为自动生成（非空且含真实问题）", f"实得 {auto!r}")


def run_baseline() -> str:
    """取 none 形态非流式文本的 content 作为"改动前正文"基线（RT-001）。

    刻意**不硬编码** `_build_answer` 的文案：那段文案属于另一个特性，它漂移
    不该让本脚本变红，而本特性要保证的恰恰是"正文不受思考段影响"。
    """
    section("基线（RT-001：none 形态正文零变更）")
    set_config(reasoning_mode="none", reasoning_text=None)
    status, choice = chat()
    answer = choice["message"].get("content")
    # 纯否定式断言（"不含 <think>"）在请求失败、answer 为 None 时会**空过**变绿，
    # 所以并到闸门里，别让它单独跑。
    if check(status == 200 and isinstance(answer, str) and answer,
             "拿到非流式文本基线正文", f"HTTP {status} 实得 {answer!r}"):
        check(THINK_OPEN not in answer, "基线正文不含 <think> 标签")
    return answer or ""


def _assert_case(tc: str, mode: str, channel: str, with_tools: bool, stream: bool,
                 choice: dict, baseline: str) -> None:
    tag = (f"{tc} [{mode}·{'tool_call' if with_tools else '文本'}·"
           f"{'流式' if stream else '非流式'}]")
    message = choice["message"]
    chunks = choice["_chunks"]
    expect_finish = "tool_calls" if with_tools else "stop"

    check(choice.get("finish_reason") == expect_finish,
          f"{tag} finish_reason={expect_finish}", f"实得 {choice.get('finish_reason')!r}")

    # 两个独立字段通道互斥：不该出现的形态必须"键不存在"，而非值为 null
    for key in REASONING_KEYS:
        if key != channel:
            check(key not in message, f"{tag} 不含 message.{key}")

    if with_tools:
        check(bool(message.get("tool_calls")), f"{tag} tool_calls 存在")

    if channel == "":
        # TC-001：none 形态零回归
        check(message.get("content") == (None if with_tools else baseline),
              f"{tag} 无思考段且 content 为基线值", f"实得 {message.get('content')!r}")
        if stream:
            first = _delta_of(chunks[0]) if chunks else {}
            expect_first = {"role": "assistant", "content": None if with_tools else ""}
            check(first == expect_first, f"{tag} role 块保持现状 {expect_first}", f"实得 {first}")
            if with_tools:
                merged = _merged_tool_arguments(chunks)
                check(merged == "{}",
                      f"{tag} tool_calls arguments 分片合并不丢载荷", f"实得 {merged!r}")
            else:
                # RT-002：none 形态的**切分节奏**也必须与改动前一致。非 none 形态在下面有
                # 逐片比对，none 若漏掉，"把正文合并成一个大分片"这类回归不会被发现。
                check(_channel_fragments(chunks, "content") == _fragments(baseline),
                      f"{tag} 正文分片逐片等于 4 字符切片序列",
                      f"实得 {_channel_fragments(chunks, 'content')[:6]}…")
        return

    if channel == "content":
        # TC-004 / TC-007 / TC-010：think_tag 与正文共用一个通道
        think = f"{THINK_OPEN}{RT}{THINK_CLOSE}"
        # 服务端把「<think>…</think> + 分隔符」与正文分两段各自切片，期望值必须**分段**算：
        # 当第一段长度不是 4 的倍数时 _fragments(a + b) != _fragments(a) + _fragments(b)。
        # 实测两种形态（RT 现长为 11）：
        #   tool_call：第一段是 {THINK_OPEN}RT{THINK_CLOSE} = 26 字符，26 % 4 = 2
        #              → **不是**倍数，分段算与整段算确实不同，这条断言在此形态下真有牙齿；
        #   文本：    第一段多带 "\n\n" = 28 字符，28 % 4 = 0
        #              → 恰好是倍数，此刻分段算与整段算碰巧相等（已实测 fr(a)+fr(b) == fr(a+b)）。
        # 文本形态**仍按分段算**，因为等式成立与否取决于 RT 的长度：谁把 RT 改成长度使
        # (7 + len(RT) + 8 + 2) % 4 != 0，整段算就会悄悄失效。别把这段改成整段算。
        sent = think if with_tools else f"{think}\n\n"
        expected_content = think if with_tools else f"{sent}{baseline}"
        check(message.get("content") == expected_content,
              f"{tag} content 逐字为 {expected_content!r}", f"实得 {message.get('content')!r}")
        if stream:
            first = _delta_of(chunks[0]) if chunks else {}
            expect_first = {"role": "assistant", "content": None if with_tools else ""}
            check(first == expect_first,
                  f"{tag} role 块不因后续要发 content 分片而改变", f"实得 {first}")
            got = _channel_fragments(chunks, "content")
            want = _fragments(sent) + ([] if with_tools else _fragments(baseline))
            check(got == want, f"{tag} content 分片逐片等于 4 字符切片序列",
                  f"实得 {got[:6]}… / 期望 {want[:6]}…")
            if with_tools:
                order = _channels_in_order(chunks)
                check(_precedes(order, "content", "tool_calls"),
                      f"{tag} 全部 content 分片先于 tool_calls 分片", f"实得顺序 {order}")
        return

    # 独立字段通道：content 保持纯正文 / null
    check(message.get(channel) == RT,
          f"{tag} message.{channel} 逐字等于 reasoning_text", f"实得 {message.get(channel)!r}")
    check(message.get("content") == (None if with_tools else baseline),
          f"{tag} content 为{'null' if with_tools else '纯正文'}",
          f"实得 {message.get('content')!r}")
    if stream:
        got = _channel_fragments(chunks, channel)
        check(got == _fragments(RT), f"{tag} {channel} 分片逐片等于 4 字符切片序列",
              f"实得 {got}")
        after = "tool_calls" if with_tools else "content"
        order = _channels_in_order(chunks)
        check(_precedes(order, channel, after),
              f"{tag} 全部 {channel} 分片先于 {after} 分片", f"实得顺序 {order}")


def section_matrix(baseline: str) -> None:
    """TC-001..TC-010：reasoning_mode × {文本, tool_call} × {非流式, 流式} 共 16 组合。"""
    section("16 组合矩阵（TC-001..TC-010）")
    for mode in MODES:
        for with_tools in (False, True):
            for stream in (False, True):
                tc = TC_TABLE[(mode, with_tools, stream)]
                set_config(reasoning_mode=mode, reasoning_text=RT)
                status, choice = chat(stream=stream, with_tools=with_tools)
                if not check(status == 200, f"{tc} [{mode}·{'tool_call' if with_tools else '文本'}"
                                            f"·{'流式' if stream else '非流式'}] HTTP 200",
                             _why(status, choice)):
                    continue
                _assert_case(tc, mode, EXPECTED_CHANNEL[mode], with_tools, stream, choice, baseline)


def section_suppression(baseline: str) -> None:
    """TC-011 / TC-012 / ET-003 / ET-004 / ET-007：reasoning_effort 的抑制语义。"""
    section("reasoning_effort 抑制（TC-011 / TC-012 / ET-003 / ET-004 / ET-007）")
    set_config(reasoning_mode="reasoning_content", reasoning_text=RT)
    cases = (
        ("TC-011", "reasoning_effort='none' 抑制", {"reasoning_effort": "none"}, False),
        ("TC-012", "reasoning_effort='high' 不抑制", {"reasoning_effort": "high"}, True),
        ("ET-003", "无 reasoning_effort 字段不误判为抑制", {}, True),
        ("ET-004", "reasoning_effort='NONE' 小写归一后仍抑制", {"reasoning_effort": "NONE"}, False),
        ("ET-007", "reasoning_effort=null 不被 str(None) 误判为抑制", {"reasoning_effort": None}, True),
    )
    for tc, label, extra, expect_reasoning in cases:
        status, choice = chat(extra=extra)
        # expect_reasoning=False 的两条是纯否定式断言（`got is None`）：请求失败时 message 是
        # 空字典，它们会**空过**变绿。与下面 TC-011 流式同一条规则，这里也必须先判 status。
        if not check(status == 200, f"{tc} {label} · 请求成功", _why(status, choice)):
            continue
        got = choice["message"].get("reasoning_content")
        if expect_reasoning:
            check(got == RT, f"{tc} {label}", f"实得 {got!r}")
        else:
            check(got is None, f"{tc} {label}", f"实得 {got!r}")
        check(choice["message"].get("content") == baseline,
              f"{tc} {label} · content 仍为纯正文", f"实得 {choice['message'].get('content')!r}")

    # 抑制在流式路径上同样生效（两条路径共用 _reasoning_payload，必须一致）。
    # 纯否定式断言（`"reasoning_content" not in order`）在请求 500/连接失败时 `_chunks` 为空、
    # `order == []`，它会**空过**变绿；而 reasoning_effort × 流式这条路径没有别的断言覆盖
    # （矩阵根本不发 reasoning_effort）。必须**闸住**这三条——只并列一条 status 断言不够，
    # 并列时否定式那条照样会跑、照样会绿。
    status, choice = chat(stream=True, extra={"reasoning_effort": "none"})
    if check(status == 200, "TC-011 流式：请求成功", _why(status, choice)):
        order = _channels_in_order(choice["_chunks"])
        check("reasoning_content" not in order,
              "TC-011 流式：抑制同样生效，无任何 reasoning_content 分片", f"实得 {order}")
        check(_channel_fragments(choice["_chunks"], "content") == _fragments(baseline),
              "TC-011 流式：抑制后正文分片仍逐片正常发出",
              f"实得 {_channel_fragments(choice['_chunks'], 'content')[:6]}…")


def section_text_override(baseline: str) -> None:
    """TC-013：reasoning_text 固定文本；ET-005：无 user 消息。"""
    section("TC-013 reasoning_text 固定文本 / ET-005 无 user 消息")
    fixed = "固定思考文本"
    set_config(reasoning_text=fixed)
    for mode in ("reasoning_content", "reasoning"):
        set_config(reasoning_mode=mode)
        _, choice = chat()
        check(choice["message"].get(mode) == fixed,
              f"TC-013 {mode} 形态思考段逐字等于 reasoning_text",
              f"实得 {choice['message'].get(mode)!r}")
    set_config(reasoning_mode="think_tag")
    _, choice = chat()
    expect = f"{THINK_OPEN}{fixed}{THINK_CLOSE}\n\n{baseline}"
    check(choice["message"].get("content") == expect,
          f"TC-013 think_tag 形态思考段为 <think>{fixed}</think> + 分隔符 + 正文",
          f"实得 {choice['message'].get('content')!r}")

    # ET-005：只有 system 消息时不抛错，思考段回落到自动生成（提取不到问题时的兜底）。
    # 这两行 set_config 不可省：上面 TC-013 把形态留在 think_tag，而 think_tag 只走 content
    # 通道（TC-004 恰恰要求它下**不含** reasoning_content 键）——不复位就断言
    # reasoning_content，该断言在**正确实现下也永远为红**，且 reasoning_text 仍是
    # "固定思考文本"，测到的是固定文本而非回落分支。
    set_config(reasoning_mode="reasoning_content", reasoning_text=None)
    status, raw = post_json("/v1/chat/completions",
                            {"model": "gpt-4o", "messages": [{"role": "system", "content": "你是助手"}]})
    ok = status == 200
    detail = f"HTTP {status} {raw[:160]}"
    if ok:
        msg = _choice(_json(raw)).get("message") or {}
        ok = isinstance(msg.get("reasoning_content"), str) and bool(msg["reasoning_content"])
        detail = f"实得 {msg.get('reasoning_content')!r}"
    check(ok, "ET-005 无 user 消息不抛错且思考段为固定回落文案", detail)


def section_usage(baseline: str) -> None:
    """RT-001：usage 逻辑零变更（思考段不计入；tool_call 非流式仍是硬编码 20）。"""
    section("RT-001 usage 逐字段零变更")
    set_config(reasoning_mode="none", reasoning_text=None)
    status, raw = post_json("/v1/chat/completions", _body())
    # 先确认这一请求确实成功、usage 形状可用，再拿它当基准。少了这两道闸，一次 500
    # （响应体是纯文本 "Internal Server Error"）就会在解析/取键上炸掉整节，
    # 把一条本可读的红变成丢清单的栈。
    if not check(status == 200, "RT-001 基线请求成功", f"HTTP {status} {raw[:160]}"):
        return
    base_usage = _json(raw).get("usage") or {}
    if not check(set(base_usage) == {"prompt_tokens", "completion_tokens", "total_tokens"},
                 "文本分支 usage 键集合不变", f"实得 {sorted(base_usage)}"):
        return
    check(base_usage["total_tokens"] == base_usage["prompt_tokens"] + base_usage["completion_tokens"],
          "文本分支 total = prompt + completion")

    # 三种非 none 形态都要比对：think_tag 的 content 最长，是最容易踩
    # "拿最终 content（含 <think>…</think>）去算 token" 这种缺陷的形态。
    for mode in ("reasoning_content", "reasoning", "think_tag"):
        set_config(reasoning_mode=mode, reasoning_text=RT)
        _, raw = post_json("/v1/chat/completions", _body())
        check(_json(raw).get("usage") == base_usage,
              f"文本分支 usage 不因思考段变化（mode={mode}，思考段不计入 token）",
              f"实得 {_json(raw).get('usage')} / 期望 {base_usage}")

    for mode in MODES:
        set_config(reasoning_mode=mode, reasoning_text=RT)
        _, raw = post_json("/v1/chat/completions", _body(with_tools=True))
        usage = _json(raw).get("usage") or {}
        check(usage.get("completion_tokens") == 20
              and usage.get("total_tokens") == (usage.get("prompt_tokens") or 0) + 20,
              f"tool_call 非流式仍为硬编码 completion_tokens=20（mode={mode}）", f"实得 {usage}")


def section_endpoints() -> None:
    """RT-004：其他端点不受影响。"""
    section("RT-004 其他端点不受影响")
    status, raw = get_json("/v1/models")
    check(status == 200 and bool(_json(raw).get("data")), "GET /v1/models 正常", f"HTTP {status}")

    status, raw = post_json("/v1/embeddings", {"model": "text-embedding-3-small", "input": ["hello"]})
    ok = status == 200 and len(_first_dict(_arr(raw, "data")).get("embedding") or []) == 1536
    check(ok, "POST /v1/embeddings 返回 1536 维", f"HTTP {status}")

    status, raw = post_json("/v1/rerank", {"query": "a", "documents": ["a b", "c d"]})
    check(status == 200 and len(_json(raw).get("results") or []) == 2,
          "POST /v1/rerank 正常", f"HTTP {status}")

    if HAS_MULTIPART:
        body, ctype = _multipart("file", "smoke.pdf",
                                 b"%PDF-1.4\n1 0 obj\n<</Type /Page>>\nendobj\n%%EOF\n")
        status, raw = _request("POST", "/v1/pdfparse", body, {"Content-Type": ctype})
        check(status == 200 and (_json(raw).get("pages") or 0) >= 1,
              "POST /v1/pdfparse 正常", f"HTTP {status}")
    else:
        skip("POST /v1/pdfparse 正常",
             "本机未安装 python-multipart（服务端 form 解析不可用），远程目标环境会跑到这条")

    status, _ = get_json("/health")
    check(status == 200, "GET /health 正常", f"HTTP {status}")
# ─── 入口 ────────────────────────────────────────────────────────────────────

def _wait_ready(proc: subprocess.Popen, log_path: str, timeout: float = 30.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            print("❌ 服务进程已提前退出，日志尾部如下：")
            print(_tail(log_path))
            return False
        status, _ = get_json("/health", timeout=2.0)
        if status == 200:
            return True
        time.sleep(0.3)
    print("❌ 服务未在 30s 内就绪，日志尾部如下：")
    print(_tail(log_path))
    return False


def _tail(path: str, lines: int = 30) -> str:
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return "".join(fh.readlines()[-lines:]) or "<日志为空>"
    except OSError:
        return "<读不到日志>"


def main() -> int:
    global BASE
    port = _free_port()
    BASE = f"http://127.0.0.1:{port}"
    # 服务端日志必须落到**文件**，不能落进 subprocess.PIPE：
    # 那个管道没人读，mock_llm_server 的访问日志中间件打满 OS 管道缓冲（Windows 上仅几 KB）
    # 后，服务进程会阻塞在 write 上、不再 accept——表现为"跑了几百条断言后某个请求无端超时"，
    # 极难定位（实测：约 60 次请求后必现）。
    log_path = os.path.join(tempfile.gettempdir(), f"smoke_mock_llm_reasoning_{port}.log")
    print(f"启动 Mock LLM Server：{SERVER} (127.0.0.1:{port})")
    print(f"服务日志：{log_path}")
    # 打不开日志文件属于**环境故障**，与"服务没起来"同类：此刻还没有任何断言可谈，
    # 也就没有失败清单可列。必须走退出码 2——若让它以原始异常穿出，解释器给出的是
    # 退出码 1 + 一条 traceback，而契约里 1 的含义是"有失败断言且末尾有清单"，
    # 调用方会按"有清单"去解析一段不存在的清单。
    try:
        log_fh = open(log_path, "w", encoding="utf-8")
    except OSError as exc:
        print(f"❌ 无法写入服务日志 {log_path}：{exc!r}")
        return 2
    with log_fh:
        proc = subprocess.Popen(
            [sys.executable, SERVER, "--host", "127.0.0.1", "--port", str(port)],
            stdout=log_fh, stderr=subprocess.STDOUT,
            # 子进程 stdout 被重定向到文件时用的是本机 locale（本机为 cp936），中文日志会
            # 变乱码；而"服务起不来时打印日志尾部"正是 _wait_ready 的诊断手段，不能是乱码。
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        try:
            if not _wait_ready(proc, log_path):
                # 2 专表"环境/基础设施故障"（服务没起来，没有断言可谈、也没有失败清单），
                # 与 1（有失败断言、末尾有清单）区分开，调用方才能据退出码分流。
                return 2
            try:
                # section_config 必须最先跑（它断言"未写入即存在的默认值"）
                section_config()
                baseline = run_baseline()
                section_matrix(baseline)
                section_suppression(baseline)
                section_text_override(baseline)
                section_usage(baseline)
                section_endpoints()
            except Exception as exc:  # noqa: BLE001
                # 任何漏网的异常都只记一条 ❌，**仍然打印汇总**。失败清单是这个 harness 的
                # 核心产出，不能因为某一节崩掉就整份丢掉——而那（实现被改坏）恰恰是最需要
                # 清单的时候。
                _record(False, f"未捕获异常，其后断言未执行：{exc!r}")
                traceback.print_exc()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)

    print("\n" + "=" * 66)
    if _failures:
        print(f"❌ {len(_failures)}/{_checks} 条断言失败（另有 {_skips} 条因环境不适用被跳过）：")
        for item in _failures:
            print(f"   - {item}")
        return 1
    print(f"✅ 全部 {_checks} 条断言通过" + (f"（{_skips} 条因环境不适用被跳过）" if _skips else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
