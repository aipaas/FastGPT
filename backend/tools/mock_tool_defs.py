"""Mock 工具集 —— 单一事实源（HTTP 工具形态 / MCP 工具形态 / OpenAPI 共用）。

一份工具元数据 + 纯 handler，供 mock_tool_server.py 据此循环注册：
  - HTTP 形态路由（GET /http/...，参数走 query string，规避 FastGPT POST staticBody 模板约定）；
  - MCP 形态工具列表（tools/list 由官方 mcp SDK 据此展开）；
  - 手工构造的 OpenAPI 3.0 /openapi.json（仅描述 HTTP 工具）。

只依赖 Python 标准库，不 import fastapi/mcp，便于本地独立单测与复用。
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


# ─── MCP 形态「入参回显」演示工具（仅 MCP，不进 HTTP 标量/curl 列表）──────────
# 目的：覆盖 FastGPT MCP 工具调用的「入参因子」——数据类型(int/string/number/
# boolean/array)、参数数量(0/1/2/3)、以及不同数据混杂(string+int、string+int+array)。
# 每个工具把收到的参数与「服务端解码出的 Python 类型」一起回显(value_types)，
# 便于核对 FastGPT/AI 是否把正确类型、正确数量、按正确结构传给了工具。

def _echo_typed(params: dict) -> dict:
    """统一回显收到的参数 + 各自解码类型（MCP 演示工具通用）。"""
    p = {k: v for k, v in params.items()}
    return {
        "received_params": p,
        "value_types": {k: type(v).__name__ for k, v in p.items() if v is not None},
    }


def _echo_int(params: dict) -> dict:
    return _echo_typed(params)


def _echo_number(params: dict) -> dict:
    return _echo_typed(params)


def _echo_bool(params: dict) -> dict:
    return _echo_typed(params)


def _echo_mixed(params: dict) -> dict:
    return _echo_typed(params)


def _echo_multi(params: dict) -> dict:
    return _echo_typed(params)


def _echo_array(params: dict) -> dict:
    r = _echo_typed(params)
    arr = params.get("arr")
    if isinstance(arr, (list, tuple)):
        r["array_len"] = len(arr)
    return r


# ─── 工具元数据 ──────────────────────────────────────────────────────────────
# param.type 取值: "string" | "integer" | "number"(浮点) | "boolean" | "array" | "object"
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

_HANDLERS: dict[str, Callable[[dict], dict]] = {
    "get_server_time": _get_server_time,
    "echo": _echo,
    "add": _add,
    "echo_int": _echo_int,
    "echo_number": _echo_number,
    "echo_bool": _echo_bool,
    "echo_array": _echo_array,
    "echo_mixed": _echo_mixed,
    "echo_multi": _echo_multi,
}


# MCP 形态入参演示工具（不进 HTTP 标量路由 / openapi / curl 卡片，仅由 /mcp 注册）
MCP_ONLY_TOOLS: list[dict] = [
    {
        "name": "echo_int",
        "description": "入参因子·类型=integer / 数量=1：把收到的整数参数 n 回显，并回显 value_types(服务端解出 int)，用于核对 FastGPT/AI 是否把整数正确传给 MCP 工具。",
        "params": [
            {"name": "n", "type": "integer", "required": True, "description": "任意整数，用于校验整数参数传递"},
        ],
    },
    {
        "name": "echo_number",
        "description": "入参因子·类型=number(浮点) / 数量=1：把收到的浮点参数 num 回显，并回显 value_types(float)，用于核对浮点数参数传递。",
        "params": [
            {"name": "num", "type": "number", "required": True, "description": "任意浮点数，如 3.14，用于校验 number 参数传递"},
        ],
    },
    {
        "name": "echo_bool",
        "description": "入参因子·类型=boolean / 数量=1：把收到的布尔参数 flag 回显，并回显 value_types(bool)，用于核对布尔参数传递。",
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
        "name": "echo_mixed",
        "description": "入参因子·混合类型(integer+string) / 数量=2：text 字符串与 count 整数同时回显，用于校验 string+integer 混传场景。",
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
]

# /mcp 注册使用的全量工具目录（HTTP 标量 + MCP 演示，顺序即 FastGPT 工具列表顺序）
MCP_TOOLS: list[dict] = [*TOOLS, *MCP_ONLY_TOOLS]


# ─── HTTP 形态「请求回显」测试端点（仅 HTTP 形态，不进 MCP / 标量工具）──────────
# 目的：让 FastGPT 的 HTTP 工具能验证不同 method（GET/POST/PUT/DELETE）与请求体
# 形态（JSON / x-www-form-urlencoded / raw / multipart）是否真实送达。
# 每个端点回显：method / path / query / 请求头 / content-type / 原始 body，
# 并按 content-type 尝试解析 JSON 或 urlencoded 表单。只依赖标准库。

def build_reflect_payload(
    *,
    method: str,
    path: str,
    query: dict,
    headers: dict,
    content_type: str,
    raw_text: str,
) -> dict:
    """把一次 HTTP 请求归一为回显对象，供各 method 测试端点复用。"""
    raw = (raw_text or "").strip()
    ct = (content_type or "").lower()
    json_val: Any = None
    form_val: Any = None
    kind = "empty" if not raw else "raw"
    if raw:
        if "application/json" in ct or raw[:1] in "{[":
            try:
                json_val = json.loads(raw)
                kind = "json"
            except Exception:
                kind = "raw"  # 声明 json 但解析失败 → 仍原样回显
        elif "x-www-form-urlencoded" in ct:
            parsed = urllib.parse.parse_qs(raw, keep_blank_values=True)
            form_val = {k: v[0] if len(v) == 1 else v for k, v in parsed.items()}
            kind = "urlencoded"
        elif "multipart/form-data" in ct:
            kind = "multipart"  # 不做深度解析，raw_body 原样回显以核对到达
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


# ─── 鉴权校验（配合 FastGPT「鉴权配置」的三种形态：无 / Bearer / Basic）───────
# FastGPT HTTP 工具把鉴权落地成一个 Authorization 请求头：
#   Bearer → 'Authorization: Bearer <token>'；Basic → 'Authorization: Basic <base64(user:pass)>'。
# 这里让各回显端点声明自己要求的鉴权形态，缺/错一律判定失败（由服务端回 401），
# 便于核对 FastGPT 是否真的把配置好的鉴权头发过来了。凭证固定、纯演示用。

# FastGPT「鉴权配置」里填的固定凭证（前端 curl 示例/页面说明需与本处一致）
HTTP_BEARER_TOKEN = "fastgpt-test-token"
HTTP_BASIC_USER = "mockuser"
HTTP_BASIC_PASS = "mockpass"
HTTP_BASIC_B64 = base64.b64encode(f"{HTTP_BASIC_USER}:{HTTP_BASIC_PASS}".encode()).decode()


def check_auth(required: dict | None, auth_header: str) -> dict:
    """校验某端点的鉴权要求，返回归一判定 dict（无/Bearer/Basic 三态）。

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
        verdict["reason"] = f"缺少鉴权：该端点要求 {req_type}"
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

