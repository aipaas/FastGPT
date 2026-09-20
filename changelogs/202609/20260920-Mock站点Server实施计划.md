# Mock 站点 Server 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增平台托管的「Mock 站点 Server」——一个提供 6 个确定性验证页的静态网站服务，供 FastGPT 通用知识库通过「网页链接」导入 URL 时验证抓取、选择器、HTML→Markdown 转换与字符编码四条链路。

**Architecture:** 完全复用 `mock_manager.py` 既有的 **kind 泛化**机制，新增第 4 个 kind `site`（前三个是 `llm` / `tools` / `files`）。服务端是独立 uvicorn 进程，启动时把确定性页面写盘，再以「`_site.json` 清单驱动 + 扩展名兜底」的方式提供静态内容，并内置抓取留痕（含 User-Agent）。平台侧镜像 Mock 文件库模块：一张表 + 一组路由 + 一个前端 Modal + 工具面板卡片。

**Tech Stack:** Python 3.10+ / FastAPI / SQLAlchemy / SQLite / Vue 3 + TypeScript + Vite；无新增 pip 或 npm 依赖。

**设计文档:** [`changelogs/202609/20260920-Mock站点Server设计.md`](20260920-Mock站点Server设计.md)

---

## Conventions（从代码库习得，所有代码示例必须遵守）

- **语言与框架**：Python 3.10+，FastAPI + SQLAlchemy 2.x + SQLite；Python 文件统一首行 `from __future__ import annotations`
- **命名**：函数/变量 `snake_case`，类 `PascalCase`，模块级常量 `_UPPER`（私有）/ `UPPER`（公开）
- **注释与 docstring**：**中文**，且密度很高——重点不是"这段代码做了什么"，而是"**为什么必须这样写、不这样写会怎样**"。既有的 `mock_file_server.py` / `mock_manager.py` 里几乎每一处非平凡的写法都带着一条踩坑记录，新代码要保持同等密度
- **导入顺序**：标准库 → 第三方 → 本地，`from __future__ import annotations` 置顶
- **错误处理**：平台侧业务异常用 `mock_manager.MockError(message, status)`，路由层转成 `HTTPException(status_code=..., detail=...)`；服务端进程内异常直接 `print(..., flush=True)` 后抛或返回错误响应
- **进程托管**：`mock_manager` 不 import FastAPI 与 models（避免循环依赖），`cfg` 为鸭子类型
- **服务端全局态**：`create_app()` 里注入模块级全局变量，uvicorn **必须传 app 对象**而非字符串引用（规避 `__main__` 与模块名两份全局态），`workers=1`
- **测试**：**本仓库没有 pytest 基建**。验证体例是 ① `scripts/smoke_*.sh`（bash + `check` 断言函数）做服务端契约验证；② 远端实机 curl/python 断言做平台级 e2e。**不要新建 pytest 测试目录**
- **断言写法**：每条断言都要能回答"**哪种错误改法会让这一行退化成正恒真**"。既有的 `smoke_mock_file_server.sh` 里大量断言都配了这类说明（例："只断言 403/404 是弱断言——目标不存在时即便守卫被删也只会 404"）。新脚本保持同等强度
- **行尾**：仓库是 **LF**。用 Python 读写文件必须走 `read_bytes`/`write_bytes`，`open(...,'w')` 在 Windows 上会静默转成 CRLF
- **前端**：Vue 3 `<script setup lang="ts">`，`ref`/`watch`/`onUnmounted`，内联 `<style scoped>`，样式变量用 `var(--border)` / `var(--bg-secondary)`；配置 CRUD 直接用 `fetch` 打 `/api/<表名>`，启停等操作走 `src/api/*.ts` 的 `client`（axios）
- **提交信息**：中文动词开头 + `[FIX]`/`[FEAT]` 前缀（见 `git log`）

---

## 远端环境事实（已实测确认，2026-09-20）

| 项 | 值 | 影响 |
|---|---|---|
| 远端主机 | `10.109.96.128:22`，用户 `yangjh` / `yjh970706` | 同步与 e2e 都打这里 |
| 项目目录 | `/home/yangjh/workspace/AI_Builder_ENV` | `scripts/sync_to_remote.py` 的目标 |
| 服务 | `systemctl --user ai-builder-env.service`，当前 **active** | 唯一的重启方式 |
| KillMode drop-in | `~/.config/systemd/user/ai-builder-env.service.d/killmode.conf` **在位** | 重启不会连带杀死 Mock 实例，部署安全 |
| ⚠️ 陷阱 | `scripts/rebuild_and_restart.py` 是**过时脚本**：它走 `pkill -f uvicorn` + `nohup ... --reload`，与现行 systemd 部署方式冲突 | **本次部署不要用它**。用 `sync_to_remote.py` → 远端 `npm run build` → `systemctl --user restart` |

---

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `backend/tools/mock_site_server.py` | 新建 | 独立 Mock 站点服务：确定性生成验证页、清单驱动静态服务、抓取留痕、常量端点、命令行入口 |
| `backend/tools/mock_site_data.py` | 新建 | 页面的内容与模板（单一事实源）。**拆出来是因为它全是长字符串字面量**，混在服务逻辑里会让两边都难读——服务端脚本只有 100 行左右的真实逻辑 |
| `backend/app/mock_manager.py` | 修改 | 新增 kind `site`；`teardown_kind` 的数据目录清理由写死 `files` 改为集合 |
| `backend/app/models.py` | 修改 | 新增 `MockSite` 模型 |
| `backend/app/schemas.py` | 修改 | 新增 `MockSiteCreate` / `MockSiteResponse` |
| `backend/app/routers/crud.py` | 修改 | `TABLES` 与 `_MOCK_HOSTPORT_TABLES` 各登记一行；`_validate_mock_fields` 对 `mock_sites` 直接返回 |
| `backend/app/routers/mock_sites.py` | 新建 | 平台 REST API：status/all、status、start、stop、log |
| `backend/app/main.py` | 修改 | 注册 `mock_sites` 路由 |
| `frontend/src/api/mock_sites.ts` | 新建 | 前端 API 封装 |
| `frontend/src/components/MockSitesModal.vue` | 新建 | 配置 CRUD + 启停 + 可复制 URL 面板 + 最近抓取 |
| `frontend/src/components/ToolsPanel.vue` | 修改 | 新增「Mock 站点」卡片与 emit |
| `frontend/src/App.vue` | 修改 | 接线新的 Modal |
| `scripts/smoke_mock_site_server.sh` | 新建 | 服务端契约冒烟（bash + `check` 断言） |
| `README.md` / `CHANGELOG.md` | 修改 | 功能列表、API 概览、数据表清单、版本记录 |
| `changelogs/202609/20260920-Mock站点Server.md` | 新建 | 变更记录（背景 / 本版新增 / 兼容性 / 验证） |

---

## 任务总览

| # | 任务 | 产出 | 依赖 |
|---|---|---|---|
| 1 | 页面内容与确定性生成 | `mock_site_data.py` + `mock_site_server.py`（生成部分） | — |
| 2 | HTTP 层：常量端点 / 首页 / 静态服务 / 路径守卫 | 同上（服务部分） | 1 |
| 3 | 抓取留痕 + 命令行入口 | 同上（完成） | 2 |
| 4 | 服务端契约冒烟脚本 | `scripts/smoke_mock_site_server.sh`，全绿 | 3 |
| 5 | 平台托管：`mock_manager` kind=site | `mock_manager.py` | 3 |
| 6 | 数据模型：`models.py` / `schemas.py` | 新增 `mock_sites` 表 | — |
| 7 | 通用 CRUD 登记 | `crud.py` | 6 |
| 8 | 平台路由 + 入口注册 | `mock_sites.py` / `main.py` | 5,7 |
| 9 | 前端 API 封装 | `api/mock_sites.ts` | 8 |
| 10 | 前端 Modal | `MockSitesModal.vue` | 9 |
| 11 | 前端接线 + 构建 | `ToolsPanel.vue` / `App.vue` | 10 |
| 12 | 部署远端 128 + 平台级 e2e | 远端实机跑通 | 11 |
| 13 | 文档（README / CHANGELOG / 变更记录） | 文档 | 12 |

---

### Task 1: 页面内容与确定性生成

**Files:**
- Create: `backend/tools/mock_site_data.py`
- Create: `backend/tools/mock_site_server.py`

**说明：** 本任务只做「页面长什么样」与「怎么把它确定性地写到磁盘」，不碰 HTTP。这样拆是因为页面内容全是长字符串字面量，混在服务逻辑里会让两边都难读；而生成结果本身**可以完全离线验证**（直接调函数、读文件），不需要起服务。

- [ ] **Step 1: 先写验证命令并确认它失败**

在项目根目录执行（此时 `mock_site_data.py` 还不存在，预期 `ModuleNotFoundError`）：

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/backend/tools" && python -c "
import tempfile, pathlib, json
import mock_site_data as d
print('PAGES:', len(d.PAGE_SPECS))
"
```

预期：`ModuleNotFoundError: No module named 'mock_site_data'`

- [ ] **Step 2: 创建 `backend/tools/mock_site_data.py`**

```python
#!/usr/bin/env python3
"""Mock 站点 Server 的页面内容（单一事实源）。

页面正文与模板全部集中在这里，服务端脚本 `mock_site_server.py` 只负责"写盘 + 服务"。
分成两个文件是因为本文件几乎全是长字符串字面量，混进服务逻辑会让两边都难读。

新增一个验证页只需在 `PAGE_SPECS` 里追加一项：落盘、`_site.json` 清单、目录首页、
留痕统计会自动跟随。

每条正文里都嵌了 `MOCK-WEB-MARKER: <slug>`，且**放在可见正文中而非 HTML 注释或
<script> 里**——注释与脚本内容会在 HTML→Markdown 转换时被丢弃，嵌在那里就失去了
"在 FastGPT 知识库分块里检索到它、从而证明这一页确实入库了"的价值。
"""

from __future__ import annotations

# 1×1 透明 PNG：元素页的 <img> 指向它。放一个真实可取的图片是为了避免 404 干扰判断——
# 若图片 404，就无法区分"FastGPT 没有转换 <img>"与"图片本来就不存在"。
MARKER_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)

BASIC_BODY = """<h1>基础正文页</h1>
<p>MOCK-WEB-MARKER: basic</p>
<p>这是 Mock 站点提供的最简验证页：除标题与三段正文之外，页面上没有任何其他元素。</p>
<p>它的用途是给出一个最小可用的抓取目标。如果 FastGPT 连这一页都抓不到、或者抓到的中文出现乱码，那么问题一定出在抓取链路或字符编码上，与页面结构的复杂度无关。</p>
<p>本页正文全部是静态 HTML：不含脚本，也不含需要用 CSS 选择器剔除的噪音元素，因此选择器可以留空。</p>"""

SELECTOR_BODY = """<nav class="site-nav">
  <p>NAV-NOISE-START 导航区域：这段文字是页面导航，不应出现在知识库正文里。NAV-NOISE-END</p>
</nav>
<aside class="sidebar">
  <p>SIDEBAR-NOISE-START 侧边栏区域：这里放的是相关推荐，同样不应入库。SIDEBAR-NOISE-END</p>
</aside>
<div class="main-content">
  <h1>选择器验证页</h1>
  <p>MOCK-WEB-MARKER: with-selector</p>
  <p>本页的正文只存在于 div.main-content 之内，nav、aside、footer 三块都是噪音。</p>
  <p>选择器留空时，FastGPT 会取整页，于是 NAV-NOISE 与 SIDEBAR-NOISE、FOOTER-NOISE 这三段文字也会一起进到知识库里。</p>
  <p>把 CSS 选择器填成 .main-content，则只保留本块，三段噪音都会被剔除——前后两次导入得到的分块结果应当明显不同。这正是本页要验证的性质。</p>
</div>
<footer class="site-footer">
  <p>FOOTER-NOISE-START 页脚区域：版权与备案信息，不应入库。FOOTER-NOISE-END</p>
</footer>"""

ELEMENTS_BODY = """<h1>元素保真页</h1>
<p>MOCK-WEB-MARKER: elements</p>
<p>本页用于检查 HTML 转 Markdown 的保真度：下面逐个列出各类元素，导入后可在知识库分块里对照哪些结构被保留、哪些被丢弃。</p>
<h2>二级标题</h2>
<h3>三级标题</h3>
<h4>四级标题</h4>
<p>无序列表：</p>
<ul>
  <li>列表项 A</li>
  <li>列表项 B
    <ul>
      <li>嵌套列表项 B-1</li>
    </ul>
  </li>
</ul>
<p>有序列表：</p>
<ol>
  <li>第一步：准备</li>
  <li>第二步：执行</li>
  <li>第三步：校验</li>
</ol>
<p>表格：</p>
<table border="1">
  <thead>
    <tr><th>模型</th><th>类型</th><th>说明</th></tr>
  </thead>
  <tbody>
    <tr><td>gpt-4o</td><td>LLM</td><td>通用对话</td></tr>
    <tr><td>bge-m3</td><td>Embedding</td><td>文本向量化</td></tr>
  </tbody>
</table>
<p>代码块：</p>
<pre><code>def greet(name):
    return f"hello, {name}"
</code></pre>
<p>行内代码：<code>curl -s http://127.0.0.1:19003/basic.html</code></p>
<p>引用：</p>
<blockquote>这是一段引用文字，用于检查 blockquote 是否被正确处理。</blockquote>
<p>链接：<a href="https://doc.fastgpt.io/zh-CN/guide/dataset/websync">FastGPT 官方文档 · Web 站点同步</a></p>
<p>图片：<img src="/assets/marker.png" alt="验证图片" width="16" height="16"></p>"""

