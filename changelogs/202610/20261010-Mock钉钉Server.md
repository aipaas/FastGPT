# 2026-10-10 Mock 钉钉 Server（第 6 类 Mock 服务）

`backend/tools/mock_dingtalk_server.py` + `backend/app/routers/mock_dingtalk.py` + `frontend/src/components/MockDingtalkModal.vue`

## 做了什么

新增一类 Mock 服务：**Mock 钉钉 Server**，用于验证钉钉「通讯录同步」。平台按 seed 随机生成
一套组织（指定人数的用户 + 随机分配的部门树），起一个 HTTP 服务扮演钉钉开放平台，供被测的
同步程序（FastGPT SSO 的钉钉同步、自建同步脚本）拉取，并在界面里展示**本次 mock 出来的数据**、
可复制的接入地址与调用留痕。

- 版本：0.3.1.8 → **0.3.1.9**

## 设计要点

1. **为什么是纯 stdlib（http.server）而不是 fastapi/uvicorn**
   目标环境离线，`requirements.txt` 里没有钉钉 SDK；而且这个服务要同时说两套钉钉协议
   （新版 v1.0 驼峰字段 + 旧版 topapi 下划线字段），用裸 handler 自己做路径分派最直接，
   也便于把「未实现的接口」统一回成钉钉风格的错误体（`mock.notImplemented`）。
   与 `mock_ldap_server.py` 同构：一个端口、`/health` 就绪门、`/config` 回显、`/data`
   数据快照、`/log` 留痕，`mock_manager` 只需加一个 kind 即可托管。

2. **数据按 seed 生成，且「部门随机分配」**
   同一 seed + 同一组参数 ⇒ 每次启动生成完全一致的组织，出问题时照 argv 原样重跑即可复现。
   部门树：根部门固定 `deptId=1`，其余部门按深度权重随机挂到浅层节点下；人员先随机主部门，
   再按 `--multi-dept-ratio` 追加 1~2 个兼岗部门（这些人会在多个部门的成员列表里出现，
   用来验证「一人多部门」不会被去重或重复建人）。

3. **界面用按钮设人数与部门数**
   这是需求的原话：人员数量给 `-10/+10` 步进与 2/10/50/200/1000/5000/随机 快捷按钮，
   部门数量给 1/3/10/30/100/随机；其余参数（层级、比例、seed、AppKey/Secret、分页上限、
   延迟、故障率、token 校验）在表单里。运行中的实例改了生成参数会**自动重启**才生效
   （仅改名称/备注/保活开关不重启）。

4. **本次 mock 数据不落库**
   `/data` 是实例按 seed 生成的，平台实时读取、不留副本——否则会出现「库里说 20 个、
   实例里其实是 21 个」的漂移，而这种漂移只能靠人比对才发现。`/users` 提供人员分页，
   `/data` 只给计数 + 前 20 条样例，避免把几万条塞进一次响应。

5. **调用留痕是唯一黑盒观测面**
   同步程序到底连上来没有、翻了几页、有没有先换 token，客户端不会告诉你；只能从
   `/log` 看（接口名 / 方法 / 路径 / 参数 / 状态 / 返回条数 / 耗时）。

6. **平台只出文本，不碰目标环境**（与 Mock LDAP 同一纪律）
   `/guide` 只产出「把 `oapi.dingtalk.com` / `api.dingtalk.com` 换成 `http://<内网IP>:<端口>`」
   这类可复制文本与 curl；不 SSH、不 kubectl、不 helm、不改目标环境配置。
   同时明确写出**不覆盖**的范围：真实钉钉的扫码登录跳转与事件回调不在本 mock 内。

## 改动清单

后端

- 新增 `backend/tools/mock_dingtalk_server.py`：数据生成 + 钉钉接口（v1.0 与 topapi 共 14 个）
  + 控制面（`/health` `/config` `/data` `/log` `/users`），参数含生成规模、凭证、分页上限、
  延迟、故障注入、token 校验
- 新增 `backend/app/routers/mock_dingtalk.py`：`{start,stop,status,/status/all,log,data,users,guide}`
- `mock_manager.py`：新增 kind `dingtalk`（脚本 / argv 识别串 / pidfile 前缀 `mkding-` /
  数据目录 / start·stop·status 函数 / reconcile 目标）
- `models.py` 新增 `MockDingtalk`（表 `mock_dingtalks`，默认端口 19005）；`schemas.py` 新增
  Create/Response；`database.py` 增加幂等迁移（唯一索引 + 列兜底）
- `routers/crud.py`：注册表注册 + `(host, port)` 防重 + 字段校验（规模/比例/分页/延迟/凭证）
- 校验说明：规模上限 20000 人 / 500 部门——同步验证要的是「分页/层级/一人多部门/离职」
  这些性质，几百人已完全暴露，几万人只会让每次对拍都跑很久；`page_size` 不得大于
  `max_page_size`，否则「一次拉完」的同步程序会悄悄少拉数据；开了 token 校验必须填 AppKey，
  否则被测程序换取不到 token，所有业务接口一律 401 而界面只显示「已开启校验」

前端

- 新增 `frontend/src/api/mock_dingtalk.ts`
- 新增 `frontend/src/components/MockDingtalkModal.vue`：配置表格（启停/编辑/数据/删除）、
  表单（人数与部门数按钮）、「数据」子弹窗（本次 mock 数据：部门树 + 人员分页；
  接入说明：Base URL、域名替换、curl、警告与覆盖范围；调用留痕 3s 轮询）
- `ToolsPanel.vue` 新增「Mock 钉钉」工具卡片；`App.vue` 挂载模态框

## 验证

- `npm run build` 通过（含 `vue-tsc` 类型检查）
- 端到端：建配置（30 人 / 8 部门 / 深度 3 / 多部门 0.2 / 离职 0.2 / seed 123）→ 启动
  → `/data` 返回 30 人、10 个部门（9 + 根）、在职 23 / 离职 7、多部门 6、仅挂根部门 2
  → 直连 `/v1.0/contact/departments?deptId=1&size=3` 分页正确（hasMore=true）
  → `/gettoken` 返回 `mock_access_token_...` → `/guide` 给出替换规则与 9 条 curl
  → `/log` 记录到调用 → 停止 → 删除，全程 200
- 校验反例：`user_count=999999` 与 `page_size=50 > max_page_size=10` 均按 400 拒绝
