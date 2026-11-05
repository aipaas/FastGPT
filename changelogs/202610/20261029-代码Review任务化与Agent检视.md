# 代码 Review 任务化 + Agent 检视（2026-10-29）

- 版本：0.3.3.0 → **0.3.4.0**
- 验证：`python -m pytest -q` → **472 passed**（其中 `tests/test_code_review_scan.py` 50 例，本轮重写）；`vue-tsc -b && vite build` → 本地与 155 均 0 error（`index-CAy8Sz7h.js`）；**155 端到端实测 A~H 八段全绿**（`scripts/_verify_review.sh`）+ 浏览器交互复核 6 张截图、console 0 error，见第 9 节
- 未覆盖项见末尾「尚未验证 / 遗留」：**真实 agent 报告需要内网网关 token**，未给之前只验到「未登录 → 任务以明确原因失败」

## 1. 起因：两条机械判据撑不起「代码 review」

原实现的检视逻辑是硬编码的两条规则（上游停发符号仍被引用、依赖方向违规），跑在图谱快照的
符号索引上。问题不在对错，而在**能力封顶**：判据登记表 `JUDGES` 里有什么，报告就只有什么，
合入引入的契约漂移、破坏性变更未收口、边界条件反了这类真正需要读代码的问题一条都出不来。

本轮把执行引擎换脑：以图谱快照目录为 cwd 拉起 `claude -p`（headless）做检视，findings 走同一张
`i18n_scan_issues` 落库。机械判据（`JUDGES`/`JUDGE_LABELS`/`judge_*`/`compose_report` 及其 import
链路）**整段删除**，不留任务级开关。

## 2. 四项已定决策

| 决策 | 选定 | 放弃的备选与理由 |
|------|------|------------------|
| CLI 鉴权 | `base_url / token / model` 落库、界面可填、读取掩码 | 只读环境变量：部署机 `claude -p` 实测 `Not logged in`，`~/.claude.json` 无凭据，而环境里的模型是 OpenAI 兼容协议，CLI 不能直连——必须能指到内网网关 |
| 判据去留 | 机械判据全删，`issue_type` 由 agent 自由填 | 加开关并存：两套口径的 facets 与筛选要做 code↔label 折算，界面永远分不清「谁报的」 |
| 任务粒度 | 一任务一仓，多选仓库 = 批量建 N 个任务 | 单行配置扫全仓：与代码图谱的「一仓一图一快照」模型不一致，且无法按仓设周期 |
| 图谱时间 | 不落库，按 `repo_name` 现查 `kb_repo_configs`/`meta.json` | 建任务时快照：图谱每天重index，存下来的时间第二天就是假信息（与「下次执行时间不落库」同一原则） |

## 3. 数据模型

`backend/app/models.py` 的 `ScanConfig` 由「单行」变「多行 = 多任务」，加三列（沿用
`database.py:init_db()` 的 inspect + `ALTER TABLE ... ADD COLUMN` 迁移写法）：

| 列 | 用途 |
|---|---|
| `repo_name TEXT DEFAULT 'agent-builder'` | 该任务扫哪个仓（= `kb_repo_configs.name`，也是快照目录名） |
| `agent_tool TEXT DEFAULT 'claude'` | 检视工具：`claude` \| `codex`（第二个 CLI 只留命令形态） |
| `agent_model TEXT DEFAULT ''` | 模型路由；空 = 用全局 agent 设置 |

「是否包含 submodule」**不加新列**，复用已有的 `diff_upstream_submodule`（语义即「扫 submodule
pin 变更带入的上游 diff」），界面标签叫「包含 submodule」。`i18n_scan_tasks` 加同名三列，建任务时
**快照进任务行**——任务可复现，不受后续改配置影响。

新增单行表 `review_agent_settings`：`tool / base_url / model / token / permission_flag /
timeout_seconds / updated_at`。token 只写不读回明文（接口返回 `***` + 末 4 位，PUT 不带 token
时掩码不回写）。

迁移回填：`UPDATE scan_configs SET repo_name='agent-builder' WHERE pipeline_code=
'agent-builder-review' AND repo_name 为空`。**历史 task 的 `repo_name` 有意不回填**——旧任务只有一仓，
但猜出来的仓名会污染「按仓互斥」判据，宁可留空。

## 4. 执行层：`tools/agent_review.py`（深模块）

对外只露 `preflight()` / `run_review()`，内部四个约束：

1. **不自己拼 Popen**：子进程统一走新抽的共用件 `scan_runtime.stream(cmd, cwd, *, log, timeout,
   cancel, extra_env, on_line) -> StreamResult(returncode, tail, aborted)`，于是 pipe 排空、取消
   kill、静默看门狗（`threading.Timer`，解决子进程不输出时 `readline` 卡死）与两条扫描流水线同源。
   `ACTIVE_STATUSES` 加 `agent_reviewing` / `parsing` 两态，阶段链变为
   `preparing → diffing → agent_reviewing → parsing → success`。
2. **报告取文件不取 stdout**：`build_prompt(..., report_path=ar.report_path(task_no))` 让 agent 把
   JSON 写到指定绝对路径，读取侧走同一 helper。写入路径与读取路径分叉是「报告永远为空」最难查的
   成因，测试用 `REPORT_MARKER` 从 `cmd[2]` 反解路径钉这条不变式。
3. **模型名喂 5 个变量**：`ANTHROPIC_MODEL` + `ANTHROPIC_DEFAULT_{HAIKU,OPUS,SONNET}_MODEL` +
   `ANTHROPIC_REASONING_MODEL` 一起注入。只设 `ANTHROPIC_MODEL` 时，CLI 内部按档位取模型名，子任务
   会回落到它内置的官方模型名而在网关侧 404。
