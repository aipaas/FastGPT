#!/usr/bin/env python3
"""Mock 站点 Server 的页面内容（单一事实源）。

页面正文与模板全部集中在这里，服务端脚本 `mock_site_server.py` 只负责"写盘 + 服务"。
分成两个文件是因为本文件几乎全是长字符串字面量，混进服务逻辑会让两边都难读。

新增一个验证页只需在 `page_specs()` 里追加一项：落盘、`_site.json` 清单、目录首页、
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


def html_doc(title: str, body: str, *, charset: str = "utf-8") -> str:
    """统一的 HTML 外壳。

    `<meta charset>` 必须与落盘编码一致：GBK 页若在 meta 里写 utf-8，浏览器会按 UTF-8
    解码 GBK 字节而显示乱码——响应头里的 charset 才是给抓取端看的，两者不一致时
    不同客户端可能各按各的来，制造出难以复现的差异。
    """
    return (
        "<!DOCTYPE html>\n"
        '<html lang="zh-CN">\n'
        "<head>\n"
        f'<meta charset="{charset}">\n'
        f"<title>{title}</title>\n"
        "</head>\n"
        "<body>\n"
        f"{body}\n"
        "</body>\n"
        "</html>\n"
    )
