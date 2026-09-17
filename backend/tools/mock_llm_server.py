#!/usr/bin/env python3
"""
FastGPT Mock LLM Server — OpenAI 兼容的本地 Mock 服务

支持的接口：
  GET  /v1/models
  POST /v1/chat/completions  (streaming / non-streaming / tool calls)
  POST /v1/embeddings        (1536 维确定性归一化向量)
  POST /v1/rerank            (基于关键词重叠的确定性评分)

运行时配置：
  GET  /mock/config
  POST /mock/config  {"chat_response": "...", "tool_call_enabled": true, "stream_delay_ms": 10}

思考段（reasoning）形态模拟：
  形态有四种来源（后写的覆盖先写的，均落进本模块的 _config）：
    1) 平台「Mock 模型管理」新增/编辑表单的「思考形态」——落库，下次启动由 argv 带下来；
       实例正在运行时保存则就地热更新（不重启）；
    2) 启动参数 --reasoning-mode / --reasoning-text（平台透传用的就是它，见 _seed_reasoning_from_argv）；
    3) POST /mock/config  {"reasoning_mode": "..."}（进程级、不落库，重启后回到 1) 那份）；
    4) 模块内默认值 "none"。
  三种响应形态对应真实上游，供 FastGPT 分别对拍：
    reasoning_content  message.reasoning_content / delta.reasoning_content（DeepSeek 系，FastGPT 有消费者）
    reasoning          message.reasoning / delta.reasoning（部分网关。FastGPT 是否读它**随版本而异**：
                       main HEAD 857f03db9 不读，develop-1.5.0 e671f6ce2 会读且与上一形态表现等价）
    think_tag          content 内联 <think>…</think>（需 FastGPT 模型配置开 reasoning 开关才会解析）
  reasoning_text 固定思考段文本；null 或空串 = 按真实用户问题自动生成。
  请求体带 reasoning_effort="none" 时本响应不返回思考段（模拟上游抑制）。
  ⚠️ 形态是实例级开关、会粘住该实例的所有消费者，对拍完记得切回 none。
  ⚠️ 在真实 FastGPT 上对拍前，须在其管理端手工开启模型配置的 reasoning 与 reasoningEffort
     两个开关——平台自带的「FastGPT 模型配置」不写这两个键（细节见 changelogs/202609/
     20260916-Mock模型支持思考字段响应设计.md 附录 C）。

FastGPT 环境变量：
  OPENAI_BASE_URL=http://127.0.0.1:8080/v1
  CHAT_API_KEY=mock-key

安装依赖：
  pip install fastapi uvicorn -i http://mirrors.sangfor.org/pypi/simple
"""

import asyncio
import hashlib
import json
import math
import os
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI(title="FastGPT Mock LLM Server", version="1.0.0")

# 线程池：用于 CPU 密集型任务（embedding 向量计算、文件分块生成）
_executor = ThreadPoolExecutor(max_workers=os.cpu_count() or 4)

# 轻量访问计数（无锁，仅用于观测）
_req_counter: dict[str, int] = {}

@app.middleware("http")
async def _access_log(request: Request, call_next):
    path = request.url.path
    _req_counter[path] = _req_counter.get(path, 0) + 1
    start = time.monotonic()
    try:
        response = await call_next(request)
    except Exception as exc:
        print(f"[ERROR] {request.method} {path} - {exc}", flush=True)
        raise
    elapsed = int((time.monotonic() - start) * 1000)
    client_ip = request.client.host if request.client else "?"
    print(f"{request.method} {path} {response.status_code} {elapsed}ms [{client_ip}]", flush=True)
    return response

# 运行时配置，可通过 POST /mock/config 修改
_config: dict[str, Any] = {
    "chat_response": None,       # None = Echo 模式（回显用户最后一条消息）
    "tool_call_enabled": True,   # True = 有 tools 时返回 tool_call；False = 始终返回文本
    "stream_delay_ms": 10,       # 流式输出每块的延迟（毫秒）
    "embedding_dim": 1536,       # 向量维度（与 FastGPT formatVectors 期望一致）
    "pdf_pages": None,           # P2T 页数覆盖：None=自动探测 PDF 真实页数
    "pdf_sample_markdown": None, # P2T markdown 整体覆盖：None=内置真实风格样例
    "reasoning_mode": "none",    # 思考段形态：none / reasoning_content / reasoning / think_tag
    "reasoning_text": None,      # 思考段文本：None 或空串 = 按真实用户问题自动生成
}

