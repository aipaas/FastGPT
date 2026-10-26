# 版本变更记录

> 本表自 **0.3.1.7** 起停止维护：0.3.1.8 及之后的版本记录统一见
> [README.md 的版本记录](README.md#版本记录) 与 `changelogs/YYYYMM/`。
> 下方表格保留作为 0.3.1.7 及更早版本的索引；当前版本以 README 与 `frontend/package.json` 为准。

| 版本 | 日期 | 说明 |
|------|------|------|
| [0.3.1.7](changelogs/202609/20260922-FastGPT自动更新依赖工程改名.md) | 2026-09-22 | 修复定时自动更新从未跑通：Bello 依赖里承载 chart 的工程在 1.6.0 起由 `fastgpt-chart` 更名为 `agent-builder-chart`，改为「新名优先、旧名兜底」（≤1.5.0 分支仍走旧名）；chart 制品名与 helm release 名未变，`fastgpt_deploy.py` 不动。默认分支与界面文案同步升到 `aipaas-develop-1.6.0`。**只验证到锚点查找，未做真实端到端更新** |
| [0.3.1.6](changelogs/202609/20260920-Mock站点Server.md) | 2026-09-20 | Mock 站点 Server：平台托管第 4 类 Mock 服务（kind `site`），提供 6 个确定性验证页供 FastGPT「通用知识库 → 网页链接」导入验证抓取、CSS 选择器、HTML→Markdown 保真度与字符编码（含 GBK 页）四条链路；正文内嵌 `MOCK-WEB-MARKER` 标记可在分块结果中检索，服务端记录抓取留痕（User-Agent 用于识别抓取端身份）。界面给出可直接复制的完整 URL 与建议选择器。**只做契约级验证，不含真实 FastGPT 对拍** |
| [0.3.1.5](changelogs/202609/20260916-Mock模型支持思考字段响应设计.md) | 2026-09-16 | Mock 模型支持返回三种思考段形态：`message.reasoning_content`、`message.reasoning`、`content` 内联 `<think>…</think>`，供 FastGPT 分别对拍；形态在平台「Mock 模型管理」的新增/编辑表单里选，落库后随实例启动参数下发、运行中保存即热更新（`POST /mock/config` 仍是实例级底层入口）；尊重 `reasoning_effort="none"` 抑制，非法形态按整请求拒绝。**本文档同时是交付记录（附录 C）** |
| [0.3.1.4](changelogs/202609/20260917-备注列支持多行显示.md) | 2026-09-17 | 备注列支持多行：新增列级 `multiline` 开关，单元格改 `pre-wrap` 保留换行（长行仍自动折行），表单备注改 `textarea`；覆盖 6 张表 |
| [0.3.1.3](changelogs/202609/20260914-监控注入支持多节点集群方案.md) | 2026-09-14 | 监控注入支持多节点集群：单/多节点模式（默认单节点）、每节点独立端口/用户名/密码、凭据改经 stdin 不再进 argv、AI 助手用 nodeSelector 钉在入口节点（对齐线上现状） |
| [0.3.1.2](changelogs/202609/20260914-模型表新增备注列.md) | 2026-09-14 | 模型表新增「备注」列，形态与 HCI 表一致；老库启动时自动幂等补列 |
| [0.3.1.1](changelogs/202609/20260911-FastGPT模型配置适配main-V4.17.md) | 2026-09-11 | FastGPT 模型配置适配新版管理端接口（main/V4.17）：接口从 `/api/core/ai/model/*` 迁移到 `/api/admin/settings/model/*`，改为 modelId + config 嵌套 + root 鉴权；已对新版真实环境端到端验证 |
| [0.3.1.0](changelogs/202609/20260910-Mock文件库Server.md) | 2026-09-10 | Mock 文件库 Server：FastGPT「API 知识库（自定义 API）」接入验证（平台托管 + 一键启停 + 留痕），并修复僵尸 Mock 进程被误判为运行中 |
| [0.3.0.1](changelogs/202609/20260905-P2T-mock对齐真实MinerU服务.md) | 2026-09-05 | 补丁版：Mock P2T 对齐真实 MinerU（真实页数 + 多页拼排 + 422 语义）并全量上线到 8080/8082/18081 |
| [0.3.0.0](changelogs/202609/20260905-Mock模型模块重构方案.md) | 2026-09-05 | 里程碑：版本进入 0.3 系列。Mock 模型模块第一性原则重构（pidfile+收养+就绪校验）、服务 systemd 正式托管、DB 抢救/治理、changelog 目录改版 |
| [0.2.4.13](changelogs/histories/v0.2.4.13.md) | 2026-08-21 | FastGPT 模型配置 Token 改为管理员登录获取(复用 login_info,不加字段),修复 403 + 天然规避 token 过期 |
| [0.2.4.12](changelogs/histories/v0.2.4.12.md) | 2026-08-14 | FastGPT 模型配置适配 develop-1.4.0 模型接口重构（requestUrl/requestAuth 直连 + create/list/update 幂等配置） |
| [0.2.4.11](changelogs/histories/v0.2.4.11.md) | 2026-05-12 | Mock 大模型服务：OpenAI 兼容本地 Mock Server + 平台一键启动/停止管理 |
| [0.2.4.10](changelogs/histories/v0.2.4.10.md) | 2026-04-29 | FastGPT定时自动更新：每天自动查询Bello获取最新构建包并更新指定环境 |
| [0.2.4.9](changelogs/histories/v0.2.4.9.md) | 2026-04-28 | VMA下载目录从内存改为磁盘 + 部署后自动清理残留文件 |
| [0.2.4.8](changelogs/histories/v0.2.4.8.md) | 2026-04-20 | FastGPT模型配置工具：下拉选项中备注模型创建人 |
| [0.2.4.7](changelogs/histories/v0.2.4.7.md) | 2026-04-10 | FastGPT更新工具重构：依赖构建制品获取、简化下载逻辑、移除CRD apply |
| [0.2.4.6](changelogs/histories/v0.2.4.6.md) | 2026-04-08 | 初始化进程稳定性修复：setsid隔离 + k8s就绪检测 + 镜像导入等待后自动重试 |
| [0.2.4.5](changelogs/histories/v0.2.4.5.md) | 2026-04-08 | 等待倒计时动态显示 + 分组等待120s + 去掉初始化日志 + 部署成功自动写入环境信息表 |
| [0.2.4.4](changelogs/histories/v0.2.4.4.md) | 2026-04-07 | 等待时间300s + 初始化后执行ssh-acl.sh及清理Completed Pod + 关闭弹窗不再询问直接提示手动删VM |
| [0.2.4.3](changelogs/histories/v0.2.4.3.md) | 2026-04-07 | MongoDB镜像预拉取 + SSH可达后60s等待 + 还原nohup命令 + 部署中断清理VM + 弹窗支持中途关闭 |
| [0.2.4.2](changelogs/histories/v0.2.4.2.md) | 2026-04-07 | FastGPT表维护人筛选 + Bello部署成功后自动写入并刷新环境信息表 |
| [0.2.4.1](changelogs/histories/v0.2.4.1.md) | 2026-04-03 | 部署流程优化：磁盘规格调整、初始化改nohup后台+tail实时日志、CRD修复 |
| [0.2.4](changelogs/histories/v0.2.4.md) | 2026-04-03 | 环境部署重构：移除Bello依赖，直接调HCI API，新增网关/子网掩码字段 |
| [0.2.3.1](changelogs/histories/v0.2.3.1.md) | 2026-04-02 | 模型配置 Token 鉴权修复 + 后端重构 |
| [0.2.3](changelogs/histories/v0.2.3.md) | 2026-04-02 | 模型探测 + FastGPT 模型配置 + 弹窗关闭行为优化 |
| [0.2.2.4](changelogs/histories/v0.2.2.4.md) | 2026-04-01 | 工具图标替换 + 图标尺寸统一 |
| [0.2.2.3](changelogs/histories/v0.2.2.3.md) | 2026-04-01 | 模块顺序调整 + 工具卡片尺寸调大 |
| [0.2.2.2](changelogs/histories/v0.2.2.2.md) | 2026-04-01 | FastGPT模型配置占位图标 + 新增环境测试栏目 |
| [0.2.2.1](changelogs/histories/v0.2.2.1.md) | 2026-03-31 | HCI 链接超链接 + 样式优化 + Bello 部署优化 |
| [0.2.2](changelogs/histories/v0.2.2.md) | 2026-03-31 | FastGPT Bello 部署 + 用户列表更新 |
| [0.2.1](changelogs/histories/v0.2.1.md) | 2026-03-31 | 用户权限系统 + 字段调整 |
| [0.2.0](changelogs/histories/v0.2.0.md) | 2026-03-31 | 架构重构：前后端分离 |

---

## 目录结构（2026-09-05 调整）

- `changelogs/histories/`：历史版本文档归档（v0.2.0 ~ v0.2.4.11；注：v0.2.4.12/.13 文档缺失，未在归档内）
- `changelogs/YYYYMM/`：按月存放当月变更 / 问题排查 / 重构方案与实施文档

### 本月文档

| 日期 | 文档 | 说明 |
|------|------|------|
| 2026-09-05 | [P2T Mock 对齐真实 MinerU](changelogs/202609/20260905-P2T-mock对齐真实MinerU服务.md) | v0.3.0.1：真实页数 + 多页拼排 + 422 语义，已全量上线 8080/8082/18081 |
| 2026-09-05 | [Mock 模型模块重构方案](changelogs/202609/20260905-Mock模型模块重构方案.md) | v0.3.0.0：第一性原则重构 Mock 管理层：进程身份落盘 + 实况探测 + 启动收养 reconcile，mock server 本体与前端零改动 |
