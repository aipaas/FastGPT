# Mock 站点 Server（FastGPT 通用知识库「网页链接」导入验证）— 2026-09-20

> 目标：FastGPT 的「通用知识库 → 网页链接」导入只需要用户填一个 URL（+ 可选 CSS 选择器），
> 但"抓取端到底把什么抓回去了"在 FastGPT 侧几乎不可观测——分块结果只告诉你最终文本，
> 不告诉你**是否执行了 JS**、**是否尊重了选择器**、**响应声明 GBK 时中文是否乱码**。
> 本次新增平台托管的 **Mock 站点 Server**：一个提供 6 个确定性验证页的静态网站服务，
> 每个页面的正文里都嵌了一个唯一的 `MOCK-WEB-MARKER: <slug>` 标记，可在 FastGPT 知识库的
> 分块结果里直接检索，用来把上面三个问题变成可判定的事实。
>
> **本次交付只做契约级验证**（平台能提供一个符合 FastGPT 导入要求的 URL，服务端按预期响应），
> **不含真实 FastGPT 对拍**——对拍由使用方在 FastGPT 环境里自行完成，故本次的重点之一是
> 把"可复制的完整 URL"和"服务端抓取留痕"两件事做到位，让使用方能独立闭环。
>
> 版本：**0.3.1.6**。设计见 [设计文档](20260920-Mock站点Server设计.md)，
> 逐任务实现步骤见 [实施计划](20260920-Mock站点Server实施计划.md)。

---

## 1 为什么要做这个

FastGPT「网页链接」导入是一条**黑盒链路**：用户给一个 URL，FastGPT 抓取、转 Markdown、切块、入向量库。
当结果不对时，无法从知识库里反推是哪一步出了问题：

| 疑问 | 知识库里能看到吗 |
|---|---|
| 抓取端执行了页面 JS 吗？ | 看不到——只看到最终文本，分不出"没有 JS"和"JS 执行后为空" |
| CSS 选择器生效了吗？ | 看不到——噪音文字与正文都可能出现在分块里 |
| 响应声明 `charset=gbk` 时，中文会乱码吗？ | 看不到——乱码本身就是"结果错了"，无法与"没抓到"区分 |
| 抓取请求是从哪个进程发出的？ | 看不到——这一条**无法从页面内容反推** |

最后一条尤其关键：它决定了排查方向该指向 FastGPT 主服务还是某个独立的解析服务。
本功能用**服务端请求留痕**（记录 User-Agent / Referer）把这条信息变成可读的。

## 2 页面清单

服务启动时按 `backend/tools/mock_site_data.py` **确定性重建**整棵站点树（每次启动都清空重写，
不留旧文件），共 6 个可达页面：5 个静态页 + 一个请求时渲染的目录首页。

| 路径 | 标题 | 建议选择器 | 编码 | 验证点 |
|---|---|---|---|---|
| `/` | 目录首页 | — | utf-8 | 列出全部页面与可复制 URL；地址由**请求时的 Host** 推出，用哪个 IP 访问就显示哪个 IP |
| `/basic.html` | 基础正文页 | （留空） | utf-8 | 基线：能否抓到页面、能否转成 Markdown、中文是否乱码 |
| `/with-selector.html` | 选择器验证页 | `.main-content` | utf-8 | 选择器：留空取整页（含 nav/sidebar/footer 三段噪音）vs 填 `.main-content` 只取正文 |
| `/elements.html` | 元素保真页 | （留空） | utf-8 | HTML→Markdown 保真度：`h1`–`h4`/`ul`/`ol`/`table`/`pre`/`code`/`blockquote`/`a`/`img` 是否丢结构 |
| `/dynamic.html` | 动态渲染页 | （留空） | utf-8 | **静态抓取边界**：正文由 `<script>` 注入，静态抓取预期只拿到空壳 |
| `/gbk.html` | 字符编码验证页 | （留空） | **gbk** | 字符编码：响应头 `charset=gbk`，中文标题能否正确还原 |

每个页面的正文里含 `MOCK-WEB-MARKER: <slug>`（`<slug>` 即文件名去扩展名）。
在 FastGPT 知识库的分块结果里检索这个串，能直接确认"这一页确实被抓到并切成了块"。

## 3 三个设计取舍

### 3.1 复用 `mock_manager` 的 kind 泛化，而不是新写一套进程托管

`mock_manager.py` 已有三个 kind（`llm` / `tools` / `files`），其托管模型是
**pidfile + 活跃探测作为唯一事实来源**（没有内存态进程表），因此天然支持
"后端重启后收养孤儿实例"。站点是第 4 个 kind `site`，本功能对既有逻辑的改动只有一处：
`teardown_kind` 里删数据目录的分支从写死 `files` 改成查 `_DATA_DIRS` 表（行为等价）。
对外新增 `start_site / stop_site / status_site` 三个薄函数。

### 3.2 页面清单由服务端回给平台，平台不留副本