_MOCK_MODELS = [
    {"id": "gpt-4o",                    "object": "model", "created": 1700000000, "owned_by": "mock"},
    {"id": "gpt-4",                     "object": "model", "created": 1700000000, "owned_by": "mock"},
    {"id": "gpt-3.5-turbo",             "object": "model", "created": 1700000000, "owned_by": "mock"},
    {"id": "text-embedding-3-small",    "object": "model", "created": 1700000000, "owned_by": "mock"},
    {"id": "text-embedding-ada-002",    "object": "model", "created": 1700000000, "owned_by": "mock"},
    {"id": "rerank-multilingual-v3.0",  "object": "model", "created": 1700000000, "owned_by": "mock"},
]


# ─── 工具函数 ─────────────────────────────────────────────────────────────────

def _gen_id(prefix: str = "chatcmpl") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:16]}"


def _now() -> int:
    return int(time.time())


def _estimate_tokens(text: str) -> int:
    """粗略估算 token 数（4字符≈1token）"""
    return max(1, len(str(text)) // 4)


def _make_embedding(text: str, dim: int = 1536) -> list[float]:
    """
    基于文本内容生成确定性归一化向量。
    相同输入 → 相同向量（保证知识库检索结果可复现）。
    """
    seed = int(hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest(), 16)
    vec: list[float] = []
    for i in range(dim):
        # 简单 LCG 伪随机（seed + 索引混合）
        seed = (seed * 1664525 + 1013904223 + i * 2654435761) & 0xFFFFFFFF
        vec.append((seed / 0xFFFFFFFF) * 2 - 1)  # 映射到 [-1, 1]
    # L2 归一化（与 FastGPT normalization 模式兼容）
    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0:
        vec = [v / norm for v in vec]
    return vec


def _rerank_score(query: str, doc: str) -> float:
    """基于关键词重叠 + hash 扰动生成确定性相关度评分 [0, 1)"""
    q_words = set(query.lower().split())
    d_words = set(doc.lower().split())
    overlap = len(q_words & d_words)
    # hash 扰动保证不同文档得分各异
    h = int(hashlib.md5(f"{query}|||{doc}".encode("utf-8", errors="replace")).hexdigest(), 16)
    base = min(0.95, overlap * 0.12 + (h % 1000) / 2000.0)
    return round(base, 4)


def _extract_last_user_text(messages: list[dict]) -> str:
    for msg in reversed(messages):
        if msg.get("role") == "user":
            content = msg.get("content", "")
            if isinstance(content, list):
                for part in content:
                    if isinstance(part, dict) and part.get("type") == "text":
                        return part.get("text", "")
            return str(content)
    return ""


def _extract_real_query(messages: list[dict]) -> str:
    """从 FastGPT 的 prompt 中提取真实用户问题（在 '问题:' 或 'question:' 标记之后）"""
    last = _extract_last_user_text(messages)
    if not last:
        return ""
    import re
    # FastGPT 查询优化节点的格式：末尾是 "问题: <实际问题>" 或 "question: <xxx>"
    m = re.search(r'(?:问题|question)\s*[:：]\s*(.+?)$', last, re.IGNORECASE | re.DOTALL)
    if m:
        return m.group(1).strip()[:200]
    # 没有标记时，取最后一个非空行（通常是真实问题）
    lines = [l.strip() for l in last.split('\n') if l.strip()]
    if lines:
        return lines[-1][:200]
    return last[:80]


def _build_answer(messages: list[dict]) -> str:
    if _config["chat_response"]:
        return _config["chat_response"]

    full_text = " ".join(str(m.get("content", "") or "") for m in messages).lower()
    real_query = _extract_real_query(messages)

    # FastGPT Synthesis Queue（autoIndexes / QuestionPairs）：最高优先级，防止被后续规则误匹配
    # 识别信号：auto_training_prompt 固定包含 "expert content analyst" 和 "non-overlapping viewpoints"
    if (
        "summary_within_20_words" in full_text
        or "five_qastyle_viewpoints" in full_text
        or "expert content analyst" in full_text
        or "non-overlapping viewpoints" in full_text
    ):
        q = real_query[:10] or "文档"
        return json.dumps({
            "summary_within_20_words": f"Mock摘要：{real_query[:15] or '文档内容'}",
            "five_QAstyle_viewpoints": [
                {"shared_key_term": f"{q}核心主题", "question1": f"{q}的核心主题是什么？",  "question2": f"{q}主要讲述了哪些内容？", "answer": f"Mock回答：{q}的核心主题是文档所述的主要内容。"},
                {"shared_key_term": f"{q}关键信息", "question1": f"{q}有哪些关键信息？",    "question2": f"{q}中最重要的信息是什么？", "answer": f"Mock回答：{q}包含多个关键信息要点。"},
                {"shared_key_term": f"{q}技术要点", "question1": f"{q}涉及哪些技术要点？",  "question2": f"{q}的技术实现方式是什么？", "answer": f"Mock回答：{q}涉及相关技术概念和实现方法。"},
                {"shared_key_term": f"{q}主要结论", "question1": f"{q}的主要结论是什么？",  "question2": f"如何评价{q}的结论？",        "answer": f"Mock回答：{q}的主要结论为文档所述内容的总结。"},
                {"shared_key_term": f"{q}应用场景", "question1": f"{q}有哪些应用场景？",    "question2": f"{q}在实践中如何应用？",      "answer": f"Mock回答：{q}与多种实际应用场景相关。"},
            ]
        }, ensure_ascii=False)

    # FastGPT 查询优化节点：期望 {"resolvedQuery":..., "rewriteQueries":[...]}
    if "resolvedquery" in full_text and "rewritequeries" in full_text:
        return json.dumps({
            "resolvedQuery": real_query,
            "rewriteQueries": [
                real_query + "是什么",
                real_query + "的详细介绍",
                "关于" + real_query + "的相关资料",
            ]
        }, ensure_ascii=False)

    # FastGPT 问题引导节点：期望 ['Question 1', 'Question 2', 'Question 3'] JSON 数组
    if "question 1" in full_text and "question 2" in full_text:
        return json.dumps(["还有哪些相关内容？", "能详细说明一下吗？", "有什么注意事项？"], ensure_ascii=False)

    # FastGPT 问题分类节点：期望返回单个标签
    if "classify" in full_text or ("label" in full_text and "output" in full_text):
        import re as _re
        labels = _re.findall(r'"([^"]{1,30})"', full_text)
        return labels[0] if labels else "其他"

    # FastGPT 信息提取节点：期望 JSON 对象（用更精确的信号避免误匹配）
    if "outputformat" in full_text.replace(" ", ""):
        return json.dumps({"result": real_query}, ensure_ascii=False)

    # FastGPT autoIndexes 兜底（JSON+索引语义，防止 Plus 版新增其他 JSON 结构导致报错）
    _json_requested = "json" in full_text or "格式" in full_text or "format" in full_text
    _index_context = any(kw in full_text for kw in (
        "索引", "index", "问题", "question", "生成", "generate",
        "摘要", "summary", "关键", "keyword", "标签", "tag"
    ))
    if _json_requested and _index_context:
        return json.dumps([
            "这段内容主要讲述了什么？",
            "其中有哪些关键信息？",
            "这段内容的核心要点是什么？",
        ], ensure_ascii=False)

    # 默认：纯文本
    return f"这是 Mock 大模型的回答，收到问题：{real_query}" if real_query else "[Mock] FastGPT Mock 大模型已就绪。"


def _should_tool_call(body: dict) -> bool:
    """判断是否应返回 tool_call 响应"""
    if not _config["tool_call_enabled"]:
        return False
    tools = body.get("tools") or []
    if not tools:
        return False
    tool_choice = body.get("tool_choice")
    # tool_choice = "none" 时不调用工具
    if tool_choice == "none":
        return False
    return True


# ─── 思考段（reasoning）支持 ──────────────────────────────────────────────────

# 支持的思考段形态。none 是默认值 = 不返回思考段（对既有行为零影响）。
# 与 backend/app/mock_manager.REASONING_MODES 同值：平台侧保存时按它校验，这里按它取值。
_REASONING_MODES = ("none", "reasoning_content", "reasoning", "think_tag")

_MODE_FLAG = "--reasoning-mode"
_TEXT_FLAG = "--reasoning-text"


def _argv_flag_value(flag: str) -> str | None:
    """取启动参数里的 `--flag 值` 或 `--flag=值`；没给返回 None。"""
    argv = sys.argv
    for i, a in enumerate(argv):
        if a == flag and i + 1 < len(argv):
            return argv[i + 1]
        if a.startswith(flag + "="):
            return a[len(flag) + 1:]
    return None


def _seed_reasoning_from_argv() -> None:
    """把启动参数里的思考形态灌进 _config（**模块导入期**执行）。

    为什么不在 `__main__` 里改：`uvicorn.run("mock_llm_server:app")` 传的是字符串引用，
    会把本文件按模块名**再导入一遍**——`__main__` 里改的 _config 和 app 真正使用的不是
    同一个 dict，改了等于没改。导入期读 sys.argv 则与 uvicorn 的导入方式无关。
    """
    mode = _argv_flag_value(_MODE_FLAG)
    if mode is not None:
        if mode in _REASONING_MODES:
            _config["reasoning_mode"] = mode
        else:
            # 静默回落会让「启动时带了参数、实例却不按它跑」变成看不见的事
            print(f"[warn] 忽略非法 {_MODE_FLAG}={mode!r}，可选 {list(_REASONING_MODES)}",
                  file=sys.stderr)
    text = _argv_flag_value(_TEXT_FLAG)
    if text:
        _config["reasoning_text"] = text


_seed_reasoning_from_argv()

# 形态 → 承载通道。"通道"回答的是"思考段放在响应体的哪个位置"：
#   reasoning_content / reasoning → 独立字段（真实 DeepSeek 与部分网关的形态）
#   think_tag                      → 与正文共用 content，用 <think> 标签包裹
_REASONING_FIELD = {
    "reasoning_content": "reasoning_content",
    "reasoning": "reasoning",
    "think_tag": "content",
}


def _reasoning_enabled(body: dict) -> bool:
    """是否应返回思考段：形态已启用 且 上游没有显式要求抑制。"""
    mode = _config.get("reasoning_mode")
    if mode not in _REASONING_MODES or mode == "none":
        return False
    # 尊重上游的 reasoning_effort="none"。
    # `or ""` 不可省：body 里该字段可能是 JSON null，直接 str(None).lower()
    # 会得到 "none" 而被误判成"上游要求抑制"，把一个未表态的请求变成"不发思考段"。
    if str(body.get("reasoning_effort") or "").lower() == "none":
        return False
    return True


def _build_reasoning(messages: list[dict]) -> str:
    """生成思考段正文。

    reasoning_text 非空时逐字使用；否则按真实用户问题生成一段确定性中文思考过程
    （确定性 = 同一问题永远同一段文本，便于对拍时逐字比对）。
    """
    text = _config.get("reasoning_text")
    if text:
        return str(text)
    query = _extract_real_query(messages) or "当前问题"
    return (
        f"用户问的是「{query}」。先把问题拆成关键点，再逐条比对上下文与知识库中的"
        f"依据，确认无误后组织成一句可直接回复的结论。"
    )


def _reasoning_channel(mode: Any) -> str:
    """形态 → 承载通道；未知形态返回空串（表示不发送）。"""
    return _REASONING_FIELD.get(mode, "") if isinstance(mode, str) else ""


def _reasoning_payload(body: dict, messages: list[dict], has_answer: bool) -> tuple[str, str]:
    """算出要发送的思考段与承载通道，返回 (reasoning, channel)。

    reasoning 为空串表示不发送思考段（此时 channel 也是空串）。调用方只需把这一对
    原样传给 _apply_reasoning（非流式）或两个流式生成器——判定与生成只在这一处发生。

    think_tag 形态下 reasoning 是含 <think></think> 包裹的完整文本；仅当后面真的
    跟着正文（has_answer=True）时才补尾部分隔符——否则会产出一个只含换行的"正文"。

    ⚠️ 上面这条分隔符的理由**跟版本走**，引用时务必带上版本，否则会在另一个检出里
    显得是编的（实测过：同一个符号在一个检出里查得到、在另一个里查无此物）。
    - main HEAD（`new_fastgpt/FastGPT` @ 857f03db9）：`utils.ts:49` 确有
      `normalizeFirstAnswerAfterReasoning = (answer) => answer.trimStart()`，
      非流式 `parseReasoningContent`（:56）与流式（:107）都经它 trim 掉思考段后的
      前导空白——这正是这里补 `\n\n` 的对照物。
    - develop-1.5.0（`code/FastGPT` @ e671f6ce2）：该符号**已被删除**，
      `parseReasoningContent` 退到 `:44` 且**不再 trim 正文**。此形态下多出的
      `\n\n` 会作为正文的前导空白原样留着，需要测试者自行观察。
    两个检出的差异是既知现象（内网镜像契约早于开源 HEAD），故这里只描述行为、
    不假设版本。
    """
    if not _reasoning_enabled(body):
        return "", ""
    mode = _config.get("reasoning_mode")
    channel = _reasoning_channel(mode)
    if not channel:
        return "", ""
    reasoning = _build_reasoning(messages)
    if not reasoning:
        return "", ""
    if channel == "content":
        reasoning = f"<think>{reasoning}</think>"
        if has_answer:
            reasoning += "\n\n"
    return reasoning, channel


def _apply_reasoning(message: dict, reasoning: str, channel: str) -> None:
    """把思考段落到非流式响应的 message 上（原地修改）。

    - 独立字段通道：直接赋值 message[channel]
    - content 通道：**前置拼接**——content 已被正文占用（或为 None），无法用赋值表达
    """
    if not reasoning or not channel:
        return
    if channel == "content":
        body = message.get("content")
        message["content"] = f"{reasoning}{body}" if body else reasoning
    else:
        message[channel] = reasoning


# ─── /v1/models ──────────────────────────────────────────────────────────────

@app.get("/v1/models")
async def list_models():
    return {"object": "list", "data": _MOCK_MODELS}


# ─── /v1/chat/completions ─────────────────────────────────────────────────────

@app.post("/v1/chat/completions")
async def chat_completions(request: Request):
    body = await request.json()
    model = body.get("model", "gpt-4o")
    messages: list[dict] = body.get("messages", [])
    tools: list[dict] = body.get("tools") or []
    stream: bool = body.get("stream", False)

    req_id = _gen_id("chatcmpl")
    created = _now()
    prompt_tokens = sum(_estimate_tokens(m.get("content", "") or "") for m in messages)

    # tool_call 分支没有正文，所以 has_answer 直接由它推导。
    # 判定顺序不可颠倒：_reasoning_payload 里 think_tag 的尾部分隔符取决于 has_answer。
    tool_call_branch = _should_tool_call(body)
    reasoning, channel = _reasoning_payload(body, messages, has_answer=not tool_call_branch)

    if tool_call_branch:
        # ── Tool Call 响应 ──────────────────────────────────────────────────
        first_tool = tools[0]["function"]
        tool_call = {
            "id": _gen_id("call"),
            "type": "function",
            "function": {"name": first_tool["name"], "arguments": "{}"},
        }
        if stream:
            return StreamingResponse(
                _stream_tool_call(req_id, created, model, tool_call, reasoning, channel),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )
        message = {
            "role": "assistant",
            "content": None,
            "refusal": None,
            "tool_calls": [tool_call],
        }
        # 本分支 content 为 None，无正文可前缀，故落盘结果即思考段本身；
        # has_answer 取 False（见上方 _reasoning_payload 调用）使 think_tag 无尾部分隔符
        _apply_reasoning(message, reasoning, channel)
        return JSONResponse({
            "id": req_id,
            "object": "chat.completion",
            "created": created,
            "model": model,
            "choices": [{
                "index": 0,
                "message": message,
                "finish_reason": "tool_calls",
                "logprobs": None,
            }],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": 20,
                "total_tokens": prompt_tokens + 20,
            },
        })
    else:
        # ── 普通文本响应 ────────────────────────────────────────────────────
        answer = _build_answer(messages)
        # usage 从**纯正文**算起：思考段不计入 token，保证 reasoning_mode 变化时
        # 文本分支的 usage 逐字段不变（RT-001）
        completion_tokens = _estimate_tokens(answer)

        if stream:
            return StreamingResponse(
                _stream_text(req_id, created, model, answer, reasoning, channel),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )
        message = {
            "role": "assistant",
            "content": answer,
            "refusal": None,
        }
        # content 通道是前置拼接：content 已被正文占用，无法用赋值表达
        _apply_reasoning(message, reasoning, channel)
        return JSONResponse({
            "id": req_id,
            "object": "chat.completion",
            "created": created,
            "model": model,
            "choices": [{
                "index": 0,
                "message": message,
                "finish_reason": "stop",
                "logprobs": None,
            }],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
            },
        })


