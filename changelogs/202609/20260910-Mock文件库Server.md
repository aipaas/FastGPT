# Mock 文件库 Server（FastGPT API 知识库验证）

- 版本：0.3.1.0
- 日期：2026-09-10
- 设计文档：[20260910-Mock文件库Server设计](20260910-Mock文件库Server设计.md)
- 实施计划：[20260910-Mock文件库Server实施计划](20260910-Mock文件库Server实施计划.md)

## 背景

FastGPT 的「API 知识库（自定义 API）」需要连一个外部服务拉目录树、取文件内容、同步权限。
此前只有「Mock 模型」与「Mock 工具」两类平台托管的 Mock 能力，缺少这一类。

## 本版新增

- **服务端** `backend/tools/mock_file_server.py`：实现 FastGPT apiDataset/custom 契约的
  `POST /v1/file/list`、`GET /v1/file/detail|content|read`，以及二进制下载 `/api/v1/raw/{path}`；
  启动时生成确定性演示文件树（7 个顶级目录 / 125 个文件，含 `test-file-permission` 细粒度权限场景
  与 `previewURL` 外部地址场景）；内置调用留痕（最近 200 条）。
- **平台托管**：`mock_files` 表 + `mock_manager` 新增 kind `files`（pidfile 前缀 `mkfile-`），
  一键启停、状态反查、后端重启后孤儿收养、`keep_running` 自愈，与 Mock 模型/工具同构。
- **每实例可配**：`auth_token`（对应 FastGPT `authorization`）、`base_path`（对应 `basePath`）、
  `preview_url_base`（previewURL 目录的外部地址前缀）。
- **前端**：`MockFilesModal.vue` + 工具面板「Mock 文件库」卡片；运行中展示可直接复制的
  FastGPT 三项配置与契约端点 curl，并带「最近调用日志」区（经后端代理，无跨域）。

## 兼容性

- 无新增 pip / npm 依赖。
- `mock_llm` / `mock_tools` 的对外函数签名与语义不变（`mock_manager` kind 泛化为加法改动；
  `reconcile` 的启动函数分发由三元表达式改为 kind→函数映射表）。
- `mock_tools.py` 未改动（`mock_files.py` 复用其 `get_host_ip()`）。
- 数据库仅新增 `mock_files` 表，不改既有表结构。

## 顺带修复

- `mock_manager._pid_alive` 增加僵尸进程识别（读 `/proc/<pid>/stat` 状态位，`Z` 即判死）。
  此前一个已退出但未被父进程收尸的 mock 实例，会被裸 `os.kill(pid, 0)` 判成「活着」，
  导致 `/status` 一直显示运行中、`keep_running` 自愈也不触发。三类 Mock（llm / tools / files）
  共用该函数，一并受益。
- `mock_manager._scan_mock` 的通配符判定方向写反：判的是「**查询方** host 是不是 `0.0.0.0`」，
  而语义应当是「**进程绑定的地址**能不能覆盖查询地址」。由于唯一索引只约束 `(host, port)`
  **元组**，`0.0.0.0:19002` 与 `10.109.96.128:19002` 两份配置可以合法共存，于是前者一查状态
  就会认领后者的进程、把对方的 pid 写进自己的 pidfile，再点「停止」就把对方杀了。
  改为看 `phost` 后语义正确；同时给 `_status` 补上 `cfg.host or "0.0.0.0"` 兜底
  （另三个调用点早已如此，只有它漏了）。同样是三类共用，llm / tools 一并修复。

## 验证

- **服务端契约冒烟** `scripts/smoke_mock_file_server.sh`：**通过 27 项，失败 0 项**（含契约端点、
  权限、previewURL、鉴权 401、路径穿越、留痕与内省）。
- **平台级端到端**（远端 10.109.96.128 实机，30 项断言全通过）：前端构建产物确由后端在 `/` 提供
  且已含新卡片与接口；增删改查、一键启停、幂等启动、端口冲突 409、(host,port) 防重 400、
  连接面板四项回显、契约端点实调（7 个顶级目录）、日志留痕、改运行期字段（`auth_token`）
  后停止再启动 PID 必变且旧 token 401 / 新 token 200、停止后日志接口返回 200 + `running=false`
  而非 500。
- **对账与自愈**（后端进程内直调 `reconcile_mock_servers`，33 项断言全通过）：孤儿收养、
  `keep_running` 置 0/1 两种分支、三类 kind 的 pidfile 前缀与进程互不误认。
- **同端口不同 host 的隔离回归**（14 项断言全通过）：A(`0.0.0.0:19007`) 与 B(`<内网IP>:19007`)
  共存时，A 不认领 B 的进程、状态不误报、pidfile 不被写脏、对 A 点「停止」不会杀掉 B。
  该用例经**变异对照**验证：把谓词换回旧写法重跑，7 项断言立刻转红，其中
  `stop_file(A)` 确实返回 `{'status':'stopped','pid':<B的pid>}` 并杀死 B 的进程。
- **回归**：`mock_llm` / `mock_tools` 同类启停与状态反查未受影响（修复后 e2e 30/30、
  冒烟 27/27 重跑通过）。
- **未覆盖**：真实 FastGPT 环境的对拍（TC-006）本轮未执行——手头没有可用的测试版 FastGPT
  环境。已完成的是「契约级等价验证」：直接按前端给出的 baseUrl/authorization 调真实 HTTP
  端点并核对返回结构与设计一致。待有测试环境时按
  [实施计划](20260910-Mock文件库Server实施计划.md) Task 14 Step 4 补做一次即可。
