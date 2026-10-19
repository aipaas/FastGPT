"""Mock 工具集 —— 单一事实源（HTTP 工具形态 / MCP 工具形态 / OpenAPI 共用）。

一份工具元数据 + 纯 handler，供 mock_tool_server.py 据此循环注册：
  - HTTP 形态路由（GET/POST/PUT/PATCH/DELETE /http/...）；
  - MCP 形态工具列表（tools/list 由官方 mcp SDK 据此展开）；
  - 手工构造的 OpenAPI 3.0 /openapi.json（仅描述 HTTP 工具）。

只依赖 Python 标准库，不 import fastapi/mcp，便于本地独立单测与复用。

## 覆盖矩阵（为什么是这些工具）
- HTTP 形态：三种鉴权（无/Bearer/Basic）分布在 8 个「请求回显」端点上；
  方法覆盖 GET/POST/PUT/PATCH/DELETE；请求体覆盖 FastGPT ContentTypes 全部六类：
  none(form-data/x-www-form-urlencoded 经 form_echo)、json、form-data、xml、raw-text
  —— 回显端点把「实际收到的 body」归类成 FastGPT 同款 body_kind 字符串原样返回，
  便于与 FastGPT 工具里配的「请求体类型」逐字对照。
- MCP 形态：入参因子独立目录（不再复用 HTTP 标量工具），覆盖
  0/1/2/3 参 × string/int/number/bool/array/object/null(可空) × 混合。
"""

from __future__ import annotations

import base64
import json
import time
import urllib.parse
from typing import Any, Callable


class ToolInputError(Exception):
    """工具入参错误（缺必填参 / 类型不符 / 未知工具名）。"""


# ─── handler 区（纯函数：params: dict[str, Any] -> dict）─────────────────────

def _as_int(v: Any, name: str) -> int:
    if isinstance(v, bool):
        raise ToolInputError(f"参数 {name} 需为整数，收到: {v!r}")
    try:
        return int(v)
    except (TypeError, ValueError):
        raise ToolInputError(f"参数 {name} 需为整数，收到: {v!r}")


def _get_server_time(params: dict) -> dict:
    return {"current_time": time.strftime("%Y-%m-%d %H:%M:%S")}


def _echo(params: dict) -> dict:
    content = params.get("content", "")
    return {"echo": str(content), "received_params": dict(params)}


def _add(params: dict) -> dict:
    x = _as_int(params.get("x"), "x")
    y = _as_int(params.get("y"), "y")
    return {"sum": x + y}


# ─── MCP 形态「入参因子回显」演示 handler（仅 MCP，不进 HTTP 标量/curl 列表）──
# 目的：把收到的参数与「服务端解码出的 Python 类型(value_types)」一起回显，
# 供核对 FastGPT/AI 是否按正确类型/数量/结构传参。

def _echo_typed(params: dict) -> dict:
    """统一回显收到的参数 + 各自解码类型（MCP 演示工具通用）。"""
    p = {k: v for k, v in params.items()}
    return {
        "received_params": p,
        "value_types": {k: type(v).__name__ for k, v in p.items() if v is not None},
    }


def _echo_nullable(params: dict) -> dict:
    """可空参数回显：显式标出 null 与 string 两种取值路径。"""
    v = params.get("maybe")
    return {
        "received_params": dict(params),
        "maybe": v,
        "is_null": v is None,
        "value_type": "null" if v is None else type(v).__name__,
    }


def _sleep(params: dict) -> dict:
    """模拟耗时工具：只回报请求的时长，真实等待由 mock_tool_server 的 async 层完成。

    不在本函数里 time.sleep：MCP handler 运行在事件循环线程，同步 sleep 会阻塞
    整个进程（并发健康探测 / 日志读取都会卡住）。服务端对 mock_sleep 单独 await。
    """
    try:
        seconds = float(params.get("seconds", 0))
    except (TypeError, ValueError):
        raise ToolInputError(f"参数 seconds 需为数字，收到: {params.get('seconds')!r}")
    if seconds < 0:
        raise ToolInputError(f"参数 seconds 不能为负，收到: {seconds}")
    return {"slept_seconds": seconds}


def _echo_array(params: dict) -> dict:
    """数组回显：对第一个数组参数附加 array_len 与 element_types(元素解码类型)。"""
    r = _echo_typed(params)
    arr = next((v for v in params.values() if isinstance(v, (list, tuple))), None)
    if arr is not None:
        r["array_len"] = len(arr)
        r["element_types"] = [type(x).__name__ for x in arr]
    return r


# ─── 工具元数据 ──────────────────────────────────────────────────────────────
# param.type 取值: "string" | "integer" | "number"(浮点) | "boolean" | "array" | "object"
# param.nullable=True：该参数「必填但允许为 null」（MCP 显式 null 因子专用）。
#   HTTP 标量工具仅用 string/integer（query string 传参）；
#   MCP 形态支持全部类型（arguments 由 FastMCP 按 inputSchema 解码成 Python 类型）。

