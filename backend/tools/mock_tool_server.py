#!/usr/bin/env python3
"""
FastGPT Mock 工具 Server —— HTTP 工具 / MCP 工具 调用验证服务（Mock LLM 的孪生兄弟）

单进程、独立 uvicorn，按启动开关选择性挂载两种形态（默认都开）：
  --enable-mcp   挂载 MCP 端点 /mcp  （官方 python mcp SDK，Streamable HTTP）
  --enable-http  挂载 HTTP 工具路由 /http/... 与 OpenAPI 物料 /openapi.json
  --host/--port  绑定地址与端口（默认 0.0.0.0:19001）

恒有端点（托管与观测，不随开关消失）：
  GET /health       就绪探测（mock_manager 据此判定启动成功）
  GET /log          最近调用留痕（仅平台后端回环读取，经 /api/mock-tools/{id}/log 代理）
  GET /config       当前工具清单 / 运行配置 / 形态开关

调用方式（人工填给 FastGPT，地址用平台探测出的内网 IP）：
  MCP 服务器 URL = http://<IP>:<port>/mcp
  HTTP 工具集     baseUrl = http://<IP>:<port>，再导入 /openapi.json

依赖说明：mcp SDK 仅在 --enable-mcp 时 import；未安装会在此处报出明确错误，
不会影响 HTTP-only 形态。HTTP 形态不依赖任何第三方。
"""

from __future__ import annotations

import argparse
import json
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse

from mock_tool_defs import TOOLS, run_tool, ToolInputError, tool_spec, build_http_openapi

_SERVICE = "FastGPT Mock 工具 Server"
_VERSION = "1.0.0"

# ─── 留痕：进程内环形缓冲（最近 N 条）+ 路径计数 ─────────────────────────────
_RING_MAX = 200
_ring: deque[dict] = deque(maxlen=_RING_MAX)
_ring_lock = threading.Lock()
_req_counter: dict[str, int] = defaultdict(int)


def _log_call(src: str, tool: str, params: dict, status: Any, resp_preview: str) -> None:
    try:
        p = json.dumps(params, ensure_ascii=False)[:500]
    except Exception:
        p = str(params)[:500]
    with _ring_lock:
        _ring.append({
            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            "src": src,                      # 'http' | 'mcp'
            "tool": tool,
            "params": p,
            "status": status,
            "resp_preview": str(resp_preview)[:300],
        })


def _log_snapshot() -> dict:
    with _ring_lock:
        entries = list(_ring)
    return {"entries": entries, "counts": dict(_req_counter)}


# ─── HTTP 形态：按工具元数据循环挂 GET 路由 ──────────────────────────────────

def _register_http_routes(app: FastAPI) -> None:
    for t in TOOLS:
        name = t["name"]
        path = t["http_path"]

        async def endpoint(request: Request, _name: str = name, _path: str = path):
            params = dict(request.query_params)
            try:
                result = run_tool(_name, params)
            except ToolInputError as e:
                _log_call("http", _name, params, 422, e)
                raise HTTPException(status_code=422, detail=str(e))
            preview = json.dumps(result, ensure_ascii=False)
            _log_call("http", _name, params, 200, preview)
            return JSONResponse(result)

        app.add_api_route(path, endpoint, methods=["GET"], include_in_schema=False)
        _req_counter[path] = _req_counter.get(path, 0)  # 预置路径便于观测 0 访问


# ─── MCP 形态：官方 mcp SDK（仅在 --enable-mcp 时 import）───────────────────
# 作者口径：python SDK 版本有演进，这里把「取 ASGI 子应用 / 挂载 / 注册工具」三处
# 都做了多版本兼容试探，均不中时抛出带原因的 RuntimeError，避免静默降级。
# 远端环境（已按 requirements 安装 mcp）跑通真实 FastGPT 拉取/调用即为通过标准。

