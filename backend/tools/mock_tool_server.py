#!/usr/bin/env python3
"""
FastGPT Mock 工具 Server —— HTTP 工具 / MCP 工具 调用验证服务（Mock LLM 的孪生兄弟）

单进程、独立 uvicorn，按启动开关选择性挂载两种形态（默认都开）：
  --enable-mcp       挂载 MCP 端点 /mcp  （官方 python mcp SDK，Streamable HTTP）
  --enable-http      挂载 HTTP 工具路由 /http/... 与 OpenAPI 物料 /openapi.json
  --mcp-auth         本实例 MCP 端点的鉴权形态：none / bearer / basic（默认 none）。
                     bearer/basic 时，/mcp 下所有请求（initialize/SSE/message 全路径）都要求
                     Authorization 头正确，否则 401 —— 用于核对 FastGPT MCP 工具里配置的鉴权头是否真实送达。
                     demo 凭证固定见 mock_tool_defs（HTTP_BEARER_TOKEN / HTTP_BASIC_B64）。
  --enable-https     0/1 是否用 HTTPS 服务（默认 0）。自签 TLS，证书/私钥从本文件同目录 certs/
                     读取（backend/tools/certs/{cert.pem,key.pem}），缺失则启动即报明确错误。
                     FastGPT 侧连接自签 https 需 NODE_TLS_REJECT_UNAUTHORIZED=0，或先信任该 CA；
                     本地可用 curl -k 验证。
  --host/--port      绑定地址与端口（默认 0.0.0.0:19001）

恒有端点（托管与观测，不随开关消失）：
  GET /health       就绪探测（mock_manager 据此判定启动成功）
  GET /log          最近调用留痕（仅平台后端回环读取，经 /api/mock-tools/{id}/log 代理）
  GET /config       当前工具清单 / 运行配置 / 形态与鉴权开关

调用方式（人工填给 FastGPT，地址用平台探测出的内网 IP；scheme 随 enable_https 为 http/https）：
  MCP 服务器 URL = <scheme>://<IP>:<port>/mcp
                  MCP 工具覆盖「入参因子」独立目录：0/1/2/3 参 × string/int/number/bool/array/object/可空null
                  × 混合类型，清单见 /config。mcp_auth 非 none 时在此配 FastGPT 侧 Bearer/Basic 鉴权。
  HTTP 工具集     新建 HTTP 工具集，baseUrl = <scheme>://<IP>:<port>，可「OpenAPI Schema 批量导入」
                  /openapi.json（FastGPT 自动以 servers[0].url 作 baseUrl，逐端点建工具），
                  也可逐条「curl 导入」。HTTP 回显端点覆盖 GET/POST/PUT/PATCH/DELETE ×
                  json/form-data/x-www-form-urlencoded/xml/raw-text/none body × 无/Bearer/Basic 鉴权，
                  鉴权缺/错返回 401。端点、凭证与各端点应配的 body 类型见 /config、/openapi.json。

依赖说明：mcp SDK 仅在 --enable-mcp 时 import；未安装会在此处报出明确错误，
不会影响 HTTP-only 形态。HTTP 形态不依赖任何第三方。HTTPS 证书为自签（本仓库自带生成脚本/产物），
不新增 pip 依赖。
"""

from __future__ import annotations

import argparse
import json
import os
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse

from mock_tool_defs import (
    TOOLS, MCP_TOOLS, run_tool, ToolInputError, tool_spec, build_http_openapi,
    HTTP_ONLY_ENDPOINTS, build_reflect_payload, check_auth, auth_kind,
    HTTP_BEARER_TOKEN, HTTP_BASIC_USER, HTTP_BASIC_PASS,
    mcp_py_annotation, mcp_field_extra,
)

_SERVICE = "FastGPT Mock 工具 Server"
_VERSION = "1.1.0"

# MCP 鉴权要求快照：按实例 --mcp-auth 形态展开为 check_auth 需要的 required dict
_MCP_AUTH_KINDS = {"none", "bearer", "basic"}