# 动态页：正文由 <script> 在浏览器运行时注入。服务端返回的静态 HTML 里，
# 容器是空的、正文一个字都没有——这正是本页要验证的性质（抓取端是否执行 JS）。
# 注意 "MOCK-WEB-MARKER: dynamic" 这个字面量确实出现在 <script> 里，因此断言不能写成
# "响应体里搜不到它"（那样恒为假）。正确写法是**剥掉 <script> 之后**再搜（见冒烟脚本）。
DYNAMIC_BODY = """<h1>动态渲染页</h1>
<div id="content"></div>
<script>
  // 正文只在浏览器执行 JS 之后才会出现。
  document.getElementById('content').innerHTML =
    '<p>MOCK-WEB-MARKER: dynamic</p>' +
    '<p>如果你在知识库分块里看到了这句话，说明抓取端执行了 JavaScript，' +
    '即它并不是纯静态 HTML 抓取。</p>';
</script>"""

GBK_BODY = """<h1>字符编码验证页</h1>
<p>MOCK-WEB-MARKER: gbk</p>
<p>本页以 GBK 编码落盘，并由 _site.json 清单强制指定 Content-Type 为 text/html; charset=gbk。</p>
<p>如果 FastGPT 抓取后中文出现乱码，说明它没有采纳响应头里的 charset，而是按 UTF-8 硬解了；如果中文正常，说明编码链路是通的。</p>
<p>本页的验证标记是纯 ASCII，任何单字节编码都能解出来，因此不能用它判断编码是否正确——必须用中文标题来判断。</p>"""


def page_specs() -> list[dict]:
    """页面清单。`slug` 决定验证标记，`selector` 为空表示建议留空。"""
    return [
        {
            "path": "/basic.html",
            "slug": "basic",
            "title": "基础正文页",
            "verify": "基线：能否抓到页面、能否转成 Markdown、中文是否乱码",
            "selector": "",
            "charset": "utf-8",
            "body": BASIC_BODY,
        },
        {
            "path": "/with-selector.html",
            "slug": "with-selector",
            "title": "选择器验证页",
            "verify": "选择器：留空取整页（含三段噪音）vs 填 .main-content 只取正文",
            "selector": ".main-content",
            "charset": "utf-8",
            "body": SELECTOR_BODY,
        },
        {
            "path": "/elements.html",
            "slug": "elements",
            "title": "元素保真页",
            "verify": "HTML→Markdown 保真度：标题/列表/表格/代码块/引用/链接/图片是否丢结构",
            "selector": "",
            "charset": "utf-8",
            "body": ELEMENTS_BODY,
        },
        {
            "path": "/dynamic.html",
            "slug": "dynamic",
            "title": "动态渲染页",
            "verify": "静态抓取边界：正文由 JS 注入，预期只拿到空壳",
            "selector": "",
            "charset": "utf-8",
            "body": DYNAMIC_BODY,
        },
        {
            "path": "/gbk.html",
            "slug": "gbk",
            "title": "字符编码验证页",
            "verify": "字符编码：GBK 页面的中文是否乱码",
            "selector": "",
            "charset": "gbk",
            "body": GBK_BODY,
        },
    ]


def html_doc(title: str, body: str, *, charset: str = "utf-8", extra_head: str = "") -> str:
    """统一的 HTML 外壳。

    `<meta charset>` 必须与落盘编码一致：GBK 页若在 meta 里写 utf-8，浏览器会按 UTF-8
    解码 GBK 字节而显示乱码——而响应头里的 charset 才是给抓取端看的，两者不一致时
    不同客户端可能各按各的来，制造出难以复现的差异。
    """
    return (
        "<!DOCTYPE html>\n"
        '<html lang="zh-CN">\n'
        "<head>\n"
        f'<meta charset="{charset}">\n'
        f"<title>{title}</title>\n"
        f"{extra_head}"
        "</head>\n"
        "<body>\n"
        f"{body}\n"
        "</body>\n"
        "</html>\n"
    )
```

- [ ] **Step 3: 创建 `backend/tools/mock_site_server.py`（本任务只写生成部分）**

```python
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
from datetime import datetime
from pathlib import Path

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
    # 清单落盘后会被读回作为路由表（见 Task 2 的 create_app）：让磁盘成为唯一真相源，
    # 用户手改清单或手工投放页面时，服务端行为与磁盘状态一致，不需要重启。
    (root / MANIFEST_NAME).write_bytes(
        json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    )
    return manifest
```

- [ ] **Step 4: 跑离线验证，确认生成结果正确**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/backend/tools" && python -c "
import json, tempfile, shutil
from pathlib import Path
import mock_site_server as srv

tmp = Path(tempfile.mkdtemp())
try:
    root = tmp / 'www'
    m = srv.build_site(root, '单测站点')
    assert len(m['pages']) == 5, m['pages']
    # 五个页面文件都落盘了
    for p in m['pages']:
        f = root / p['path'].lstrip('/')
        assert f.is_file(), f
    # GBK 页的字节确实不是 UTF-8，且按 GBK 解得回中文
    raw = (root / 'gbk.html').read_bytes()
    try:
        raw.decode('utf-8'); raise AssertionError('gbk.html 居然能被 UTF-8 解码')
    except UnicodeDecodeError:
        pass
    assert '\u5b57\u7b26\u7f16\u7801\u9a8c\u8bc1\u9875' in raw.decode('gbk')
    # 动态页的静态 HTML 里，正文容器是空的
    dyn = (root / 'dynamic.html').read_text(encoding='utf-8')
    assert '<div id=\"content\"></div>' in dyn
    # 清单已落盘且可读回
    disk = json.loads((root / srv.MANIFEST_NAME).read_text(encoding='utf-8'))
    assert disk['site_name'] == '单测站点'
    # 再跑一次是幂等的（确定性）
    assert srv.build_site(root, '单测站点')['pages'] == m['pages']
    print('OK pages=%d bytes(gbk)=%d' % (len(m['pages']), len(raw)))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
"
```

预期：`OK pages=5 bytes(gbk)=...`

- [ ] **Step 5: 提交**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
git add backend/tools/mock_site_data.py backend/tools/mock_site_server.py
git commit -m "feat(mock-site): 页面内容与确定性生成"
```

---

### Task 2: HTTP 层 —— 常量端点 / 首页 / 静态服务 / 路径守卫

**Files:**
- Modify: `backend/tools/mock_site_server.py`

- [ ] **Step 1: 先写验证命令（此刻必然失败的 HTTP 请求）**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/backend/tools" && python -c "
import tempfile, shutil, threading, time, urllib.request
from pathlib import Path
import mock_site_server as srv
print('create_app 存在:', hasattr(srv, 'create_app'))
"
```

预期：`create_app 存在: False`（本任务要实现它）

- [ ] **Step 2: 在 `mock_site_server.py` 末尾追加 HTTP 层**

在 `build_site` 之后追加以下内容（文件顶部 `from pathlib import Path` 之后需补上
`import threading`、`import time`、`from collections import deque`、`from fastapi import FastAPI, HTTPException, Request`、
`from fastapi.responses import HTMLResponse, PlainTextResponse, Response`）：

```python
# ══════════════════════════════════════════════════════════════════════
# 运行时全局状态（由 create_app 在启动时注入）
# ══════════════════════════════════════════════════════════════════════

_DATA_ROOT: Path | None = None
_SITE_NAME = ""
_MANIFEST: dict = {}


def resolve_path(raw: str) -> Path | None:
    """把请求路径解析为站点根下的真实文件；越界或非法返回 None。

    静态文件服务最经典的一个洞就是 `../` 穿越，而朴素做法（`os.path.join(root, raw)`）
    挡不住：Windows 上 `C:foo`、`\\\\server\\share`、以及 `..\\..\\` 都能绕过。这里走
    「拒绝反斜杠与 NUL → 拆段 → 拒绝 `..` → 拼接 → resolve 后做归属校验」四步。

    归属校验必须放在 resolve() **之后**：root 自身可能是符号链接（Linux 上很常见），
    拿未解析的 root 去比会把合法路径误判成越界。反过来，只做字符串前缀比较
    （`str(p).startswith(str(root))`）也是错的——`/srv/www-evil` 恰好以 `/srv/www` 为前缀，
    这种写法会放行它。故用 `root in candidate.parents` 做真正的层级判断。
    """
    assert _DATA_ROOT is not None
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
    rel = "/" + target.relative_to(_DATA_ROOT).as_posix()  # type: ignore[arg-type]
    for page in _MANIFEST.get("pages", []):
        if page["path"] == rel:
            return page["content_type"]
    return _EXT_CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")


def render_index(manifest: dict, base_url: str) -> str:
    """目录首页。请求时渲染，故表格里的 URL 一定与访问者实际使用的地址一致。"""
    rows = []
    for page in manifest["pages"]:
        url = base_url.rstrip("/") + page["path"]
        selector = page["suggest_selector"] or "（留空）"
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
        f"<h1>{manifest['site_name']} — Mock 站点</h1>\n"
        "<p>下面是本站点提供的网页验证页。在 FastGPT 的"
        "<strong>通用知识库 → 新建集合 → 网页链接</strong>里，把某一行「完整 URL」"
        "粘进去即可验证；「建议选择器」列填进选择器输入框。</p>\n"
        '<table border="1" cellpadding="6">\n'
        "<tr><th>页面</th><th>完整 URL</th><th>验证标记</th><th>验证点</th>"
        "<th>建议选择器</th></tr>\n"
        + "\n".join(rows)
        + "\n</table>\n"
        f"<p>页面生成于 {manifest['generated_at']}。本页地址由请求时的 Host 推出，"
        "因此用哪个 IP 访问、这里就显示哪个 IP。</p>"
    )
    return html_doc("Mock 站点目录", body)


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
    _MANIFEST = build_site(_DATA_ROOT, site_name)

    app = FastAPI(title=_SERVICE, version=_VERSION)

    # ── 就绪/兼容健康检查（mock_manager 与运维用） ──
    @app.get("/health")
    async def health():
        return {"status": "ok", "service": _SERVICE, "site_name": _SITE_NAME}

    @app.get("/api/health")
    async def api_health():
        return {"status": "ok", "page_count": len(_MANIFEST["pages"]) + 1}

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
            "page_count": len(_MANIFEST["pages"]) + 1,
            "pages": _MANIFEST["pages"],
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
```

- [ ] **Step 3: 跑 HTTP 层验证**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/backend/tools" && python -c "
import tempfile, shutil, threading, time, urllib.request, urllib.error
from pathlib import Path
import uvicorn
import mock_site_server as srv

tmp = Path(tempfile.mkdtemp())
root = tmp / 'www'
try:
    app = srv.create_app(data_dir=str(root), site_name='单测站点')
    import socket
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    cfg = uvicorn.Config(app, host='127.0.0.1', port=port, log_level='error')
    server = uvicorn.Server(cfg)
    t = threading.Thread(target=server.run, daemon=True); t.start()
    base = f'http://127.0.0.1:{port}'
    for _ in range(50):
        try:
            urllib.request.urlopen(base + '/health', timeout=1); break
        except Exception:
            time.sleep(0.1)
    else:
        raise AssertionError('服务未就绪')

    def get(path):
        try:
            with urllib.request.urlopen(base + path, timeout=3) as r:
                return r.status, r.read(), r.headers.get('Content-Type', '')
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers.get('Content-Type', '')

    st, body, _ = get('/health'); assert st == 200 and b'ok' in body
    st, body, _ = get('/api/health'); assert b'\"page_count\": 6' in body or b'\"page_count\":6' in body, body
    st, body, ct = get('/gbk.html')
    assert st == 200 and 'charset=gbk' in ct.lower(), ct
    st, body, _ = get('/basic.html'); assert st == 200 and b'MOCK-WEB-MARKER: basic' in body
    st, body, _ = get('/assets/marker.png'); assert st == 200 and body[:8] == b'\x89PNG\r\n\x1a\n'
    st, body, _ = get('/robots.txt'); assert st == 200 and b'Allow: /' in body
    st, body, _ = get('/'); assert st == 200 and b'/with-selector.html' in body
    # 路径穿越：URL 里带 .. 时，requests/urllib 会先规范化，故直接测解析函数
    assert srv.resolve_path('../secret.txt') is None
    assert srv.resolve_path('/etc/passwd') is None
    assert srv.resolve_path('basic.html') is not None
    st, _, _ = get('/nope.html'); assert st == 404
    server.should_exit = True; t.join(timeout=5)
    print('OK HTTP 层全部断言通过')
finally:
    shutil.rmtree(tmp, ignore_errors=True)
"
```

预期：`OK HTTP 层全部断言通过`

- [ ] **Step 4: 提交**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
git add backend/tools/mock_site_server.py
git commit -m "feat(mock-site): HTTP 层（常量端点/首页/静态服务/路径守卫）"
```

---

### Task 3: 抓取留痕 + 命令行入口

**Files:**
- Modify: `backend/tools/mock_site_server.py`

**说明：** 留痕是本功能最重要的观测面——`User-Agent` 字段能唯一地暴露"FastGPT 的抓取端是谁"（`axios/...` / `node-fetch/...` / 独立爬虫 UA），这一条信息无法从页面内容反推出来。

- [ ] **Step 1: 追加留痕缓冲与快照函数**

在 `create_app` 之前追加：

```python
# ══════════════════════════════════════════════════════════════════════
# 抓取留痕：进程内环形缓冲（最近 200 条）+ 路径计数
# ══════════════════════════════════════════════════════════════════════

_LOG_MAX = 200
_logs: deque = deque(maxlen=_LOG_MAX)
_log_counts: dict[str, int] = {}
# 计数与缓冲都会被并发请求（多个 FastAPI worker 线程）改写，且 /log 会边读边写。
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
```

- [ ] **Step 2: 在 `create_app` 内注册留痕中间件**

在 `app = FastAPI(title=_SERVICE, version=_VERSION)` 之后、第一个路由之前插入：

