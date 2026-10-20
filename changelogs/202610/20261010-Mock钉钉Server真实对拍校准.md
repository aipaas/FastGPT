# 2026-10-10 Mock 钉钉 Server 按真实钉钉对拍校准

`backend/tools/mock_dingtalk_server.py` + `backend/app/routers/mock_dingtalk.py`

## 做了什么

拿一个**真实的钉钉企业应用**（`ding9jaxq5eupnmjebbq`，通讯录权限已开通）逐个接口抓真实响应，
和 Mock 钉钉 Server 的返回做对拍，修正一批**会让测试假通过**的协议偏差。

为什么必须校准：Mock 的价值全在「被测程序在 mock 上通过 ⇒ 上真环境也能通过」。一旦字段形状
或必填校验与真钉钉不一致，mock 就变成了**反向的**——它会放过那些在真环境必然失败的实现。

- 版本：0.3.1.9 → **0.3.1.10**

## 对拍发现与修正

### P0（会造成假通过）

1. **补上 `POST /topapi/user/getbyunionid`** —— 原来**完全没实现**。
   这是 SSO 目录同步实际会调的 4 个接口之一（另三个是 `department/listsub`、`department/get`、
   `user/list`）。实测 `result` 是**扁平对象** `{contact_type, userid}`，不是用户对象；
   查不到的 unionid 报 `errcode 40035`。

2. **`POST /topapi/v2/user/list` 的 `cursor` 改为必填** —— 真钉钉不传直接
   `{"errcode":40,"errmsg":"Missing required arguments:cursor"}`（HTTP 200）。
   原来 mock 把 cursor 当可选（缺省 0），于是**不传 cursor 的客户端在 mock 上一路绿灯、
   上真环境必挂**——而这恰好废掉了「分页翻页」这个最该测的场景。

3. **`user/list` 的部门顺序字段是标量 `dept_order`，不是数组 `dept_order_list`**。
   真 `user/list` 每项只有 **13 个字段**，`dept_order` 取主部门的顺序号；
   `dept_order_list`（数组）是 `user/get` 才有的。原来 mock 两个接口共用同一个序列化函数，
   把两个形状混成了一个。

4. **`user/list` 与 `user/get` 拆成两个形状**。
   真 `user/get` 比 `user/list` 多 `create_time`(ISO8601) / `dept_order_list` / `leader_in_dept` /
   `real_authed` / `role_list` / `senior`，少 `leader`。
   原来 mock 一个函数喂两个接口，「详情接口补全字段」这类逻辑永远测不出来。

### P1（字段级不符）

5. **`mobile` / `email` / `job_number` / `work_place` / `hired_date` / `state_code` 改为条件下发**。
   真钉钉在**字段权限未开通时根本不下发该字段**（实测本组织 `user/list`、`user/get` 全都没有
   `mobile`，尽管 `hide_mobile:false`）。原来 mock 无脑全发，会让「拿手机号当唯一键」这类代码
   在 mock 上通过、上真环境静默拿到 `undefined`。
   新增 `--field-permissions`（默认空＝真实现状；`all`＝旧行为）。

6. **`dept_permits` / `user_permits` / `outer_permit_depts` / `outer_permit_users` 改为数组**。
   真钉钉返回 `[]`，原来 mock 给的是字符串 `""`，严格解析的客户端会炸。

7. **`department/get` 补齐字段并修正错误码**：补 `attrs` / `auto_approve_apply` /
   `emp_apply_join_dept` / `member_count`（含子部门）/ `owning_member_count`（只算直属）；
   删掉真钉钉没有的 `source_identifier` / `dept_type` / `dept_group_union_id` / `extension` /
   `dept_manager_userid_list`；根部门 `order` 由 1 改 0；
   不存在的 dept_id 由 `60121` 改为真实的 **`40009 不合法的参数id`**。

8. **`listsub` 与 `department/get` 拆成两个形状**。真 `listsub` 每项**只有 5 个字段**
   （`auto_add_user` / `create_dept_group` / `dept_id` / `name` / `parent_id`），
   `get` 是 19 个字段。原来 mock 一个函数喂两个接口。

9. **旧版响应补顶层 `request_id`**（真钉钉每个旧版响应都带，原来 mock 全漏）。
   另外 `listid` / `listsubid` / `listsub` 对不存在的部门改为报真实的 `60003 部门不存在`。

### P2（v1.0 那批接口，真钉钉大部分不存在）

10. **删掉 3 个凭空捏造的 v1.0 路径**：实测 `/v1.0/contact/departments`、
    `/v1.0/contact/departments/{id}`、`/v1.0/contact/users`（列表）、`/v1.0/contact/users/count`
    在真钉钉一律返回 **`InvalidAction.NotFound`（HTTP 404）**，现已原样复现。
    针对不存在的接口写测试等于零覆盖，让它们明确报错比返回假数据诚实。

11. **`/v1.0/contact/users/{id}` 改为按 `unionId` 查**（真钉钉收的是 unionId，不是 userId），
    查不到报 `invalidParameter.user.notFound`。

12. **v1.0 响应补 `x-acs-request-id` 响应头**（实测成功响应也带）。
    未实现路径仍保持 `mock.notImplemented` 以便识别。

### 未覆盖（刻意不做）

- **`GET /v1.0/contact/users/me`**（登录用户信息，OAuth 用户流）。它需要**用户 access token**，
  本项目没走登录流程、抓不到真实响应，所以不实现——用 app token 打它会得到与真钉钉一致的
  404 `invalidParameter.user.notFound`。
- **`request_id` 刻意保留 `mock-` 前缀**。真钉钉形如 `16kh52i9i38ij`，这里故意做成可区分，
  免得排查时把 mock 的 id 当成线上 trace。