4. **鉴权缺失就明确失败**：CLI 没装 / `base_url`+`token` 不齐 → `AgentUnavailable` → 任务 `failed`
   且 `error_message` 给原文，绝不静默交一张空报告（空报告和「没配置」在界面上必须能区分）。

`parse_findings()`：缺 `detail`/`code_location` 补「证据不足：<原因>」并置 `confidence='待证'`；
`已证` 但没 `evidence` 一律降级；坏 JSON / 非零退出（带 CLI 尾部输出）/ 超时 → `failed`。

互斥与限流：`active_review_task` 由「全局一条在跑」改为**按 `repo_name + branch` 互斥**；全局并发上限
`review_agent_concurrency`（默认 2，env 级）用 `threading.Semaphore` 守 `claude` 子进程数——同机还跑着
图谱索引，不限流会互相拖垮。

## 5. API：单例端点换成任务族（19 个）

删掉 `GET/PUT /review-scan/config`、`/config/toggle`、`/config/run-now`，命名与 `/kb/*` 同构：

- `GET /review-scan/configs` — 每行带 `next_run_time`（调度器现取）、`schedule_desc`、
  `last_run_time/last_run_status/last_error`、`graph_updated_at`、`snapshot_status` 与最新一次任务的
  `status/stage/progress/issue_count`
- `POST /review-scan/configs/batch`（`items[]` + `run_now`）/ `PUT|DELETE /configs/{id}` /
  `POST /configs/{id}/run-now` / `/toggle` / `GET /review-scan/jobs`
- `GET /review-scan/repos` — 建任务选仓来源：`kb_repo_configs` 为主（分支、快照状态、图谱更新时间），
  `kb_catalog` 补齐未建图谱的仓
- `GET|PUT /review-scan/agent`、`POST /review-scan/agent/check`
- `GET /review-scan/tasks/{id}/log` — JSONL 增量读（与 `/kb/runs/{id}/log` 同形态）
- 任务/问题/facets/导出/取消/删除沿用；**facets 去掉 `JUDGE_LABELS` 折算**；导出 `scope` 补
  `repository_name` 与 `include_submodule`

批量建任务的返回形态照 `/kb/repos/batch`：唯一性 = `(repo_name, scan_branch)` 不重复，重名 `name`
与新仓同分支占用落 `skipped`，非法/不存在仓落 `failed`，跑不起来落 `run_skipped`；`run_now` 对**所有
created 配置**生效（不看 `enabled`）。`DELETE /configs/{id}` 把历史任务的 `config_id` 置空而非级联删。

`review_scheduler.py`：`ensure_default_config` 降级为「仅在库空时补一条 agent-builder 默认任务」，
`init_review_scheduler_from_db` 按 enabled 集合逐个挂 job（job id 前缀 `review_scan_`），cron 与
run-now 走同一条执行链，终态回填写在 runner 的 `finally` 里而不是调度器回调——否则「立即执行」跑完
状态会永远停在 running。

## 6. 本轮修掉的两个真实缺陷

- **`task_no` 撞唯一索引**（全量 pytest 随机 `IntegrityError`）。`task_no` 是三合一身份：唯一键 +
  JSONL 日志名 + 报告文件名，撞名既 500 又会让两个任务的报告互相覆盖。根因是它只靠时间戳，而
  Windows 的时钟粒度约 0.1~1ms，同一批连建必撞。改为时间戳 + 进程内 `itertools.count()` 后缀
  （`REVIEW-20261028-221125-651933-2`），测试 helper 同源修正，并补回归用例
  `test_task_no_stays_unique_for_back_to_back_creates`（两仓交替连建 4 单，每条落终态释放按仓互斥位）。
- **护栏失败时任务日志一片空白**。`run_review()` 原先在打开 `JsonlLog` 之前就抛 `AgentUnavailable`，
  于是「未配置鉴权」的任务详情抽屉里运行日志是空的，失败原因只藏在 DB 字段。现在日志文件先开、
  护栏经 `_fail()` 写一行 `ERROR` 再抛，超时/非零退出同样留痕。

## 7. 前端：`CodeReviewModal.vue` 按代码图谱范式重写

排版逐块对齐 `KnowledgeBaseModal.vue`：顶部标题+说明+按钮（创建扫描任务 / 刷新 / agent 配置）、
行内立即执行、`useTableFillers` 撑满、Dialog 建任务、Sheet 详情、1500ms 双轮询到无活动任务自停。

- 表格列（顺序即口径）：扫描任务（名称 + 仓库/分支 + 周期 + 工具）｜状态｜实时进度（进度条 + `stage`
  文案 + 失败原因）｜最近扫描时间｜扫描范围（分支 · 含/不含 submodule · `base..head` · 图谱时间）｜
  问题数量（可点进详情）｜操作
- 创建对话框：仓库**多选**列表（每行显示图谱更新时间与默认分支）→ 生成草稿行可改任务名/分支；共享
  设置 = 定时开关 + 执行周期（每天固定时刻 | 按间隔 分/时/天）+ 包含 submodule + 检视工具 + 模型路由；
  底部「仅创建」「创建并立即执行」
- 详情抽屉顶部四字段：下次预计执行时间 / 执行周期 / 最近一次自动执行时间 / 图谱更新时间，随后是
  工具与窗口、历史执行下拉、运行日志（增量滚动，只留尾 1500 行）、问题表 + 筛选
- agent 未登录/未配置：列表页与抽屉顶部都显示 `agent/check` 的 `detail` 原文，给「检测登录态」「去配置」
  两个入口（配置 Dialog 填 base_url / token / model + 超时 + 检测按钮）