```python
    @app.middleware("http")
    async def _access_log(request: Request, call_next):
        start = time.monotonic()
        response = await call_next(request)
        elapsed = int((time.monotonic() - start) * 1000)
        ua = request.headers.get("user-agent", "")
        referer = request.headers.get("referer", "")
        # content-length 由 Starlette 在我们这里用的 Response 上一定存在；用 `or 0` 兜底是
        # 为了将来换成流式响应时不炸（那时该头可能缺失）。
        size = int(response.headers.get("content-length") or 0)
        # 404 也要记：它同样是"抓取端确实来过这个路径"的证据，只是没命中文件。
        # 失败请求不记录，就无法区分"没抓"和"抓错了路径"。
        log_call(request.method, request.url.path, ua, referer,
                 response.status_code, size, elapsed)
        print(f"{request.method} {request.url.path} {response.status_code} {size}B "
              f"{elapsed}ms ua={ua or '-'}", flush=True)
        return response
```

- [ ] **Step 3: 追加命令行入口**

在文件末尾追加：

```python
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
```

- [ ] **Step 4: 验证入口与留痕**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/backend/tools" && python -c "
import socket, subprocess, sys, tempfile, time, json, shutil, urllib.request, os
from pathlib import Path

tmp = Path(tempfile.mkdtemp()); root = tmp / 'www'
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
base = f'http://127.0.0.1:{port}'
os.environ['no_proxy'] = '127.0.0.1'
p = subprocess.Popen([sys.executable, 'mock_site_server.py', '--host', '127.0.0.1',
                      '--port', str(port), '--site-name', '单测站点',
                      '--data-dir', str(root)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
try:
    for _ in range(60):
        try:
            urllib.request.urlopen(base + '/health', timeout=1); break
        except Exception: time.sleep(0.2)
    else: raise AssertionError('未就绪')
    # 用自定义 UA 抓三页，其中一页 404
    for path, ua in [('/basic.html', 'probe-agent/9.9'), ('/elements.html', 'probe-agent/9.9'), ('/nope.html', 'probe-agent/9.9')]:
        req = urllib.request.Request(base + path, headers={'User-Agent': ua})
        try: urllib.request.urlopen(req, timeout=3)
        except Exception: pass
    d = json.loads(urllib.request.urlopen(base + '/log', timeout=3).read())
    assert d['count'] >= 3, d
    assert any(e['ua'] == 'probe-agent/9.9' for e in d['entries']), '留痕没有记下 UA'
    assert any(e['status'] == 404 for e in d['entries']), '404 没有被留痕'
    assert d['counts'].get('/basic.html', 0) >= 1
    assert json.loads(urllib.request.urlopen(base + '/config', timeout=3).read())['site_name'] == '单测站点'
    print('OK 入口与留痕断言通过；count=%d counts=%s' % (d['count'], d['counts']))
finally:
    p.terminate(); p.wait(timeout=10); shutil.rmtree(tmp, ignore_errors=True)
"
```

预期：`OK 入口与留痕断言通过；count=... counts={...}`

- [ ] **Step 5: 提交**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
git add backend/tools/mock_site_server.py
git commit -m "feat(mock-site): 抓取留痕与命令行入口"
```

---

### Task 4: 服务端契约冒烟脚本

**Files:**
- Create: `scripts/smoke_mock_site_server.sh`

**说明：** 本脚本是 Task 1-3 的**全量契约回归**，也是本仓库对「服务端契约」的唯一测试载体（无 pytest）。风格严格对齐 `scripts/smoke_mock_file_server.sh`：自动取空闲端口、就绪靠身份校验而非计时、每条断言配一句"哪种改法会让这行退化成正恒真"。

- [ ] **Step 1: 先建立"失败基线"**

先跑一次不存在的脚本，确认当前状态：

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV" && bash scripts/smoke_mock_site_server.sh 2>&1 | head -3
```

预期：`bash: scripts/smoke_mock_site_server.sh: No such file or directory`

- [ ] **Step 2: 创建脚本**

```bash
#!/usr/bin/env bash
# Mock 站点 Server 契约冒烟：起服务 → 打全部端点 → 断言 → 停服务。
# 用法: bash scripts/smoke_mock_site_server.sh [PORT]   （省略 PORT 时自动取一个空闲端口）
set -uo pipefail

# 默认取空闲端口而不写死：写死端口是「孤儿实例冒充本次服务」的主因——任何一次异常退出
# 留下的孤儿都会长期占着那个端口。显式传 PORT 仍以其为准（便于复现某个端口上的行为）。
PORT="${1:-$(python -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()")}"
# 每次运行一个唯一的站点名：就绪判定靠它证明「应答者确实是本次拉起的进程」。
SITE_NAME="smoke-site-$$-${RANDOM}"
BASE="http://127.0.0.1:${PORT}"
# 公司代理环境下 curl 会把 127.0.0.1 也送去代理，导致各项断言全部无端失败
export no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost"
# 探活类 curl 必须带超时：被探测方可能是「accept 了但永不回应」的进程
# （裸 TCP listener 就是这样），没有超时会让整个脚本永远挂住。
PROBE_CURL="curl -sf --connect-timeout 2 --max-time 3"
# 断言行行的 curl 也必须带超时，理由同上。
CURL="curl -s --connect-timeout 2 --max-time 10"
# 临时目录必须取 Windows 形式再交给 python：Git Bash 的 mktemp -d 给出 /tmp/tmp.XXXX，
# 而 bash 的 /tmp 与 Windows python 的 /tmp 指向不同物理目录，脚本会「断言全绿」却在另一个
# 盘上每次运行泄漏一棵目录树（cleanup 删的是 bash 那份）。
DATA_DIR="/tmp/mocksite-smoke-$$"
# trap 必须在建目录**之前**注册：否则下面 pwd -W 缺失时的 exit 1 会绕过 trap。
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
DATA_DIR_WIN="$(cd "$DATA_DIR" && pwd -W)"
# pwd -W 是 MSYS/Git Bash 的扩展；GNU/Linux 的 pwd 不支持它会失败、DATA_DIR_WIN 变空，
# 服务端就会拿到被错误改写的绝对路径并被 build_site 清空重建——宁可在此直接拒绝。
[ -n "$DATA_DIR_WIN" ] || { echo "❌ 本脚本需在 Git Bash / MSYS 下运行（依赖 pwd -W）"; exit 1; }
# curl 丢弃响应体的输出目标不能用 /dev/null：一旦调用方导出了 MSYS_NO_PATHCONV，
# curl 会把 /dev/null 当字面量路径而打不开（退出码 23），但 -w 的 http_code 照常打印，
# 于是「curl | grep 命中」的管道仍判失败、断言无端变红。承重的是**路径必须是 Windows 形式**。
CURL_SINK="$DATA_DIR_WIN/curl-sink"
# ROOT 同样取 Windows 形式：MSYS 的 /d/... 在 MSYS_NO_PATHCONV=1 时不会被改写，
# Windows python 会解析成 D:\d\... 并报 can't open file。
ROOT="$(cd "$(dirname "$0")/.." && pwd -W)"
PASS=0; FAIL=0

