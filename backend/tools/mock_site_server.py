#!/usr/bin/env python3
"""
FastGPT Mock 站点 Server —— FastGPT 通用知识库「网页链接」导入验证服务。

单进程、独立 uvicorn。启动时生成一组确定性的验证页面（写入 --data-dir 后清空重建），
再以「清单驱动 + 扩展名兜底」的方式提供静态内容。

端点：
  GET /                    目录首页（请求时渲染，用 request.base_url 拼出绝对 URL）
  GET /basic.html          基线页：最简正文，无任何噪音元素
  GET /with-selector.html  选择器页：nav/aside/footer 噪音 + div.main-content 正文
  GET /elements.html       元素页：h1~h4 / ul / ol / table / pre+code / blockquote / a / img
  GET /dynamic.html        动态页：正文由 <script> 注入，静态 HTML 里是个空壳
  GET /gbk.html            GBK 编码页：Content-Type 带 charset=gbk

恒有端点（托管与观测）：
  GET /health       就绪探测（mock_manager 据此判定启动成功）
  GET /api/health   兼容健康检查（返回 status + page_count）
  GET /log          抓取留痕（最近 200 条 + 按路径计数，仅供平台后端回环读取）
  GET /config       当前运行配置（含页面清单，平台据此拼出可复制的完整 URL）
  GET /robots.txt   放行全部抓取

入参：
  --host/--port     绑定地址与端口（默认 0.0.0.0:19003）
  --site-name       站点名（同时作为首页标题；平台传配置名）
  --data-dir        站点根目录（平台按实例 id 传入；每次启动清空重建）

调用方式（人工填给 FastGPT；地址用平台探测出的内网 IP）：
  FastGPT → 通用知识库 → 新建集合 → 网页链接：
      URL    = http://<内网IP>:<port>/basic.html
      选择器 = 留空；或按首页每页标注的建议值（如 with-selector.html 用 .main-content）
"""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import threading
import time
from collections import deque
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, PlainTextResponse, Response

from mock_site_data import MARKER_PNG_B64, html_doc, page_specs

_SERVICE = "FastGPT Mock 站点 Server"
_VERSION = "1.0.0"
DEFAULT_PORT = 19003

# 首页不入清单：它由请求时渲染（用 request.base_url 拼绝对 URL），不是静态文件。
# 用户可能用 IP、主机名、端口转发等多种方式访问，静态生成只能给出相对链接或写死一个
# 大概率不对的 IP，而首页上"可复制的完整 URL"恰恰是给 FastGPT 用的，必须准确。
MANIFEST_NAME = "_site.json"

_EXT_CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".pdf": "application/pdf",
}

# ══════════════════════════════════════════════════════════════════════
# 运行时全局状态（由 create_app 在启动时注入）
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT: Path | None = None
_SITE_NAME = ""
_MANIFEST: dict = {}


def build_site(root: Path, site_name: str) -> dict:
    """清空并重建站点目录，返回清单。

    每次启动重建（而不是"存在就跳过"）是刻意的：验证页是**确定性资产**而非用户数据，
    "同一配置每次启动内容完全一致"是本功能可反复对拍的前提。人工临时投放的文件会被
    一并清掉——`--data-dir` 是实例独占目录（`data/runtime/mocksites/<id>/www`），
    不存在误删用户其他数据的可能。
    """
    if root.exists():
        shutil.rmtree(root)
    (root / "assets").mkdir(parents=True, exist_ok=True)
    (root / "assets" / "marker.png").write_bytes(base64.b64decode(MARKER_PNG_B64))

    pages: list[dict] = []
    for spec in page_specs():
        doc = html_doc(spec["title"], spec["body"], charset=spec["charset"])
        target = root / spec["path"].lstrip("/")
        target.parent.mkdir(parents=True, exist_ok=True)
        # 必须用 bytes 写入：GBK 页要先按 GBK 编码，用 write_text 会按 UTF-8 落盘，
        # 于是"charset=gbk 的响应头 + UTF-8 的字节"这种自相矛盾的状态会静默成立，
        # 本页的验证点随之失效（抓取端按 GBK 解 UTF-8 字节 → 乱码）。
        target.write_bytes(doc.encode(spec["charset"]))
        pages.append(
            {
                "path": spec["path"],
                "slug": spec["slug"],
                "title": spec["title"],
                "marker": f"MOCK-WEB-MARKER: {spec['slug']}",
                "verify": spec["verify"],
                "suggest_selector": spec["selector"] or None,
                "content_type": f"text/html; charset={spec['charset']}",
            }
        )

    manifest = {
        "service": _SERVICE,
        "version": _VERSION,
        "site_name": site_name,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "pages": pages,
    }
    # 清单落盘后会被读回作为路由表：让磁盘成为唯一真相源，用户手改清单或手工投放页面时，
    # 服务端行为与磁盘状态一致，不需要重启。
    (root / MANIFEST_NAME).write_bytes(
        json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    )
    return manifest