async def _stream_reasoning(req_id: str, created: int, model: str,
                            reasoning: str, channel: str, delay: float):
    """把思考段按 4 字符切片、逐片发到 channel 指定的 delta 键上。

    两条流式分支（文本 / tool_call）共用本助手，以保证思考段**同节奏、同信封、
    先于各自载荷**发出——这条不变式由冒烟脚本对两个分支分别断言（逐片相等 + 顺序），
    不是可选的风格约定。任一入参为空串即不发（与 _apply_reasoning 的双守卫口径一致：
    非流式那边同样是"两个都判"）。

    delay 由调用方传入而不是在此重读 _config：与既有"每次请求只读一次配置"的口径一致。

    4 字符是**刻意**的：think_tag 形态下 channel == "content"，该粒度会把 <think> 与
    </think> 切成两个分片（如 "<thi" / "nk>"）。真实上游确实存在标签跨分片的情形——Qwen3 系
    未开 --reasoning-parser qwen3 时，<think> 就内联在 delta.content 里，客户端必须自己
    缓冲跨块标签——但**粒度不同**：上游按 token 边界切、标签是顺带被切开，本服务固定 4 字符，
    比上游更**稳定可复现**。两者都被 FastGPT parseLLMStreamResponse() 的 startTagBuffer
    跨块缓冲逻辑覆盖，这正是本形态要验的东西。

    ⚠️ 本条注释与正文分块的 4 字符**动机不同**（那个是 _estimate_tokens 的"4字符≈1token"
    粒度约定），所以**不要**把正文循环并进本助手：合并会让将来调正文粒度的人**静默改掉标签
    切分装置**。这也是本助手按用途窄命名、而非写成通用 _stream_delta 的唯一理由。

    ⚠️ 引用 FastGPT 行号必须带版本：同一区间 utils.ts:173-205 在
    new_fastgpt/FastGPT @ 857f03db9（撰写时为 main HEAD）是 startTagBuffer 的缓冲，在
    code/FastGPT @ e671f6ce2（develop-1.5.0）却是**尾标签** endTagBuffer 的
    （该检出 startTagBuffer 在 :141-172）——实测两个检出同名区间指向不同逻辑，只写行号会误导。
    """
    if not reasoning or not channel:
        return
    for i in range(0, len(reasoning), 4):
        yield _sse({
            "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
            "choices": [{"index": 0, "delta": {channel: reasoning[i:i + 4]}, "finish_reason": None}],
        })
        if delay > 0:
            await asyncio.sleep(delay)


