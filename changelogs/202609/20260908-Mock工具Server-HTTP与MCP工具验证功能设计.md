# Mock 工具 Server（HTTP/MCP 工具调用验证）设计

- 日期：2026-09-08
- 关联：对标 Mock 模型模块（`mock_llm_server.py` + `mock_manager.py` + `MockLLMModal.vue`）
- 状态：已与需求方对齐（brainstorming 收敛），待评审后进入实现计划

## 1. 背景与目标

AI Builder ENV 已提供「Mock LLM」能力：平台托管一个 OpenAI 兼容的本地 Mock Server，
给 FastGPT 一个 `OPENAI_BASE_URL`，让 FastGPT 脱离真实模型可测。

FastGPT 的 **HTTP 工具**与 **MCP 工具**两类「AI 可调用工具」同样需要一个可被 FastGPT
连过来、可观测的本地服务，以便在开发/联调期验证：
- FastGPT 能否正确接入（MCP 拉取工具列表 / HTTP 工具导入并配置）；
- AI 发起工具调用时参数是否真的传到；
- 返回结果能否被 FastGPT 正常收回（决定性的 mock 响应，无需真实后端）。

本功能 = Mock 模型模块的孪生兄弟：**Mock 工具 Server**。同一进程以两种形态同时服务 FastGPT：
- **MCP 形态**：标准 MCP Streamable HTTP 端点，FastGPT 添加 MCP 服务器即可自动列出工具并调用；
- **HTTP 工具形态**：一组 REST 端点 + OpenAPI 3.0 描述，供 FastGPT 的「HTTP 工具集」导入 baseUrl/工具后调用。

## 2. 范围

### 本期（v0.3.x 增量）
- 平台侧：多实例可配（DB 表 `mock_tools`），一键启动/停止/状态，进程托管复用泛化后的 `mock_manager.py`；
- 服务端：单进程独立 uvicorn `mock_tool_server.py`，内置固定一组演示工具，暴露
  MCP 端点、HTTP 工具端点、OpenAPI 构建物料、请求留痕；
- **形态可选择**：每个实例带 `enable_mcp` / `enable_http` 开关（默认都开），spawn 时把开关作为
  argv 传给服务端，服务端只挂载对应端点；两者全关不允许保存/启动；
- 前端：`MockToolsModal.vue`（镜像 MockLLMModal），展示可复制给 FastGPT 的 URL 与「最近调用日志」；
- 端口**页面可配置**，默认 **19001**；
- **地址给具体内网 IP**：提供给 FastGPT 的 URL 用运行时探测到的平台所在内网 IP 拼（非浏览器 host、
  非 0.0.0.0 占位符），便于直接复制使用。

### 二期（本期明确不做）
- 自定义工具 / 自定义 mock 返回内容；
- FastGPT 侧自动写入配置（本期仅「提供 URL、人工去 FastGPT 填」，与 MockLLM 一致）；
- 非 Streamable HTTP 的 MCP 传输优化、鉴权增强。

## 3. FastGPT 侧调研结论（依据 D:\Users\hlf\code\FastGPT）

### MCP 工具
- FastGPT 是 MCP **客户端**（`packages/service/core/app/mcp.ts` `MCPClient`），使用官方
  `@modelcontextprotocol/sdk`；连接先 **Streamable HTTP**，失败回退 **SSE**。
- 配置只需一个 URL（+ 可选 headers/secret）。流程：`tools/list` 拉取工具、`$ref` 解引用后归一化
  为 `{name, description, inputSchema}`；`tools/call {name, arguments}` 调用，返回原始
  `CallToolResult`（content 数组）即作为 tool 结果。
- ⇒ 只要我们的 Server 是**符合 MCP 规范的 Streamable HTTP server**，即可被 FastGPT 直接接入，
  无需私有约定。

### HTTP 工具
- 工具定义在「HTTP 工具集」：`baseUrl` + 每工具 `{name, path, method, inputSchema, requestSchema,
  outputSchema, staticParams/staticHeaders/staticBody}`（`packages/global/core/app/tool/httpTool/type.ts`）。
- 运行时 `runHTTPTool`（`packages/service/core/app/http.ts`）：`new URL(path, baseUrl)` 发起请求；
  - **GET**：AI 参数并入 **query string**；
  - **POST/PUT/PATCH**：默认 body 为 `{}`，参数需通过 `staticBody` 模板里的 `{{变量}}` 占位替换
    才会被带入 —— 约定较重；
- 返回体**无强制封装**：FastGPT 把响应 JSON 原样作为 tool 结果回给 LLM（`rawResponse`）。
- ⇒ 为让 HTTP 形态「填了就能调通」，本期工具统一以 **GET + query 传参**实现。

