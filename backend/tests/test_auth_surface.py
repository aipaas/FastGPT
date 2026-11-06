# -*- coding: utf-8 -*-
"""鉴权面契约：除白名单外，`/api/*` 每条路由都必须强制登录。

来由：crud 的 list / options 由 TABLE_CONFIG 循环生成，当初逐个 endpoint 挂鉴权把读路径
整片漏掉了（模型 key、SSH 口令可匿名 GET 走）。补完之后，靠"下次记得加"不成立 —— 这里
遍历 app 的路由树做机器校验，新增 router 或 endpoint 忘了鉴权即红。

遍历用 duck typing 而非 `from fastapi.routing import _IncludedRouter`：本版本 include_router
是惰性包装对象（前缀与 router 级依赖都在包装里），旧版本则直接摊平进 app.routes。写死私有
类名会让本测试在部署机的 FastAPI 版本上直接 ImportError。
"""
from fastapi.routing import APIRoute

# 资源管理 5 张表（裸金属/模型/HCI/FastGPT/数据库）2026-11-06 起免登录。这些表带
# ssh_password / 模型 key / login_info，等于对能访问平台的人明牌——是有意为之的取舍，
# 但必须锁死范围：多一行都是凭证泄露面，新增表默认仍要登录（见 crud._login_required）。
RESOURCE_TABLES = ("bare_metals", "models", "hci", "fastgpt_envs", "databases")
RESOURCE_OPTIONS_TABLES = ("bare_metals", "models", "hci", "fastgpt_envs")

# 允许匿名：健康检查 + 登录/登出本身 + 资源表的读路径（list 与关联下拉不带身份）
PUBLIC_ROUTES = {
    ("GET", "/api/health"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    *{("GET", f"/api/{t}") for t in RESOURCE_TABLES},
    *{("GET", f"/api/{t}/options") for t in RESOURCE_OPTIONS_TABLES},
}
# 允许"有 token 就认、没有也答"：前端启动时确认登录态用；资源表的写路径用它拿身份，
# 没有身份时不做 owner 自动填充、也不做行级归属校验。
OPTIONAL_ROUTES = {
    ("GET", "/api/auth/status"),
    *{
        (method, f"/api/{table}/{{item_id}}")
        for table in RESOURCE_TABLES
        for method in ("PUT", "DELETE")
    },
    *{("POST", f"/api/{table}") for table in RESOURCE_TABLES},
}

# 走 API Key（require_api_key）而不是 JWT 的开放端点：对匿名调用仍然拒绝，
# 但鉴权面不是 get_current_user，单列一份契约，防止悄悄变成真匿名。
OPEN_API_ROUTES = {
    ("GET", "/api/open/agent"),
    ("GET", "/api/open/review/configs"),
    ("POST", "/api/open/review/tasks"),
    ("GET", "/api/open/review/tasks/{task_id}"),
}


def _call_names(dep, acc):
    call = getattr(dep, "call", None)
    if call is not None:
        acc.add(getattr(call, "__name__", "?"))
    for sub in getattr(dep, "dependencies", None) or []:
        _call_names(sub, acc)
    return acc


def _deps_of(dependencies):
    acc = set()
    for d in dependencies or []:
        _call_names(d, acc)
    return acc


def _iter_endpoints(routes, prefix="", base=None):
    """产出 (完整路径, methods, 该端点可见的依赖函数名集合)。"""
    base = base if base is not None else set()
    for r in routes:
        # 惰性 include 包装：FastAPI 新版把 router 原对象与 include 参数一起存着
        if hasattr(r, "include_context") and hasattr(r, "original_router"):
            ctx = r.include_context
            sub_base = base | _deps_of(getattr(ctx, "dependencies", None)) | _deps_of(
                getattr(r.original_router, "dependencies", None)
            )
            yield from _iter_endpoints(
                r.original_router.routes, prefix + (getattr(ctx, "prefix", "") or ""), sub_base
            )
        elif isinstance(r, APIRoute):
            yield prefix + r.path, r.methods, base | _call_names(r.dependant, set())
        elif hasattr(r, "routes"):  # Mount 等容器（静态资源等，不含 /api）
            yield from _iter_endpoints(r.routes, prefix, base)


def _classify(app):
    strict, optional, keyed, anonymous = set(), set(), set(), set()
    for path, methods, pool in _iter_endpoints(app.routes):
        if not path.startswith("/api"):
            continue  # /docs、/openapi.json、静态资源不在本契约范围
        for m in methods - {"HEAD", "OPTIONS"}:
            if "get_current_user" in pool:
                strict.add((m, path))
            elif "get_optional_user" in pool:
                optional.add((m, path))
            elif "require_api_key" in pool:
                keyed.add((m, path))
            else:
                anonymous.add((m, path))
    return strict, optional, keyed, anonymous


def test_no_api_route_is_unauthenticated():
    """白名单外的端点必须挂 get_current_user 或 require_api_key。"""
    from app.main import app

    _strict, _optional, _keyed, anonymous = _classify(app)
    offenders = sorted(anonymous - PUBLIC_ROUTES)
    assert not offenders, "以下端点没有强制登录且不在白名单内：" + ", ".join(f"{m} {p}" for m, p in offenders)


def test_public_allowlist_matches_reality():
    """白名单不能烂成死条目：改成要登录之后要把那一行删掉，否则匿名面会谎报。"""
    from app.main import app

    _strict, optional, keyed, anonymous = _classify(app)
    assert anonymous == PUBLIC_ROUTES, (
        f"匿名面与白名单不符，多出的={sorted(anonymous - PUBLIC_ROUTES)}，" f"已失效的={sorted(PUBLIC_ROUTES - anonymous)}"
    )
    assert optional == OPTIONAL_ROUTES, (
        f"可选登录面与白名单不符，多出的={sorted(optional - OPTIONAL_ROUTES)}，" f"已失效的={sorted(OPTIONAL_ROUTES - optional)}"
    )
    assert keyed == OPEN_API_ROUTES, (
        f"API Key 面与白名单不符，多出的={sorted(keyed - OPEN_API_ROUTES)}，" f"已失效的={sorted(OPEN_API_ROUTES - keyed)}"
    )


def test_strict_coverage_is_not_hollow():
    """防"看着全绿其实只统计到几条"：路由树必须真的被遍历到了。"""
    from app.main import app

    strict, _optional, _keyed, _anonymous = _classify(app)
    # 2026-10-27 收口后实测 149 条；取整为下限，只防遍历退化，不锁具体数字
    assert len(strict) > 100, f"强制登录端点数异常偏低（{len(strict)}），疑似路由树没遍历全"