- `config/nav.ts` 里 `code-review` 的 `desc` 改为 agent 检视口径，去掉「机械判据」表述

复核时修掉一处组件用法 bug：问题筛选的 5 个下拉用 `<SelectItem value="">全部</SelectItem>`，reka-ui 的
Select 明确禁止空串值，打开抽屉即抛 5 条 `A <SelectItem /> must have a value prop that is not an empty
string`。改成 `ALL_OPTION='__all__'` 哨兵（`FormModal.vue` 已有同款约定）并在选中时折算回空串；同时
`facetItems()` 滤掉 facets 可能带出的空值（历史机械报告的 `issue_type`/`target` 可为空），修后 console 干净。

## 8. 测试

`backend/tests/test_code_review_scan.py` 重写为 **fake `scan_runtime.stream` + 固定 findings JSON 驱动**，
50 例覆盖：configs 批量建（重名 / 同仓同分支冲突 / 非法仓）、run-now 与 cron 同源、submodule 开关对
窗口与 prompt 的影响、findings 解析（缺字段→待证、坏 JSON→failed、非零退出→failed+CLI 原文、未配置
→明确报错且落日志）、按仓互斥与并发上限、取消能 kill 子进程、`/configs` 的 `next_run_time` 与
`graph_updated_at` join、日志增量读、多 job 重启重建、掩码不回写。迁移用例用临时 sqlite 引擎直接喂
`migrate_scan_tables()`：老库单行升级后 `repo_name` 回填正确、历史 review 任务与 6 条问题仍可见。
不打真实网络、不依赖 `claude` 登录态。

## 9. 155 实测

`scripts/_verify_review.sh`（A~H 八段，只读为主，本轮建的数据在 H 段自清）在
`10.109.96.155:/home/ubuntu/AI_Builder_ENV` 上跑，26 个文件推送后与本地**去 CRLF 逐字节 md5 一致**，
远端 `vue-tsc -b && vite build` ✓，`_restart_backend.sh` 起来无迁移报错：

| 段 | 结果 |
|---|---|
| A | 默认任务在位；`review_scan_1` job `cron[hour='2',minute='0']`，`next=2026-10-29T02:00:00+08:00`，`graph_updated_at` join 成功 |
| B | `/repos` 10 仓，全部 `has_graph=True snapshot=ready`，带各自默认分支与图谱时间 |
| C | `agent` GET = `claude / https://newapi-ai.sangfor.com/ / glm-5.2-router / 掩码空 / 1800 / 并发 2`；`POST /agent/check` → `installed=True configured=False reachable=False`，detail 原文「未配置内网网关鉴权…」；不带 token 的 PUT 未回写掩码 |
| D | 批量建 2 个任务：`created=[VERIFY-ab→fastgpt-chart id=2, VERIFY-fc→fastgpt-plugin id=3]`、`skipped=[{"VERIFY-ab":"「agent-builder · main」已有任务…"}]`（一任务一仓生效）、`failed=[{"VERIFY-bad":"仓库 nonexistent-repo 不在可选列表"}]`；重放整批 `skipped`；两个 job 并存 `review_scan_1/2`（未启用的那条不挂 job） |
| E | 两条任务并发起跑（`agent_reviewing` 与 `preparing` 同时可见 → 并发上限 2 生效），终态 `failed` 且 `error_message=未配置 Claude Code 的网关鉴权…`；日志首读 `lines=1`（`ERROR` 那行），按返回 offset 二读 `lines=0` |
| F | 历史任务 id=3 的 6 条报告在新端点下仍可读：facets `issue_types=[('上游停发符号仍被引用',6)]`、`confidences=[('已证',3),('待证',3)]`（**无 code↔label 折算**）；本轮失败任务 facets 为空但接口 200；导出 `scope.repository_name=fastgpt-chart`、`include_submodule=True`、`agent={"tool":"claude","model":""}` |
| G | `toggle` 暂停 → `review_scan_2` 从 jobs 消失；`PUT` 改每 2 分钟 → interval job 重建并给出 `next_run_time` |
| H | 逐条 cancel 后 `DELETE` 两个配置 → HTTP 200，列表只剩 id=1，历史任务保留 |

浏览器复核（强制刷新加载 `index-CAy8Sz7h.js`）：任务列表 7 列齐全、创建弹窗 10 仓多选→勾选
`fastgpt-chart` 生成可改草稿行、共享设置四要素齐、详情抽屉四字段与运行日志（`10-29 02:00:00` 那条
`ERROR` 正是第 6 节补的护栏日志，由 02:00 的 cron 自动跑出来）、agent 配置弹窗「检测登录态」回显
`CLI 已安装 / 鉴权 缺项 / 连通 失败` + 原文提示；console 0 error。截图：
`shot1_home.png`、`shot2_tasklist.png`、`shot3_modal_repolist.png`、`shot4_draft_row.png`、
`shot4b_draft_settings.png`、`shot5_drawer_top.png`、`shot6_drawer_filter_table.png`。

## 10. 尚未验证 / 遗留

- **没跑到真报告**（已被第 11 节取代）：当时库里 `review_agent_settings.token` 为空、`claude -p` 未登录；
  后来确认网关注入不是正确方向，现已改为固定跟随本机登录，见第 11 节。
- 原计划的 `codex` 通道已由 `csc`（CoStrict CLI）替代：两者都不是网关鉴权，`claude` 与 `csc`
  的命令形态同构（`-p` / `--output-format stream-json` / `--verbose`），只是可执行文件名不同。
- 历史 6 条机械判据报告原样保留（`repo_name`/`agent_tool` 留空），facets 里它们的 `issue_type` 仍是
  旧中文标签——新报告由 agent 自由填类型名，两套标签会在筛选里并存，属预期。