TOOLS: list[dict] = [
    {
        "name": "get_server_time",
        "description": "返回 Mock 工具 Server 的当前服务器时间（本地时区），用于核对工具调用是否真实到达。",
        "http_path": "/http/get_server_time",
        "http_method": "GET",
        "params": [],
        "result_schema": {
            "type": "object",
            "properties": {"current_time": {"type": "string", "description": "服务器当前时间，格式 %Y-%m-%d %H:%M:%S"}},
            "required": ["current_time"],
        },
    },
    {
        "name": "echo",
        "description": "回显传入的 content，并把收到的全部参数一并返回，用于校验 AI 是否把参数真实传给了工具。",
        "http_path": "/http/echo",
        "http_method": "GET",
        "params": [
            {"name": "content", "type": "string", "required": True,
             "description": "要原样回显的文本内容"},
        ],
        "result_schema": {
            "type": "object",
            "properties": {
                "echo": {"type": "string", "description": "原样回显的 content"},
                "received_params": {"type": "object", "description": "本次调用实际收到的全部参数"},
            },
            "required": ["echo", "received_params"],
        },
    },
    {
        "name": "add",
        "description": "对两个整数 x、y 求和并返回 sum，用于校验数值参数传递与返回结构。",
        "http_path": "/http/add",
        "http_method": "GET",
        "params": [
            {"name": "x", "type": "integer", "required": True, "description": "第一个加数"},
            {"name": "y", "type": "integer", "required": True, "description": "第二个加数"},
        ],
        "result_schema": {
            "type": "object",
            "properties": {"sum": {"type": "integer", "description": "x + y 的和"}},
            "required": ["sum"],
        },
    },
]

# ─── MCP 形态入参演示工具（仅由 /mcp 注册，不进 HTTP 标量路由 / openapi / curl）──
# 因子目录（与 HTTP 标量 echo/add 解耦，去重后每种类型一个 1 参工具 + 混合/多数量）：
#   0 参：get_server_time（HTTP/MCP 共有，见 TOOLS）
#   1 参：string/int/number/bool/array/object/nullable（可空）
#   2 参：echo_mixed（string+integer）
#   3 参：echo_multi（string+integer+array）
#   衍生约束/结构维度：
#   enum 枚举：          echo_enum_string(string enum) / echo_enum_int(integer enum)
#   带元素类型数组：     echo_array_int(array<integer>) / echo_array_str(array<string>) /
#                       echo_array_obj(array<object>)
#   结构化嵌套对象：     echo_obj_struct(object 固定字段 + 类型 + 嵌套对象/数组)
# 声明长度边界：工具描述恰好 2000 / 2001 个字符（含中文），用于核对 FastGPT
# 解析 MCP 清单时是否对 tool.description 做长度截断/拒绝。填充用可读中文，便于人工核对。
def _desc_of_length(length: int) -> str:
    base = "描述长度边界工具：本条工具描述被精确构造为指定字符数，用于核对 FastGPT 解析 MCP 清单时对工具描述长度的处理口径。"
    if len(base) >= length:
        return base[:length]
    fill = "长度填充文本用于对齐字符数。"
    while len(base) < length:
        base += fill
    return base[:length]


MCP_DESC_2000 = _desc_of_length(2000)
MCP_DESC_2001 = _desc_of_length(2001)