HTTP_ONLY_ENDPOINTS: list[dict] = [
    {
        "name": "json_echo",
        "http_path": "/http/json_echo",
        "http_method": "POST",
        "auth": None,  # 无鉴权
        "description": "POST + JSON 请求体回显（无鉴权）。验证 FastGPT 是否把 JSON body 真实送达（含 query/请求头）。",
    },
    {
        "name": "form_echo",
        "http_path": "/http/form_echo",
        "http_method": "POST",
        "auth": {"type": "bearer", "token": HTTP_BEARER_TOKEN},
        "description": "POST + x-www-form-urlencoded 表单回显，并要求 Bearer 鉴权"
                       f"（Authorization: Bearer {HTTP_BEARER_TOKEN}）。同时验证表单字段与鉴权头；鉴权缺/错 → 401。",
    },
    {
        "name": "put_echo",
        "http_path": "/http/put_echo",
        "http_method": "PUT",
        "auth": {"type": "basic", "username": HTTP_BASIC_USER, "password": HTTP_BASIC_PASS},
        "description": "PUT + JSON 请求体回显，并要求 Basic 鉴权"
                       f"（账号 {HTTP_BASIC_USER} / 密码 {HTTP_BASIC_PASS}，即 Authorization: Basic {HTTP_BASIC_B64}）。"
                       "覆盖 PUT + JSON + Basic 组合；鉴权缺/错 → 401。",
    },
    {
        "name": "delete_echo",
        "http_path": "/http/delete_echo",
        "http_method": "DELETE",
        "auth": {"type": "bearer", "token": HTTP_BEARER_TOKEN},
        "description": "DELETE + query 回显，并要求 Bearer 鉴权"
                       f"（Authorization: Bearer {HTTP_BEARER_TOKEN}）。验证 DELETE、query 参数与鉴权头；鉴权缺/错 → 401。",
    },
]