- 计划文本写的「更新 `CHANGELOG.md`」与仓库现行惯例冲突（该表自 0.3.1.7 起停止维护），已按惯例落
  `README.md` 当前版本 + 版本记录表 + 本文件；文件名按发布日 `20261029`（计划起草日为 10-28）。

## 11. 追加：agent 固定跟随本机登录 + 一键探测 CLI

网关注入（`base_url/token/model`）那套配置整体移除：部署机上的 Claude 登录态本来就由本机持有，
再让用户手填一套令牌只会制造「配了但和 CLI 实际用的不是同一个身份」的歧义。现在只有一种运行方式：

- `run_review` 起子进程时**不注入任何 `ANTHROPIC_*`**，`scan_runtime.stream` 的
  `{**os.environ, **extra_env}` 原样继承后端进程环境与 `~/.claude` 登录态；
- `review_agent_settings` 只保留 `tool` / `executable` / `permission_flag` / `timeout_seconds`
  （旧库启动时自动补 `executable` 列；网关字段从 ORM 与配置里删除，旧列留在库里不读）；
- 任务级 `agent_model` 退化为历史字段：模型由本机 Claude 配置决定，建任务弹窗不再显示「模型路由」。

**CLI 定位**：`executable` 为空时按 tool 名探测，非空时只认这一条（找不到就直说路径不存在，
不回落 `PATH`——悄悄换一个 claude 会让人误以为绑定生效）。

**一键探测**（`GET /api/review-scan/agent/detect?tool=claude|csc`，只读，**已内置登录态检测**）：
同一台主机既可能装 `claude` 也可能装 `csc`，探测按 `tool` 分别找，候选路径里的 `{tool}` 占位符
在运行时替换，两种工具共用同一张路径表。

| 平台 | 探测顺序 |
|---|---|
| Windows | `PATH`（`{tool}` / `{tool}.cmd` / `{tool}.exe`）→ `%APPDATA%\npm`、`%LOCALAPPDATA%\pnpm`、`%USERPROFILE%\.local\bin`、`%ProgramFiles%\nodejs` → `npm prefix -g` |
| Linux | `PATH` → `/usr/local/bin`、`/usr/bin`、`/opt/{tool}/bin`、`~/.local/bin`、`~/.npm-global/bin` → `npm prefix -g` |
| macOS | `PATH` → `/opt/homebrew/bin`、`/usr/local/bin`、`~/.local/bin` |

候选逐个跑 `--version`，能报出版本才算 `ok`；`recommended` 是第一个真能执行的，界面把它填进输入框，
用户点保存才落库。已配置路径失效时该条仍以 `路径不存在` 回显，避免界面误报「没探测到」。
Windows 刻意不列 `.ps1` 与无扩展名的 bash shim：`Popen` 起不来，只会给结果添噪声。

**登录态并入探测**：找到 `recommended` 后立刻用该二进制跑一次
`-p "只回复两个字母：OK"` 冒烟（`login_probe`，90 秒超时），回出 `OK` 才算
`login.ok=true`，否则把 CLI 最后一行原文放进 `login.detail`。界面上不再有单独的「检测登录态」
按钮——一次点击同时回答「装没装、能不能跑、登录没登录」三件事。`/agent/check` 保留给脚本与外部
调用，内部实现同样走 `login_probe`，不再有两套判据。

界面不再暗示「只支持 Windows」：配置页直接显示后端主机平台与当前解析路径，说明 Linux 同样支持，
并给出「一键探测（含登录态）」按钮与候选列表（路径 / 来源 / 版本 / 失败原因）。

本地（Windows）实测：`GET /api/platform/agent` → `platform=win32`、
`detected_path=C:\Users\PANLICHAO\AppData\Roaming\npm\claude.CMD`；`/detect?tool=claude` 返回单条候选
`ok=true version=2.1.316 (Claude Code)`、`login.ok=true`；`/detect?tool=csc` 返回
`csc.CMD 4.2.48`、`login.ok=true`。Linux 侧走同一段代码（常见路径 + `which` + npm 全局），
本轮未在 155 上重跑；后端单测覆盖「显式路径优先/填错不回落」「探测去重与推荐」「不注入 env」
「旧库补列」「csc 命令形态」等，`test_code_review_scan.py` 57 条全过。

## 12. 追加：agent 配置上移平台 + API Key 开放接口

agent 是平台能力而不是代码 review 的私产：同一台机器将来可能被 CI、外部工单系统调用，配置若锁在
某个业务页里，外部看到的状态和内部执行用的就会分叉。因此拆成两层：

**平台级配置**（`backend/app/agent_settings.py`，单一读取/更新/探测口径）
- `GET/PUT /api/platform/agent`：平台设置页使用；
- `GET /api/review-scan/agent`、`PUT /api/review-scan/agent`：旧入口保留，与上面读写**同一行**
  `review_agent_settings`，不是两份数据；
- `GET /api/platform/agent/detect`、`GET /api/review-scan/agent/detect`：同一段探测逻辑。

**开放接口**（`backend/app/routers/platform.py` + `api_keys` 表）
- 密钥格式 `abk_` + `secrets.token_urlsafe(32)`，库里只存 SHA-256 哈希与前 12 位前缀；
  明文只在创建响应里出现一次，列表接口永不返回；
- 请求头支持 `X-API-Key: abk_...` 或 `Authorization: Bearer abk_...`；吊销（删除）后立即 401；
- 端点：
  - `GET /api/open/agent?check=true`：返回与内部同一份 agent 配置 + `installed`；
    `check=true` 时才跑登录态冒烟（外部按需付费等 90 秒），默认 `login=null`；
  - `GET /api/open/review/configs`：可被外部触发的 review 任务（id/name/repo/branch/enabled/tool）；
  - `POST /api/open/review/tasks`：按 `config_id` 或 `repo_name`+`branch` 建任务，可选 `run`；
    复用 `cr.create_review_task`，窗口判据、同仓同分支互斥（409）、快照未就绪等跳过原因全部同源；
  - `GET /api/open/review/tasks/{id}`：查任务状态与问题数。