async def _stream_text(req_id: str, created: int, model: str, text: str,
                       reasoning: str, channel: str):
    """生成文本流式响应（SSE 格式）。

    reasoning / channel：要优先发出的思考段及其承载通道（由 _reasoning_payload 产出）。
    reasoning / channel 任一为空串即不发。
    """
    delay = _config["stream_delay_ms"] / 1000.0

    # 第一块：声明 role
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}, "finish_reason": None}],
    })

    # 思考段分片：先于正文发出（切片细节与版本引用见 _stream_reasoning 的 docstring）
    async for chunk in _stream_reasoning(req_id, created, model, reasoning, channel, delay):
        yield chunk

    # 按 4 字符分块输出内容
    for i in range(0, len(text), 4):
        yield _sse({
            "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
            "choices": [{"index": 0, "delta": {"content": text[i:i + 4]}, "finish_reason": None}],
        })
        if delay > 0:
            await asyncio.sleep(delay)

    # 结束块
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
    })
    yield "data: [DONE]\n\n"


async def _stream_tool_call(req_id: str, created: int, model: str, tool_call: dict,
                            reasoning: str, channel: str):
    """生成 Tool Call 流式响应（SSE 格式，符合 OpenAI 增量协议）。

    reasoning / channel：同 _stream_text，思考段经 _stream_reasoning 发出。think_tag 形态下
    channel == "content"，思考分片会在 tool_calls 分片**之前**发出；role 块本身保持
    content:null 不变（不因后续要发 content 分片而改成 ""）。该分支没有正文，
    故 think_tag 不带尾部分隔符。
    """
    delay = _config["stream_delay_ms"] / 1000.0

    # 第一块：role
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{"index": 0, "delta": {"role": "assistant", "content": None}, "finish_reason": None}],
    })

    # 思考段分片（先于 tool_calls）
    async for chunk in _stream_reasoning(req_id, created, model, reasoning, channel, delay):
        yield chunk

    # Tool call 开始：发送 id + name（arguments 为空字符串）
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{
            "index": 0,
            "delta": {"tool_calls": [{
                "index": 0,
                "id": tool_call["id"],
                "type": "function",
                "function": {"name": tool_call["function"]["name"], "arguments": ""},
            }]},
            "finish_reason": None,
        }],
    })
    if delay > 0:
        await asyncio.sleep(delay)

    # 发送 arguments 增量
    args = tool_call["function"]["arguments"]
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{
            "index": 0,
            "delta": {"tool_calls": [{"index": 0, "function": {"arguments": args}}]},
            "finish_reason": None,
        }],
    })

    # 结束块
    yield _sse({
        "id": req_id, "object": "chat.completion.chunk", "created": created, "model": model,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
    })
    yield "data: [DONE]\n\n"