MCP_ONLY_TOOLS: list[dict] = [
    {
        "name": "echo_string",
        "description": "入参因子·类型=string / 数量=1：把收到的字符串参数 content 原样回显，并回显 value_types(str)，用于核对字符串参数传递。",
        "params": [
            {"name": "content", "type": "string", "required": True, "description": "任意字符串，用于校验 string 参数传递"},
        ],
    },
    {
        "name": "echo_int",
        "description": "入参因子·类型=integer / 数量=1：把收到的整数参数 n 回显，并回显 value_types(int)，用于核对整数参数传递。",
        "params": [
            {"name": "n", "type": "integer", "required": True, "description": "任意整数，用于校验 integer 参数传递"},
        ],
    },
    {
        "name": "echo_number",
        "description": "入参因子·类型=number(浮点) / 数量=1：把收到的浮点参数 num 回显，并回显 value_types(float)，用于核对 number 参数传递。",
        "params": [
            {"name": "num", "type": "number", "required": True, "description": "任意浮点数，如 3.14，用于校验 number 参数传递"},
        ],
    },
    {
        "name": "echo_bool",
        "description": "入参因子·类型=boolean / 数量=1：把收到的布尔参数 flag 回显，并回显 value_types(bool)，用于核对 boolean 参数传递。",
        "params": [
            {"name": "flag", "type": "boolean", "required": True, "description": "任意布尔值 true/false，用于校验 boolean 参数传递"},
        ],
    },
    {
        "name": "echo_array",
        "description": "入参因子·类型=array / 数量=1：把收到的数组参数 arr 原样回显，给出 array_len 与 value_types(list)，用于核对数组参数传递。",
        "params": [
            {"name": "arr", "type": "array", "required": True,
             "description": "任意 JSON 数组，如 [\"a\", 1, true]，用于校验 array 参数传递"},
        ],
    },
    {
        "name": "echo_object",
        "description": "入参因子·类型=object / 数量=1：把收到的对象参数 obj 原样回显，并回显 value_types(dict)，用于核对 object 参数传递。",
        "params": [
            {"name": "obj", "type": "object", "required": True,
             "description": "任意 JSON 对象，如 {\"a\": 1, \"b\": \"x\"}，用于校验 object 参数传递"},
        ],
    },
    {
        "name": "echo_nullable",
        "description": "入参因子·显式 null / 数量=1：必填但允许为 null 的可空参数 maybe（string 或 null），回显 is_null 与 value_type，用于核对 AI 能否表达 JSON null（传 null → value_type=null）。",
        "params": [
            {"name": "maybe", "type": "string", "required": True, "nullable": True,
             "description": "传字符串或 JSON null（如 null），用于校验可空参数传递"},
        ],
    },
    {
        "name": "echo_mixed",
        "description": "入参因子·混合类型(string+integer) / 数量=2：text 字符串与 count 整数同时回显，用于校验 string+integer 混传场景。",
        "params": [
            {"name": "text", "type": "string", "required": True, "description": "任意字符串"},
            {"name": "count", "type": "integer", "required": True, "description": "任意整数，与 text 混传"},
        ],
    },
    {
        "name": "echo_multi",
        "description": "入参因子·多数量(3)且混合类型(string+integer+array)：user、age、tags 三个不同类型参数同时回显，用于校验多参混传。",
        "params": [
            {"name": "user", "type": "string", "required": True, "description": "用户名"},
            {"name": "age", "type": "integer", "required": True, "description": "年龄"},
            {"name": "tags", "type": "array", "required": True, "description": "标签数组，如 [\"x\", \"y\"]"},
        ],
    },
    {
        "name": "echo_enum_string",
        "description": "入参因子·枚举(enum:string) / 数量=1：color 只能是 red/green/blue 之一（JSON Schema enum 限定）。回显收到值与 value_types(str)，用于核对 AI 是否遵守枚举取值（越界值会被服务端校验拒绝）。",
        "params": [
            {"name": "color", "type": "string", "required": True,
             "enum": ["red", "green", "blue"],
             "description": "枚举取值，仅 red / green / blue 三者之一"},
        ],
    },
    {
        "name": "echo_enum_int",
        "description": "入参因子·枚举(enum:integer) / 数量=1：level 只能是 1/2/3 之一。回显收到值与 value_types(int)，用于核对整数枚举取值传递（越界值会被服务端校验拒绝）。",
        "params": [
            {"name": "level", "type": "integer", "required": True,
             "enum": [1, 2, 3],
             "description": "枚举取值，仅 1 / 2 / 3 三者之一"},
        ],
    },
    {
        "name": "echo_array_int",
        "description": "入参因子·数组带元素类型(array<integer>) / 数量=1：nums 元素须为整数。回显 array_len / element_types，用于核对数组元素类型传递。",
        "params": [
            {"name": "nums", "type": "array", "items": "integer", "required": True,
             "description": "整数数组，如 [1, 2, 3]，元素须为整数"},
        ],
    },
    {
        "name": "echo_array_str",
        "description": "入参因子·数组带元素类型(array<string>) / 数量=1：words 元素须为字符串。回显 array_len / element_types，用于核对字符串数组元素传递。",
        "params": [
            {"name": "words", "type": "array", "items": "string", "required": True,
             "description": "字符串数组，如 [\"a\", \"b\"]，元素须为字符串"},
        ],
    },
    {
        "name": "echo_array_obj",
        "description": "入参因子·数组带元素类型(array<object>) / 数量=1：rows 元素为对象（元素结构不限）。回显 array_len / element_types，用于核对对象数组传递。",
        "params": [
            {"name": "rows", "type": "array", "items": "object", "required": True,
             "description": "对象数组，如 [{\"id\": 1}, {\"id\": 2}]，元素为对象"},
        ],
    },
    {
        "name": "echo_obj_struct",
        "description": "入参因子·结构化对象(object 固定字段+嵌套+数组) / 数量=1：profile 含固定类型字段 user_id(integer)、name(string)、tags(array<string>)、active(boolean) 与嵌套对象 contact{city,zip}。回显收到的完整对象与 value_types，用于核对 AI 按结构填对象字段。",
        "params": [
            {"name": "profile", "type": "object", "required": True,
             "properties": {
                 "user_id": {"type": "integer", "description": "用户 ID(整数)"},
                 "name": {"type": "string", "description": "姓名"},
                 "tags": {"type": "array", "items": {"type": "string"}, "description": "标签(字符串数组)"},
                 "active": {"type": "boolean", "description": "是否启用"},
                 "contact": {"type": "object",
                             "properties": {"city": {"type": "string"}, "zip": {"type": "string"}},
                             "description": "联系信息(嵌套对象)"},
             },
             "required": ["user_id", "name"],
             "description": "结构化对象，如 {\"user_id\": 7, \"name\": \"alice\", \"tags\": [\"a\"], \"active\": true, \"contact\": {\"city\": \"SZ\", \"zip\": \"518000\"}}"},
        ],
    },
    # ── 时长注入：MCP 超时预算（300 秒）边界验证 ──────────────────────────────
    {
        "name": "mock_sleep",
        "description": "时延注入工具：按 seconds 指定的秒数真实等待后再返回，用于验证 FastGPT 调用 MCP 工具的超时预算（如 299/300/301 秒边界）。服务端以异步方式等待，不阻塞其它请求。",
        "params": [
            {"name": "seconds", "type": "number", "required": True,
             "description": "等待秒数，如 299 / 300 / 301；服务端按该值真实等待"},
        ],
    },
    # ── 声明形态注入：oneOf / anyOf / allOf / 默认值与必填 / 描述长度 ──────────
    {
        "name": "echo_oneof",
        "description": "入参因子·JSON Schema oneOf：choice 须匹配 oneOf 两个分支之一（opt-数字 或 alt-小写字母）。回显收到值，用于核对 FastGPT 解析 oneOf 声明后的展示与传参。",
        "params": [
            {"name": "choice", "type": "string", "required": True,
             "oneOf": [
                 {"type": "string", "pattern": "^opt-[0-9]+$", "description": "opt- 前缀 + 数字"},
                 {"type": "string", "pattern": "^alt-[a-z]+$", "description": "alt- 前缀 + 小写字母"},
             ],
             "description": "oneOf 约束取值：opt-<数字> 或 alt-<小写字母>"},
        ],
    },
    {
        "name": "echo_anyof",
        "description": "入参因子·JSON Schema anyOf：value 须至少满足 anyOf 两个分支之一（opt-数字 或 alt-小写字母）。回显收到值，用于核对 FastGPT 解析 anyOf 声明后的展示与传参。",
        "params": [
            {"name": "value", "type": "string", "required": True,
             "anyOf": [
                 {"type": "string", "pattern": "^opt-[0-9]+$", "description": "opt- 前缀 + 数字"},
                 {"type": "string", "pattern": "^alt-[a-z]+$", "description": "alt- 前缀 + 小写字母"},
             ],
             "description": "anyOf 约束取值：opt-<数字> 或 alt-<小写字母>"},
        ],
    },
    {
        "name": "echo_allof",
        "description": "入参因子·JSON Schema allOf：payload 须同时满足两段对象约束（id:integer 必填 且 name:string 必填）。回显收到对象，用于核对 FastGPT 解析 allOf 声明的口径。",
        "params": [
            {"name": "payload", "type": "object", "required": True,
             "allOf": [
                 {"type": "object", "properties": {"id": {"type": "integer"}}, "required": ["id"]},
                 {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]},
             ],
             "description": "同时满足两段约束的对象，如 {\"id\": 1, \"name\": \"alice\"}"},
        ],
    },
    {
        "name": "echo_required_default",
        "description": "入参因子·必填+默认值：must 为必填参数，opt 为可选参数且声明默认值 auto-default。回显实际收到的参数与是否使用默认值，用于核对 FastGPT 对 required/default 的解析与传参。",
        "params": [
            {"name": "must", "type": "string", "required": True,
             "description": "必填参数，任意字符串"},
            {"name": "opt", "type": "string", "required": False, "default": "auto-default",
             "description": "可选参数，未传时按声明的默认值 auto-default 生效"},
        ],
    },
    {
        "name": "echo_desc_2000",
        "description": MCP_DESC_2000,
        "params": [],
    },
    {
        "name": "echo_desc_2001",
        "description": MCP_DESC_2001,
        "params": [],
    },
]