**前端**：入口放在顶栏右上角齿轮（`AppHeader.vue`），点击打开全局弹窗 `PlatformSettingsModal.vue`；
弹窗内用 Tab 分栏，第一个 Tab「Agent 配置与 API Key」同时包含 agent 配置、一键探测（含登录态）、
超时与并发说明、API Key 列表/生成（明文仅一次 + 复制）/吊销，第二个 Tab「调用说明」放鉴权方式、
curl 示例与端点清单——后续平台能力继续加 Tab 即可。
`CodeReviewModal` 的「agent 配置」入口改为打开同一弹窗，任务弹窗里仍可按任务选择 `claude`/`csc`；
侧边栏不再单列「平台设置」。

验证：`test_platform_api.py` 4 条通过（密钥生命周期、`check=true` 返回登录态、外部触发复用互斥护栏、
平台页与旧端点同源）；后端合计 61 条通过；本地实测创建 `abk_...` 后
`GET /api/open/agent` 返回 `installed=true`，撤销后同一密钥立即 401。155 未改动。


## 13. 修复：切换工具后仍探测/执行旧 CLI

现象：把平台工具从 `claude` 换成 `csc` 并保存后，一键探测仍返回 `claude.CMD`、`2.1.316`。

原因：`executable` 是单列且与工具无关。切换 tool 时旧路径 `claude.CMD` 原样留在配置里，
`cli_path("csc", cfg)` 优先认显式路径，于是「界面选 csc、探测和执行都是 claude」。

修法（两侧同时收口）：
- `apply_update`：tool 变化且本次没显式给 `executable` 时清空旧路径——路径属于上一个工具；
- `cli_path`：显式路径的文件名是另一种受支持工具（`claude.CMD` / `csc.CMD` 这类）时不当真，
  回落按当前 tool 名探测；自定义命名的包装脚本（文件名不含工具名）仍按用户填的走；
- 前端切工具时同步清空路径输入框，避免用户看到上一个工具的路径又原样保存。

测试：新增「换工具清空遗留路径」「遗留 claude 路径不用于 csc、包装脚本不误判」两条，
`test_code_review_scan.py` + `test_platform_api.py` 合计 **63 passed**。
本地库中的遗留 `executable=claude.CMD` 已通过 PUT 清空，`/api/platform/agent` 现为
`tool=csc`、`detected_path=...\csc.CMD`，`/detect?tool=csc` 返回 `4.2.48`、`login.ok=true`。
注意：任务级 `agent_tool` 是独立设置，已有任务若仍是 `claude`，需在任务编辑里改为 `csc`。

## 14. 优化：任务级 API Key / 工具选择 + 详情三 TAB

**任务配置（创建与编辑共用一个弹窗）**
- 建任务时可选：仓库（多选，一仓一任务）、扫描分支、定时开关与周期（每天固定时刻/按间隔）、
  是否包含 submodule、检视工具（`claude` / `csc`）、检视 API Key；
- 编辑复用同一个弹窗，回填上述字段；不再从本页跳「平台设置」——agent 与密钥仍在右上角齿轮里配置。

**「检视 API Key」的语义（与用户确认）**
- 绑定的是平台开放 API Key（`abk_...`），只用于**归属与外部触发鉴权**，不会注入 CLI；
  实际执行仍继承本机 claude/csc 的登录态；
- 任务行存 `scan_configs.api_key_id`（可空）；建/改时校验密钥存在且未吊销，否则 422；
- `POST /api/open/review/tasks` 增加归属校验：任务绑定了 A 密钥时，B 密钥触发直接 403，
  且在创建任务前拦下（不会留下半条执行记录）；
- 吊销密钥时一并把任务上的绑定清空，避免孤儿 id；`GET /api/open/review/configs` 回显 `api_key_id`；
- 未绑定时保持开放语义：任何有效开放密钥都可触发。

**详情抽屉改为三个 TAB**
- 「问题清单」：序号、详情（含类型/严重度/影响面/证据徽标）、关联影响及操作步骤
  （`impact` + `repro_path` + 后端入口/页面）、涉及代码及文件（`code_location` + 代码片段 + 依据）；
  按用户要求移除全部筛选控件与复制列，导出 JSON 仍保留；
- 「运行日志」：整块高度显示，打开/切回 TAB 自动滚到最新；
- 「任务配置信息」：任务名、仓库/分支、定时与下次执行、submodule、工具、绑定的 API Key、
  最近自动执行、图谱时间、执行窗口、触发方式、创建人/时间、最近错误、备注；
- 历史执行选择、取消/删除、暂停定时仍在 TAB 之上，切 TAB 不丢上下文。

**验证**
- `test_platform_api.py` 新增绑定用例：建任务绑定、非法 id 422、开放清单回显、异钥触发 403
  且不产生任务、吊销后自动解绑、解绑后其他密钥可触发；
- `test_auth_surface.py` 把 `/api/open/*` 单列为 `OPEN_API_ROUTES`（走 `require_api_key`，
  对匿名仍是 401），避免被误判成匿名端点；
- 后端全量：**484 passed, 2 failed**；两条失败均为既有环境缺 `jwt` 模块
  （`test_auth.py` 的 PyJWT 过期/缺 sub 用例，与本次改动无关）；
  `test_auth_surface.py + test_platform_api.py + test_code_review_scan.py` 合计 **67 passed**；