def _sse(data: dict) -> str:
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"


# ─── /v1/embeddings ──────────────────────────────────────────────────────────

@app.post("/v1/embeddings")
async def embeddings(request: Request):
    body = await request.json()
    model = body.get("model", "text-embedding-3-small")
    raw_input = body.get("input", [])
    inputs: list[str] = [raw_input] if isinstance(raw_input, str) else list(raw_input)
    dim: int = _config["embedding_dim"]

    def _compute_embeddings() -> tuple[list[dict], int]:
        data, total = [], 0
        for i, text in enumerate(inputs):
            data.append({"object": "embedding", "index": i, "embedding": _make_embedding(str(text), dim)})
            total += _estimate_tokens(str(text))
        return data, total

    loop = asyncio.get_event_loop()
    data, total_tokens = await loop.run_in_executor(_executor, _compute_embeddings)

    return JSONResponse({
        "object": "list",
        "model": model,
        "data": data,
        "usage": {"prompt_tokens": total_tokens, "total_tokens": total_tokens},
    })


# ─── /v1/rerank ──────────────────────────────────────────────────────────────

@app.post("/v1/rerank")
async def rerank(request: Request):
    body = await request.json()
    query: str = body.get("query", "")
    documents: list[str] = body.get("documents") or []

    def _compute_rerank() -> tuple[list[dict], int]:
        scored = [{"index": i, "relevance_score": _rerank_score(query, str(doc))}
                  for i, doc in enumerate(documents)]
        scored.sort(key=lambda x: x["relevance_score"], reverse=True)
        total = _estimate_tokens(query) + sum(_estimate_tokens(str(d)) for d in documents)
        return scored, total

    loop = asyncio.get_event_loop()
    scored, total_tokens = await loop.run_in_executor(_executor, _compute_rerank)

    return JSONResponse({
        "id": _gen_id("rerank"),
        "results": scored,
        "meta": {"tokens": {"input_tokens": total_tokens, "output_tokens": 0}},
    })