## 附：登录链路**不做** mock，及原因（2026-10-10 调查结论）

真机上已用真实钉钉跑通 SSO 登录后，评估过把登录也纳入 mock。结论是**在这类环境上不可行**，
故不做——但把读出来的链路留档，换环境时可直接照做。

登录链路（反读 `index.cjs` 的 `src/provider/dingtalk.ts`，非猜测）：

| 步 | 调用 | 是谁发起 | mock 需要 |
|---|---|---|---|
| 1 | GET `{SSO_TARGET_URL}?client_id&redirect_uri&response_type=code&state&scope=openid&prompt=consent` | **浏览器** | 一个选人页面 |
| 2 | 302 → `{redirect_uri}?code=&state=` | **浏览器** | 同上 |
| 3 | POST `{DINGTALK_OAUTH_TOKEN_URL}` `{clientId,clientSecret,code,grantType}` | 服务端 | 返回 `accessToken`（**只校验这个字段**） |
| 4 | GET `{DINGTALK_GET_USER_INFO_URL}`，头 `x-acs-dingtalk-access-token` | 服务端 | 返回 `unionId`（**只校验这个**）+ `avatarUrl`/`nick`/`mobile` |
| 5 | POST `{DINGTALK_TOPAPI_BASE_URL}/topapi/user/getbyunionid` | 服务端 | 已有 |

最终身份 `username = "dingtalk-<userid>"`，`userid` 来自第 5 步。

**两个约束决定了不做：**

1. **第 5 步是登录与同步的接合点**：登录拿到的 `unionId` 要回 topapi 反解成 userid，而 topapi base
   与通讯录同步同一个。所以**登录与同步必须同源**——只 mock 其中一个，另一个必挂
   （mock 发的 unionId 在真企业查不到 → `40035`）。这意味着 mock 登录不是"加两个端点"，
   而是**整套切换**（5 个变量一起指过来）。
2. **第 1、2 步由浏览器发起，是硬门槛**：授权页必须由浏览器直连 mock 端口加载。
   而目标环境**对外只映射平台的单个端口**，其余端口浏览器到不了。这是环境限制，不是实现难度。

（对照：通讯录同步、LDAP 那些 mock 是**服务端→服务端**，被测 Pod 走内网就能连，不受此限。）

补充：若将来在浏览器可达 mock 的环境里要做，`/v1.0/contact/users/me` 应从当前的"一律 404"
改为"无合法 user token → 404（维持忠实）/ 有 mock 发的 token → 200"，两者都更贴近真钉钉。
另 `mobile` 在 `/contact/users/me` 里真钉钉**会给**（返回自己的手机号，与通讯录那个"字段权限
未开通就不下发"不是一回事），但需真实 user token 才抓得到样本，届时建议做成同款开关。

## 改动清单

后端

- `mock_dingtalk_server.py`
  - 序列化拆分为 `to_legacy_dept_list` / `to_legacy_dept_get` / `to_legacy_user_list` /
    `to_legacy_user_get`（原 `to_legacy_dept` / `to_legacy_user` 一函数喂两接口）
  - 新增 `_perm` / `_cond`（条件下发字段）、`_legacy_ok` / `_legacy_err` / `_v1_not_found` /
    `_v1_rid`
  - 新增路由 `/topapi/user/getbyunionid`；`user/list` 加 cursor 必填校验；
    v1.0 三条不存在的路径改报 `InvalidAction.NotFound`
  - 数据层：用户补 `leader` / `createTime` / `roleList`，部门补 `memberCount` / `owningCount` /
    根部门 `chatId`·`owner`
  - 新增 `--field-permissions`；`/config` 回显生效的字段权限
- `routers/mock_dingtalk.py`：`_GUIDE_APIS` 同步修正（去掉 3 个不存在的 v1.0 路径、
  补 `getbyunionid`、`user/list` 标注 cursor 必填、`/v1.0/contact/users/{unionId}` 改注语义）

未改动：数据生成逻辑、控制面（`/health` `/config` `/data` `/log` `/users`）、seed 确定性、
边界用例、故障注入、`mock_manager` 与前端（新增的 `--field-permissions` 默认值与真实现状一致，
平台侧无需透传；需要时可从命令行显式打开）。

## 验证

对拍脚本逐项断言，**29/29 通过**（本地同起两个实例做对照 + 真实响应字段集严格相等）：
验证方式为**字段集合严格相等**（`set(返回字段) == set(真实字段)`），不是"包含"——多一个少一个都算失败。

- `listsub` 恰好 5 字段；`department/get` 恰好 19 字段；两者字段集不同
- `department/get` 的 `dept_permits` 是数组；根部门 `order == 0`
- `user/list` 恰好 13 字段、`dept_order` 是标量、默认不含 `mobile`
- `user/get` 字段集与 `user/list` **不相等**（17 字段，各自独立）
- `user/list` 缺 cursor → `errcode 40`；旧版响应均带顶层 `request_id`
- `getbyunionid` 命中返回扁平 `{contact_type, userid}`，未命中 `40035`
- 4 条不存在的 v1.0 路径 → `404 InvalidAction.NotFound`
- v1.0 按 unionId 查能命中；**成功响应与错误响应都带** `x-acs-request-id`
- `/v1.0/contact/users/me` → 404 `invalidParameter.user.notFound`（与真钉钉一致）
- 错误码：`40009`（部门不存在）/ `60121`（用户不存在）/ `60003`（listid 部门不存在）
- 未实现路径仍是 `mock.notImplemented`（可与"真钉钉也不存在"区分）
- 默认实例的 `/config.field_permissions` 为空；`--field-permissions all` 的实例
  `mobile`/`email` 均下发，且**两实例互不干扰**（证明开关是实例级的）
- 分页 `has_more` 仍正常
