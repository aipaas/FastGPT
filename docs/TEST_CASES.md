# AI Builder ENV 全系统测试用例（v0.3.2.0）

> 自动化部分：`backend/tests/`（pytest，135 条，全部通过）。
> 运行方式：`cd backend && python -m pytest tests -q`
> 本文档按模块列出全部功能点，标注每条的验证方式（A=自动化 / M=人工 / S=半自动），
> 人工项给出操作步骤与预期。测试环境要求：Windows 后端机 + 可选的真实 FastGPT 环境（人工项用）。

---

## 1. 认证与账号（auth.py）— 全部自动化

| # | 用例 | 验证方式 | 对应自动化测试 |
|---|---|---|---|
| 1.1 | 正确工号+密码登录，返回 token/姓名/角色 | A | `test_auth.py::TestLogin::test_login_ok` |
| 1.2 | 密码错误登录返回 success=false | A | `TestLogin::test_login_wrong_password` |
| 1.3 | 不存在的用户登录返回 success=false | A | `TestLogin::test_login_unknown_user` |
| 1.4 | remember 参数被接受（延长 token 有效期） | A | `TestLogin::test_login_remember_flag_accepted` |
| 1.5 | 带 token 访问 /auth/status 返回登录态与角色 | A | `TestAuthStatus::test_status_with_token` |
| 1.6 | 无 token 访问 /auth/status 返回 loggedIn=false | A | `TestAuthStatus::test_status_without_token` |
| 1.7 | 修改密码成功后旧密码失效、新密码可登录 | A | `TestChangePassword::test_change_password_ok_and_relogin` |
| 1.8 | 旧密码错误时改密失败 | A | `TestChangePassword::test_change_password_wrong_old` |
| 1.9 | 改密接口未登录返回 401 | A | `TestChangePassword::test_change_password_requires_auth` |
| 1.10 | 受保护写接口（POST/PUT/DELETE）无 token 返回 401 | A | `TestJwtMechanics::test_protected_endpoint_401_without_token` |
| 1.11 | 伪造 token 返回 401 | A | `TestJwtMechanics::test_tampered_token_rejected` |
| 1.12 | 过期 token 返回 401 | A | `TestJwtMechanics::test_expired_token_rejected` |
| 1.13 | 缺 sub 声明的 token 返回 401 | A | `TestJwtMechanics::test_token_missing_sub_rejected` |
| 1.14 | 种子用户完整（21 人，角色正确） | A | `TestSeedUsers::test_seed_users_exist` |
| 1.15 | 种子用户初始密码=工号 | A | `TestSeedUsers::test_seed_password_equals_username` |
| 1.16 | M：前端登录/登出/改密页面走通 | M | 浏览器操作：登录 → 右上角改密 → 重新登录 |

## 2. 资源 CRUD 与三级权限（crud.py）

### 2.1 五类资源增删改查（自动化）

| # | 用例 | 验证方式 | 对应自动化测试 |
|---|---|---|---|
| 2.1.1 | 裸金属 create/list/update/delete | A | `test_crud.py::TestBareMetalCrud` |
| 2.1.2 | AI 模型 create/list；options 按类型分组 | A | `TestModelCrud` |
| 2.1.3 | HCI / FastGPT 环境 / 数据库 CRUD | A | `TestHciAndFastgptEnvAndDatabase` |
| 2.1.4 | 删除不存在的记录返回 success（幂等） | A | `TestBareMetalCrud::test_delete_nonexistent_returns_success` |
| 2.1.5 | 更新不存在的记录返回 404 | A | `TestBareMetalCrud::test_update_nonexistent_404` |
| 2.1.6 | owner 字段自动填充当前用户姓名 | A | `TestBareMetalCrud::test_create_and_list` |
| 2.1.7 | FK 字段传 null 合法；传空字符串 422 | A | `TestFkCleaning` |

### 2.2 权限矩阵（自动化）