# ─── /mock/config ─────────────────────────────────────────────────────────────

@app.get("/mock/config")
async def get_config():
    """查看当前 Mock 配置"""
    return _config


@app.post("/mock/config")
async def update_config(request: Request):
    """
    运行时修改 Mock 行为，支持字段：
      chat_response     (str | null)  — 固定回复内容，null = Echo 模式
      tool_call_enabled (bool)        — tools 非空时是否返回 tool_call（默认 true）
      stream_delay_ms   (int)         — 流式每块延迟毫秒数（默认 10）
      embedding_dim     (int)         — 向量维度（默认 1536）
      reasoning_mode    (str)         — 思考段形态：none / reasoning_content / reasoning / think_tag
      reasoning_text    (str | null)  — 思考段固定文本；null 或空串 = 按真实问题自动生成

    reasoning_mode 非法时**整请求拒绝**（400）且不部分写入：静默回落会让测试者
    在错误前提下（以为形态已生效）得出"FastGPT 不支持该形态"的错误结论。
    校验必须发生在 _config.update 之前，否则同请求里的其他字段已被改写。
    """
    updates = await request.json()
    if "reasoning_mode" in updates and updates["reasoning_mode"] not in _REASONING_MODES:
        raise HTTPException(
            status_code=400,
            detail=f"invalid reasoning_mode {updates['reasoning_mode']!r}; "
                   f"expected one of {list(_REASONING_MODES)}",
        )
    _config.update(updates)
    return {"ok": True, "config": _config}