### 网络可达性
- HTTP 工具 SSRF 检查：默认放行内网（`CHECK_INTERNAL_IP` 未置 `true` 时仅拦
  localhost/云元数据端点，见 `packages/service/common/system/utils.ts` `isInternalAddress`）。
- ⇒ Mock Server 绑 `0.0.0.0`，填给 FastGPT 的地址用**运行时探测的平台内网 IP** 拼（非浏览器 host、
  非 127.0.0.1），**不能填 127.0.0.1**。

## 4. 总体设计

```
┌──────────────────────── AI Builder ENV（平台） ────────────────────────┐
│  Frontend  MockToolsModal.vue  ──(status/start/stop/log)── /api/mock-tools/*│
│  Backend    mock_tools router ── mock_manager(kind='tools') ── spawn     │
│              └── {id}/log 代理：回环 fetch http://127.0.0.1:<port>/log   │
└──────────────────────────────────────────────────────────────────────────┘
                          │ 独立 uvicorn 进程  (port 默认 19001, 可配)
                          │ 按 enable_mcp/enable_http 开关选择性挂载
                          ▼
            mock_tool_server.py  (FastAPI, openapi_url=None)
              ├─ GET  /health                         (就绪探测, 恒有)
              ├─ POST/GET /mcp     MCP Streamable HTTP (官方 mcp SDK)  仅 enable_mcp
              ├─ GET  /http/...                       (HTTP 工具端点) 仅 enable_http
              ├─ GET  /openapi.json                   (HTTP 工具集导入物料) 仅 enable_http
              ├─ GET  /log                            (最近请求留痕，仅平台后端回环读取)
              └─ GET  /config                         (当前工具清单/运行配置/形态开关)

    FastGPT 侧（人工填，与 MockLLM 一致；IP=运行时探测的平台内网 IP）：
      MCP 服务器 URL   = http://<IP>:<port>/mcp              (enable_mcp 时)
      HTTP 工具集      = baseUrl http://<IP>:<port>  + 导入 /openapi.json   (enable_http 时)

    UI 跨域说明：SPA 只与平台后端(同源)通信；「最近调用日志」经后端代理
    /api/mock-tools/{id}/log 获取，后端在进程存活时回环 fetch 该实例 /log。
    Mock 工具 Server 本身不开放 CORS（无需被浏览器直连）。
```

### 4.1 内置工具集（单一事实源）
`backend/tools/mock_tool_defs.py` 定义工具元数据（name/description/json-schema/handler/HTTP path），
`mock_tool_server.py` 据此**循环注册** MCP 工具 + HTTP 路由 + OpenAPI 路径，避免三处手写漂移；
注册受启动参数 `--enable-mcp` / `--enable-http` 控制：HTTP 形态关闭则不挂 HTTP 路由与 `/openapi.json`，
MCP 形态关闭则不挂 `/mcp`。

| 工具 | HTTP path | 入参 | 返回示例 |
|---|---|---|---|
| `get_server_time` | `GET /http/get_server_time` | — | `{"current_time":"2026-09-08 12:00:00"}` |
| `echo` | `GET /http/echo` | `content:string` | `{"echo":..., "received_params":{...}}` |
| `add` | `GET /http/add` | `x:int, y:int` | `{"sum":n}` |

确定性优先（时间类便于核对；`echo` 顺带回显收到的参数，用于校验参数传递）。

## 5. 组件改动清单