def _make_mcp_handler(name: str):
    """返回 async fn(args: <动态 pydantic 模型>|None) -> JSON 文本，供 FastMCP 注册。

    返回 JSON 字符串而非 dict：保证跨版本 FastMCP 都产出 text content，
    避免 dict 在新旧版本中序列化形态不一；FastGPT 把 CallToolResult 原样回给 LLM。
    """
    async def handler(args=None):
        args_map = {}
        if args is not None and hasattr(args, "model_dump"):
            args_map = args.model_dump()
        try:
            result = run_tool(name, args_map)
        except ToolInputError as e:
            _log_call("mcp", name, args_map, "error", e)
            return json.dumps({"error": str(e)}, ensure_ascii=False)
        preview = json.dumps(result, ensure_ascii=False)
        _log_call("mcp", name, args_map, "ok", preview)
        return preview
    handler.__name__ = name
    return handler


def _build_fastmcp_sub() -> Any:
    """构建 FastMCP 服务并返回其可挂载的 ASGI 子应用（streamable HTTP）。

    mcp 未安装时抛出带安装指引的 RuntimeError。
    """
    try:
        from mcp.server.fastmcp import FastMCP
    except ModuleNotFoundError as e:
        raise RuntimeError(
            "MCP 形态需要 mcp SDK，但当前环境未安装（" + str(e) + "）。"
            "请在部署环境执行：pip install -r requirements.txt（含 mcp>=1.2.0），"
            "或先关闭该实例的 enable_mcp、仅用 HTTP 形态。"
        )
    try:
        from pydantic import BaseModel, Field, create_model
    except ImportError:  # pragma: no cover
        raise RuntimeError("MCP 形态需要 pydantic v2（当前项目已依赖），请核对环境。")

    server = FastMCP(
        "fastgpt-mock-tools",
        instructions="AI Builder ENV 的 Mock 工具 Server：用于 FastGPT MCP 工具调用验证。"
                     "内置工具：get_server_time / echo / add。",
    )

    # 按元数据为每个工具动态构造「单个 pydantic 模型参数」的函数（FastMCP 支持
    # pydantic 模型参数并将其展开为 inputSchema 的 object properties）。
    for t in TOOLS:
        name = t["name"]
        fields: dict[str, Any] = {}
        for p in t["params"]:
            py_type = int if p["type"] == "integer" else str
            desc = p.get("description", "")
            if p.get("required", False):
                fields[p["name"]] = (py_type, Field(description=desc))
            else:
                fields[p["name"]] = (py_type, Field(default=None, description=desc))
        if fields:
            args_model = create_model(f"Args_{name}", **fields)
        else:
            args_model = None  # 无参工具：handler 的 args 保持 None

        def _make_fn(name=name, args_model=args_model):
            async def fn(args=args_model):
                return await _make_mcp_handler(name)(args)
            fn.__name__ = name
            return fn

        fn = _make_fn()
        _register_mcp_tool(server, fn, name, t["description"])

    # 取可挂载的 ASGI 子应用（streamable HTTP）。不同版本 API 名称/参数有差异：
    #   FastMCP.streamable_http_app()                （较新，推荐）
    #   FastMCP.http_app(transport="streamable-http")（旧/替代名）
    sub = None
    for getter_name in ("streamable_http_app", "http_app"):
        getter = getattr(server, getter_name, None)
        if getter is None:
            continue
        try:
            sub = getter()
            break
        except TypeError:
            try:
                sub = getter(transport="streamable-http")
                break
            except Exception:
                continue
        except Exception:
            continue
    if sub is None:
        raise RuntimeError(
            "无法从当前 mcp SDK 生成 Streamable HTTP ASGI 应用：未找到可用 API "
            "(streamable_http_app/http_app)。请核对已安装的 mcp 版本并据此调整本处。"
        )
    return sub