# ─── 查询与执行 ──────────────────────────────────────────────────────────────
# 注意：run_tool 按 MCP_TOOLS（HTTP 标量 + MCP 演示 的超集）查找，保证两种形态都能执行；
# HTTP 标量路由与 openapi 仅遍历 TOOLS，故 MCP 演示工具不会暴露成 HTTP 端点。

def tool_spec(name: str) -> dict | None:
    return next((t for t in MCP_TOOLS if t["name"] == name), None)


def tool_names() -> list[str]:
    return [t["name"] for t in MCP_TOOLS]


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
    """执行工具：先按元数据校验必填，再交给 handler。缺参/类型错/未知工具抛 ToolInputError。"""
    spec = tool_spec(name)
    if spec is None:
        raise ToolInputError(f"未知工具: {name}")
    args = _as_str_dict(params)
    for p in spec["params"]:
        if p["required"] and (p["name"] not in args or args[p["name"]] is None):
            raise ToolInputError(f"缺少必填参数: {p['name']}")
    handler = _HANDLERS[name]
    return handler(args)


# ─── OpenAPI 3.0 构造（仅描述 HTTP 工具，供 FastGPT「HTTP 工具集」导入）──────
# 本期工具统一 GET + query：FastGPT runHTTPTool 会把 AI 参数并入 query string，
# 无需 POST staticBody 模板约定。路径保留原始 path（含 /http 前缀），FastGPT 用
# baseUrl 拼接；operationId = 工具名，便于工具命名与 /mcp 工具列表对齐。

def build_http_openapi() -> dict:
    paths: dict = {}
    # 标量工具（GET + query 参数）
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
    # HTTP 形态回显测试端点（可带请求体，统一回显对象；声明鉴权要求的含 401）
    for e in HTTP_ONLY_ENDPOINTS:
        responses: dict = {
            "200": {
                "description": "回显收到的 method/query/headers/content-type/body（含 auth 判定）",
                "content": {"application/json": {"schema": {"type": "object"}}},
            },
        }
        if e.get("auth"):
            responses["401"] = {
                "description": "鉴权缺失或凭证不符（按端点声明的 Bearer/Basic 校验）",
                "content": {"application/json": {"schema": {"type": "object"}}},
            }
        paths.setdefault(e["http_path"], {})[e["http_method"].lower()] = {
            "operationId": e["name"],
            "summary": e["name"],
            "description": e.get("description", ""),
            "tags": ["mock_http_tools"],
            "responses": responses,
        }
    return {
        "openapi": "3.0.3",
        "info": {
            "title": "FastGPT Mock HTTP Tools",
            "version": "1.0.0",
            "description": "AI Builder ENV Mock 工具 Server 的 HTTP 工具描述。"
                           "FastGPT「HTTP 工具集」：baseUrl 填本服务根地址，再导入本文件生成工具。",
        },
        "paths": paths,
    }