# /mcp 注册使用的 MCP 目录：HTTP/MCP 共有的 0 参 get_server_time + 上述独立因子目录。
MCP_TOOLS: list[dict] = [TOOLS[0], *MCP_ONLY_TOOLS]

# 可执行全量目录（HTTP 标量 + MCP 因子；HTTP 路由/OpenAPI 只遍历 TOOLS / HTTP_ONLY_ENDPOINTS）
EXEC_TOOLS: list[dict] = [*TOOLS, *MCP_ONLY_TOOLS]

_HANDLERS: dict[str, Callable[[dict], dict]] = {
    "get_server_time": _get_server_time,
    "echo": _echo,
    "add": _add,
    # MCP 因子
    "echo_string": _echo_typed,
    "echo_int": _echo_typed,
    "echo_number": _echo_typed,
    "echo_bool": _echo_typed,
    "echo_array": _echo_array,
    "echo_object": _echo_typed,
    "echo_nullable": _echo_nullable,
    "echo_mixed": _echo_typed,
    "echo_multi": _echo_typed,
    # 枚举 / 带类型数组 / 结构化对象
    "echo_enum_string": _echo_typed,
    "echo_enum_int": _echo_typed,
    "echo_array_int": _echo_array,
    "echo_array_str": _echo_array,
    "echo_array_obj": _echo_array,
    "echo_obj_struct": _echo_typed,
    # 时延 / 声明形态
    "mock_sleep": _sleep,
    "echo_oneof": _echo_typed,
    "echo_anyof": _echo_typed,
    "echo_allof": _echo_typed,
    "echo_required_default": _echo_typed,
    "echo_desc_2000": _echo_typed,
    "echo_desc_2001": _echo_typed,
}