| # | 用例 | 预期 | 对应自动化测试 |
|---|---|---|---|
| 2.2.1 | user 改自己创建的记录 | 200 | `TestPermissionBoundary::test_user_can_modify_own_record` |
| 2.2.2 | user 改他人创建的记录 | 403 | `TestPermissionBoundary::test_user_cannot_modify_others_record` |
| 2.2.3 | admin 改任意记录 | 200 | `TestPermissionBoundary::test_admin_can_modify_any_record` |
| 2.2.4 | user 提交 owner=他人 → 强制改为本人 | A | `TestPermissionBoundary::test_user_cannot_set_owner_field` |
| 2.2.5 | root 可指定 owner（指派维护人） | A | `TestPermissionBoundary::test_root_can_specify_creator` |
| 2.2.6 | M：前端页面上 user 角色看不到他人记录的编辑/删除按钮 | M | 用 94619 登录核对 |

## 3. 探测服务（probe_service.py + probes.py）

| # | 用例 | 验证方式 | 对应自动化/操作 |
|---|---|---|---|
| 3.1 | 模型探测：OpenAI JSON 信封解析（正常/报错/非 JSON/超时） | A | `test_probes.py::TestProbeModel`（mock curl） |
| 3.2 | embedding/rerank/p2t 各类型探测命令构造与解析 | A | `TestProbeModel::test_embedding_probe` 等 |
| 3.3 | token 上限解析：vLLM/OpenAI/TEI 三种报错格式 | A | `TestParseTokenLimits` |
| 3.4 | 能力位 NA 规则（embedding/rerank/p2t 全 NA，LLM 可探测） | A | `TestHelpers::test_na_keys_by_type` |
| 3.5 | probes/status 返回四类资源探测状态 | A | `TestProbesRoutes::test_status_shape` |
| 3.6 | M：探测池后台自动轮询（约 5 分钟一轮），probe_status/probe_detail/延迟自动回填 | M | 新增一条真实模型记录，等下一轮查看状态列 |
| 3.7 | M：手动「立即探测」单条资源，状态实时刷新 | M | 资源列表点探测按钮 |
| 3.8 | M：模型能力台账（vision/function_call/reasoning 等）自动写入并可在前端查看 | M | 模型详情抽屉 |
| 3.9 | M：FastGPT 环境指标探测（模型数/知识库数/应用数/版本）回填 | M | 环境列表查看指标列 |

## 4. FastGPT 模型配置（model_config.py）

### 4.1 纯逻辑（自动化，无外部依赖）

| # | 用例 | 对应自动化测试 |
|---|---|---|
| 4.1.1 | `_build_model_data`：LLM/embedding/rerank 的 requestUrl 拼接（chat/completions、embeddings、rerank）与 config 必填参数 | `test_model_config.py::TestBuildModelData` |
| 4.1.2 | p2t 合并：只改 customPdfParse.url/key，其余字段（含未知子键）原样保留 | `TestMergeP2tConfig::test_merges_only_custom_pdf_parse` |
| 4.1.3 | p2t 契约变更（响应无 fastgpt/fastgptPro）→ 返回 None，拒绝写入 | `TestMergeP2tConfig::test_contract_change_returns_none` |
| 4.1.4 | fastgpt/fastgptPro 为 null 时自动修复结构 | `TestMergeP2tConfig::test_non_dict_fastgpt_repaired` |

### 4.2 配置流程（自动化，mock 外部 HTTP）

| # | 用例 | 对应自动化测试 |
|---|---|---|
| 4.2.1 | system 版环境：模型不存在 → POST create {modelData} | `TestConfigModelFlavors::test_system_flavor_create_new_model` |
| 4.2.2 | system 版：模型已存在 → detail 快照合并（剔除 modelId/avatar/model），update {modelId, modelData}，原 config 保留 | `test_system_flavor_update_merges_detail` |
| 4.2.3 | settings 版（V4.17+）：system 404 后自动回退 GET settings list，create 走 POST | `test_settings_flavor_fallback` |
| 4.2.4 | system list 报非 404（如登录态失效）→ 直接失败，不试 settings | `test_flavor_detect_non_404_error_bubbles` |
| 4.2.5 | 环境不存在 400；未填登录信息 400 | `test_missing_env_rejected` / `test_env_without_login_info_rejected` |
| 4.2.6 | 模型 ID 无效且全部失败 → 500（含「模型记录不存在」） | `test_nonexistent_model_id_returns_500_when_no_success` |
| 4.2.7 | 部分成功部分失败 → results/errors 并存，HTTP 200 | `test_partial_failure_reports_errors` |
| 4.2.8 | 全部失败 → 500 | `test_all_failed_returns_500` |
| 4.2.9 | p2t：先 getConfig 再 updateConfig 全文档回写，customPdfParse 更新 | `TestConfigP2t::test_p2t_success_writes_merged_config` |
| 4.2.10 | p2t：getConfig 契约变更 → 500 且**不发起** updateConfig（防冲空） | `test_p2t_contract_change_blocked` |
| 4.2.11 | FastGPT 登录失败 → 500「获取FastGPT Token失败」 | `test_get_token_failure_500` |
| 4.2.12 | 未登录调用 401 | `test_requires_auth` |