def load_manifest(root: Path) -> dict:
    """从磁盘读回清单。读失败不致命（服务仍可按扩展名兜底提供页面），故降级为空清单。"""
    try:
        return json.loads((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    except Exception as e:
        print(f"⚠️  读取站点清单失败，按扩展名兜底提供内容：{e}", flush=True)
        return {}


def resolve_path(raw: str) -> Path | None:
    """把请求路径解析为站点根下的真实文件；越界或非法返回 None。

    静态文件服务最经典的一个洞就是 `../` 穿越，而朴素做法（`os.path.join(root, raw)`）
    挡不住：Windows 上 `C:foo`、`\\\\server\\share`、以及 `..\\..\\` 都能绕过。这里走
    「拒绝反斜杠与 NUL → 拆段 → 拒绝 `..` → 拼接 → resolve 后做归属校验」五步。

    归属校验必须放在 resolve() **之后**：root 自身可能是符号链接（Linux 上很常见），
    拿未解析的 root 去比会把合法路径误判成越界。反过来，只做字符串前缀比较
    （`str(p).startswith(str(root))`）也是错的——`/srv/www-evil` 恰好以 `/srv/www` 为前缀，
    这种写法会放行它。故用 `root in candidate.parents` 做真正的层级判断。
    """
    if _DATA_ROOT is None:
        return None
    if "\\" in raw or "\x00" in raw:
        return None
    parts = [p for p in raw.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        return None
    candidate = _DATA_ROOT.joinpath(*parts).resolve()
    if candidate != _DATA_ROOT and _DATA_ROOT not in candidate.parents:
        return None
    return candidate


def content_type_for(target: Path) -> str:
    """先查清单，再按扩展名兜底。

    清单优先是为了 `/gbk.html`：按扩展名只能推出 `text/html; charset=utf-8`，中文必乱码，
    本页的验证点直接失效。扩展名兜底则是为了人工投放的文件——它们不在清单里，
    但仍然应该能被正常访问（否则"往目录里丢个 HTML 就能验证"这条路径就断了）。
    """
    if _DATA_ROOT is None:
        return "application/octet-stream"
    rel = "/" + target.relative_to(_DATA_ROOT).as_posix()
    for page in _MANIFEST.get("pages", []):
        if page.get("path") == rel:
            return page.get("content_type", "application/octet-stream")
    return _EXT_CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")


def render_index(manifest: dict, base_url: str) -> str:
    """目录首页。请求时渲染，故表格里的 URL 一定与访问者实际使用的地址一致。"""
    rows = []
    for page in manifest.get("pages", []):
        url = base_url.rstrip("/") + page["path"]
        selector = page.get("suggest_selector") or "（留空）"
        rows.append(
            "<tr>"
            f'<td><a href="{page["path"]}">{page["title"]}</a></td>'
            f'<td><code>{url}</code></td>'
            f'<td><code>{page["marker"]}</code></td>'
            f'<td>{page["verify"]}</td>'
            f'<td><code>{selector}</code></td>'
            "</tr>"
        )
    body = (
        f"<h1>{manifest.get('site_name', '')} — Mock 站点</h1>\n"
        "<p>下面是本站点提供的网页验证页。在 FastGPT 的"
        "<strong>通用知识库 → 新建集合 → 网页链接</strong>里，把某一行「完整 URL」"
        "粘进去即可验证；「建议选择器」列填进选择器输入框。</p>\n"
        '<table border="1" cellpadding="6">\n'
        "<tr><th>页面</th><th>完整 URL</th><th>验证标记</th><th>验证点</th>"
        "<th>建议选择器</th></tr>\n"
        + "\n".join(rows)
        + "\n</table>\n"
        f"<p>页面生成于 {manifest.get('generated_at', '')}。本页地址由请求时的 Host 推出，"
        "因此用哪个 IP 访问、这里就显示哪个 IP。</p>"
    )
    return html_doc("Mock 站点目录", body)


# ══════════════════════════════════════════════════════════════════════
# 抓取留痕：进程内环形缓冲（最近 200 条）+ 路径计数
# ══════════════════════════════════════════════════════════════════════

_LOG_MAX = 200
_logs: deque = deque(maxlen=_LOG_MAX)
_log_counts: dict[str, int] = {}
# 计数与缓冲都会被并发请求（多个 FastAPI 线程）改写，且 /log 会边读边写。
# deque.append 本身是原子的，但"append + 累加计数"复合起来不是，读快照时遍历 deque
# 也可能撞上并发修改。加锁的代价可以忽略（本服务 QPS 极低），不冒这个险。
_log_lock = threading.Lock()


def log_call(method: str, path: str, ua: str, referer: str,
             status: int, size: int, cost_ms: int) -> None:
    with _log_lock:
        _logs.append({
            "ts": datetime.now().strftime("%H:%M:%S"),
            "method": method,
            "path": path,
            "ua": ua or "-",
            "referer": referer or "-",
            "status": status,
            "bytes": size,
            "cost_ms": cost_ms,
        })
        _log_counts[path] = _log_counts.get(path, 0) + 1


def log_snapshot() -> dict:
    with _log_lock:
        return {
            "running": True,
            "count": len(_logs),
            # 按次数降序：抓取失败时用户最想知道"哪一页被反复打"，而不是按字母序看
            "counts": dict(sorted(_log_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
            "entries": list(_logs),
        }


# ══════════════════════════════════════════════════════════════════════
# 应用
# ══════════════════════════════════════════════════════════════════════


def create_app(data_dir: str, site_name: str = "Mock 站点") -> FastAPI:
    """构建应用。全局状态在此注入，故 uvicorn 必须传 app 对象而非字符串引用
    （规避「__main__ 与模块名两份全局态」问题，同 mock_file_server.py）。"""
    global _DATA_ROOT, _SITE_NAME, _MANIFEST
    # 空 data_dir 会让 resolve() 落到 cwd，而 build_site 会 rmtree 它——即「清空重建」
    # 会删掉整个工作目录。宁可直接拒绝。
    if not str(data_dir).strip():
        raise RuntimeError("data_dir 不能为空")
    _DATA_ROOT = Path(data_dir).resolve()
    _SITE_NAME = site_name
    build_site(_DATA_ROOT, site_name)
    _MANIFEST = load_manifest(_DATA_ROOT)

    app = FastAPI(title=_SERVICE, version=_VERSION)

    @app.middleware("http")
    async def _access_log(request: Request, call_next):
        start = time.monotonic()
        response = await call_next(request)
        elapsed = int((time.monotonic() - start) * 1000)
        ua = request.headers.get("user-agent", "")
        referer = request.headers.get("referer", "")
        # content-length 在 Starlette 基于 bytes 的 Response 上一定存在；用 `or 0` 兜底是
        # 为了将来换成流式响应时不炸（那时该头可能缺失）。
        size = int(response.headers.get("content-length") or 0)
        # 404 也要记：它同样是"抓取端确实来过这个路径"的证据，只是没命中文件。
        # 失败请求不记录，就无法区分"没抓"和"抓错了路径"。
        log_call(request.method, request.url.path, ua, referer,
                 response.status_code, size, elapsed)
        print(f"{request.method} {request.url.path} {response.status_code} {size}B "
              f"{elapsed}ms ua={ua or '-'}", flush=True)
        return response

    # ── 就绪/兼容健康检查（mock_manager 与运维用） ──
    @app.get("/health")
    async def health():
        return {"status": "ok", "service": _SERVICE, "site_name": _SITE_NAME}

    @app.get("/api/health")
    async def api_health():
        return {"status": "ok", "page_count": len(_MANIFEST.get("pages", [])) + 1}

    @app.get("/log")
    async def log():
        return log_snapshot()

    @app.get("/config")
    async def config():
        """回显页面清单：平台侧据此拼出可复制给 FastGPT 的完整 URL。

        让平台从实例这里取清单、而不是在平台代码里再抄一份页面列表，是为了避免两处漂移——
        加了页面却忘了改平台，界面上就会少一个可复制的 URL，而且没人会发现。
        """
        return {
            "service": _SERVICE,
            "version": _VERSION,
            "site_name": _SITE_NAME,
            "page_count": len(_MANIFEST.get("pages", [])) + 1,
            "pages": _MANIFEST.get("pages", []),
        }

    @app.get("/robots.txt", response_class=PlainTextResponse)
    async def robots():
        # 真实站点的 robots.txt 可能禁止抓取，某些抓取端会遵守。显式放行是为了排除
        # 「是不是被 robots 拦了」这个干扰变量。
        return "User-agent: *\nAllow: /\n"

    # 首页与静态兜底必须**排在常量端点之后**：FastAPI 按注册顺序匹配，
    # `/{path:path}` 会把 `/health`、`/config` 一并吃掉。
    @app.get("/", response_class=HTMLResponse)
    async def index(request: Request):
        return HTMLResponse(render_index(_MANIFEST, str(request.base_url)))

    @app.get("/{path:path}")
    async def static_file(path: str):
        target = resolve_path(path)
        if target is None or not target.is_file():
            raise HTTPException(status_code=404, detail="Not Found")
        # 读 bytes 再用 Response 返回（而不是 FileResponse）：FileResponse 会用
        # mimetypes 猜类型，猜不出 charset=gbk，GBK 页会退化成按 UTF-8 返回。
        return Response(content=target.read_bytes(), media_type=content_type_for(target))

    return app


# ══════════════════════════════════════════════════════════════════════
# 入口
# ══════════════════════════════════════════════════════════════════════


def main() -> None:
    parser = argparse.ArgumentParser(description=_SERVICE)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--site-name", default="Mock 站点",
                        help="站点名（同时作为首页标题；平台传配置名）")
    parser.add_argument("--data-dir", default="",
                        help="站点根目录（平台按实例 id 传入；每次启动清空重建）")
    args = parser.parse_args()

    # 缺省回退到服务脚本同级的 .data/site（不依赖 cwd：平台以 cwd=backend/tools 拉起进程）
    data_dir = args.data_dir or str(Path(__file__).resolve().parent / ".data" / "site")

    print(f"正在启动 {_SERVICE} v{_VERSION} @ http://{args.host}:{args.port} "
          f"(site_name={args.site_name!r}, data_dir={data_dir})", flush=True)
    app = create_app(data_dir=data_dir, site_name=args.site_name)

    import uvicorn
    # 直接传 app 对象（不用字符串引用）：全局状态已在 create_app 时确定。
    # workers 必须保持 1：全局态与留痕缓冲都是进程内的，多 worker 会各建一份站点互相覆盖。
    uvicorn.run(app=app, host=args.host, port=args.port, workers=1,
                log_level="warning",   # uvicorn 自身日志降噪，访问日志由 middleware 输出
                timeout_keep_alive=30, backlog=256)


if __name__ == "__main__":
    main()