@app.get("/mock/stats")
async def get_stats():
    """查看各接口请求计数"""
    return {"request_counts": _req_counter, "total": sum(_req_counter.values())}


@app.get("/health")
async def health():
    return {"status": "ok", "service": "FastGPT Mock LLM Server"}


# ─── /parse/file  (customPdfParse 服务 Mock，对齐真实 MinerU P2T) ─────────────

# 内联占位图（1×1 灰阶 JPEG，真实服务以 data:image 内联图片）
_P2T_SAMPLE_JPEG = (
    "data:image/jpeg;base64,"
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/"
    "wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
)


def _pdf_page_count(data: bytes) -> int:
    """轻量统计 PDF 页数：数 `/Type /Page` 对象个数（排除 `/Type /Pages` 节点）。

    不依赖任何 PDF 库；对象流/压缩的 PDF 可能不精确，此时可用 /mock/config 的 pdf_pages 覆盖。
    """
    if not data:
        return 0
    n = data.count(b"/Type /Page") - data.count(b"/Type /Pages")
    return n if n > 0 else 0


def _pdf_sample_markdown(filename: str, pages: int) -> str:
    """生成与真实 MinerU 返回格式一致的 markdown：正文 + 内联图 + $$ 公式 $$。

    多页时把同一"样例页"按页循环拼 N 份，对齐真实返回"整份一份、多页连续拼排"。
    """
    page_md = (
        "# 解析样例文档\n\n"
        "这是 MinerU 风格样例正文段落（文本识别结果）。\n\n"
        "![figure](" + _P2T_SAMPLE_JPEG + ")\n\n"
        "内联图片下方为公式区：\n\n"
        "$$\nE = m c ^ 2\n$$\n\n"
        "（样例 source: " + filename + "）"
    )
    if pages <= 1:
        return page_md
    return "\n\n".join(page_md for _ in range(pages))