### 4.3 真实环境人工回归（M，建议每次升版跑一遍）

| # | 场景 | 步骤与预期 |
|---|---|---|
| 4.3.1 | 44 环境（system 版）配 LLM | 模型台账选一条 LLM → 配置到环境 → FastGPT 后台「模型管理」出现该模型且 requestUrl/key 直连生效，对话可用 |
| 4.3.2 | 44 环境重复配置同一模型 | 走 update 分支；FastGPT 侧原 config（maxContext 等）不被清空 |
| 4.3.3 | p2t 写入 | 配置 p2t 模型 → FastGPT 系统配置 customPdfParse.url/key 更新，其余系统配置不变；知识库上传 PDF 走新解析服务 |
| 4.3.4 | 错误密码 | 改环境登录信息为错误密码 → 配置报「管理员登录失败」，提示更新登录信息 |

## 5. 部署与自动化（deploy.py / auto_update.py / scheduler.py）

| # | 用例 | 验证方式 | 对应自动化/操作 |
|---|---|---|---|
| 5.1 | ping 存活/不可达/非法 IP 400/未登录 401 | A | `test_deploy.py::TestPing` |
| 5.2 | fastgpt-deploy：SSE 日志流、缺参 400、未登录 401、成功后环境备注更新 | A | `TestFastgptDeploy`（SSE mock） |
| 5.3 | bello 部署：HCI 404 / 无凭据 400 / SSE 流（group_name=当前用户）| A | `TestBelloDeploy` |
| 5.4 | 监控注入：无节点 400 / 节点缺密码 400 / 多节点+LLM 关联参数透传 | A | `TestMonitorInject` |
| 5.5 | 自动更新 toggle：开启写库、调度器 add_job | A | `TestAutoUpdate::test_toggle_enable` |
| 5.6 | 自动更新权限：user 操作他人配置 403 | A | `test_toggle_permission` |
| 5.7 | run-now SSE 全链路（查 Bello→选 chart→部署）成功收尾 | A | `test_run_now_sse` |
| 5.8 | jobs 查询 | A | `test_jobs_endpoint` |
| 5.9 | M：HCI 全流程真实部署（建 VM→K8s→FastGPT），SSE 页面实时滚动，结束后环境自动登记（maintainer=操作人，login_info=Admin@123） | M | 环境部署页发起，目标 HCI 测试池 |
| 5.10 | M：SSH 更新既有环境（镜像导入 containerd→helm upgrade），成功后备注「已更新最新环境」 | M | 环境更新按钮 |
| 5.11 | M：每日自动更新定时触发（临时把 cron 设为 2 分钟后验证） | M | toggle 开启后等触发，查 last_run_status |

## 6. Mock 服务矩阵（六类）

### 6.1 配置契约（全部自动化）

| # | 用例 | 对应自动化测试 |
|---|---|---|
| 6.1.1 | 模型 Mock：reasoning_mode 四种合法值，非法值 400 | `test_mock_validation.py::TestMockModelValidation` |
| 6.1.2 | 更新思考形态触发热更新钩子（实例在跑时推送新配置） | `test_update_reasoning_mode_hot_apply_path` |
| 6.1.3 | (host, port) 同表唯一；更新撞号 400；自身保留 200；跨表不互斥 | `TestMockHostPortUniqueness` |
| 6.1.4 | 工具 Mock：mcp/http 至少开一个；mcp_auth 三种合法值 | `TestMockToolValidation` |
| 6.1.5 | 文件 Mock：token 必填；previewURL 必须 http(s) 前缀 | `TestMockFileValidation` |
| 6.1.6 | LDAP Mock：base_dn 形态、bind_dn 须落在 base_dn 下、规模上限、边界值 | `TestMockLdapValidation` |
| 6.1.7 | 钉钉 Mock：规模/比例/分页/latency/app_key 联动校验 | `TestMockDingtalkValidation` |
| 6.1.8 | 删除运行中的 Mock：teardown 报错 → 409 拦截（防孤儿进程） | `test_delete_running_mock_requires_stop` |