# ─── 鉴权校验（配合 FastGPT「鉴权配置」的三种形态：无 / Bearer / Basic）───────
# FastGPT 把鉴权落地成一个 Authorization 请求头：
#   Bearer → 'Authorization: Bearer <token>'；Basic → 'Authorization: Basic <base64(user:pass)>'
#   （Basic 的值是用户预先填好的 base64 串，FastGPT 不自己做编码）。
# 每个回显端点 / MCP 实例声明自己要求的鉴权形态，缺/错一律判定失败（回 401），
# 便于核对 FastGPT 是否真的把配置好的鉴权头发过来了。凭证固定、纯演示用。

HTTP_BEARER_TOKEN = "fastgpt-test-token"
HTTP_BASIC_USER = "mockuser"
HTTP_BASIC_PASS = "mockpass"
HTTP_BASIC_B64 = base64.b64encode(f"{HTTP_BASIC_USER}:{HTTP_BASIC_PASS}".encode()).decode()


def check_auth(required: dict | None, auth_header: str) -> dict:
    """校验某端点/实例的鉴权要求，返回归一判定 dict（无/Bearer/Basic 三态）。

    required 为空 → 无鉴权端点，恒 ok=True。
    required={'type':'bearer','token':...}  → 需 Authorization: Bearer <token>
    required={'type':'basic','username':...,'password':...} → 需 Basic <base64(user:pass)>
    """
    h = (auth_header or "").strip()
    scheme = None
    credential = ""
    if h:
        parts = h.split(None, 1)
        scheme = parts[0] if parts else None
        credential = parts[1].strip() if len(parts) > 1 else ""
    verdict: dict = {
        "required": (required or {}).get("type") or "none",
        "received": None if scheme is None else scheme.lower(),
        "ok": False,
        "reason": "",
    }
    if not required:
        verdict["ok"] = True
        return verdict
    req_type = required["type"]
    if scheme is None:
        verdict["reason"] = f"缺少鉴权：该端点/实例要求 {req_type}"
        return verdict
    if scheme.lower() != req_type:
        verdict["reason"] = f"鉴权方案不符：要求 {req_type}，实际收到 {scheme}"
        return verdict
    if req_type == "bearer":
        good = credential == required["token"]
        verdict["ok"] = good
        verdict["reason"] = "" if good else "Bearer token 不匹配"
    elif req_type == "basic":
        expected = f'{required.get("username", "")}:{required.get("password", "")}'
        try:
            decoded = base64.b64decode(credential).decode("utf-8", "replace")
        except Exception:
            decoded = ""
        good = decoded == expected
        verdict["ok"] = good
        verdict["reason"] = "" if good else f"Basic 凭证不匹配（应解出 {expected!r}）"
    else:
        verdict["ok"] = True  # 未识别的要求按放行兜底
    return verdict


# 鉴权要求快照（给 /config 用，不带凭证明文，只暴露形态）
def auth_kind(e: dict) -> str:
    a = e.get("auth")
    return (a or {}).get("type", "none") if a else "none"


# ─── HTTP 形态「请求回显」测试端点（仅 HTTP 形态，不进 MCP / 标量工具）──────────
# 让 FastGPT 的 HTTP 工具能验证不同 method（POST/PUT/PATCH/DELETE）与请求体形态是否真实送达。
# 每个端点回显：method / path / query / 请求头 / content-type / body_kind(与 FastGPT
# ContentTypes 逐字一致) / 解析后的 json 或 form / 原始 body。只依赖标准库。
# 回显端点对 body 是「通用」的：无论 FastGPT 里把请求体配成 json/xml/raw/form 哪种，
# 都会按真实到达的报文归类回显，因此 body_kind 与期望不一致即可立刻发现配置问题。