| 层 | 文件 | 改动 |
|---|---|---|
| 模型 | `backend/app/models.py` | 新增 `MockTool`（`mock_tools`：name/host 默认 `0.0.0.0`/port 默认 `19001`/description/keep_running/creator/**enable_mcp 默认 True/enable_http 默认 True**） |
| Schema | `backend/app/schemas.py` | `MockToolCreate/Response` |
| DB | `backend/app/database.py` | `create_all` 自动建新表；迁移追加 `uq_mock_tools_host_port(host,port)` 唯一索引 |
| CRUD | `backend/app/routers/crud.py` | `TABLE_CONFIG` 增加 `mock_tools`；(host,port) 防重从「仅 mock_models」泛化为两类 mock 表；mock_tools 增/改时校验 **enable_mcp 与 enable_http 至少一个为 True**，否则 400 |
| 托管 | `backend/app/mock_manager.py` | 泛化出 **kind**（`llm`/`tools`）：脚本路径、pidfile 前缀（`mktool-`）、argv 识别串、日志前缀随 kind 切换；对外保留 `start_mock/stop_mock/status_mock` 作为 kind='llm' 包装（行为不变）；`reconcile` 遍历两表；新增 `start_tool/stop_tool/status_tool`。kind='tools' spawn 时把 `enable_mcp/enable_http` 作为 `--enable-mcp/--enable-http` 透传；两开关全关由校验层拒绝，不进 spawn |
| 服务 | `backend/tools/mock_tool_defs.py`（新） | 工具集单一事实源 + handler |
| 服务 | `backend/tools/mock_tool_server.py`（新） | FastAPI app（`FastAPI(openapi_url=None)`，避免与自建 `/openapi.json` 冲突）；按 `--enable-mcp/--enable-http` 选择性挂载：MCP 则挂 `/mcp`（官方 `mcp` SDK Streamable HTTP），HTTP 则挂工具端点 + **手工构造 OpenAPI 3.0 `/openapi.json`**（仅描述 3 个 HTTP 工具 + 响应 schema）；`/health`、`/log`（留痕）、`/config` 恒有；`--host/--port` 入参 + `uvicorn.run("mock_tool_server:app", ...)` 启动 |
| 路由 | `backend/app/routers/mock_tools.py`（新） | `GET /mock-tools/status/all`；`GET /mock-tools/{id}/status`、`POST /mock-tools/{id}/start`、`POST /mock-tools/{id}/stop`（方法严格区分，镜像 mock_llm.py）；start/status 响应含**探测的平台内网 IP**（`get_host_ip()`：UDP 连外部路由地址取本机出网 IP，失败降级 hostname），供前端拼具体 URL；**`GET /mock-tools/{id}/log`**（进程存活时后端回环 fetch 该实例 `/log`，未运行返回提示；鉴权） |
| 入口 | `backend/app/main.py` | include mock_tools router；startup 中 reconcile 追加工具表 |
| 依赖 | `backend/requirements.txt` | 新增 `mcp`（官方 python SDK；走内网镜像 `UV_INDEX_URL=http://mirrors.sangfor.org/pypi/simple/`） |
| 前端 | `frontend/src/api/mock_tools.ts`（新） | 增删改查走通用 CRUD + status/start/stop |
| 前端 | `frontend/src/components/MockToolsModal.vue`（新） | 行：名称/端口/描述/自愈/**MCP·HTTP 形态开关** + 启停；增/改表单校验形态至少开一个；运行中按开关与 `status.ip` 展示具体可复制地址（`http://<ip>:<port>` 的 `/mcp`、根、`/openapi.json`）+「最近调用日志」区（经后端代理 `GET /api/mock-tools/{id}/log` 取）+ 刷新 |
| 前端 | `ToolsPanel.vue` / `App.vue` | 加「Mock 工具」卡片按钮并接线 |

### 5.1 mock_manager 泛化要点（低风险路径）
- 现硬编码：`MOCK_SCRIPT`、`_parse_mock_argv` 匹配 `mock_llm_server.py`、pidfile 前缀 `mock-`、
  `reconcile` 只查 `MockModel`。
- 泛化：`KIND` 表存 `{llm: script/识别串/前缀, tools: script/识别串/前缀}`；pidfile/日志名 = `{前缀}-{id}`。
- 兼容保障：mock_llm 全部对外函数签名与语义不变（内部改走 kind='llm'），改后对 mock_llm 起停/收养做一次冒烟回归。
- (host,port) 唯一约束是**分表**的（`uq_mock_models_host_port` / 新 `uq_mock_tools_host_port`）：一张 llm 行与一张 tools 行在 DB 层可同端口，但 argv 识别串按 kind 区分，不会互相误收养；真撞端口由 start 的 TCP 探测按 409 拒绝 —— 行为安全，无需跨表唯一。

### 5.2 Mock 工具 Server 细节
- **依赖隔离**：`mcp` SDK 仅 mock_tool_server 使用；运行于同一 venv（mock_llm 亦如此），满足 pydantic≥2 即可（当前 2.13.4）。
- **留痕**：进程内环形缓冲（最近 N=200 条）：`{ts, src:'http'|'mcp', tool, params, status, resp_preview}`；
  访问计数按路径累加；access-log middleware 打印（同 mock_llm_server）。端点 `GET /log` 仅由平台后端
  回环读取（经 `/api/mock-tools/{id}/log` 代理）；**Server 不开放 CORS**（浏览器不直连，规避跨域）。
- **就绪契约**：`/health` 返回 200，`mock_manager` 启动等待该端点。

## 6. 端到端数据流

1. 用户在平台「Mock 工具」Modal 新建实例（port 默认 19001，可改；选择开启 MCP/HTTP 形态）→ 保存 mock_tools 行；
2. 点击启动 → `mock_manager(kind='tools')` spawn `mock_tool_server.py --host 0.0.0.0 --port <p> --enable-mcp <0|1> --enable-http <0|1>`，
   `/health` 就绪后置 running；撞端口/未就绪如实报错（带日志尾部）；
3. 平台前端用 `status.ip` + port 展示**开启形态对应的具体地址**（http://<ip>:<p> 的 /mcp、根、/openapi.json），用户复制；
4. FastGPT MCP（enable_mcp 时）：填 `http://<ip>:<p>/mcp` → 自动 `tools/list` 拉出 3 工具 → 对话触发 `tools/call`；
5. FastGPT HTTP（enable_http 时）：HTTP 工具集导入 `/openapi.json` 生成工具 + baseUrl 填 `http://<ip>:<p>` → 触发 GET 调用（参数走 query）；
6. 平台「最近调用日志」出现对应记录 → 判定真实调通、参数正确。

## 7. 错误处理
- 启动失败/撞端口：复用 mock_manager 语义（`MockError`），错误带日志尾部，HTTP 4xx/5xx 如实返回；
- MCP 连接/调用失败：服务端打印；FastGPT 侧返回其自身错误文案，可在平台留痕中对照；
- 形态全关：crud 层 400 拒绝保存/修改（enable_mcp 与 enable_http 至少开一个）；
- 日志代理：`/mock-tools/{id}/log` 在进程未运行时返回「未运行」提示而非 500；
- 日志读写失败：降级为空字符串，不阻塞启停。

## 8. 验证方式
1. 单测/手测服务端（起进程后 curl）：
   - `GET /health` 200；
   - MCP：`initialize` + `tools/list`（应含 3 工具）+ `tools/call echo/add/get_server_time`；
   - `GET /http/echo?content=hi`、`GET /http/add?x=2&y=3`、`GET /openapi.json` 返回 OpenAPI 3.0；
2. 平台冒烟：增删改查 mock_tools + 启停 + 撞端口拒绝 + 重启后 reconcile 收养 / keep_running 自愈；
   形态开关：`--enable-http 0` 启动后 `/http/...` 与 `/openapi.json` 返回 404 而 `/mcp` 正常，反之亦然；
   全关保存被 400 拒绝；status/start 返回可复制的具体内网 IP；
3. **真实 FastGPT 对拍（spike，实现第一步）**：选一台测试 FastGPT 环境，MCP 填 URL 拉出 3 工具并触发一次对话调用；
   HTTP 工具集用 openapi.json 导入 + baseUrl 触发一次；确认「OpenAPI 导入产物 + baseUrl + GET 调用」
   与真实 aipaas 版 FastGPT 的 HTTP 工具集 UI 相符（若导入字段有出入，以此对拍结论为准微调 openapi.json 结构）。
4. mock_llm 回归：泛化后 mock_llm 启/停/状态/收养仍正常。

## 9. 实施顺序（供 writing-plans 展开）
1. **spike**：真实 FastGPT 对拍（见 §8.3），锁定 openapi.json 结构与 MCP 连接细节；
2. 依赖：requirements 加 `mcp` 并安装（内网镜像）；
3. `mock_tool_defs.py` + `mock_tool_server.py`：/health、3 个 HTTP 工具、openapi.json、留痕、MCP 挂载、`--host/--port` 启动；
4. `mock_manager.py` 泛化（kind），mock_llm 冒烟回归；
5. 后端接入：models/schemas/database/crud/router/main；
6. 前端：api + MockToolsModal + ToolsPanel/App 接线；
7. 平台级冒烟 + 真实 FastGPT 端到端（§8）；
8. changelog 补记 + 版本说明。

## 附录：自检清单
- [ ] 范围无二期内容混入（无自定义工具、无自动写 FastGPT 配置）；
- [ ] mock_llm 既有行为/接口不变（kind 默认 llm 包装）；
- [ ] HTTP 工具端点全为 GET+query（规避 body 模板约定）；OpenAPI 含响应 schema；
- [ ] MCP 端点符合官方 SDK Streamable HTTP；与真实 FastGPT 拉取/调用成功为通过标准；
- [ ] 形态可选择性挂载（enable_mcp/enable_http 各自生效），全关被 crud 400 拒绝；
- [ ] 提供地址为**探测到的具体内网 IP** 拼成（`get_host_ip()`，失败降级 hostname），非 127.0.0.1/0.0.0.0；`/health` 供托管就绪探测；
- [ ] 留痕包含 http/mcp 来源标识；UI 经后端代理 `/api/mock-tools/{id}/log` 刷新查看（无跨域）；
- [ ] Server 用 `openapi_url=None` 关闭 FastAPI 自带 /openapi.json，自建仅含 HTTP 工具的 OpenAPI 3.0；
- [ ] 端口可配置默认 19001；(host,port) 唯一约束 + 建表迁移。