- 前端 `vue-tsc -b` 与 `npm run build` 通过；
- 本地实测：建临时密钥 A/B → 任务 1 绑定 A → `/api/open/review/configs` 回显 A →
  B 触发返回 403 → 解绑并吊销两把临时密钥，配置恢复为不绑定。155 未改动。

## 15. 排版对齐代码图谱 + 选仓口径改为「代码仓库」

- 去掉代码 review 页顶部的标题、徽标与说明段，版式与 `KnowledgeBaseModal`（代码图谱）一致：
  操作栏只保留「创建扫描任务 / 刷新」，按钮位于表格左上角；
- 创建弹窗的选仓来源按「代码仓库」表述：标签改为「从代码仓库选择（可多选）」，
  说明改为「执行时后端会结合该仓代码图谱识别关联场景」；
  代码仓库选项上的 `graph_updated_at` 仅作为「快照时间」提示，未建快照显示「无快照」/「快照未发布」；
- 列表与详情里的「图谱时间」统一改称「快照时间」，空态提示改为「点击左上角创建扫描任务从代码仓库添加」；
- 后端 `/review-scan/repos` 仅调整注释口径（选的是代码仓库，`has_graph` 等字段只用于提示执行可行性），
  返回结构与行为不变。
- 前端 `vue-tsc -b`、`npm run build` 通过。

## 16. 修复：csc 检视报「agent 未写出报告文件」

**现象**：任务 `REVIEW-20261102-203212-456992-1`（csc）失败，日志末尾只有一大段
Markdown 审查结论，`*.findings.json` 不存在。

**根因（两个叠加）**
1. csc 的命令行解析在 prompt 很长时会**忽略 prompt 之后的选项**：`--output-format
   stream-json`、`--verbose`、权限开关全部失效，进程退回纯文本输出；
2. 即使选项前置、Write 工具可用且没有权限拒绝，csc 仍可能只输出叙述、不调用写文件工具。
   原来的实现只认「报告文件」，于是整条检视白跑。

**修法**
- `build_command`：csc 的选项全部前置，`-p <prompt>` 固定放最后；claude 保持原顺序。
  权限开关继续按「先 `--allow-dangerously-skip-permissions` 再
  `--dangerously-skip-permissions`」排列。
- `scan_runtime.stream(..., collect=True)`：额外保留 stdout 尾部 1MB（报告在末尾，
  前面是工具调用噪声），供兜底解析使用；默认行为不变。
- `run_review` 报告文件缺失/损坏时：
  1. 从 stream-json 的 `result` 事件（或 assistant 文本块）取最终结论；
  2. 结论里已有 ```json 代码块就直接提取；
  3. 没有 JSON 时按 Markdown 分节**确定性拆分**：`## 高/中/低优先级` 下的 `###`
     标题或顶层列表项各成一条 finding，`文件:行号` 从正文提取；`测试情况`、
     `关键文件锚点` 等非问题章节不参与；
  4. 拆不出分节时把整份结论收敛成一条「待证」问题；明确写「未发现问题」则返回空；
  5. 提取结果走同一套 `normalize_finding` 并写回 `*.findings.json`，详情抽屉与排障
     都能看到同一份报告；完全无法解析才保留原始异常。
- 真实报告还有一种写法：`## 审查结论` 下用 `### 1. 【高】...`（条目自带严重度）。
  解析器现在优先取条目里的 `【高/中/低】` 或 `（高/中/低）` 标记；结论章节里既没有
  文件锚点、也没有严重度标记的小标题（如 `### 总结`）不算问题，避免把总结段落误拆成
  finding。`###` 条目后面的 `**2. ...**` 即使是加粗体也按「下一条问题」处理，不并进
  上一条正文；没有文件锚点、正文明确写「无异议/符合预期」的肯定性观察直接丢弃。
  「可改进（非阻塞）」按低优先级计，不再因为含「阻塞」二字被误判为高优先级。
- 第三种真实写法是 `## 缺陷一（重要）：...`：二级标题本身就是一条问题，不是章节名，
  它的正文直接归到该条；`（重要）` 按高优先级计。报告末尾复述用的
  `**缺陷一**会让这个契约在最常见的失败路径上失效…` 不会再被当成一条新问题
  （此前正是它单独落库成了一条只有半句话的 finding）。
- 首次检视（该仓 + 分支还没有成功记录）从 `HEAD~50` 起算；仓库历史不足 50 个
  提交时回落到根提交，不再因为 `HEAD~50` 不存在而算成「无合入内容」被永久跳过。
- 没有再做「第二次 agent 格式转换」：实测 csc 会把格式转换也当成新任务，去 `/tmp`、
  `.costrict` 满仓找报告文件，180s 超时后仍输出 Markdown；确定性拆分更稳且不增成本。
- prompt 明确要求「必须实际调用写文件工具」，并补充「写入失败时在最终回复输出
  ```json 代码块」的兜底约定。

**测试**
- 新增：`extract_findings` 解析 fenced JSON、`assistant_text` 优先取 `result`、
  报告缺失时从 stdout 兜底、Markdown 分节拆分（高/中优先级与排除测试章节）、
  `## 审查结论` 下的 `### 1. 【高】` 条目、`###` 后面的编号加粗条目另起一条、
  `## 缺陷一（重要）` 这类二级标题条目、`run_review` 缺报告时的 Markdown 兜底；
- `build_command` 用例改为断言 csc 的 prompt 在最后、选项都在 prompt 之前；
- 用真实 csc 报告样本回归：19 条问题（高 4 / 中 7 / 低 8），文件锚点与章节对应；
- `test_code_review_scan.py`：**69 passed**；后端全量 `495 passed, 2 failed`（两条仍是环境缺 `jwt`
  模块的既有失败，与本次改动无关）。