平台的 `/mock-sites/{id}/status` 会回环去取实例的 `/config`，把清单连同**内网 IP 拼好的完整 URL**
一起返回给前端。平台侧**不存这份清单**。

理由：如果平台抄一份，那么"服务端加了验证页、平台忘了同步"的结果是界面上少一个可复制 URL——
而这**不会报错**，只会让人以为那个页面不存在。让单一事实源留在服务端，这个漂移就不可能发生。

服务端取不到清单时返回**空列表而不是报错**：清单只是"方便复制"，实例本身是活的、页面照样能直接访问。
为一个装饰字段让整个 `/status` 失败，会把"实例正常但清单没读到"显示成"实例异常"，反而误导排查方向。

### 3.3 给 FastGPT 的地址用探测到的内网 IP，不用请求里的 Host

用户从浏览器访问平台用的地址可能是 `localhost` 或某个域名，而 FastGPT 容器需要访问的是
**平台所在机器的内网 IP**。故 `/status` 与 `/start` 的响应里附上 `get_host_ip()` 探测到的 IP，
前端只负责显示与复制，不做任何拼接——"给 FastGPT 的地址长什么样"只有一处实现。

（目录首页 `/` 是另一回事：它是给人用浏览器看的，显示请求时的 Host 才符合直觉。）

## 4 改动清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `backend/tools/mock_site_data.py` | 新建 | 页面内容与模板（单一事实源），全是长字符串字面量，故与服务逻辑分离 |
| `backend/tools/mock_site_server.py` | 新建 | 独立静态站点服务：确定性生成页面、清单驱动静态服务、抓取留痕、路径守卫、命令行入口 |
| `backend/app/mock_manager.py` | 修改 | 新增 kind `site`；`teardown_kind` 数据目录清理由写死改为查表 |
| `backend/app/models.py` | 修改 | 新增 `MockSite` 模型（`mock_sites` 表，`(host, port)` 唯一约束） |
| `backend/app/schemas.py` | 修改 | 新增 `MockSiteCreate` / `MockSiteResponse` |
| `backend/app/routers/crud.py` | 修改 | `TABLE_CONFIG` 与 `_MOCK_HOSTPORT_TABLES` 各登记一行 |
| `backend/app/routers/mock_sites.py` | 新建 | 平台运维 API：`status/all`、`status`、`start`、`stop`、`log` |
| `backend/app/main.py` | 修改 | 注册 `mock_sites` 路由 |
| `frontend/src/api/mock_sites.ts` | 新建 | 前端 API 封装 |
| `frontend/src/components/MockSitesModal.vue` | 新建 | 配置 CRUD + 启停 + 可复制 URL 面板 + 最近抓取 |
| `frontend/src/components/ToolsPanel.vue` | 修改 | 新增「Mock 站点」卡片 |
| `frontend/src/App.vue` | 修改 | 接线新的 Modal |
| `scripts/smoke_mock_site_server.sh` | 新建 | 服务端契约冒烟（bash + `check` 断言） |
| `scripts/sync_to_remote.py` | 修改 | 同步项加入 `scripts/`（原本不同步，导致冒烟脚本到不了远端） |

**无新增依赖**：服务端只用标准库 + 既有的 fastapi/uvicorn；前端无新增 npm 包。

**路径约定**（实施中踩过一次，写在这里备忘）：运维端点是 `/api/mock-sites/...`（连字符），
通用 CRUD 的表端点是 `/api/mock_sites`（下划线）。写混的症状是 `{"detail":"Method Not Allowed"}`。

## 5 实测验证

### 5.1 服务端契约冒烟：39 项断言，本地与远端均全绿

`scripts/smoke_mock_site_server.sh`（起服务 → 打全部端点 → 断言 → 停服务）。两端各跑一次：

```
使用解释器: <本机/远端解释器>
就绪（身份已核对）
════ 通过 39 项，失败 0 项 ════
```

几条**非恒真**的断言（关键在这些断言能否被"错误改法"弄红）：

- **GBK 页**：用**中文标题**（`字符编码验证页`）判断编码，而非 `MOCK-WEB-MARKER` 标记——
  标记是纯 ASCII，任何单字节编码都能解出来，用它判断等于恒真。同时断言
  "按 UTF-8 解码**必须失败**"。
- **动态页**：断言"**剥掉 `<script>` 之后**正文标记不存在"。不能写成"响应体里搜不到标记"——
  标记字面量就在 `<script>` 源码里，那样写恒为假。也不能只断言"容器存在"——
  容器里塞满静态正文同样能通过，而那正好推翻了本页的验证点。
- **路径穿越**：先在**站点根之外**放哨兵文件，再穿越到它（`curl --path-as-is`）。
  只断言 403/404 是弱断言——目标不存在时即便守卫被删也只会 404。
  `--path-as-is` 是承重的：去掉它 curl 会先规范化掉 `..`，本项立刻退化成空断言。
- **选择器页**：分别断言"三段噪音齐全"和"正文在 `main-content` 容器**内**"。只断言噪音存在是不够的——
  把正文也塞进 nav 里照样全绿。