check() { # check <名称> <期望> <实际>
  if [ "$2" = "$3" ]; then echo "  ✅ $1"; PASS=$((PASS+1));
  else echo "  ❌ $1 — 期望 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

# 内联 python 一律只写 ASCII：Windows 上 `python -c` 的命令行编码取决于系统代码页，
# 把中文写进 -c 的字符串里可能被转成 GBK 或问号。需要中文时用 \uXXXX 转义，
# stdout 一律打印 True/False，由 check 比对。
jq_get() { python -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

echo "启动 Mock 站点 Server @ ${BASE} ..."
# 端口预检：显式指定端口时，该端口上可能还留着上次异常退出的孤儿。不预检的话，下面各项
# 断言会全部打在孤儿身上并报「全绿」，而本次拉起的进程其实早已因端口占用退出。
$PROBE_CURL "$BASE/health" >/dev/null 2>&1 && {
  echo "❌ ${BASE} 已有服务在应答（端口被占），本次冒烟结果不可信；请先释放该端口或省略 PORT"; exit 1; }

python "$ROOT/backend/tools/mock_site_server.py" \
  --host 127.0.0.1 --port "$PORT" --site-name "$SITE_NAME" \
  --data-dir "$DATA_DIR_WIN/site/www" > "$DATA_DIR/server.log" 2>&1 &
SRV_PID=$!

# 就绪 = 身份校验，而不是计时侥幸。只看「端口上有人应答 /health」无法区分本次拉起的进程与
# 抢占同端口者：实测首次应答到达时我们的进程可能尚未走到 bind，稍后才死于端口占用，
# 而那一刻 kill -0 仍返回成功。用本次运行唯一的站点名证明应答者身份。
probe_site_name() {
  $PROBE_CURL "$BASE/health" 2>/dev/null \
    | python -c "import sys,json;print(json.load(sys.stdin).get('site_name',''))" 2>/dev/null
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
check "/health status" "ok" "$($CURL "$BASE/health" | jq_get "d['status']")"
# page_count 断言成 6（5 个静态页 + 动态渲染的首页）：若哪天首页忘了算进去，
# 这里会立刻变红，而不是等到用户发现首页上的 URL 少了一行。
check "/api/health 页面数" "6" "$($CURL "$BASE/api/health" | jq_get "d['page_count']")"
check "/config 页面数" "6" "$($CURL "$BASE/config" | jq_get "d['page_count']")"
check "/config 采纳 --site-name" "$SITE_NAME" "$($CURL "$BASE/config" | jq_get "d['site_name']")"
# robots.txt 的放行必须断言：它存在的唯一理由就是排除「被 robots 拦了」这个干扰变量，
# 若它其实禁止抓取，等于给验证埋了一个反向的坑，而页面上完全看不出来。
check "robots.txt 放行" "True" \
  "$($CURL "$BASE/robots.txt" | grep -q 'Allow: /' && echo True || echo False)"

echo "六个页面可达"
for p in / /basic.html /with-selector.html /elements.html /dynamic.html /gbk.html; do
  check "GET $p → 200" "200" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE$p")"
done

echo "正文与验证标记"
check "basic 含标记" "True" \
  "$($CURL "$BASE/basic.html" | grep -q 'MOCK-WEB-MARKER: basic' && echo True || echo False)"
# 噪音与正文必须分别落在各自的容器里：只断言「三段噪音文字存在」是不够的——
# 那样把正文也一并塞进 nav 里照样全绿，而选择器场景恰恰依赖"正文在 main-content 内"。
check "selector 三段噪音齐全" "3" \
  "$($CURL "$BASE/with-selector.html" | grep -o 'NOISE-START' | wc -l | tr -d ' ')"
check "selector 正文在 main-content 内" "True" \
  "$($CURL "$BASE/with-selector.html" \
     | python -c "
import re,sys
h = sys.stdin.buffer.read().decode('utf-8')
m = re.search(r'(?s)<div class=\"main-content\">(.*?)</div>', h)
print('True' if m and 'MOCK-WEB-MARKER: with-selector' in m.group(1) else 'False')
")"
# 元素齐全：逐个断言而不是只看总数。只数标签个数的话，把 table 写成 div 也能凑够数量。
for tag in '<h1>' '<h2>' '<h3>' '<h4>' '<ul>' '<ol>' '<table>' '<pre>' '<code>' '<blockquote>' '<a href=' '<img '; do
  check "elements 含 $tag" "True" \
    "$($CURL "$BASE/elements.html" | grep -qF "$tag" && echo True || echo False)"
done
check "elements 图片真实可取" "200" \
  "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/assets/marker.png")"
# 动态页：断言"剥掉 <script> 之后正文标记不存在"。
# 不能写成"响应体里搜不到标记"——标记字面量就在 <script> 源码里，那样写恒为假（实测）。
# 也不能只断言"容器存在"——容器里塞满静态正文同样能通过，而那正好推翻了本页的验证点。
check "dynamic 静态壳中无正文" "True" \
  "$($CURL "$BASE/dynamic.html" | python -c "
import re,sys
h = sys.stdin.buffer.read().decode('utf-8')
print('True' if 'MOCK-WEB-MARKER: dynamic' not in re.sub(r'(?is)<script.*?</script>', '', h) else 'False')
")"
check "dynamic 正文容器为空" "True" \
  "$($CURL "$BASE/dynamic.html" | grep -qF '<div id="content"></div>' && echo True || echo False)"

echo "字符编码"
check "gbk 响应头 charset" "gbk" \
  "$($CURL -o "$CURL_SINK" -D - "$BASE/gbk.html" | tr -d '\r' \
     | awk -F': ' 'tolower($1)=="content-type"{print tolower($2)}' \
     | grep -o 'charset=[^;]*' | cut -d= -f2)"
# 用**中文标题**判断编码，不能用 MOCK-WEB-MARKER：标记是纯 ASCII，任何单字节编码都能解出来，
# GBK/UTF-8 写错时它照样命中——那样本行就退化成了恒真断言（实测如此）。
check "gbk 按 GBK 可还原中文标题" "True" \
  "$(python -c "
raw = open(r'$CURL_SINK','rb').read()
print('True' if '\u5b57\u7b26\u7f16\u7801\u9a8c\u8bc1\u9875' in raw.decode('gbk') else 'False')
")"
check "gbk 按 UTF-8 解码会失败" "True" \
  "$(python -c "
raw = open(r'$CURL_SINK','rb').read()
try:
    raw.decode('utf-8'); print('False')
except UnicodeDecodeError: print('True')
")"

echo "抓取留痕"
check "留痕有记录" "True" "$($CURL "$BASE/log" | jq_get "len(d['entries'])>0")"
# UA 是本功能最重要的一个字段：它唯一地暴露抓取端身份。断言它被记下来，
# 而不是只看条数——条数对了但 ua 恒为 '-' 的话，这条留痕就失去了核心价值。
check "留痕含 User-Agent" "True" \
  "$($CURL "$BASE/log" | jq_get "any(e['ua'] not in ('', '-') for e in d['entries'])")"
check "留痕含 404 条目" "True" \
  "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/nope.html" >/dev/null; $CURL "$BASE/log" | jq_get "any(e['status']==404 for e in d['entries'])")"

echo "路径守卫与人工投放"
# 路径穿越：只断言 403/404 是弱断言——目标不存在时即便守卫被删也只会 404。
# 故先在**站点根之外**放一个哨兵文件，再穿越到它：守卫在则拒绝，守卫失效则会把根外文件
# 读出来（200）。「根外文件不得泄漏」才是这里真正要守的性质。
# --path-as-is 是承重的：去掉它 curl 会先规范化掉 `..`，请求变成根内真实路径，本项立刻
# 退化成恒真的空断言。
echo "decoy-outside-root" > "$DATA_DIR_WIN/site/www-sentinel-outside.txt"
check "路径穿越不泄漏根外文件" "True" \
  "$($CURL --path-as-is -o "$CURL_SINK" -w '%{http_code}' "$BASE/../www-sentinel-outside.txt" \
     | grep -qE '^(403|404)$' && echo True || echo False)"
check "反斜杠路径被拒" "404" "$($CURL -o "$CURL_SINK" -w '%{http_code}' --path-as-is "$BASE/..%5Cwww-sentinel-outside.txt")"
# 人工投放：往站点根里丢一个不在清单里的文件，它应当按扩展名兜底正常返回。
# 这一项同时证明了 --data-dir 确实被采纳——若服务端忽略该参数、另建了一棵树，
# 这个文件不可能被访问到。
echo "<html><body>manual</body></html>" > "$DATA_DIR_WIN/site/www/manual.html"
check "人工投放的页面可访问" "200" "$($CURL -o "$CURL_SINK" -w '%{http_code}' "$BASE/manual.html")"
check "人工投放的页面按扩展名给类型" "html" \
  "$($CURL -o "$CURL_SINK" -D - "$BASE/manual.html" | tr -d '\r' \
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
```

- [ ] **Step 3: 授权并运行**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV" && chmod +x scripts/smoke_mock_site_server.sh && bash scripts/smoke_mock_site_server.sh
```

预期：全部 ✅，末行 `════ 通过 N 项，失败 0 项 ════`（N 为 30 上下）

- [ ] **Step 4: 做一次变异对照，确认脚本不是"恒绿"**

把 GBK 页故意改成 UTF-8 落盘，重跑，确认 `gbk 按 GBK 可还原中文标题` 与 `gbk 按 UTF-8 解码会失败` **转红**，然后改回：

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
# 变异：把 GBK 页按 UTF-8 落盘（模拟 write_text 那个坑）
sed -i 's/target.write_bytes(doc.encode(spec\["charset"\]))/target.write_bytes(doc.encode("utf-8"))/' backend/tools/mock_site_server.py
bash scripts/smoke_mock_site_server.sh 2>&1 | grep -E 'gbk|════'
# 期望：两条 gbk 编码断言都是 ❌
git checkout backend/tools/mock_site_server.py   # 复原
```

预期：变异状态下两条 gbk 编码断言变红；复原后重跑全绿

- [ ] **Step 5: 提交**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
git add scripts/smoke_mock_site_server.sh
git commit -m "test(mock-site): 服务端契约冒烟脚本"
```


### Task 5: `mock_manager.py` 新增第 4 个 kind `site`

**Files:**
- Modify: `backend/app/mock_manager.py`（docstring、脚本常量表、`_SITES_DIR`、`site_dir()`、`status_site/start_site/stop_site`、`_start_locked` 的 site 分支、`_START_FN`/`_STOP_FN`/`_DATA_DIRS`、`teardown_kind`、`reconcile_mock_servers`）

本任务是整个后端的地基：`site` 只是既有 kind 泛化机制的第 4 个实例，**不改任何既有 kind 的行为**。

- [ ] **Step 1: 更新模块 docstring 的 kind 清单**

把「三表独立」改为「四表独立」，前缀清单补 `mksite-`，对外函数清单补 `start_site / stop_site / status_site`，cfg 附加字段说明补 `site 额外有 name——作为站点首页标题透传`。

这一步不是装饰：`mock_manager` 的 docstring 是本模块唯一的"总目录"，kind 数量、前缀、对外函数三处都写在同一段里；只加代码不改它，下一个读这段的人会以为只有三类。

- [ ] **Step 2: 登记脚本路径与 kind 信息**

```python
SITE_SCRIPT = _BACKEND_DIR / "tools" / "mock_site_server.py"

# 托管进程按 kind 区分：脚本路径 / argv 识别串 / pidfile·日志前缀
_KIND_INFO: dict[str, dict] = {
    "llm":   {"script": str(MOCK_SCRIPT), "tag": "mock_llm_server.py",  "pfx": "mock"},
    "tools": {"script": str(TOOL_SCRIPT), "tag": "mock_tool_server.py", "pfx": "mktool"},
    "files": {"script": str(FILE_SCRIPT), "tag": "mock_file_server.py", "pfx": "mkfile"},
    "site":  {"script": str(SITE_SCRIPT), "tag": "mock_site_server.py", "pfx": "mksite"},
}
```

`pfx` 必须是**新前缀** `mksite` 而不是复用 `mkfile`：pidfile 与日志文件名由 `pfx + id` 拼成，两个 kind 共用前缀时同 id 的配置会互相覆盖 pidfile，表现是「启动站点把文件库实例的状态改成了 stopped」——而这种串扰只在同 id 配置同时存在时才出现，极难复现。`tag` 是 argv 识别串，用于扫描孤儿进程时判断归属，同理必须唯一。

- [ ] **Step 3: 新增站点目录与 `site_dir()`**

```python
# Mock 站点页面根目录（每个实例独占一份，启动时清空重建）
_SITES_DIR = Path(
    os.environ.get("MOCK_SITES_DIR", str(_REPO_ROOT / "data" / "runtime" / "mocksites"))
)


def site_dir(cfg) -> Path:
    """该实例的站点根目录（www 子目录即 Web 根）。

    末级特意叫 www 而不是直接用 <id>：服务端启动时会对 --data-dir 做 rmtree 清空重建，
    多一层固定名就把"会被清空的那棵树"限定在一个语义明确的位置上（与 files_dir 的
    末级 `files` 同构）。pidfile 与运行日志都在 runtime_dir() 下，不在这一层，
    所以清空站点不会碰到它们。
    """
    return _SITES_DIR / str(cfg.id) / "www"
```

让服务端对 `--data-dir` 做 rmtree 是**故意**的设计：站点内容每次都从 `mock_site_data.py` 确定性重建，留着旧文件只会让「我改了页面但访问到的还是旧内容」这种问题出现。代价是 `--data-dir` 必须精确指向一棵可丢弃的树——这就是末级 `www` 存在的理由。

- [ ] **Step 4: 新增三个对外薄函数**

```python
def status_site(cfg) -> dict:
    """Mock 站点 Server 真实状态（kind=site）。"""
    return _status(cfg, "site")


def start_site(cfg) -> dict:
    """启动 Mock 站点 Server（kind=site）；site-name/data-dir 透传为 argv。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _start_locked(cfg, "site")


def stop_site(cfg) -> dict:
    """停止 Mock 站点 Server（kind=site）。"""
    lock = _locks[int(cfg.id)]
    with lock:
        return _stop_locked(cfg, "site")
```

- [ ] **Step 5: `_start_locked` 增加 site 分支**

在 `elif kind == "llm":` 之前插入（顺序无关，但要与其它分支放在同一段）：

```python
    elif kind == "site":
        # site-name 直接取配置名：它同时是站点首页标题，用户在浏览器里打开时
        # 一眼就能确认"我打的这个端口属于哪条配置"。空名回落默认值，避免出现空标题。
        extra_argv = [
            "--site-name", str(getattr(cfg, "name", "") or "") or "Mock 站点",
            "--data-dir", str(site_dir(cfg)),
        ]
```

`or "Mock 站点"` 不能省：`getattr(cfg, "name", "")` 在 name 为空串时返回空串，空串传给 argparse 是合法值，服务端会得到 `--site-name ""` 并渲染出空 `<h1>`。**注意 `or` 的位置**——必须先 `str(...)` 再 `or`，写成 `str(getattr(...) or "Mock 站点")` 才是等价的；这里写成 `str(...) or "Mock 站点"` 是因为 `str("")` 仍是 `""` 而 `"" or X` 得 X，两者效果相同。

- [ ] **Step 6: 登记启停函数表与数据目录表**

```python
# kind → 启动函数（新增 kind 时必须同步登记，否则 reconcile 会把该 kind 误分发给别的启动函数）
_START_FN = {"llm": start_mock, "tools": start_tool, "files": start_file, "site": start_site}

# kind → 停止函数（与 _START_FN 对称；通用 CRUD 删除配置前要用它按 kind 停实例）
_STOP_FN = {"llm": stop_mock, "tools": stop_tool, "files": stop_file, "site": stop_site}

# kind → 实例独占数据目录的根（删配置时整棵清掉）。
# 用表而不是在 teardown_kind 里写 `if kind == "files"` 这类判断：后者每加一个带数据目录的
# kind 就要改一次那个 if，漏改的表现是"配置删了、目录永远留着"，而且没人会立刻发现。
_DATA_DIRS = {"files": _FILES_DIR, "site": _SITES_DIR}
```

- [ ] **Step 7: `teardown_kind` 的数据目录清理由写死改为查表**

这是本任务**唯一一处改动既有逻辑**的地方：

```diff
-    if kind == "files":
-        # 实例独占的演示文件树目录 data/runtime/mockfiles/<id>，删除时一并清掉
-        shutil.rmtree(_FILES_DIR / str(cfg.id), ignore_errors=True)
+    root = _DATA_DIRS.get(kind)
+    if root is not None:
+        # 实例独占的数据目录 data/runtime/<...>/<id>，删除时一并清掉
+        shutil.rmtree(root / str(cfg.id), ignore_errors=True)
```

改法是**行为等价**的：`_DATA_DIRS["files"] is _FILES_DIR`，故 `files` 走的分支与原来完全相同。这一条要在提交前用下面的断言确认。

- [ ] **Step 8: `reconcile_mock_servers` 加入 site**

```diff
     if hasattr(m, "MockFile"):
         targets.append(("files", m.MockFile))
+    if hasattr(m, "MockSite"):
+        targets.append(("site", m.MockSite))
```

同时把 docstring 首行的表名清单补上 `mock_sites（site）`，并把注释里的「MockTool 尚未建模时」改成「新表尚未建模时」（原文把某个特定模型名写进了通用说明里）。

`hasattr` 守卫必须保留：`reconcile_mock_servers` 在 `MockSite` 建模之前就可能被调用（Task 6 尚未落地时），没有守卫会直接 `AttributeError` 让服务起不来。

- [ ] **Step 9: 本地验证 kind 表自洽**

`mock_manager` 是纯标准库模块，**本机可以直接 import**（不需要 fastapi/pydantic）：

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
# 本地没有 backend/venv（仓库约定：依赖不本地安装），故按有无 venv 二选一。
# 不用 `command -v python3` 探测：Windows 上 python3 常是 Microsoft Store 占位存根，
# 它"存在且可执行"，选中后只会打印一行商店提示然后失败。
PY=$([ -x backend/venv/bin/python ] && echo backend/venv/bin/python || echo python)
$PY -c "
import sys; sys.path.insert(0, 'backend')
from app import mock_manager as mm
assert set(mm._KIND_INFO) == {'llm','tools','files','site'}, mm._KIND_INFO
assert len({v['pfx'] for v in mm._KIND_INFO.values()}) == 4, '前缀必须互不相同'
assert len({v['tag'] for v in mm._KIND_INFO.values()}) == 4, 'argv 识别串必须互不相同'
assert set(mm._START_FN) == set(mm._KIND_INFO), '启停函数表必须覆盖全部 kind'
assert set(mm._STOP_FN) == set(mm._KIND_INFO)
assert mm._DATA_DIRS == {'files': mm._FILES_DIR, 'site': mm._SITES_DIR}
assert mm.SITE_SCRIPT.name == 'mock_site_server.py' and mm.SITE_SCRIPT.exists()
print('OK 4 kinds, prefixes/tags unique, tables consistent')
"
```

预期：`OK 4 kinds, prefixes/tags unique, tables consistent`

这几条断言针对的正是本任务三类"漏改"：漏加 kind、前缀/识别串撞车、启停函数表没同步。`SITE_SCRIPT.exists()` 顺带确认 Task 1（服务端脚本）确实已经落地。

- [ ] **Step 10: 提交**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
git add backend/app/mock_manager.py
git commit -m "feat(mock-site): mock_manager 新增 site kind"
```

---

### Task 6: 数据模型与 schema

**Files:**
- Modify: `backend/app/models.py`（文件末尾追加 `MockSite`）
- Modify: `backend/app/schemas.py`（`MockFileResponse` 之后追加两个类）

- [ ] **Step 1: 追加 `MockSite` 模型**

```python
class MockSite(Base):
    """Mock 站点 Server 配置（FastGPT 通用知识库「网页链接」导入验证）

    比 MockFile 更薄：**没有任何站点专属字段**，只有名字/地址/备注/自愈四件套。
    原因是 FastGPT 的「网页链接」导入只需要一个 URL（+ 可选 CSS 选择器），其余全部由平台
    自动拼出——页面清单由服务端的 /config 端点回给平台，平台不存也不抄一份，
    避免"加了验证页却忘了改平台、界面上少一个可复制 URL"这种漂移。
    name 会作为站点首页标题透传（--site-name），便于在浏览器里确认端口归属。
    """
    __tablename__ = "mock_sites"
    __table_args__ = (
        UniqueConstraint("host", "port", name="uq_mock_sites_host_port"),
    )
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(Text, default="")                 # 配置名称（同时作为站点首页标题）
    host = Column(Text, default="0.0.0.0")          # 绑定 IP
    port = Column(Integer, default=19003)           # 端口（承接 19001 / 19002）
    description = Column(Text, default="")          # 备注
    keep_running = Column(Boolean, default=False)   # 崩溃自愈：=1 时由 reconcile 拉起
    creator = Column(Text, default="")
```

不需要新增 import：`Column/Integer/Text/Boolean/UniqueConstraint` 在文件头部已经全部导入（既有三个 Mock 模型用过）。

`UniqueConstraint` 是**在建表时生效**的数据库级约束，而 `crud.py` 里还有一层应用级校验（Task 7）。两层都要有：应用级给出可读的中文报错，数据库级兜住并发下"两个请求同时通过应用级检查"的竞态。

- [ ] **Step 2: 追加 schema**

```python
# ---------- MockSite ----------
class MockSiteCreate(BaseModel):
    name: str = ""
    host: str = "0.0.0.0"
    port: int = 19003
    description: str = ""
    keep_running: bool = False
    creator: str = ""


class MockSiteResponse(MockSiteCreate):
    id: int
    model_config = ConfigDict(from_attributes=True)
```

字段顺序与默认值**必须与模型列一一对应**：`_validate_mock_fields` 之外的通用路径会把 `MockSiteCreate` 的字段直接写进模型行，字段名对不上时表现为"保存成功但值丢了"。

- [ ] **Step 3: 验证模型可建表**

```bash
# 本地没有 sqlalchemy（依赖不本地安装），这条**必须在远端跑**：
ssh yangjh@10.109.96.128 'cd /home/yangjh/workspace/AI_Builder_ENV/backend && venv/bin/python -c "
import sys; sys.path.insert(0, \"\")
from sqlalchemy import create_engine, inspect
from app.models import Base, MockSite
e = create_engine(\"sqlite://\"); Base.metadata.create_all(e)
cols = {c[\"name\"] for c in inspect(e).get_columns(\"mock_sites\")}
assert cols == {\"id\",\"name\",\"host\",\"port\",\"description\",\"keep_running\",\"creator\"}, cols
uq = inspect(e).get_unique_constraints(\"mock_sites\")
assert any(set(c[\"column_names\"]) == {\"host\",\"port\"} for c in uq), uq
print(\"OK mock_sites 建表，列与 (host,port) 唯一约束齐备\")
"'
```

预期：`OK mock_sites 建表，列与 (host,port) 唯一约束齐备`

用**内存 SQLite 建表后回读 schema**，而不是只看类定义：断言的是"落到数据库里的样子"。唯一约束若漏写，本项立刻变红——而漏写唯一约束在应用级检查存在的前提下几乎不会在手工测试中暴露。

- [ ] **Step 4: 提交**

```bash
git add backend/app/models.py backend/app/schemas.py
git commit -m "feat(mock-site): 新增 MockSite 模型与 schema"
```

---

### Task 7: 通用 CRUD 登记

**Files:**
- Modify: `backend/app/routers/crud.py`（`TABLE_CONFIG`、`_MOCK_HOSTPORT_TABLES`、`_validate_mock_fields`）

登记之后，配置的增删改查**全部由既有通用 CRUD 提供**，不需要为本功能写一行 CRUD 代码。

- [ ] **Step 1: `TABLE_CONFIG` 登记 `mock_sites`**

```python
    "mock_sites": {
        "model": m.MockSite,
        "create_schema": s.MockSiteCreate,
        "response_schema": s.MockSiteResponse,
        "fields": ["name", "host", "port", "description", "keep_running", "creator"],
        "owner_field": "creator",
    },
```

`fields` 列表里**不含 `id`**（主键由数据库分配），且必须包含全部可写列——通用 CRUD 按这个列表挑字段落库，漏写某列的表现是"表单填了但没保存进去"。

- [ ] **Step 2: `_MOCK_HOSTPORT_TABLES` 登记 `mock_sites`**

```diff
-# 参与 (host, port) 唯一防重的 Mock 表（三种 mock 分表各自唯一，不跨表）
+# 参与 (host, port) 唯一防重的 Mock 表（各 mock 分表各自唯一，不跨表）
 # 值是对应的 mock_manager kind：删除配置时要按它停掉托管的实例进程。
-_MOCK_HOSTPORT_TABLES = {"mock_models": "llm", "mock_tools": "tools", "mock_files": "files"}
+_MOCK_HOSTPORT_TABLES = {
+    "mock_models": "llm", "mock_tools": "tools", "mock_files": "files", "mock_sites": "site",
+}
```

这个字典的**值**承担两个职责：① 删除配置时按 kind 调 `teardown_kind` 停实例并清数据目录；② 这里写错 kind 会让"删除站点配置"去停一个不存在的文件库实例，而**报错不会发生**（`teardown_kind` 对不存在的实例是幂等的），只会表现为"进程还活着"。故 Task 13 的 e2e 里专门有一条"删除后无进程残留"。

- [ ] **Step 3: `_validate_mock_fields` 明确放行 `mock_sites`**

在函数体末尾（`raise HTTPException` 的那些分支之后）追加：

```python
    # mock_sites 没有站点专属字段（页面清单由服务端 /config 回给平台），故无字段校验；
    # 上面的分支都不命中即直接返回。留这条注释是为了让"为什么这里没有它"有个明确答案，
    # 而不是看起来像漏写。
    if table_name == "mock_sites":
        return
```

这条 `if` 在**逻辑上是多余的**（函数走到末尾本来就返回），留着是为了让下一个人读到这里时不会怀疑是漏写。删掉它功能不变，但会失去这个说明位。

- [ ] **Step 4: 验证字典一致性**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
PY=$([ -x backend/venv/bin/python ] && echo backend/venv/bin/python || echo python)
$PY -c "
import ast, pathlib
src = pathlib.Path('backend/app/routers/crud.py').read_text(encoding='utf-8')
assert '"mock_sites": "site"' in src.replace("'", '"'), 'kind 登记缺失或写错'
print('OK crud 已把 mock_sites 登记为 kind=site')
"
```

预期：`OK crud 已把 mock_sites 登记为 kind=site`

用源码文本断言而不是 import：`crud.py` 依赖 fastapi/pydantic，本机装不上（仓库约定依赖只在远端装）。这里守的是一条**字符串级的对应关系**，文本断言完全够用。

- [ ] **Step 5: 提交**

```bash
git add backend/app/routers/crud.py
git commit -m "feat(mock-site): 通用 CRUD 登记 mock_sites"
```

---

### Task 8: 平台运维 API `routers/mock_sites.py`

**Files:**
- Create: `backend/app/routers/mock_sites.py`

- [ ] **Step 1: 写入完整文件**

**注意路径用连字符 `mock-sites`**（与 `/mock-files` 一致），而通用 CRUD 的表端点是下划线 `/api/mock_sites`。两套路径并存是既有约定，不是笔误——**前端与 e2e 脚本必须分别用对**，写混的症状是 `{"detail":"Method Not Allowed"}`（本功能实施时实际踩到过一次）。

````python
"""Mock 站点 Server 运行控制（镜像 mock_files.py）+ 页面清单 + 抓取留痕代理。

地址说明：提供给 FastGPT「网页链接」导入的 URL 需要"具体内网 IP"而非浏览器 host /
0.0.0.0 / 127.0.0.1，这里在 start / status 响应里用 get_host_ip() 探测平台所在内网 IP，
并把该 IP 与实例 /config 回的页面清单拼成**可直接复制的完整 URL**返回给前端。
「最近抓取」经 GET /mock-sites/{id}/log 由后端回环读取该实例 /log（避免跨域）。

与 mock_files 的唯一结构差异：本模块多一步"去实例取页面清单"。清单不在平台侧留副本，
是为了避免"服务端加了验证页、平台却少一条可复制 URL"这种无人会发现的漂移。
"""

import json
import urllib.request
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..auth import get_current_user
from .. import models as m
from .. import mock_manager as mm
from .mock_tools import get_host_ip  # 复用内网 IP 探测（纯函数，无副作用）

router = APIRouter()


def _loopback_host(cfg) -> str:
    host = cfg.host or "0.0.0.0"
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _fetch_pages(cfg, ip: str) -> list[dict]:
    """回环取该实例的页面清单，并给每页补上可复制的完整 URL。

    取不到就返回空列表而不是抛错：页面清单只是"方便用户复制"，实例本身是活的、
    页面照样能直接访问。为一个装饰性字段让整个 /status 失败，会把"实例正常但清单没读到"
    显示成"实例异常"，反而误导排查方向。
    """
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/config"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []
    base = f"http://{ip}:{int(cfg.port)}"
    pages = []
    for page in data.get("pages", []):
        pages.append({**page, "url": base + page.get("path", "")})
    return pages


def _decorate(st: dict, cfg) -> dict:
    """运行中补充分发配置所需字段：绑定 host/port + 探测内网 IP + 页面清单。"""
    if st.get("running"):
        ip = get_host_ip()
        st["host"] = cfg.host
        st["port"] = int(cfg.port)
        st["ip"] = ip
        st["scheme"] = "http"
        st["home_url"] = f"http://{ip}:{int(cfg.port)}/"
        st["pages"] = _fetch_pages(cfg, ip)
    return st


@router.get("/mock-sites/status/all")
def get_all_status(
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询所有 Mock 站点配置的真实运行状态（仅返回运行中的，契约与 mock-files 一致）"""
    result = {}
    for cfg in db.query(m.MockSite).all():
        st = mm.status_site(cfg)
        if st["running"]:
            result[str(cfg.id)] = _decorate(st, cfg)
    return result


@router.get("/mock-sites/{config_id}/status")
def get_status(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """查询单个 Mock 站点 Server 真实运行状态（运行中附带可复制 URL 与页面清单）"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    return _decorate(mm.status_site(cfg), cfg)


@router.post("/mock-sites/{config_id}/start")
def start_site(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """启动 Mock 站点 Server：就绪(/health)后才算成功，失败如实报错"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    try:
        result = mm.start_site(cfg)
    except mm.MockError as e:
        raise HTTPException(status_code=e.status, detail=e.message)
    # start 已确认 running；补上探测内网 IP 与页面清单供前端直接复制
    ip = get_host_ip()
    result["ip"] = ip
    result["scheme"] = "http"
    result["home_url"] = f"http://{ip}:{int(cfg.port)}/"
    result["pages"] = _fetch_pages(cfg, ip)
    return result


@router.post("/mock-sites/{config_id}/stop")
def stop_site(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """停止 Mock 站点 Server：通过 pidfile/进程扫描拿到真实 pid 再发信号"""
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    try:
        return mm.stop_site(cfg)
    except mm.MockError as e:
        raise HTTPException(status_code=e.status, detail=e.message)


@router.get("/mock-sites/{config_id}/log")
def get_log(
    config_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(get_current_user),
):
    """读取实例「最近抓取」：进程存活时后端回环 fetch 该实例 /log（无跨域）。

    这份留痕是本功能最重要的观测面——User-Agent 字段唯一地暴露了 FastGPT 抓取端的身份。
    """
    cfg = db.query(m.MockSite).get(config_id)
    if not cfg:
        raise HTTPException(status_code=404, detail="Mock 站点配置不存在")
    st = mm.status_site(cfg)
    if not st["running"]:
        return {"running": False, "message": "实例未运行，无日志", "entries": [], "counts": {}}
    url = f"http://{_loopback_host(cfg)}:{int(cfg.port)}/log"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return {"running": True, "message": f"读取日志失败: {e}", "entries": [], "counts": {}}
    return {"running": True, **data}
````

三个设计要点：

1. **`_fetch_pages` 失败返回空列表而不抛错**。页面清单只是"方便复制 URL"的装饰；实例本身是活的、页面照样能直接访问。为一个装饰字段让整个 `/status` 失败，会把"实例正常但清单没读到"显示成"实例异常"，反而误导排查方向。
2. **`/config` 走回环地址**（`_loopback_host`）。平台与实例同机，用 `127.0.0.1` 取清单比走内网 IP 少一层网络依赖；`0.0.0.0` 不能直接访问，故必须替换。
3. **给 FastGPT 的 URL 用探测到的内网 IP**（`get_host_ip()`），不能用请求里的 host——用户从浏览器访问平台用的地址可能是 localhost 或域名，而 FastGPT 容器要访问的是平台所在机器的内网 IP。

- [ ] **Step 2: 语法检查**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
PY=$([ -x backend/venv/bin/python ] && echo backend/venv/bin/python || echo python)
$PY -m py_compile backend/app/routers/mock_sites.py && echo "OK 语法通过"
```

预期：`OK 语法通过`（本机没有 fastapi，只能做语法检查；接口级验证在 Task 13 的远端 e2e）

- [ ] **Step 3: 提交**

```bash
git add backend/app/routers/mock_sites.py
git commit -m "feat(mock-site): 平台运维 API（status/start/stop/log）"
```

---

### Task 9: 注册路由

**Files:**
- Modify: `backend/app/main.py`

- [ ] **Step 1: 导入并注册**

```diff
-from .routers import auth, crud, deploy, model_config, auto_update, mock_llm, mock_tools, mock_files
+from .routers import auth, crud, deploy, model_config, auto_update, mock_llm, mock_tools, mock_files, mock_sites
```

```diff
 app.include_router(mock_files.router, prefix="/api", tags=["mock_files"])
+app.include_router(mock_sites.router, prefix="/api", tags=["mock_sites"])
```

- [ ] **Step 2: 确认注册顺序**

`mock_sites.router` 必须排在 **通用 CRUD（`crud.router`）之后**，与既有三个 mock 路由保持一致。检查方式：

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
PY=$([ -x backend/venv/bin/python ] && echo backend/venv/bin/python || echo python)
$PY -c "
import pathlib, re
src = pathlib.Path('backend/app/main.py').read_text(encoding='utf-8')
order = [m.group(1) for m in re.finditer(r'include_router\((\w+)\.router', src)]
i_crud, i_site = order.index('crud'), order.index('mock_sites')
assert i_crud < i_site, f'crud 必须在 mock_sites 之前，实际顺序 {order}'
print('OK 路由顺序:', ' -> '.join(order))
"
```

预期：`OK 路由顺序: crud -> ... -> mock_sites`

本模块的路径都是 `/mock-sites/...` 常量段，与 CRUD 的 `/mock_sites/{item_id}` 不冲突，故顺序在本功能里并非承重；但 Task 4 的服务端有 `/{path:path}` 兜底路由，那条**确实**依赖顺序（常量端点在前）。保持与既有三个 mock 模块一致的相对位置，可以让这类顺序问题只需要在一处被理解。

- [ ] **Step 3: 提交**

```bash
git add backend/app/main.py
git commit -m "feat(mock-site): 注册 mock_sites 路由"
```

---

### Task 10: 前端 API 封装

**Files:**
- Create: `frontend/src/api/mock_sites.ts`

- [ ] **Step 1: 写入完整文件**

````typescript
import client from './client'

/** 站点页面清单项（由实例 /config 回给后端、后端补上 url 后返回） */
export interface SitePage {
  path: string
  slug: string
  title: string
  /** 嵌在正文里的唯一标记，可在 FastGPT 知识库分块结果中直接检索 */
  marker: string
  /** 这一页要验证什么 */
  verify: string
  /** 建议填进 FastGPT 选择器框的值；null = 建议留空 */
  suggest_selector: string | null
  content_type: string
  /** 可直接复制给 FastGPT 的完整 URL（用探测到的内网 IP 拼成） */
  url: string
}

export interface SiteStatus {
  running: boolean
  pid?: number
  host?: string
  port?: number
  /** 探测到的具体内网 IP（运行中返回），供前端拼接可复制给 FastGPT 的地址 */
  ip?: string
  scheme?: 'http' | 'https'
  /** 目录首页地址（运行中返回） */
  home_url?: string
  /** 页面清单（运行中返回；实例不可达时为空数组） */
  pages?: SitePage[]
}

export async function startSiteServer(configId: number) {
  const { data } = await client.post(`/mock-sites/${configId}/start`)
  return data as SiteStatus & { status: string }
}

export async function stopSiteServer(configId: number) {
  const { data } = await client.post(`/mock-sites/${configId}/stop`)
  return data as { status: string }
}

export async function getSiteStatus(configId: number) {
  const { data } = await client.get(`/mock-sites/${configId}/status`)
  return data as SiteStatus
}

export async function getAllSiteStatus() {
  const { data } = await client.get('/mock-sites/status/all')
  return data as Record<string, SiteStatus>
}

/** 读取实例「最近抓取」留痕（后端代理，无跨域）。ua 字段是识别 FastGPT 抓取端身份的关键 */
export async function getSiteLog(configId: number) {
  const { data } = await client.get(`/mock-sites/${configId}/log`)
  return data as {
    running: boolean
    message?: string
    entries?: {
      ts: string
      method: string
      path: string
      ua: string
      referer: string
      status: number
      bytes: number
      cost_ms: number
    }[]
    counts?: Record<string, number>
  }
}
````

`url` 字段是**后端拼好的完整地址**（内网 IP + 端口 + 路径），前端只负责显示与复制，不做任何拼接。这样"给 FastGPT 的地址长什么样"只有一处实现（`mock_sites.py` 的 `_fetch_pages`），前端改了样式也不会改错地址。

- [ ] **Step 2: 类型检查**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/frontend" && npx vue-tsc --noEmit 2>&1 | tail -20
```

预期：无输出（通过）。若本机 `node_modules` 不完整则跳过，在 Task 13 的远端 `npm run build` 里一并验证。

- [ ] **Step 3: 提交**

```bash
git add frontend/src/api/mock_sites.ts
git commit -m "feat(mock-site): 前端 API 封装"
```

---

### Task 11: 前端 `MockSitesModal.vue`

**Files:**
- Create: `frontend/src/components/MockSitesModal.vue`

- [ ] **Step 1: 写入完整文件**

````vue
<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startSiteServer, stopSiteServer, getAllSiteStatus, getSiteLog,
  type SiteStatus,
} from '../api/mock_sites'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()