**真实回归（2026-11-02，本地 csc 4.2.48）**
- 任务 9 / 11 / 12 均 `success`（不再出现「未写出报告文件」）；用任务 9 的完整报告文本
  回归拆分出 **5 条**（高 2 / 中 1 / 低 2），任务 11 实跑落库 **3 条**；
- 任务 12 的最终 `result` 只展开了「缺陷一」，但完整报告（含缺陷二/三/四）在前面的
  assistant 文本块里；新解析器从完整会话文本拆出 **4 条**（高 1 / 中 1 / 低 2）。
  已用同一解析器重放任务 6/7/9/11/12 的历史输出并修正库里的问题清单
  （6→4、7→3、9→5、11→3、12→4），`*.findings.json` 同步重写；
  任务 8 是 csc 内部崩溃的失败任务，没有最终报告，不做修复；
- 任务 8 曾遇到 csc 内部错误 `Cannot read properties of undefined (reading 'type')`
  并以退出码 1 结束；此时 `result` 尚未产生，stdout 没有可兜底的审查结论，任务仍按
  失败处理。重跑后成功，属 csc 长会话偶发问题，不是本平台的解析缺陷。

## 17. 业务影响解读：把「哪个接口/流程会出事」讲给不懂业务的人

原报告只有技术口径（文件:行号 + 为什么坏）。对不熟悉这个仓库的人，问题在于
**不知道坏了会影响谁、哪个功能会不可用**。这一节把代码图谱与本仓业务文档接进检视链路。

**图谱上下文（新 `backend/tools/review_graph.py`）**
- 检视前用 GitNexus 只读查询 `detect-changes`（变更规模 / 风险级别 / 变更符号 /
  受影响执行流）与 `Route` 节点（改动文件暴露的对外接口），再摘要
  `doc/kb/业务知识库/{核心业务领域,业务流程索引,业务流程详解}.md`；
- 拼成 `【业务上下文】` 注入 prompt：接口、执行流、风险、业务词汇表一次给全，
  由**同一次检视**回答业务影响，不额外调用模型；
- 三个约束：只读、失败只降级不阻断、图谱索引 commit 与本次 HEAD 不一致时明确告知
  「上下文不可用」，不拿旧图谱硬编故事。

**报告字段（库表 + 接口 + 导出 + UI）**
- `i18n_scan_issues` 新增 `plain_summary`（一句话）/ `business_impact`（业务影响）/
  `affected_entries`（受影响接口/流程）；`migrate_scan_tables` 自动补列；
- `I18nScanIssueResponse`、`export.json`（`一句话说明`/`业务影响`/`受影响入口` 三列）
  与前端 `ReviewIssue` 同步；
- 详情弹窗第二列改为「业务影响及操作步骤」：先显示一句话与业务影响，再显示受影响
  入口、技术影响与操作步骤；历史报告没有这三项时明确显示「该报告未包含业务影响解读」，
  不拿技术描述冒充业务结论。

**prompt 按工具分流**
- claude：仍要求写 JSON 报告文件，新增 `plain_summary` / `business_impact` /
  `affected_entries` 字段，并要求「每条问题先回答业务上会怎样」；
- csc：实测不写文件，改为直接在回复里输出 Markdown，每条问题固定字段行
  `一句话 / 业务影响 / 受影响入口 / 详情 / 位置 / 证据 / 置信度`，解析器按行取值；
- 没有图谱上下文时明确写「无法确定业务影响：<原因>」，不允许模型编造用户场景。

**确定性兜底：`review_graph.annotate_findings`**
- agent 没写 `affected_entries` 时，按问题的 `文件:行号` 反查图谱里同文件的 `Route`
  与变更符号命中的执行流，拼成「接口 + 流程」；agent 写了的原样保留。只做映射，
  不生成业务结论。

**根因修复：Windows 下 csc 的 `.cmd` shim 截断多行 prompt**
- 现象：无论 prompt 怎么写输出要求，csc 的产出格式都不受控。查会话转录发现第一条
  user 消息只剩**首行 44 个字符**，窗口、业务上下文、输出格式要求全部没送到模型；
- 根因：`npm` 生成的 `csc.CMD` 由 `cmd.exe` 解释，参数里的换行被当成命令分隔，
  只有第一行到达 `-p`；
- 修法：`_launcher()` 识别 `.cmd/.bat`，读 shim 找到真实 `cli-node.js`，改走
  `node <cli.js> ...`；原生 exe（claude）不变。实测同一多行 prompt 从「模型只看到
  首行」变为完整送达，csc 开始按模板输出业务口径字段。

**测试**
- 新增：图谱上下文注入 prompt、`detect-changes` 与业务文档解析、索引缺失/落后降级、
  Markdown 业务字段提取、行内 `**问题一：...**` 拆分与严重度、csc Markdown 模板
  往返、`annotate_findings` 按文件/符号补入口、npm shim 解包；
- `test_code_review_scan.py`：**78 passed**；后端全量 `504 passed, 2 failed`
  （仍是环境缺 `jwt` 模块的两条既有失败）。

**真实回归（2026-11-03，本地 csc 4.2.48）**
- 任务 15（`ae5c555..7be6e64`，pdf2text_1.5.0）落库 **3 条**（中 2 / 低 1），每条都有
  一句话、业务影响与受影响入口。示例：
  「知识库构建用户上传加密或损坏的 PDF，MinerU 引擎下只看到通用『文档解析失败』，
  用户/支持人员误判为服务端偶发故障，反复重试一个不会成功的文件」；