async def _handle_parse_file(request: Request):
    """PDF 解析 Mock（对齐真实 /v1/pdfparse 语义）：multipart file → {pages, markdown, error}"""
    form = await request.form()
    uploaded = form.get("file")

    filename = "unknown"
    file_bytes = b""
    if uploaded is not None:
        filename = getattr(uploaded, "filename", "file") or "file"
        file_bytes = await uploaded.read()

    # 对齐真实：缺/空 file → 422（真实服务对缺失 file 返回 pydantic 语义的 422）
    if not file_bytes:
        raise HTTPException(
            status_code=422,
            detail=[{"type": "missing", "loc": ["body", "file"], "msg": "Field required", "input": None}],
        )

    # pages：优先运行期配置，其次轻量探测 PDF 真实页数；至少为 1
    pages = _config.get("pdf_pages")
    if pages is None:
        pages = _pdf_page_count(file_bytes)
    else:
        pages = int(pages)
    pages = max(1, pages)

    # markdown：可用 /mock/config 的 pdf_sample_markdown 整体覆盖；否则生成真实风格样例（多页拼排）
    md = _config.get("pdf_sample_markdown")
    if not md:
        md = _pdf_sample_markdown(filename, pages)

    return JSONResponse({"pages": pages, "markdown": md, "error": None})


@app.post("/parse/file")
async def parse_file(request: Request):
    """标准路径：url = http://172.23.12.100:8080/parse/file"""
    return await _handle_parse_file(request)


@app.post("/v1/pdfparse")
async def pdfparse_v1(request: Request):
    """与真实 MinerU P2T 一致的路径：url = http://<host>:<port>/v1/pdfparse"""
    return await _handle_parse_file(request)


# ─── 启动入口 ─────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn

    banner = """
╔══════════════════════════════════════════════════════════╗
║          FastGPT Mock LLM Server  v1.0                  ║
╠══════════════════════════════════════════════════════════╣
║  接口                                                    ║
║    GET  /v1/models                                       ║
║    POST /v1/chat/completions  (stream / non-stream)      ║
║    POST /v1/embeddings        (1536-dim 归一化向量)       ║
║    POST /v1/rerank            (关键词重叠评分)            ║
║    POST /parse/file           (customPdfParse OCR Mock)  ║
║                                                          ║
║  FastGPT 配置（.env.local）                              ║
║    OPENAI_BASE_URL=http://127.0.0.1:8080/v1             ║
║    CHAT_API_KEY=mock-key                                 ║
║                                                          ║
║  运行时配置                                              ║
║    GET  /mock/config                                     ║
║    POST /mock/config                                     ║
║      reasoning_mode: none|reasoning_content|reasoning|   ║
║                      think_tag                           ║
║                                                          ║
║  启动参数（平台表单透传；实例在跑时保存即热更新）        ║
║    --reasoning-mode none|reasoning_content|reasoning|    ║
║                      think_tag                           ║
║    --reasoning-text   留空 = 按真实用户问题自动生成      ║
╚══════════════════════════════════════════════════════════╝
"""
    print(banner)
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--workers", type=int, default=1,
                        help="进程数（Windows 下多进程需 >= Python 3.12，建议 Linux/Docker 使用）")
    # 这两项只为 --help 可见 + 取值早失败；真正写入 _config 的是 _seed_reasoning_from_argv()
    # （模块导入期，原因见其 docstring），所以这里拿到值后无需再赋值。
    parser.add_argument(_MODE_FLAG, default="none", choices=_REASONING_MODES,
                        help="思考段形态（平台侧「思考形态」透传过来的就是它）")
    parser.add_argument(_TEXT_FLAG, default="",
                        help="思考段固定文本；留空 = 按真实用户问题自动生成")
    args = parser.parse_args()

    uvicorn.run(
        "mock_llm_server:app",   # 多 worker 时必须用字符串引用
        host=args.host,
        port=args.port,
        workers=args.workers,
        log_level="warning",     # 减少 uvicorn 自身日志噪音，访问日志由 middleware 输出
        timeout_keep_alive=30,   # 复用连接时间
        limit_concurrency=500,   # 最大并发连接数
        backlog=256,             # TCP 等待队列
    )