interface SiteConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  creator: string
}

interface LogEntry {
  ts: string
  method: string
  path: string
  ua: string
  referer: string
  status: number
  bytes: number
  cost_ms: number
}

const configs = ref<SiteConfig[]>([])
const loading = ref(false)
const statusMap = ref<Record<string, SiteStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 19003,
  description: '',
})

let pollTimer: ReturnType<typeof setInterval> | null = null

// 保存时若改了这些且实例在运行，须自动重启才能生效（配置经 argv 透传，不热更新）
const RUNTIME_FIELDS: (keyof SiteConfig)[] = ['host', 'port']

function runtimeChanged(prev: SiteConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_sites', {
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllSiteStatus()
  } catch { /* ignore */ }
}

function startPolling() {
  if (pollTimer) return
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 3000)
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else { stopPolling(); closeExample() }
})

onUnmounted(() => { stopPolling(); stopLogPolling() })

function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19003, description: '' }
  showForm.value = true
}

function openEdit(row: SiteConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    description: row.description,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { alert('请填写名称'); return }
  if (!form.value.host.trim()) { alert('请填写 IP 地址'); return }

  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const wasRunning = prev != null && isRunning(editing!)
  const restartNeeded = wasRunning && prev != null && runtimeChanged(prev, { ...form.value } as any)
  const token = localStorage.getItem('token')
  const url = editing != null ? `/api/mock_sites/${editing}` : '/api/mock_sites'
  const method = editing != null ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      alert(d.detail || '保存失败')
      return
    }
    showForm.value = false
    if (restartNeeded && editing != null) {
      try {
        await stopSiteServer(editing)
        const st = await startSiteServer(editing)
        if (st?.ip) {
          statusMap.value = { ...statusMap.value, [String(editing)]: {
            running: true, pid: st.pid, ip: st.ip, port: st.port || form.value.port,
            scheme: 'http', home_url: st.home_url, pages: st.pages,
          } }
        }
      } catch (e: any) {
        alert('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e))
      }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { alert(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  if (!confirm('确认删除此 Mock 站点配置？')) return
  const token = localStorage.getItem('token')
  try {
    await fetch(`/api/mock_sites/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    loadConfigs()
  } catch (e: any) { alert(e.message || '删除失败') }
}

async function handleStart(row: SiteConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startSiteServer(row.id)
    if (st?.ip) {
      statusMap.value = { ...statusMap.value, [String(row.id)]: {
        running: true, pid: st.pid, ip: st.ip, port: row.port, scheme: 'http',
        home_url: st.home_url, pages: st.pages,
      } }
    }
    await refreshStatus()
  } catch (e: any) {
    alert(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: SiteConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopSiteServer(row.id)
    await refreshStatus()
  } catch (e: any) {
    alert(e?.message || '停止失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

function isRunning(id: number): boolean {
  return !!statusMap.value[String(id)]?.running
}

function getStatus(id: number): SiteStatus | undefined {
  return statusMap.value[String(id)]
}

function canEdit(row: SiteConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function homeUrl(row: SiteConfig): string {
  const st = getStatus(row.id)
  if (st?.running && st?.home_url) return st.home_url
  const ip = st?.running && st?.ip ? st.ip : ''
  if (!ip) return ''
  return `http://${ip}:${st?.port || row.port}/`
}

function copyText(text: string) {
  const done = () => alert(`已复制：${text}`)
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
  } else {
    fallbackCopy(text, done)
  }
}

function fallbackCopy(text: string, done: () => void) {
  const ta = document.createElement('textarea')
  ta.value = text
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy'); done() } catch { alert('复制失败，请手动复制') }
  document.body.removeChild(ta)
}

// ── 网页链接配置 + 最近抓取 ──
const showExample = ref(false)
const exampleRow = ref<SiteConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LogEntry[]>([])
const logMessage = ref('')
const logLoading = ref(false)
const counts = ref<Record<string, number>>({})
let logPollTimer: ReturnType<typeof setInterval> | null = null

function openExample(row: SiteConfig) {
  exampleRow.value = row
  showExample.value = true
  refreshLogs()
  startLogPolling()
}

function closeExample() {
  showExample.value = false
  exampleRow.value = null
  stopLogPolling()
}

function startLogPolling() {
  if (logPollTimer) return
  logPollTimer = setInterval(refreshLogs, 3000)
}

function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null }
}

async function refreshLogs() {
  if (!exampleRow.value) return
  logLoading.value = true
  try {
    const r = await getSiteLog(exampleRow.value.id)
    logs.value = r.entries || []
    counts.value = r.counts || {}
    logRunning.value = !!r.running
    logMessage.value = r.message || ''
  } catch (e: any) {
    logMessage.value = e?.message || '读取日志失败'
  } finally {
    logLoading.value = false
  }
}

/** 页面清单：优先用轮询拿到的状态，其次用「连接」弹窗打开时的那一份 */
function examplePages() {
  const row = exampleRow.value
  if (!row) return []
  return getStatus(row.id)?.pages || []
}
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 1000px">
      <h3>Mock 站点管理</h3>
      <p class="subtitle">
        管理 Mock 静态站点实例，供 FastGPT 的 <strong>通用知识库 → 网页链接</strong>
        导入做抓取、选择器、HTML→Markdown 转换与字符编码的验证。服务启动时会生成 6 个确定性验证页。
      </p>

      <div class="toolbar">
        <button class="btn btn-primary btn-sm" @click="openAdd">新增配置</button>
        <button class="btn btn-outline btn-sm" @click="loadConfigs(); refreshStatus()">刷新</button>
      </div>

      <div class="table-wrap" v-if="!loading">
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>绑定 / 端口</th>
              <th>目录首页</th>
              <th>状态</th>
              <th>创建人</th>
              <th style="width: 230px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="configs.length === 0">
              <td colspan="6" class="empty-cell">暂无配置，点击「新增配置」创建</td>
            </tr>
            <tr v-for="row in configs" :key="row.id">
              <td>
                <strong>{{ row.name || '-' }}</strong>
                <div class="ip-hint">{{ row.description || '' }}</div>
              </td>
              <td class="mono">
                {{ row.host }}:{{ row.port }}
                <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
              </td>
              <td class="mono">
                <span v-if="isRunning(row.id) && homeUrl(row)" class="home-url">{{ homeUrl(row) }}</span>
                <span v-else>-</span>
              </td>
              <td>
                <span v-if="isRunning(row.id)" class="badge badge-running">
                  运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                </span>
                <span v-else class="badge badge-stopped">已停止</span>
              </td>
              <td>{{ row.creator || '-' }}</td>
              <td>
                <div class="actions">
                  <button class="btn btn-sm btn-success" v-if="!isRunning(row.id)"
                    :disabled="actionLoading[row.id]" @click="handleStart(row)">
                    {{ actionLoading[row.id] ? '启动中…' : '启动' }}
                  </button>
                  <button class="btn btn-sm btn-danger" v-else
                    :disabled="actionLoading[row.id]" @click="handleStop(row)">
                    {{ actionLoading[row.id] ? '停止中…' : '停止' }}
                  </button>
                  <button class="btn btn-sm btn-outline" :disabled="!canEdit(row)" @click="openEdit(row)">编辑</button>
                  <button class="btn btn-sm btn-primary" title="查看可复制给 FastGPT 的网页链接与最近抓取"
                    @click="openExample(row)">连接</button>
                  <button class="btn btn-sm btn-danger" :disabled="!canEdit(row) || isRunning(row.id)"
                    :title="isRunning(row.id) ? '请先停止服务再删除' : ''" @click="handleDelete(row.id)">删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="loading">加载中...</div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">关闭</button>
      </div>

      <!-- 新增/编辑表单 -->
      <div class="modal-overlay" v-if="showForm" @click.self="showForm = false">
        <div class="modal" style="width: 500px">
          <h3>{{ editingId ? '编辑 Mock 站点配置' : '新增 Mock 站点配置' }}</h3>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <input v-model="form.name" placeholder="如：网页链接验证站点" />
            <small>同时作为站点首页的标题，便于在浏览器里确认端口归属。</small>
          </div>
          <div class="form-group">
            <label>绑定 IP</label>
            <input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）" />
            <small>默认 0.0.0.0 即可；提供给 FastGPT 的地址会自动使用探测到的具体内网 IP。</small>
          </div>
          <div class="form-group">
            <label>端口</label>
            <input type="number" v-model.number="form.port" min="1024" max="65535" />
            <small>默认 19003。启动前请确认未被占用。</small>
          </div>
          <div class="form-group">
            <label>备注</label>
            <input v-model="form.description" placeholder="可选说明" />
          </div>
          <small class="restart-hint">运行中的实例：保存将自动重启以应用「端口 / 绑定 IP」改动；仅改名称或备注不重启。</small>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="showForm = false">取消</button>
            <button class="btn btn-primary" @click="handleSave">保存</button>
          </div>
        </div>
      </div>

      <!-- 网页链接配置 + 最近抓取 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" @click.self="closeExample">
        <div class="modal" style="width: 1060px">
          <h3>{{ exampleRow.name }} — FastGPT 网页链接配置与抓取留痕</h3>
          <p class="subtitle">
            在 FastGPT 里新建 <strong>通用知识库 → 新建集合 → 网页链接</strong>，
            把下表某一行的「完整 URL」粘进去即可；「建议选择器」列填进选择器输入框（写（留空）的就不填）。
          </p>

          <div v-if="examplePages().length" class="addr-grid">
            <div class="addr-card">
              <div class="addr-title">验证页清单（逐行复制到 FastGPT 的「网页链接」）</div>
              <div class="page-item" v-for="p in examplePages()" :key="p.path">
                <div class="page-head">
                  <span class="page-title">{{ p.title }}</span>
                  <a class="page-open" :href="p.url" target="_blank" rel="noreferrer">打开</a>
                </div>
                <div class="page-row">
                  <div class="kv-label mono">完整 URL</div>
                  <div class="kv-value mono">{{ p.url }}</div>
                  <button class="btn btn-outline btn-sm" @click="copyText(p.url)">复制</button>
                </div>
                <div class="page-row">
                  <div class="kv-label mono">建议选择器</div>
                  <div class="kv-value mono">{{ p.suggest_selector || '（留空）' }}</div>
                  <button class="btn btn-outline btn-sm"
                    :disabled="!p.suggest_selector"
                    @click="p.suggest_selector && copyText(p.suggest_selector)">复制</button>
                </div>
                <div class="page-meta">
                  <span class="page-verify">{{ p.verify }}</span>
                  <span class="page-marker mono">{{ p.marker }}</span>
                </div>
              </div>
              <div class="addr-note">
                每页正文里都嵌了上表列出的 <code class="mono">MOCK-WEB-MARKER</code> 标记，
                可在 FastGPT 知识库的分块结果里检索它，确认这一页确实被抓到并切成了块。
              </div>
            </div>

            <div class="addr-card">
              <div class="addr-title">站点入口（可直接 curl 自测，无需等 FastGPT）</div>
              <div class="kv">
                <div class="kv-label mono">目录首页</div>
                <div class="kv-value mono">{{ homeUrl(exampleRow) || '(实例未运行)' }}</div>
                <button class="btn btn-outline btn-sm" @click="copyText(homeUrl(exampleRow))">复制</button>
              </div>
              <div class="kv">
                <div class="kv-label mono">健康检查</div>
                <div class="kv-value mono">{{ homeUrl(exampleRow) }}health</div>
                <button class="btn btn-outline btn-sm" @click="copyText(homeUrl(exampleRow) + 'health')">复制</button>
              </div>
              <div class="addr-note">
                首页地址由请求时的 Host 推出，因此用哪个 IP 访问、页面上就显示哪个 IP。
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行（或页面清单尚未取回），无法获取具体地址。请先在列表中「启动」，
            页面会自动展示平台所在内网 IP 拼出的完整 URL。
          </div>

          <h4 class="log-title">最近抓取
            <button class="btn btn-outline btn-sm" @click="refreshLogs">刷新</button>
            <span v-if="!logRunning" class="log-hint">（实例未运行）</span>
          </h4>
          <div class="log-message" v-if="logMessage">{{ logMessage }}</div>
          <div class="log-message" v-if="Object.keys(counts).length">
            按路径计数：<span class="mono">{{ Object.entries(counts).map(([k, v]) => `${k} × ${v}`).join('　') }}</span>
          </div>
          <div class="log-wrap" v-if="logs.length">
            <table>
              <thead>
                <tr>
                  <th style="width:70px">时间</th>
                  <th style="width:50px">方法</th>
                  <th style="width:150px">路径</th>
                  <th>User-Agent</th>
                  <th style="width:60px">状态</th>
                  <th style="width:70px">字节</th>
                  <th style="width:70px">耗时</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(l, i) in logs.slice().reverse()" :key="i">
                  <td class="mono">{{ l.ts }}</td>
                  <td class="mono">{{ l.method }}</td>
                  <td class="mono">{{ l.path }}</td>
                  <td class="mono">{{ l.ua }}</td>
                  <td class="mono">
                    <span :class="String(l.status).startsWith('2') ? 'ok-text' : 'err-text'">{{ l.status }}</span>
                  </td>
                  <td class="mono">{{ l.bytes }}</td>
                  <td class="mono">{{ l.cost_ms }}ms</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="loading" style="text-align:center;padding:16px">
            暂无抓取记录 —— 在 FastGPT 里导入一次网页链接、或用上方 curl 打一次后这里会实时出现。
          </div>
          <div class="addr-note" style="margin-top:8px">
            <strong>User-Agent</strong> 列是识别抓取端身份的关键：它能回答「抓取是 FastGPT 主服务发起的，
            还是某个独立解析服务发起的」，这一条信息无法从页面内容反推出来。
          </div>

          <div class="modal-actions">
            <button class="btn btn-outline" @click="closeExample">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.subtitle { color: #888; font-size: 13px; margin: -8px 0 16px; }
.toolbar { display: flex; gap: 8px; margin-bottom: 16px; }
.table-wrap { max-height: 400px; overflow-y: auto; }
.table-wrap table { width: 100%; border-collapse: collapse; font-size: 13px; }
.table-wrap th,
.table-wrap td { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.table-wrap th { background: var(--bg-secondary); font-weight: 500; }
.empty-cell { text-align: center; color: #888; padding: 24px; }
.mono { font-family: monospace; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
.ip-hint { font-size: 11px; color: #16a34a; }
.home-url { font-size: 11px; color: #2563eb; word-break: break-all; }
.badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.badge-running { background: #dcfce7; color: #16a34a; }
.badge-stopped { background: var(--bg-secondary); color: #888; }
.pid { font-size: 11px; opacity: 0.75; }
.loading { text-align: center; padding: 24px; color: #888; }
.restart-hint { display: block; color: #b45309; font-size: 11px; line-height: 1.5; margin: 2px 0 10px; }
.form-group small { display: block; color: #888; font-size: 11px; margin-top: 3px; line-height: 1.5; }
.form-group small code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-grid { display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px; }
.addr-card { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.addr-title { font-weight: 600; font-size: 13px; margin-bottom: 6px; }
.addr-value { font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; margin-bottom: 6px; word-break: break-all; }
.kv { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.kv-label { flex: none; width: 110px; font-size: 12px; font-weight: 600; color: #334155; }
.kv-value { flex: 1; min-width: 0; font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; word-break: break-all; }
.page-item { border-top: 1px dashed var(--border); padding: 8px 0; }
.page-item:first-of-type { border-top: none; }
.page-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.page-title { font-weight: 600; font-size: 12px; color: #7c3aed; }
.page-open { font-size: 11px; color: #2563eb; text-decoration: none; }
.page-open:hover { text-decoration: underline; }
.page-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.page-meta { font-size: 11px; color: #777; line-height: 1.6; padding-left: 118px; }
.page-verify { display: block; }
.page-marker { display: block; color: #94a3b8; }
.addr-note { font-size: 12px; color: #777; line-height: 1.6; margin-top: 4px; }
.addr-note code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-empty { background: #fff7ed; border: 1px dashed #fdba74; color: #9a3412; padding: 12px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
.log-title { display: flex; align-items: center; gap: 10px; margin: 12px 0 8px; font-size: 14px; }
.log-hint { font-size: 12px; color: #999; font-weight: normal; }
.log-message { color: #b45309; font-size: 12px; margin-bottom: 8px; }
.log-wrap { max-height: 240px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; }
.log-wrap table { width: 100%; border-collapse: collapse; font-size: 12px; }
.log-wrap th,
.log-wrap td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: left; }
.log-wrap th { background: var(--bg-secondary); font-weight: 500; }
.log-wrap td.mono { word-break: break-all; }
.ok-text { color: #16a34a; font-weight: 600; }
.err-text { color: #dc2626; font-weight: 600; }
</style>
````

四个设计要点：

1. **轮询而非推送**（3s）：与既有三个 Mock Modal 一致，避免为这一个功能引入 WebSocket。
2. **改端口/IP 后自动重启**：配置经 argv 透传，服务端不热更新。`RUNTIME_FIELDS` 只含 `['host','port']`——改名称或备注不会重启（名称虽然也进 argv，但首页标题不同步不影响抓取验证，为它重启反而打断用户正在进行的验证）。
3. **「连接」弹窗的 URL 来自轮询状态**（`examplePages()` 读 `getStatus(row.id)?.pages`），不是打开弹窗那一刻的快照——实例重启后 IP 可能变，用快照会展示过期地址。
4. **`suggest_selector` 为 `null` 时显示「（留空）」并禁用复制按钮**：直接显示空字符串会让用户以为是加载失败；写「留空」是被验证页清单明确要求的语义（`basic.html` 就建议不填选择器）。

- [ ] **Step 2: 检查没有未使用的声明**

````bash
cd "D:/Users/hlf/code/AI_Builder_ENV/frontend"
grep -nE "^\s*(function|const)\s+(pageCurl|truncate)" src/components/MockSitesModal.vue   && echo "❌ 存在从模板复制来的未使用函数，构建会以 TS6133 失败" || echo "OK 无未使用声明"
````

预期：`OK 无未使用声明`

这条专门针对实施时实际踩到的坑：本文件是从 `MockFilesModal.vue` 复制改造的，把 `pageCurl` / `truncate` 两个本模板不用的函数一起带了过来，`vue-tsc` 以 `error TS6133: 'xxx' is declared but its value is never read` **硬失败**——而失败发生在远端构建阶段，本机不跑构建就发现不了。

- [ ] **Step 3: 提交**

```bash
git add frontend/src/components/MockSitesModal.vue
git commit -m "feat(mock-site): Mock 站点管理前端"
```

---

### Task 12: 工具面板卡片与接线

**Files:**
- Modify: `frontend/src/components/ToolsPanel.vue`
- Modify: `frontend/src/App.vue`

- [ ] **Step 1: `ToolsPanel.vue` 新增 emit 与卡片**

emit 类型追加 `'open-mock-sites': []`：

```diff
-const emit = defineEmits<{ 'open-deploy': [], 'open-bello-deploy': [], 'open-monitor-deploy': [], 'open-model-config': [], 'open-scheduled-tasks': [], 'open-mock-llm': [], 'open-mock-tools': [], 'open-mock-files': [] }>()
+const emit = defineEmits<{ 'open-deploy': [], 'open-bello-deploy': [], 'open-monitor-deploy': [], 'open-model-config': [], 'open-scheduled-tasks': [], 'open-mock-llm': [], 'open-mock-tools': [], 'open-mock-files': [], 'open-mock-sites': [] }>()
```

在「Mock 文件库」卡片之后插入新卡片（用一个地球图标与文件库的文件夹图标区分）：

```html
      <button class="tool-card" @click="emit('open-mock-sites')" title="Mock 站点（FastGPT 通用知识库「网页链接」验证）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <path d="M2 12h20"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
        </span>
        <span class="tool-label">Mock 站点</span>
      </button>
```

- [ ] **Step 2: `App.vue` 四处接线**

```diff
 import MockFilesModal from './components/MockFilesModal.vue'
+import MockSitesModal from './components/MockSitesModal.vue'
```
```diff
 const showMockFiles = ref(false)
+const showMockSites = ref(false)
```
```diff
     @open-mock-files="showMockFiles = true"
+    @open-mock-sites="showMockSites = true"
```
```diff
   <MockFilesModal v-model:show="showMockFiles" />
+  <MockSitesModal v-model:show="showMockSites" />
```

四处缺一不可，且**缺失的症状各不相同**：漏 import → 构建期 `Failed to resolve component`；漏 `ref` → 运行期点击无反应且控制台报未定义；漏 `@open-mock-sites` → 卡片点了没反应（无报错）；漏 `<MockSitesModal>` → 点了有反应但界面不出现。四种都不会在构建时报错（除第一种），所以 Step 3 的断言直接检查这四处文本。

- [ ] **Step 3: 验证四处接线齐备**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV/frontend"
python - <<'PY'
import pathlib, sys
src = pathlib.Path('src/App.vue').read_text(encoding='utf-8')
need = ["import MockSitesModal from './components/MockSitesModal.vue'",
        "const showMockSites = ref(false)",
        '@open-mock-sites="showMockSites = true"',
        '<MockSitesModal v-model:show="showMockSites" />']
missing = [n for n in need if n not in src]
if missing:
    print("❌ App.vue 缺少接线:"); [print("   ", n) for n in missing]; sys.exit(1)
panel = pathlib.Path('src/components/ToolsPanel.vue').read_text(encoding='utf-8')
if "'open-mock-sites': []" not in panel:
    print("❌ ToolsPanel.vue 缺少 emit 声明"); sys.exit(1)
print("OK App.vue 四处接线 + ToolsPanel emit 齐备")
PY
```

预期：`OK App.vue 四处接线 + ToolsPanel emit 齐备`

- [ ] **Step 4: 提交**

```bash
git add frontend/src/components/ToolsPanel.vue frontend/src/App.vue
git commit -m "feat(mock-site): 工具面板卡片与 App 接线"
```

---

### Task 13: 远端部署与平台级 e2e

**Files:**
- Modify: `scripts/sync_to_remote.py`
- Run: 远端 10.109.96.128

这是本功能**唯一能证明"端到端真的可用"的任务**：Task 1–12 都只验证了各自的局部契约（服务端契约由 Task 4 的冒烟脚本覆盖），只有在这里才验证「平台 API → mock_manager → 服务端进程 → 页面」整条链路。

- [ ] **Step 1: 让同步脚本带上 `scripts/`**

```diff
     ("changelogs", True),
+    ("scripts", True),
     ("CHANGELOG.md", False),
```

原本不同步 `scripts/`，导致 Task 4 的冒烟脚本无法到达远端——而"在目标系统上验证"正是它的意义。注意 `sync_to_remote.py` 的 `EXCLUDE_PATTERNS` 含 `dist`，故远端 `frontend/dist` 不会被本地上传覆盖，远端构建产物是安全的。

- [ ] **Step 2: 同步**

```bash
cd "D:/Users/hlf/code/AI_Builder_ENV"
PY=$([ -x backend/venv/bin/python ] && echo backend/venv/bin/python || echo python)   # 本机 python 已带 paramiko
$PY scripts/sync_to_remote.py
```

预期：逐项 `>>> 同步: ...`，末行 `=== 同步完成 ===`

- [ ] **Step 3: 确认 KillMode drop-in 在位（部署前置条件）**

```bash
ssh yangjh@10.109.96.128 'systemctl --user show ai-builder-env.service -p KillMode'
```

预期：`KillMode=process`

**这一步是承重的，不能跳过。** `KillMode=process` 的 drop-in 文件是
`~/.config/systemd/user/ai-builder-env.service.d/killmode.conf`。Mock 实例是 uvicorn 进程
通过 `subprocess.Popen` 拉起的**同 cgroup 子进程**，systemd 默认的 `KillMode=control-group`
会在每次重启时把它们全部杀掉。没有 drop-in 时的表现是：重启后平台界面显示所有 Mock 实例"已停止"，
用户会以为是自己配错了。

- [ ] **Step 4: 远端构建前端**

```bash
ssh yangjh@10.109.96.128 'cd /home/yangjh/workspace/AI_Builder_ENV/frontend && npm run build 2>&1 | tail -15'
```

预期：`✓ N modules transformed`、`✓ built in X.XXs`，且**无 TS6133 报错**（见 Task 11 Step 2）

- [ ] **Step 5: 重启服务**

```bash
ssh yangjh@10.109.96.128 'systemctl --user restart ai-builder-env.service && sleep 3 && systemctl --user show ai-builder-env.service -p ActiveState -p SubState'
```

预期：`ActiveState=active` / `SubState=running`

**不要用 `scripts/rebuild_and_restart.py`**：它是过时脚本，走 `pkill -f uvicorn` + `nohup ... --reload`，
与现行 systemd 部署方式冲突（`--reload` 会让 uvicorn 起多进程，与 `mock_manager` 的 pidfile 单进程假设不符）。

- [ ] **Step 6: 跑平台级 e2e**

把下面脚本存为临时文件后经 ssh 执行（或直接 `bash -s` 喂进去）。它覆盖：登录 → 清理同名残留 → 创建配置 → 启动并核对 IP/页面数 → 状态与选择器/编码契约 → status/all → 真实抓取并核对留痕 UA → 重复 (host,port) 拒绝 → 停止+删除+目录与进程清理 → 既有三类 mock 回归 → 前端 bundle 含新功能。

```bash
set -e
B=http://127.0.0.1:21554
CRUD=$B/api/mock_sites          # 通用 CRUD（下划线，表名）
OPS=$B/api/mock-sites           # 运维端点（连字符）
TOK=$(curl -s -X POST $B/api/auth/login -H 'Content-Type: application/json' \
      -d '{"username":"21554","password":"21554"}' \
      | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
echo "登录 OK"

# 先清理同名残留：上一次中断的 e2e 会留下配置，端口占用会让本次启动失败
for i in $(curl -s $CRUD -H "Authorization: Bearer $TOK" | python3 -c '
import sys,json
print(" ".join(str(r["id"]) for r in json.load(sys.stdin) if r["name"]=="e2e验证站点"))'); do
  curl -s -X POST $OPS/$i/stop -H "Authorization: Bearer $TOK" >/dev/null
  curl -s -X DELETE $CRUD/$i -H "Authorization: Bearer $TOK" >/dev/null
done

NEW=$(curl -s -X POST $CRUD -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
      -d '{"name":"e2e验证站点","host":"0.0.0.0","port":19003,"description":"平台级e2e"}' \
      | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
echo "创建配置 id=$NEW"

echo "--- POST /api/mock-sites/{id}/start ---"
curl -s -X POST $OPS/$NEW/start -H "Authorization: Bearer $TOK" | python3 -c '
import sys,json
d=json.load(sys.stdin)
print("  status=",d.get("status"),"pid=",d.get("pid"),"ip=",d.get("ip"),"页面数=",len(d.get("pages") or []))
assert d.get("status") in ("started","running"), d
assert d.get("ip")
assert len(d.get("pages") or [])==5
p=d["pages"][0]
print("  首条:",p["path"],"->",p["url"],"| selector:",p["suggest_selector"])
assert p["url"].startswith("http://")
'

echo "--- GET /api/mock-sites/{id}/status ---"
curl -s $OPS/$NEW/status -H "Authorization: Bearer $TOK" | python3 -c '
import sys,json
d=json.load(sys.stdin)
print("  running=",d["running"],"home_url=",d.get("home_url"))
g=[p for p in d["pages"] if p["path"]=="/gbk.html"][0]
s=[p for p in d["pages"] if p["path"]=="/with-selector.html"][0]
print("  gbk     :",g["url"],"|",g["content_type"])
print("  selector:",s["suggest_selector"])
assert g["content_type"]=="text/html; charset=gbk"
assert s["suggest_selector"]==".main-content"
'

echo "--- GET /api/mock-sites/status/all ---"
curl -s $OPS/status/all -H "Authorization: Bearer $TOK" | python3 -c "
import sys,json
d=json.load(sys.stdin)
print('  运行中配置数:',len(d),'| 本配置:', 'yes' if '$NEW' in d else 'no')
assert '$NEW' in d
"

echo "--- 真实抓取一次（模拟 FastGPT 侧）并核对留痕 ---"
U=$(curl -s $OPS/$NEW/status -H "Authorization: Bearer $TOK" \
    | python3 -c 'import sys,json;print([p["url"] for p in json.load(sys.stdin)["pages"] if p["path"]=="/gbk.html"][0])')
echo "  抓取: $U"
curl -s -A "e2e-probe/1.0" "$U" | python3 -c "
import sys
raw=sys.stdin.buffer.read()
print('  字节数:',len(raw))
print('  按 GBK 还原中文标题:', '字符编码验证页' in raw.decode('gbk'))
try:
    raw.decode('utf-8'); print('  按 UTF-8 解码失败: False')
except UnicodeDecodeError: print('  按 UTF-8 解码失败: True')
"
curl -s $OPS/$NEW/log -H "Authorization: Bearer $TOK" | python3 -c '
import sys,json
d=json.load(sys.stdin)
print("  留痕 running=",d["running"],"条数=",d.get("count"),"counts=",(d.get("counts") or {}))
es=d.get("entries") or []; assert es,"无留痕"
assert any(x["ua"]=="e2e-probe/1.0" for x in es),"自定义 UA 未被记录"
for e in es[-2:]:
    print("   %s %s %s ua=%s %sB %sms"%(e["ts"],e["method"],e["path"],e["ua"],e["bytes"],e["cost_ms"]))
'

echo "--- 重复 (host,port) 应 400 ---"
curl -s -o /dev/null -w '  HTTP %{http_code}\n' -X POST $CRUD -H "Authorization: Bearer $TOK" \
  -H 'Content-Type: application/json' -d '{"name":"dup","host":"0.0.0.0","port":19003}'

echo "--- teardown：停止 + 删除 + 目录/进程清理 ---"
curl -s -X POST $OPS/$NEW/stop -H "Authorization: Bearer $TOK"; echo
curl -s -X DELETE $CRUD/$NEW -H "Authorization: Bearer $TOK"; echo
ls -d /home/yangjh/workspace/AI_Builder_ENV/data/runtime/mocksites/$NEW 2>/dev/null \
  && echo "  ❌ 目录未清理" || echo "  ✅ 实例数据目录已清理"
pgrep -af "mock_site_server.py" | grep -v "bash -c" && echo "  ❌ 进程残留" || echo "  ✅ 无进程残留"

echo "--- 回归：既有三类 mock 仍存活 ---"
pgrep -af "python3 .*mock_(llm|tool|file)_server.py" | grep -v "bash -c" | wc -l | sed 's/^/  实例数: /'
echo "--- 前端 bundle 含新功能 ---"
grep -o "Mock 站点" /home/yangjh/workspace/AI_Builder_ENV/frontend/dist/assets/index-*.js | wc -l \
  | sed 's/^/  "Mock 站点" 出现次数: /'
```

预期的关键输出（2026-09-20 实测）：

```
登录 OK
创建配置 id=1
--- POST /api/mock-sites/{id}/start ---
  status= started pid= 3679114 ip= 10.109.96.128 页面数= 5
  首条: /basic.html -> http://10.109.96.128:19003/basic.html | selector: None
--- GET /api/mock-sites/{id}/status ---
  running= True home_url= http://10.109.96.128:19003/
  gbk     : http://10.109.96.128:19003/gbk.html | text/html; charset=gbk
  selector: .main-content
--- GET /api/mock-sites/status/all ---
  运行中配置数: 1 | 本配置: yes
--- 真实抓取一次（模拟 FastGPT 侧）并核对留痕 ---
  抓取: http://10.109.96.128:19003/gbk.html
  字节数: 519
  按 GBK 还原中文标题: True
  按 UTF-8 解码失败: True
  留痕 running= True 条数= 6 counts= {'/config': 4, '/gbk.html': 1, '/health': 1}
   12:19:46 GET /config ua=Python-urllib/3.13 1401B 0ms
   12:19:46 GET /gbk.html ua=e2e-probe/1.0 519B 0ms
--- 重复 (host,port) 应 400 ---
  HTTP 400
--- teardown：停止 + 删除 + 目录/进程清理 ---
{"status":"stopped","pid":3679114}
{"success":true}
  ✅ 实例数据目录已清理
  ✅ 无进程残留
--- 回归：既有三类 mock 仍存活 ---
  实例数: 3
--- 前端 bundle 含新功能 ---
  "Mock 站点" 出现次数: 6
```

**路径下划线/连字符写混的症状**：若把 start 打成 `/api/mock_sites/{id}/start`，返回 `{"detail":"Method Not Allowed"}`——因为 `/api/mock_sites/{item_id}` 这个 CRUD 路由（PUT/DELETE）匹配不上 `POST`，Starlette 判定"路径存在但方法不对"。实施时踩到过这个坑，故脚本里把两个基址分成 `CRUD` / `OPS` 两个变量，从命名上就不容易混。

- [ ] **Step 7: 提交**

```bash
git add scripts/sync_to_remote.py
git commit -m "chore(mock-site): 同步脚本带上 scripts 目录"
```

---

### Task 14: 文档

**Files:**
- Modify: `README.md`（工具清单加一行）
- Modify: `CHANGELOG.md`（加一条版本条目）
- Create: `changelogs/202609/20260920-Mock站点Server.md`

- [ ] **Step 1: 写 changelog 正文**

按仓库既有体例（参见 `20260911-FastGPT模型配置适配main-V4.17.md`）：问题/目标 → 设计要点 → 改动清单 → **实测验证（贴真实输出）** → 尚未验证 → 边界与已知限制。

**「尚未验证」段落必须如实写**，本功能的待验证项是：

- FastGPT 侧真实「网页链接」导入的端到端结果（用户自行验证）——本次只做到契约级验证，即"平台能提供一个符合 FastGPT 导入要求的 URL，且服务端确实按预期响应"。
- 6 个页面里 `/dynamic.html`（JS 动态渲染）在 FastGPT 抓取链路下的实际结果。该页是**故意**做成需要执行 JS 才有正文的，用于暴露"抓取端是否执行 JS"这一事实；平台侧能验证的只是"静态壳里确实没有正文"。
- 非 UTF-8（GBK）页在 FastGPT 侧的解析结果。平台侧已验证响应头 `charset=gbk` 且字节流确为 GBK 编码。

- [ ] **Step 2: 更新 `CHANGELOG.md` 与 `README.md`**

`README.md` 的工具清单按既有格式补一行「Mock 站点」，说明它用于 FastGPT 通用知识库「网页链接」导入验证。

- [ ] **Step 3: 提交**

```bash
git add README.md CHANGELOG.md changelogs/202609/20260920-Mock站点Server.md
git commit -m "docs(mock-site): 新增 Mock 站点 Server 变更说明"
```

---

## 实施偏差记录（2026-09-20 实施后回填）

本节记录**实际交付的代码与本计划原文不一致之处**。计划是实施前写的，实施中暴露的事实应当回填，
否则计划会变成一份"看起来被执行了、实际没有"的文档。

| 项 | 计划原文 | 实际交付 | 原因 |
|---|---|---|---|
| 冒烟断言条数 | Task 4 Step 3 预期「30 上下」 | **39 项** | 元素齐全一项从"看标签总数"改成 12 个标签逐个断言（见下） |
| 冒烟脚本的 curl 变量 | 单一 `CURL` | `PROBE_CURL`（带 `--connect-timeout 2 --max-time 3`）与 `TOOL_CURL`（`:10`）两个 | 探活类必须带短超时：被探测方可能"accept 了但永不回应"（裸 TCP listener），无超时会让脚本永久挂住 |
| 冒烟脚本的解释器选择 | 仅 `python3` / `python` 二选一 | `PYTHON` 环境变量 → 项目 venv → `python3` → `python`，且判定标准是**实际导入 `fastapi,uvicorn`** | 远端没有 `python` 只有 `/usr/bin/python3`；Windows 上 `python3` 常是 Microsoft Store 占位存根（`-x` 判据会选中它，随后死在无关报错上） |
| `elements.html` 的 `<table>` 断言 | `'<table>'` | `'<table'` | 正文是 `<table border="1">`，全闭合标签匹配落空。"顺手给 table 加个属性"是完全正常的改动 |
| `/` 首页 | 静态生成 | **请求时渲染** | 首页要显示"你正在用哪个 IP 访问"，只能从请求的 Host 推出 |
| 运维端点路径 | 未在计划里显式强调 | `/api/mock-sites/...`（连字符），CRUD 表端点 `/api/mock_sites`（下划线） | 实施 e2e 时因写混而得到 `Method Not Allowed`，已在 Task 8 / Task 13 写进文档 |
| 验证命令的解释器 | 一律写 `backend/venv/bin/python` | `PY=$([ -x backend/venv/bin/python ] && echo ... \|\| echo python)` | 本地**没有** `backend/venv`（仓库约定：依赖不本地安装），按原文执行第一步就 `No such file or directory`。探针也不能用 `command -v python3`——本地 `python3` 是 Microsoft Store 占位存根 |
| Task 6 Step 3（建表校验） | 本地执行 | **改到远端执行** | 该检查需要 sqlalchemy，本地未安装。本地实测：`fastapi`/`pydantic`/`paramiko` 有，`sqlalchemy` 无 |

**Task 4 的变异对照（Step 4）已执行**：把 GBK 页按 UTF-8 落盘后，`gbk 按 GBK 可还原中文标题` 与
`gbk 按 UTF-8 解码会失败` 两条断言转红，复原后全绿——确认该脚本不是恒绿。

**平台级 e2e 已执行并通过**（见 Task 13 Step 6 的实测输出）。