- 受影响入口由 agent 与图谱共同给出：`POST /pdfparse（单文件文档解析）` + 具体引擎分支；
  图谱侧本次识别 1 个接口、6 条执行流、`risk=high`。
- 全部改动只在本机（21555/5199）验证，**155 未改动**。

## 18. 155 部署与 csc 探测修复

- **现象**：155 上 `/review-scan/agent/detect?tool=csc` 返回「未找到可执行的 csc」，
  而机器上 `csc --version` 正常（4.2.48）、`~/.costrict/share/auth.json` 也在。
- **根因**：csc 装在 `/usr/local/nodejs/bin/csc`，这个目录只在登录 shell 的 PATH 里；
  后端由 `_restart_backend.sh` 拉起，PATH 只有 `/home/ubuntu/npm-global/bin` 加 sshd 默认值，
  `shutil.which("csc")` 找不到，`CLI_COMMON_PATHS` 也没列这个目录。
- **修法**：
  - `CLI_COMMON_PATHS["linux"]` 增加 `/usr/local/nodejs/bin/{tool}`；
  - `_restart_backend.sh` 的 PATH 增加 `/usr/local/nodejs/bin`，并打印 `csc:` 便于下次排障。
- **验证**：探测返回 `candidates=[{path:/usr/local/nodejs/bin/csc, source:PATH, ok:true, version:4.2.48}]`，
  `login.ok=true`。
- **真实 review（155，csc）**：配置 1 的 `agent_tool` 由 claude（未登录）改为 csc，
  立即执行任务 `REVIEW-20261103-111536-137871-1`（agent-builder / main，首次从 HEAD~50 起算），
  `success`，落库 3 条（中 2 / 低 1），每条都带一句话、业务影响与受影响入口。
  例：「企微公众号持续过载且网关未配 Redis 溢出队列时，正忙通知无上限堆进进程内数组，
  最终 OOM，整个网关（不止当前信道）崩溃，用户消息得不到应答」。

## 19. 一提交一任务 + 覆盖度闭环（2026-11-03）

**问题**：上一版把整个窗口（首次 121 个提交 / 481 个文件）塞进一次 agent 检视。
155 上的任务 3 只打开了 15 个窗口文件（8 个 backend、7 个 channel-gateway），
`projects/ui` 的 390 个文件一个没读，任务却仍是 `success`——「审了多少」只能信 agent 自述。

**改法**：把「审了没有」变成可计算的事实。

1. **窗口拆单元**（`backend/tools/review_units.py`）
   - `commit_units` 用 `git rev-list --reverse --no-merges base..head` 逐提交建单元，
     每个单元只带该提交自己的 `diff --name-only <sha>^..<sha>`；
   - merge 带进来的、冲突解决产生的文件由 `residual_units` 补成「窗口剩余变更」单元
     （按 80 个文件一批），保证单元并集 = 窗口 diff；
   - 锁文件、构建产物、二进制落在 `auto_skip_reason`，直接记「跳过：原因」，
     不占 agent 注意力，但仍出现在覆盖账上。
2. **父任务 + 子任务**
   - 父任务仍是列表/基准的唯一入口（`agent-builder-review`）；
   - 每个单元建一个子任务（`task_no = 父-C001`，`pipeline_code = agent-builder-review-commit`，
     `parent_task_id` 指向父），子任务不会冒充成功扫描推进 `last_scanned_head`；
   - 每个单元的 prompt（`_scope_note`）写清单提交范围、前端/后端文件数，并要求
     「两侧都要给结论，某一侧没有文件就明确写本提交未涉及前端/后端」。
3. **覆盖度账本**
   - prompt 要求 agent 输出覆盖清单：claude 写 JSON `coverage` 数组，csc 在 Markdown
     末尾附「覆盖清单」表；
   - `collect_coverage` 同时解析 JSON 与 Markdown 表格/项目符号，`map_coverage` 把
     agent 写的路径映射回真实文件（支持唯一后缀匹配）；
   - 口径：`reviewed` 或「`skipped` + 原因」算覆盖，跳过错但没原因不算；
   - 漏文件先补检一轮（`MAX_SUPPLEMENT_PASSES=1`，只把缺的文件交给 agent）；
     仍漏则该单元 `failed / 覆盖度不足`。
4. **结束条件**
   - 父任务只有在「所有单元 success 且窗口并集覆盖 100%」时才是 `success`；
   - 否则 `failed / 覆盖度未达标`，`error_message` 列出未覆盖文件与首个失败单元，
     因而不推进 `last_scanned_head`，下次仍从同一基准重来；
   - 父任务只写窗口级日志（拆分、每个提交的起止/覆盖/问题数），agent 过程日志留在
     各子任务自己的 JSONL 里。
5. **接口与界面**
   - `GET /review-scan/tasks/{id}/commits` 返回子任务列表；
   - 详情页表头显示 `覆盖度 x/y（z%）`，新增「提交进度」TAB（#、提交、状态、覆盖、问题、说明）；
   - 问题/筛选/导出按父任务 + 子任务整体取数（`_issue_scope_ids`），
     删除父任务会一并删掉子任务与问题；取消父任务会同时中止正在跑的子进程。
6. **测试**（`backend/tests/test_code_review_scan.py`）
   - 新增：提交拆分与窗口补洞、路径归一化/自动跳过、Markdown 与 JSON 覆盖解析、
     覆盖统计、三单元全部成功 → 父成功 + 问题序号全局递增、
     漏文件 → 父失败且基准不动、补检一轮后转成功；
   - 原有端到端/日志/取消用例改为按「父 + 子」断言；
   - 全量后端测试 512 passed；两个 `test_auth` 失败是本地 venv 未装 PyJWT，与改动无关；
     前端 `vue-tsc -b` 通过。