def _register_mcp_tool(server, fn, name: str, description: str) -> None:
    """注册工具：优先 add_tool(fn, name, description)，否则退化到 tool() 装饰器。"""
    add_tool = getattr(server, "add_tool", None)
    if add_tool is not None:
        try:
            add_tool(fn, name=name, description=description)
            return
        except TypeError:
            pass
    deco = getattr(server, "tool", None)
    if deco is None:
        raise RuntimeError(f"FastMCP 实例缺少 add_tool/tool 注册 API，无法注册工具 {name}")
    try:
        deco(name=name, description=description)(fn)
    except TypeError:
        deco()(fn)


def _extract_lifespan(sub: Any):
    """取子应用 lifespan 上下文（router.lifespan_context 最常见）；取不到则 None。"""
    router = getattr(sub, "router", None)
    if router is not None:
        lif = getattr(router, "lifespan_context", None)
        if lif is not None:
            return lif
    lif = getattr(sub, "lifespan_context", None)
    if lif is not None:
        return lif
    return getattr(sub, "lifespan", None)


# ─── App 构造 ────────────────────────────────────────────────────────────────

def create_app(host: str, port: int, enable_mcp: bool, enable_http: bool) -> FastAPI:
    # 先构建 mcp 子应用（可能在未装 SDK 时抛错 → 启动即失败，日志可见）
    mcp_sub = None
    mcp_lifespan = None
    if enable_mcp:
        mcp_sub = _build_fastmcp_sub()
        mcp_lifespan = _extract_lifespan(mcp_sub)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if mcp_lifespan is not None:
            async with mcp_lifespan(app):
                yield
        else:
            yield

    app = FastAPI(
        title="FastGPT Mock 工具 Server",
        version=_VERSION,
        # 关闭 FastAPI 自带 schema/docs：/openapi.json 是我们手工构造的（仅 HTTP 工具）
        openapi_url=None,
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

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
        print(f"{request.method} {path} {response.status_code} {elapsed}ms", flush=True)
        return response

    @app.get("/health")
    async def health():
        return {"status": "ok", "service": _SERVICE, "mcp": enable_mcp, "http": enable_http}

    @app.get("/config")
    async def config():
        return {
            "service": _SERVICE,
            "host": host,
            "port": port,
            "enable_mcp": enable_mcp,
            "enable_http": enable_http,
            "tools": [{k: t[k] for k in ("name", "description", "http_path", "http_method", "params")} for t in TOOLS],
        }

    @app.get("/log")
    async def log():
        return _log_snapshot()

    if enable_http:
        _register_http_routes(app)

        @app.get("/openapi.json")
        async def openapi_spec():
            return JSONResponse(build_http_openapi())

    if mcp_sub is not None:
        app.mount("/mcp", mcp_sub)

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=19001)
    parser.add_argument("--enable-mcp", type=int, default=1, help="0/1 是否挂载 MCP 形态")
    parser.add_argument("--enable-http", type=int, default=1, help="0/1 是否挂载 HTTP 工具形态")
    args = parser.parse_args()

    enable_mcp = bool(args.enable_mcp)
    enable_http = bool(args.enable_http)
    if not enable_mcp and not enable_http:
        print("启动失败：enable_mcp 与 enable_http 至少开启一个。", flush=True)
        raise SystemExit(1)

    print(f"正在构建 {_SERVICE} v{_VERSION} @ {args.host}:{args.port} "
          f"(mcp={enable_mcp}, http={enable_http})", flush=True)
    try:
        app = create_app(args.host, args.port, enable_mcp, enable_http)
    except RuntimeError as e:
        print(f"\n启动失败：{e}\n", flush=True)
        raise SystemExit(1)

    import uvicorn
    # 直接传 app 对象（不用字符串引用）：形态开关已在 create_app 时确定，
    # 规避「__main__ 与模块名两份全局态」问题。
    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        workers=1,
        log_level="warning",     # uvicorn 自身日志降噪，访问日志由 middleware 输出
        timeout_keep_alive=30,
        backlog=256,
    )


if __name__ == "__main__":
    main()