def build_reflect_payload(
    *,
    method: str,
    path: str,
    query: dict,
    headers: dict,
    content_type: str,
    raw_text: str,
) -> dict:
    """把一次 HTTP 请求归一为回显对象，供各 method 测试端点复用。

    body_kind 取值对齐 FastGPT ContentTypes：none / json / form-data /
    x-www-form-urlencoded / xml / raw-text。
    """
    raw = (raw_text or "").strip()
    ct = (content_type or "").lower()
    json_val: Any = None
    form_val: Any = None
    kind = "none" if not raw else "raw-text"
    if raw:
        if "application/json" in ct or raw[:1] in "{[":
            try:
                json_val = json.loads(raw)
                kind = "json"
            except Exception:
                kind = "raw-text" if not ct else "raw-text"  # 声明 json 但解析失败 → 原样回显
        elif "x-www-form-urlencoded" in ct:
            parsed = urllib.parse.parse_qs(raw, keep_blank_values=True)
            form_val = {k: v[0] if len(v) == 1 else v for k, v in parsed.items()}
            kind = "x-www-form-urlencoded"
        elif "multipart/form-data" in ct:
            kind = "form-data"  # 不做深度解析，raw_body 原样回显以核对到达
        elif "xml" in ct:
            kind = "xml"
    return {
        "method": method,
        "path": path,
        "query": dict(query),
        "headers": dict(headers),
        "content_type": content_type or "",
        "body_kind": kind,
        "json": json_val,
        "form": form_val,
        "raw_body": raw[:2000],
    }


# 回显端点的「期望 body 形态」演示体（写进 openapi requestBody 与前端 curl 示例）。
# body_ct 为空串表示无请求体（none）。请求体会由端点通用解析并归类回显。
_JSON_CT = "application/json"
_URLENC_CT = "application/x-www-form-urlencoded"
_MULTI_CT = "multipart/form-data"
_XML_CT = "application/xml"
_RAW_CT = "text/plain"


def _req_body_schema(props: dict, required: list) -> dict:
    return {"type": "object", "properties": props, "required": required}


# auth 简写帮助（不可变，避免重复写 demo 凭证）
_AUTH_NONE = None
_AUTH_BEARER = {"type": "bearer", "token": HTTP_BEARER_TOKEN}
_AUTH_BASIC = {"type": "basic", "username": HTTP_BASIC_USER, "password": HTTP_BASIC_PASS}


HTTP_ONLY_ENDPOINTS: list[dict] = [
    {
        "name": "json_echo",
        "http_path": "/http/json_echo",
        "http_method": "POST",
        "auth": _AUTH_NONE,
        "body_ct": _JSON_CT,
        "body_kind": "json",
        "body_example": '{"note":"hello"}',
        "description": "POST + JSON 请求体回显（无鉴权）。验证 FastGPT 是否把 JSON body 真实送达（含 query/请求头）。导入后 body 类型保持 json 即可。",
    },
    {
        "name": "form_echo",
        "http_path": "/http/form_echo",
        "http_method": "POST",
        "auth": _AUTH_BEARER,
        "body_ct": _URLENC_CT,
        "body_kind": "x-www-form-urlencoded",
        "body_example": "a=1&b=hello",
        "description": "POST + x-www-form-urlencoded 表单回显，并要求 Bearer 鉴权"
                       f"（Authorization: Bearer {HTTP_BEARER_TOKEN}）。curl 导入后需把请求体类型改回 x-www-form-urlencoded 再填字段；鉴权缺/错 → 401。",
    },
    {
        "name": "formdata_echo",
        "http_path": "/http/formdata_echo",
        "http_method": "POST",
        "auth": _AUTH_BASIC,
        "body_ct": _MULTI_CT,
        "body_kind": "form-data",
        "body_example": "name=alice&job=dev",
        "description": "POST + form-data(multipart) 回显，并要求 Basic 鉴权"
                       f"（Authorization: Basic {HTTP_BASIC_B64}）。FastGPT 工具 body 选 form-data 并以 key/value 填字段；鉴权缺/错 → 401。",
    },
    {
        "name": "xml_echo",
        "http_path": "/http/xml_echo",
        "http_method": "POST",
        "auth": _AUTH_BEARER,
        "body_ct": _XML_CT,
        "body_kind": "xml",
        "body_example": "<note><to>fastgpt</to><msg>hi</msg></note>",
        "description": "POST + application/xml 回显，并要求 Bearer 鉴权"
                       f"（Authorization: Bearer {HTTP_BEARER_TOKEN}）。FastGPT 工具 body 选 xml 并粘贴模板；鉴权缺/错 → 401。",
    },
    {
        "name": "raw_echo",
        "http_path": "/http/raw_echo",
        "http_method": "POST",
        "auth": _AUTH_NONE,
        "body_ct": _RAW_CT,
        "body_kind": "raw-text",
        "body_example": "plain raw text line",
        "description": "POST + text/plain 原始文本回显（无鉴权）。验证 FastGPT 把 raw-text 类型的请求体（Content-Type: text/plain）真实送达。",
    },
    {
        "name": "put_echo",
        "http_path": "/http/put_echo",
        "http_method": "PUT",
        "auth": _AUTH_BASIC,
        "body_ct": _JSON_CT,
        "body_kind": "json",
        "body_example": '{"id":1,"name":"mock"}',
        "description": "PUT + JSON 请求体回显，并要求 Basic 鉴权"
                       f"（账号 {HTTP_BASIC_USER} / 密码 {HTTP_BASIC_PASS}，即 Authorization: Basic {HTTP_BASIC_B64}）。"
                       "覆盖 PUT + JSON + Basic 组合；鉴权缺/错 → 401。",
    },
    {
        "name": "patch_echo",
        "http_path": "/http/patch_echo",
        "http_method": "PATCH",
        "auth": _AUTH_NONE,
        "body_ct": _JSON_CT,
        "body_kind": "json",
        "body_example": '{"field":"patched"}',
        "description": "PATCH + JSON 请求体回显（无鉴权）。FastGPT 的 HTTP 工具方法支持 PATCH，此端点用于验证 PATCH 方法真实到达。",
    },
    {
        "name": "delete_echo",
        "http_path": "/http/delete_echo",
        "http_method": "DELETE",
        "auth": _AUTH_BEARER,
        "body_ct": "",
        "body_kind": "none",
        "body_example": "",
        "description": "DELETE + 无请求体(none) 回显，并要求 Bearer 鉴权"
                       f"（Authorization: Bearer {HTTP_BEARER_TOKEN}）。验证 DELETE、query 参数与鉴权头；鉴权缺/错 → 401。",
    },
]