def _mcp_auth_required(kind: str) -> dict | None:
    if kind == "bearer":
        return {"type": "bearer", "token": HTTP_BEARER_TOKEN}
    if kind == "basic":
        return {"type": "basic", "username": HTTP_BASIC_USER, "password": HTTP_BASIC_PASS}
    return None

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
    # 1) 标量工具：GET + query（工具元数据的 http_method）
    for t in TOOLS:
        name = t["name"]
        path = t["http_path"]
        method = t.get("http_method", "GET")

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

        app.add_api_route(path, endpoint, methods=[method], include_in_schema=False)
        _req_counter[path] = _req_counter.get(path, 0)  # 预置路径便于观测 0 访问

    # 2) HTTP 形态请求回显端点：覆盖 POST/PUT/DELETE + JSON/form/urlencoded/raw 等形态，
    #    并按端点声明的鉴权形态（无/Bearer/Basic）做校验，统一回显 method/query/headers/content-type/body。
    #    鉴权缺/错 → 401（仍带回显体，方便直接看出漏了哪个头）；对了 → 200。
    for spec in HTTP_ONLY_ENDPOINTS:
        rp = spec["http_path"]
        rm = spec["http_method"]

        async def ref_endpoint(request: Request, _spec=spec):
            query = dict(request.query_params)
            raw = (await request.body()).decode("utf-8", "replace")
            payload = build_reflect_payload(
                method=_spec["http_method"],
                path=request.url.path,
                query=query,
                headers={k: v for k, v in request.headers.items()},
                content_type=request.headers.get("content-type", ""),
                raw_text=raw,
            )
            verdict = check_auth(_spec.get("auth"), request.headers.get("authorization", ""))
            payload["auth"] = verdict
            if not verdict["ok"]:
                _log_call(
                    "http", _spec["name"],
                    {"auth_failed": verdict["reason"],
                     "body_kind": payload["body_kind"],
                     "body_preview": payload["raw_body"][:300]},
                    401, json.dumps(payload, ensure_ascii=False)[:500],
                )
                return JSONResponse(payload, status_code=401)
            _log_call(
                "http", _spec["name"],
                {"query": query, "auth": verdict.get("required"),
                 "body_kind": payload["body_kind"],
                 "body_preview": payload["raw_body"][:300]},
                200, json.dumps(payload, ensure_ascii=False)[:500],
            )
            return JSONResponse(payload)

        app.add_api_route(rp, ref_endpoint, methods=[rm], include_in_schema=False)
        _req_counter[rp] = _req_counter.get(rp, 0)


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
        import os as _os
        if _os.environ.get("MKT_DEBUG"):
            print(f"[MCP-DEBUG] tool={name} delivered={args!r}", flush=True)
        args_map = {}
        if args is not None and hasattr(args, "model_dump"):
            args_map = args.model_dump()
        elif isinstance(args, dict):
            args_map = args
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


def _build_mcp_tool_fn(tool: dict, handler) -> Any:
    """用 exec 为单个工具生成「逐参数签名」的 async 函数，供 FastMCP/MCPServer 注册。

    为何逐参数而非单个 pydantic 模型参数：mcp 1.x / 2.x 都按函数签名把每个参数
    展开成 inputSchema 的独立 object 属性；但 2.x（2.2.0 实测）不会展开「单个
    pydantic 模型参数」，会退化成单个 string 参数导致带参工具无法调用。故改为生成：
      async def echo(content: str = Field(description=...)):
          return await _h({'content': content})
    无参工具生成 async def xxx(): return await _h({})。
    可选参数声明为 <type> | None = None：FastGPT 不传时 dict 值为 None。
    """
    name = tool["name"]
    params = tool["params"]
    ns: dict = {"_h": handler}
    if params:
        sig_parts: list[str] = []
        dict_parts: list[str] = []
        for idx, p in enumerate(params):
            pname = p["name"]
            # 标注文本由 defs 统一给出（数组带 items 时 list[int] 等；基类型保持简单标注）
            py_type = mcp_py_annotation(p)
            desc = json.dumps(p.get("description", ""), ensure_ascii=False)
            # enum / object 结构经 Field(json_schema_extra=...) 落入 inputSchema。
            # extra 对象先放进 exec 命名空间再按名引用，避免把 JSON 文本(true/false/null)
            # 直接嵌进 Python 源码导致 NameError。
            extra = mcp_field_extra(p)
            ex_ref = ""
            if extra:
                key = f"_ex_{idx}"
                ns[key] = extra
                ex_ref = f", json_schema_extra={key}"
            required = bool(p.get("required", False))
            nullable = bool(p.get("nullable", False))
            if required and not nullable:
                # 必填 + 非空：参数无默认值 → inputSchema required=true，类型即 py_type
                sig_parts.append(f"{pname}: {py_type} = Field(description={desc}{ex_ref})")
            elif required and nullable:
                # 必填 + 可空(null 因子)：无默认值 → 仍 required=true，但类型为 py_type|None，
                # AI 传 null 时解码为 None 且不算缺参（run_tool 对 nullable 放宽必填检查）
                sig_parts.append(f"{pname}: {py_type} | None = Field(description={desc}{ex_ref})")
            else:
                sig_parts.append(f"{pname}: {py_type} | None = Field(default=None, description={desc}{ex_ref})")
            dict_parts.append(f"{json.dumps(pname)}: {pname}")
        src = (
            "from pydantic import Field\n"
            f"async def {name}(\n        " + ",\n        ".join(sig_parts) + "\n    ):\n"
            f"    return await _h({{" + ", ".join(dict_parts) + "})\n"
        )
    else:
        src = f"async def {name}():\n    return await _h({{}})\n"
    exec(compile(src, f"<mcp_tool_{name}>", "exec"), ns)
    fn = ns[name]
    fn.__name__ = name
    return fn