- **人工投放**：往站点根丢一个不在清单里的文件，断言它按扩展名兜底可访问。这一项同时证明了
  `--data-dir` 确实被采纳——若服务端忽略该参数、另建了一棵树，这个文件不可能被访问到。

**变异对照已做**：把 GBK 页故意按 UTF-8 落盘后重跑，`gbk 按 GBK 可还原中文标题` 与
`gbk 按 UTF-8 解码会失败` 两条转红；复原后全绿。确认脚本不是恒绿。

### 5.2 平台级 e2e（远端 10.109.96.128）通过

在远端跑完整链路：登录 → 创建配置 → 启动 → 状态与清单 → 真实抓取 → 留痕 → 防重 → 停止删除 → 清理 → 回归。

```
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
```

留痕那两行值得单独看：`/config` 是平台自己在回环取清单（UA `Python-urllib/3.13`），
`/gbk.html` 是模拟抓取端（自定义 UA `e2e-probe/1.0`）——**两者在留痕里可区分**，
这正是留痕的用途。

### 5.3 前端构建

远端 `npm run build` 通过（无新增依赖）。实施中曾因从 `MockFilesModal.vue` 复制改造时
带过来两个本模板不用的函数（`pageCurl` / `truncate`），被 `vue-tsc` 以
`error TS6133: 'xxx' is declared but its value is never read` 硬失败；已删除。

### 5.4 部署安全前置条件（已在位）

托管实例是 uvicorn 进程通过 `subprocess.Popen` 拉起的**同 cgroup 子进程**，
systemd 默认的 `KillMode=control-group` 会在每次重启后端时把它们全部杀掉。
`~/.config/systemd/user/ai-builder-env.service.d/killmode.conf` 的 `KillMode=process`
**在位**，并在本次重启中实测确认：重启前后三类既有实例（llm/tools/files）的 PID 完全一致。

## 6 尚未验证

- **FastGPT 侧真实的「网页链接」导入结果**。本次只做到契约级验证——已确认平台能给出一个
  符合导入要求的 URL、服务端按预期响应、且留痕能如实记录抓取端身份。**导入后的分块结果由使用方自行验证。**
- **`/dynamic.html` 在 FastGPT 抓取链路下的实际表现**。该页是**故意**做成需要执行 JS 才有正文的，
  用于暴露"抓取端是否执行 JS"这一事实。平台侧能验证的只是"静态壳里确实没有正文"。
- **`/gbk.html` 在 FastGPT 侧的解析结果**。平台侧已验证响应头 `charset=gbk` 且字节流确为 GBK 编码
  （按 GBK 解出中文、按 UTF-8 解码失败），但 FastGPT 拿到之后怎么处理这份字节流未验证。
- **FastGPT「Web 站点同步」（整站抓取）**。那是商业版功能，本次**不在范围内**——
  本功能的验证对象是「网页链接」单页 URL 导入。

## 7 边界与已知限制

- **只在 FastGPT「通用知识库 → 网页链接」这条路径上验证**。不覆盖 Web 站点同步、API 知识库、
  文件库等其他导入方式（文件库已有独立功能，见 [Mock 文件库 Server](20260910-Mock文件库Server.md)）。
- **默认端口 19003**（承接 Mock 模型 8080 / 工具 19005 / 文件库 19006 的分配习惯）。
  `(host, port)` 在 `mock_sites` 表内唯一，跨 mock 表不互斥，真撞端口由启动时的 TCP 探测按 409 拒绝。
- **站点内容会在每次启动时被清空重建**。往 `data/runtime/mocksites/<id>/www/` 里手工丢的文件
  在下次启动后消失——这是故意的（避免"改了页面却访问到旧内容"），需要长期保留的内容请另存。
  这也意味着服务端会对 `--data-dir` 做 rmtree，故该目录末级固定为 `www`，把这个语义限定在一处。
- **留痕只保留最近 200 条**（进程内存，不落盘），重启实例即清空。
- **`robots.txt` 显式放行全部路径**（`Allow: /`）。它存在的唯一理由是排除"被 robots 拦了"这个干扰变量。
- **配置改动不热更新**：`host` / `port` 经 argv 透传，改了之后前端会自动重启运行中的实例；
  仅改名称或备注不重启（名称虽也进 argv，但首页标题不同步不影响抓取验证，为它重启反而打断正在进行的验证）。

## 8 运维注意

- 重启后端必须走 `systemctl --user restart ai-builder-env.service`。
  `scripts/rebuild_and_restart.py` 是**过时脚本**（`pkill -f uvicorn` + `nohup ... --reload`），
  与现行 systemd 部署方式冲突，**不要用**。
- 重启前确认 `KillMode=process` drop-in 在位（见 5.4），否则本次重启会连带杀掉所有 Mock 实例。
- 部署顺序：`sync_to_remote.py` → 远端 `npm run build` → `systemctl --user restart`。
  `sync_to_remote.py` 的排除表含 `dist`，本地不会覆盖远端构建产物。