# ─── MCP 入参 → 动态函数签名（供 mock_tool_server 的逐参数 codegen 复用）────────
# 基类型保持简单 python 类型标注（str/int/float/bool/list/dict），MCP 2.x 才按
# 「逐参数签名」正常展开（单个 pydantic 模型参数会退化成 string，见 server 说明）。
# enum / typed-array 的 items / object 结构字段 经 pydantic Field(json_schema_extra=...)
# 落入 inputSchema 的属性级 schema，让 FastGPT 侧能看到枚举/元素类型/对象结构。

_PARAM_PY = {
    "string": "str",
    "integer": "int",
    "number": "float",
    "boolean": "bool",
    "array": "list",
    "object": "dict",
}


def mcp_py_annotation(p: dict) -> str:
    """该参数在动态函数签名里的 python 类型标注文本（数组带元素类型时给出 list[<py>]）。"""
    t = p["type"]
    if t == "array":
        inner = p.get("items")
        if inner in _PARAM_PY:
            return f"list[{_PARAM_PY[inner]}]"
        return "list"
    return _PARAM_PY.get(t, "str")


def mcp_field_extra(p: dict) -> dict | None:
    """把声明形态转成 Field(json_schema_extra=...) 内容；无则 None。

    覆盖：enum、对象结构(properties/required)、组合声明(oneOf/allOf/anyOf)、
    以及 format/pattern/minItems/maxItems/minimum/maximum 等直接透传的约束。
    这些键会原样进入 MCP inputSchema 的属性级 schema，供 FastGPT 解析。
    """
    extra: dict = {}
    enum = p.get("enum")
    if enum is not None:
        extra["enum"] = enum
    # 组合声明与常见约束：原样透传（值已是 JSON Schema 片段）
    for key in ("oneOf", "allOf", "anyOf", "format", "pattern",
                "minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength"):
        if p.get(key) is not None:
            extra[key] = p[key]
    props = p.get("properties")
    if props:
        clean: dict = {}
        for fname, fmeta in props.items():
            fd = dict(fmeta)
            if fd.get("items") and not isinstance(fd.get("items"), dict):
                fd["items"] = {"type": fd["items"]}
            clean[fname] = fd
        extra["properties"] = clean
        extra["additionalProperties"] = False
        req = p.get("required")
        if req:
            extra["required"] = req
    return extra if extra else None


# ─── 查询与执行 ──────────────────────────────────────────────────────────────
# run_tool / tool_spec 遍历 EXEC_TOOLS（HTTP 标量 + MCP 因子 的超集），两种形态都能执行；
# HTTP 标量路由与 openapi 仅遍历 TOOLS / HTTP_ONLY_ENDPOINTS，故 MCP 因子不会暴露成 HTTP 端点。

def tool_spec(name: str) -> dict | None:
    return next((t for t in EXEC_TOOLS if t["name"] == name), None)


def tool_names() -> list[str]:
    return [t["name"] for t in EXEC_TOOLS]


def _as_str_dict(params: Any) -> dict:
    """把任意入参归一为 str->value 的 dict（兼容 None / 非 dict 场景）。"""
    if not params:
        return {}
    if hasattr(params, "model_dump"):  # pydantic 模型（MCP 端可能传入）
        return {str(k): v for k, v in params.model_dump().items()}
    if isinstance(params, dict):
        return {str(k): v for k, v in params.items()}
    return {}


def run_tool(name: str, params: Any) -> dict:
    """执行工具：先按元数据校验必填，再交给 handler。缺参/类型错/未知工具抛 ToolInputError。

    nullable=True 的必填参数允许值为 None（显式 null），不算缺参。
    """
    spec = tool_spec(name)
    if spec is None:
        raise ToolInputError(f"未知工具: {name}")
    args = _as_str_dict(params)
    for p in spec["params"]:
        required = p["required"] and not p.get("nullable")
        if required and (p["name"] not in args or args[p["name"]] is None):
            raise ToolInputError(f"缺少必填参数: {p['name']}")
        # enum 限定（inputSchema 由 json_schema_extra 携带；pydantic 注解为基类型不会校验，
        # 这里按元数据强制校验，让越界取值被明确拒绝）
        enum_vals = p.get("enum")
        if enum_vals is not None and p["name"] in args and args[p["name"]] is not None:
            if args[p["name"]] not in enum_vals:
                raise ToolInputError(
                    f"参数 {p['name']} 取值需在枚举 {json.dumps(enum_vals, ensure_ascii=False)} 内，收到: {args[p['name']]!r}")
    handler = _HANDLERS[name]
    return handler(args)


