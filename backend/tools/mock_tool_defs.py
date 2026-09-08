"""Mock 工具集 —— 单一事实源（HTTP 工具形态 / MCP 工具形态 / OpenAPI 共用）。

一份工具元数据 + 纯 handler，供 mock_tool_server.py 据此循环注册：
  - HTTP 形态路由（GET /http/...，参数走 query string，规避 FastGPT POST staticBody 模板约定）；
  - MCP 形态工具列表（tools/list 由官方 mcp SDK 据此展开）；
  - 手工构造的 OpenAPI 3.0 /openapi.json（仅描述 HTTP 工具）。

只依赖 Python 标准库，不 import fastapi/mcp，便于本地独立单测与复用。
"""

from __future__ import annotations

import time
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


# ─── 工具元数据 ──────────────────────────────────────────────────────────────
# param.type 取值: "string" | "integer"（本期 HTTP/MCP 均按 query/arguments 简单标量传参）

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
}


# ─── 查询与执行 ──────────────────────────────────────────────────────────────

def tool_spec(name: str) -> dict | None:
    return next((t for t in TOOLS if t["name"] == name), None)


def tool_names() -> list[str]:
    return [t["name"] for t in TOOLS]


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
        paths[t["http_path"]] = {t["http_method"].lower(): op}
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