def _build_fastmcp_sub(host: str) -> Any:
    """构建 MCP Server 并返回 (可挂载子应用, 挂载前缀)。

    兼容 mcp SDK 两个大版本：
      - mcp 1.x：FastMCP 在 mcp.server.fastmcp
      - mcp 2.x：FastMCP 改名 MCPServer，位于 mcp.server.mcpserver
    （2.x 仍提供 name/instructions 构造、add_tool、streamable_http_app，胶水可直接复用。）
    两个版本都装不上时抛出带安装指引的 RuntimeError。
    """
    cls = None
    try:
        from mcp.server.fastmcp import FastMCP  # mcp 1.x
        cls = FastMCP
    except ModuleNotFoundError:
        pass
    if cls is None:
        try:
            from mcp.server.mcpserver import MCPServer  # mcp 2.x
            cls = MCPServer
        except ModuleNotFoundError:
            pass
    if cls is None:
        raise RuntimeError(
            "MCP 形态需要 mcp SDK（1.x 或 2.x 均可），但当前环境未安装。"
            "请在部署环境执行：pip install -r backend/requirements.txt（含 mcp>=1.2.0），"
            "或先关闭该实例的 enable_mcp、仅用 HTTP 形态。"
        )
    FastMCP = cls

    try:
        from pydantic import Field
    except ImportError:  # pragma: no cover
        raise RuntimeError("MCP 形态需要 pydantic v2（当前项目已依赖），请核对环境。")

    server = FastMCP(
        "fastgpt-mock-tools",
        instructions="AI Builder ENV 的 Mock 工具 Server：用于 FastGPT MCP 工具调用验证。"
                     "入参因子独立目录（每种类型一个，去重）——0 参 get_server_time；"
                     "1 参 string/int/number/bool/array/object echo_string、echo_int、echo_number、"
                     "echo_bool、echo_array、echo_object；显式 null 因子 echo_nullable(string|可空)；"
                     "2 参 echo_mixed(string+integer)；3 参 echo_multi(string+integer+array)；"
                     "枚举限定 echo_enum_string(red/green/blue)、echo_enum_int(1/2/3，须选给定值)；"
                     "带元素类型数组 echo_array_int(array<integer>)、echo_array_str(array<string>)、"
                     "echo_array_obj(array<object>)；结构化对象 echo_obj_struct(profile 固定类型字段，"
                     "含嵌套对象 contact 与数组 tags)。工具会把收到的参数与解码类型(value_types/"
                     "element_types)回显，供核对 AI 是否按正确类型/数量/结构/枚举取值传参。",
    )

    # 逐参数签名注册全量 MCP 目录（HTTP 标量 + MCP 入参演示工具）
    # （为什么不用 create_model 单参数式见 _build_mcp_tool_fn 说明）
    for t in MCP_TOOLS:
        fn = _build_mcp_tool_fn(t, _make_mcp_handler(t["name"]))
        _register_mcp_tool(server, fn, t["name"], t["description"])

    # 取可挂载的 ASGI 子应用 + 应挂载的前缀（保证外网 /mcp 直接命中、无 307 重定向）。
    # 版本差异（已在 mcp 2.2.0 实测）：
    #   - 2.x：MCPServer.streamable_http_app() 生成的路由自带 /mcp 前缀
    #         （route == '/mcp'）。故须把它 root 挂载：FastAPI 自带路由(/health、/http、
    #         /openapi.json 等)先注册、Mount('/') 兜底，外网 /mcp → 子应用路径 /mcp 精确命中。
    #         若像 1.x 那样挂到 '/mcp'，前缀叠加会要求外网 /mcp/mcp（404），或子应用路由 '/'
    #         会对外网 /mcp 回 307→/mcp/。
    #   - 1.x：FastMCP.streamable_http_app() 生成根路由 '/'，应挂 app.mount('/mcp', sub)；
    #         更老的 http_app(transport=...) 亦兼容。
    #   host 参数：mcp 2.x 默认 host='127.0.0.1' 属回环 → 自动启用 DNS 重绑定防护，只放行
    #         127.0.0.1/localhost 等 Host，FastGPT 从外部带内网 IP Host 会收到 421
    #         'Invalid Host header'（"解析 MCP 地址失败"）。须把实例绑定 host 传入
    #         （0.0.0.0/内网 IP 等非回环 → 不自动启用防护 → 任意 Host 放行）。
    is_v2 = getattr(FastMCP, "__name__", "") == "MCPServer"
    sub = None
    if is_v2:
        try:
            sub = server.streamable_http_app(host=host or "0.0.0.0")  # 2.x 默认 streamable_http_path='/mcp'
        except TypeError:
            for _getter_name in ("streamable_http_app", "http_app"):
                _g = getattr(server, _getter_name, None)
                if _g is None:
                    continue
                try:
                    sub = _g()
                    break
                except Exception:
                    continue
    else:
        # mcp 1.x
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
    return sub, ("/" if is_v2 else "/mcp")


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