### 6.2 托管生命周期（mock_manager，自动化）

| # | 用例 | 对应自动化测试 |
|---|---|---|
| 6.2.1 | pidfile 真相源：无文件=stopped；活 pid=running；陈旧 pidfile 判停并自愈清理 | `test_mock_manager.py::TestStatusMock` |
| 6.2.2 | SQLite 复用 id 导致 host 不匹配 → 视为脏 pidfile | `test_status_pidfile_host_mismatch_treated_dirty` |
| 6.2.3 | start 幂等（已在跑不重复 spawn）；端口被外部占用 409 | `TestStartMock` |
| 6.2.4 | start 成功写 pidfile；思考形态经 argv 透传；启动失败带日志尾部 500 | `test_start_success_writes_pidfile` 等 |
| 6.2.5 | stop：按 pidfile 杀进程清文件；孤儿进程按扫描停止；未在跑 noop | `TestStopMock` |
| 6.2.6 | 热更新：未在跑静默跳过；在跑推送配置；推送失败仅告警不外抛 | `TestReasoningRuntime` |

### 6.3 实例行为（M/半自动，起真实 Mock 进程验证）

| # | Mock | 验证点（用 curl/前端页面） |
|---|---|---|
| 6.3.1 | 模型 | /v1/chat/completions 三种思考形态输出各不同（none/reasoning_content 字段/reasoning 字段/think 标签）；错误 key 注入；延迟注入 |
| 6.3.2 | 工具 | MCP(stdio/http)+HTTP 工具清单与调用；bearer/basic 鉴权生效 |
| 6.3.3 | 文件 | 上传/下载/预览 URL；错误 token 401；FastGPT 知识库真连一次 |
| 6.3.4 | 站点 | /config 返回站点清单；页面可配置站点集 |
| 6.3.5 | LDAP | 目录树规模/层级；分页同步；过滤模式差异（FastGPT LDAP 同步对拍） |
| 6.3.6 | 钉钉 | 部门树/一人多部门/离职账号/分页上限；token 校验开启后无凭证 401 |
| 6.3.7 | 通用 | start→status→stop 全链路；keep_running 开启后后端重启实例自动收养（reconcile 日志 adopted）；前端日志窗口实时滚动 |

## 7. K8s 监控注入（monitor.py）

| # | 用例 | 验证方式 |
|---|---|---|
| 7.1 | 入参校验（同 5.4） | A |
| 7.2 | M：单节点注入，Grafana/Prometheus 可访问 | SSH 到目标看组件 pod |
| 7.3 | M：多节点模式，凭据不落 argv（ps 不可见密码） | 注入时 ps 检查 |
| 7.4 | M：关联 LLM 后注入失败时 AI 助手给出诊断建议 | 故意填错密码触发 |

## 8. 前端回归（M，人工）

| # | 页面 | 验证点 |
|---|---|---|
| 8.1 | 登录页 | 错误提示、记住我 |
| 8.2 | 资源台账（5 个 tab） | 增删改查、下拉联动（HCI→环境）、options 数据正确 |
| 8.3 | 探测中心 | 状态徽标颜色、手动探测、能力台账展示 |
| 8.4 | 模型配置 | 选环境+模型 → 提交 → 结果面板 results/errors 展示 |
| 8.5 | Mock 管理页 | 六类 Mock 表单校验提示（与 400 detail 一致）、启停按钮状态同步、日志查看 |
| 8.6 | 部署页 | SSE 日志实时渲染、失败红色高亮 |
| 8.7 | 自动更新页 | 配置表单、toggle 开关、run-now 进度、jobs 列表 |
| 8.8 | 监控注入 | 节点表单增删、LLM 关联选择 |

## 9. 已知边界与非目标

- FK 传空字符串返回 422 是**预期契约**（前端须传 null），前端已按此处理。
- 钉钉/LDAP 的数值字段传 0 时按「未填」走默认值（`or` 兜底语义），非 bug。
- 自动化测试不覆盖：真实 SSH/HTTPS 外联（5.9-5.11、6.3.x）、前端交互（8.x）。
- 测试库独立于生产 `data/env.db`（环境变量重定向），conftest 每用例清场并重播种用户。