# ─── OpenAPI 3.0 构造（仅描述 HTTP 工具，供 FastGPT「HTTP 工具集」批量导入）──────
# FastGPT 批量导入流程（按源码）：粘贴/openapi.json URL → 解析出 serverPath=servers[0].url
# 作为 HTTP 工具集 baseUrl → 每个 path+method(get/post/put/delete/patch) 生成一个工具，
# 工具名=operationId，query 参数与 application/json 请求体字段并入 inputSchema。
# 因此：servers 由服务端按请求 Host 动态拼出（保证 baseUrl 就是 FastGPT 能访问的地址）；
# 每个回显端点带方法 + 200/401 + requestBody(content-type 与示例体) 便于导入后按需改请求体类型。
# 注意：FastGPT 导入器对 json 之外的 body 只建工具不建 body 配置（导入后需在工具里手动设），
# 所以描述里已写明每种 body 应把「请求体类型」切成哪项。

def build_http_openapi(server_base: str = "") -> dict:
    paths: dict = {}
    # 1) HTTP 标量工具（GET + query 参数）
    for t in TOOLS:
        op: dict = {
            "operationId": t["name"],
            "summary": t["name"],
            "description": t["description"],
            "tags": ["mock_http_tools"],
            "parameters": [],
            "responses": {
                "200": {
                    "description": "成功",
                    "content": {"application/json": {"schema": t["result_schema"]}},
                },
                "422": {
                    "description": "缺少必填参数或参数类型错误",
                    "content": {"application/json": {
                        "schema": {"type": "object", "properties": {"detail": {"type": "string"}}}
                    }},
                },
            },
        }
        for p in t["params"]:
            op["parameters"].append({
                "name": p["name"],
                "in": "query",
                "required": bool(p.get("required", False)),
                "description": p.get("description", ""),
                "schema": {"type": p["type"]},
            })
        paths.setdefault(t["http_path"], {})[t["http_method"].lower()] = op

    # 2) HTTP 形态请求回显测试端点（含 PATCH；可带各种 body；声明鉴权要求的含 401）
    for e in HTTP_ONLY_ENDPOINTS:
        responses: dict = {
            "200": {
                "description": "回显收到的 method/query/headers/content-type/body_kind/body（含 auth 判定）",
                "content": {"application/json": {"schema": {"type": "object"}}},
            },
        }
        if e.get("auth"):
            responses["401"] = {
                "description": "鉴权缺失或凭证不符（按端点声明的 Bearer/Basic 校验）",
                "content": {"application/json": {"schema": {"type": "object"}}},
            }
        op: dict = {
            "operationId": e["name"],
            "summary": e["name"],
            "description": e["description"],
            "tags": ["mock_http_tools"],
            "responses": responses,
        }
        body_ct = e.get("body_ct") or ""
        body_kind = e.get("body_kind") or "none"
        if body_ct:
            props: dict = {}
            if body_kind == "json":
                props = {"note": {"type": "string", "description": "回显体示例字段（导入后作为工具入参）"}}
            elif body_kind in ("form-data", "x-www-form-urlencoded"):
                props = {"name": {"type": "string", "description": "表单字段示例（导入后请把请求体类型设为对应项并按 key/value 填）"}}
            op["requestBody"] = {
                "required": False,
                "description": f"body_kind={body_kind}（FastGPT ContentTypes）。导入后请在 FastGPT 工具里把「请求体类型」设为 {body_kind} 并粘贴/填写与示例一致的请求体。",
                "content": {
                    body_ct: {
                        "schema": _req_body_schema(props, list(props.keys()) if body_kind == "json" else [])
                    }
                },
            }
        paths.setdefault(e["http_path"], {})[e["http_method"].lower()] = op

    doc = {
        "openapi": "3.0.3",
        "info": {
            "title": "FastGPT Mock HTTP Tools",
            "version": "1.1.0",
            "description": "AI Builder ENV Mock 工具 Server 的 HTTP 工具描述（含 PATCH 与 json/form-data/"
                           "x-www-form-urlencoded/xml/raw-text 多 body 形态）。FastGPT「HTTP 工具集」→ 打开 "
                           "「OpenAPI Schema」标签，粘贴本 URL 即可批量创建全部工具。",
        },
        "paths": paths,
    }
    if server_base:
        doc["servers"] = [{"url": server_base, "description": "Mock 工具 Server 根地址"}]
    return doc