def _certs_dir() -> str:
    """本文件同目录 certs/（自签 TLS 证书所在）。"""
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "certs")


def create_app(host: str, port: int, enable_mcp: bool, enable_http: bool,
               mcp_auth: str = "none", enable_https: bool = False) -> FastAPI:
    if mcp_auth not in _MCP_AUTH_KINDS:
        raise RuntimeError(f"--mcp-auth 非法值 {mcp_auth!r}（可选 none/bearer/basic）")
    # 先构建 mcp 子应用（可能在未装 SDK 时抛错 → 启动即失败，日志可见）
    mcp_sub = None
    mcp_mount = None  # 子应用挂载前缀（2.x='/'、1.x='/mcp'，见 _build_fastmcp_sub）
    mcp_lifespan = None
    if enable_mcp:
        # 传入绑定 host：mcp 2.x 默认 host='127.0.0.1' 会触发 DNS 重绑定防护，
        # 拒绝外部 Host（421 Invalid Host header）→ FastGPT "解析 MCP 地址失败"。
        mcp_sub, mcp_mount = _build_fastmcp_sub(host)
        mcp_lifespan = _extract_lifespan(mcp_sub)
    if enable_https:
        cert = os.path.join(_certs_dir(), "cert.pem")
        key = os.path.join(_certs_dir(), "key.pem")
        if not (os.path.exists(cert) and os.path.exists(key)):
            raise RuntimeError(
                "enable_https=1 但缺少自签证书：请在部署环境生成 " + _certs_dir() +
                "/{cert.pem,key.pem}（仓库附生成脚本 scripts/gen_mock_certs.sh / .ps1）。"
            )

    scheme = "https" if enable_https else "http"
    mcp_auth_required = _mcp_auth_required(mcp_auth)  # none → None → 中间件不校验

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
        # MCP 实例级鉴权：非 none 时，/mcp 下所有请求（initialize/SSE 订阅/消息回传等
        # 1.x '/mcp...' 或 2.x 子应用根挂载下的 '/mcp...' 全路径）都要求 Authorization 头正确。
        # 统一在宿主中间件校验，覆盖两种挂载结构，免去对子应用内部的侵入。
        if mcp_auth_required and (path == "/mcp" or path.startswith("/mcp")):
            verdict = check_auth(mcp_auth_required, request.headers.get("authorization", ""))
            if not verdict["ok"]:
                msg = f"MCP 鉴权失败({verdict['required']})：{verdict['reason']}"
                print(f"{request.method} {path} 401 MCP-AUTH - {verdict['reason']}", flush=True)
                _log_call("mcp", "(auth)", {"auth": mcp_auth, "reason": verdict["reason"]},
                          "401", msg)
                return JSONResponse({"detail": msg}, status_code=401)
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
        return {"status": "ok", "service": _SERVICE, "scheme": scheme,
                "mcp": enable_mcp, "http": enable_http,
                "mcp_auth": mcp_auth}

    @app.get("/config")
    async def config():
        return {
            "service": _SERVICE,
            "host": host,
            "port": port,
            "scheme": scheme,
            "enable_mcp": enable_mcp,
            "enable_http": enable_http,
            "mcp_auth": mcp_auth,
            "mcp_demo_bearer_token": HTTP_BEARER_TOKEN if mcp_auth == "bearer" else None,
            "mcp_demo_basic_username": (HTTP_BASIC_USER if mcp_auth == "basic" else None),
            "tools": [{k: t[k] for k in ("name", "description", "http_path", "http_method", "params")} for t in TOOLS],
            "mcp_tools": [
                {"name": t["name"], "description": t["description"],
                 "params": [{k: p.get(k) for k in ("name", "type", "required", "nullable", "enum", "items", "properties", "description")} for p in t["params"]]}
                for t in MCP_TOOLS
            ],
            "http_only": [
                {"name": e["name"], "description": e["description"], "http_path": e["http_path"],
                 "http_method": e["http_method"], "auth": auth_kind(e),
                 "body_kind": e.get("body_kind", "none")}
                for e in HTTP_ONLY_ENDPOINTS
            ],
        }

    @app.get("/log")
    async def log():
        return _log_snapshot()

    if enable_http:
        _register_http_routes(app)

        @app.get("/openapi.json")
        async def openapi_spec(request: Request):
            # FastGPT 批量导入把 servers[0].url 当 baseUrl：按「当前请求的 scheme + Host」动态拼，
            # 保证 https 实例 / 反代 Host 场景下 FastGPT 也能拿到可达根地址。
            base = f"{scheme}://{request.headers.get('host') or f'{host}:{port}'}"
            return JSONResponse(build_http_openapi(base))

    if mcp_sub is not None:
        # 注意顺序：上面 /health /config /log /http/* /openapi.json 等自带路由都已先注册，
        # 这里 mcp 子应用最后挂载；2.x 走根挂载(' / '兜底)，其余路径已先命中自带路由。
        app.mount(mcp_mount, mcp_sub)

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=19001)
    parser.add_argument("--enable-mcp", type=int, default=1, help="0/1 是否挂载 MCP 形态")
    parser.add_argument("--enable-http", type=int, default=1, help="0/1 是否挂载 HTTP 工具形态")
    parser.add_argument("--mcp-auth", default="none", choices=["none", "bearer", "basic"],
                        help="本实例 MCP 端点鉴权形态：none/bearer/basic（demo 凭证固定见 mock_tool_defs）")
    parser.add_argument("--enable-https", type=int, default=0,
                        help="0/1 是否以 HTTPS 服务（自签证书读自本文件同目录 certs/，缺失报错退出）")
    args = parser.parse_args()

    enable_mcp = bool(args.enable_mcp)
    enable_http = bool(args.enable_http)
    if not enable_mcp and not enable_http:
        print("启动失败：enable_mcp 与 enable_http 至少开启一个。", flush=True)
        raise SystemExit(1)

    print(f"正在构建 {_SERVICE} v{_VERSION} @ {'https' if args.enable_https else 'http'}://{args.host}:{args.port} "
          f"(mcp={enable_mcp}, mcp_auth={args.mcp_auth}, http={enable_http})", flush=True)
    try:
        app = create_app(args.host, args.port, enable_mcp, enable_http,
                         mcp_auth=args.mcp_auth, enable_https=bool(args.enable_https))
    except RuntimeError as e:
        print(f"\n启动失败：{e}\n", flush=True)
        raise SystemExit(1)

    import uvicorn
    kwargs: dict[str, Any] = dict(
        app=app,
        host=args.host,
        port=args.port,
        workers=1,
        log_level="warning",     # uvicorn 自身日志降噪，访问日志由 middleware 输出
        timeout_keep_alive=30,
        backlog=256,
    )
    if args.enable_https:
        kwargs["ssl_certfile"] = os.path.join(_certs_dir(), "cert.pem")
        kwargs["ssl_keyfile"] = os.path.join(_certs_dir(), "key.pem")
    # 直接传 app 对象（不用字符串引用）：形态开关已在 create_app 时确定，
    # 规避「__main__ 与模块名两份全局态」问题。
    uvicorn.run(**kwargs)


if __name__ == "__main__":
    main()
