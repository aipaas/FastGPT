# Mock LDAP Server（FastGPT SSO 成员/组织同步验证）— 2026-09-30

第 5 类 Mock 服务。给 FastGPT SSO 的 LDAP 成员/组织同步提供一台**数据可控、可自检、
可观测**的目录服务，并产出「把它接到某个 FastGPT 环境」的人工接入清单。

设计取舍见 [20260930-MockLDAPServer设计.md](20260930-MockLDAPServer设计.md)，
分步实施与验证记录见 [20260930-MockLDAPServer实施计划.md](20260930-MockLDAPServer实施计划.md)。

## 1 为什么要做这个

在此之前，验证 SSO 的 LDAP 同步只能用真实 LDAP 或手搭的 OpenLDAP：目录数据不可控
（层级浅、用户少、没有边界数据），配错了看不出来（检索起点写错的表现是"连得上但部门为空"，
和环境还没同步长得一样），四种成员关系模式的变量名/成员属性/值类型各不相同，靠手抄必错。

本功能把这四件事一起解决：**按 seed 生成确定性目录数据** + **四种模式的参数一次给全** +
**按 SSO 规则推算导入结果预览** + **协议留痕**（能看出目标环境到底搜了哪个 base）。

## 2 四种成员关系模式

`LDAP_MEMBERSHIP_MODE` 逐字对齐 sso-service 的取值，每个模式一套 `LDAP_*` 参数：

| 模式 | 部门来自 | 成员属性 | 值类型 |
| --- | --- | --- | --- |
| `user_attribute`（出厂默认） | `ou=company` 下的 OU | 用户的 `ou`（部门名） | name |
| `group_member_dn` | `ou=groups` 下的 `groupOfNames` | 组的 `member`（成员 DN） | DN |
| `user_member_of` | `ou=groups` 下的 `groupOfNames` | 用户的 `memberOf`（组 DN） | DN |
| `posix_member_uid` | `ou=groups` 下的 `posixGroup` | 组的 `memberUid`（用户名） | username |

同一个实例的属性是按四种模式的**并集**生成的，所以换模式只改 SSO 侧配置，不必重建实例。

## 3 三个设计取舍（详见设计文档）

1. **LDAP 与 HTTP 控制面共用同一个端口**，按首字节分派（`0x30` = LDAP BER，ASCII = HTTP）。
   于是平台既有的四条规则（端口台账、`/health` 就绪门、pidfile 进程收养、
   前端只看 `running`）一条都不用改；"端口通"这一个事实同时蕴含"能探活"和"能连 LDAP"，
   清单第 0 步的连通性验证用 curl 就能做。
2. **预览走真实 LDAP 检索**（`ldap_client.py` 手写的第二个 BER 实现），
   而不是读生成器的内存数据——用生成器的规则验证生成器等于自证。
3. **清单与预览同源**：`resolve_dns` 是四个检索起点的唯一来源，
   清单里的 `LDAP_*` 与预览实际用的检索起点不可能分叉。清单**只产出文本**，
   平台不 SSH / 不 kubectl / 不 helm —— 这一步改的是生产认证入口，顺序与回滚由人掌握。

## 4 改动清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `backend/tools/mock_ldap_server.py` | 新建 | 独立 LDAP 服务：目录生成、BER 编解码、Bind/Search/Unbind、Root DSE、真分页、同端口 HTTP 控制面（`/health` `/config` `/data` `/log`）、协议留痕、命令行入口 |
| `backend/tools/ldap_client.py` | 新建 | 纯标准库 LDAP 客户端（第二个 BER 实现）：`bind` / `search` / `root_dse` / `mode_entries` / `mode_overview`，四种模式的模式表 `MEMBERSHIP_MODES` |
| `backend/app/ldap_preview.py` | 新建 | 按 sso-service 的映射规则推算导入结果（虚拟根、按名匹配部门、缺用户名属性跳过、反向模式、同名部门） |
| `backend/app/ldap_checklist.py` | 新建 | 接入清单生成（纯文本）：`LDAP_*` 环境变量、SSO values YAML、7 步人工步骤（含验证与回滚）。`resolve_dns` 为检索起点的唯一来源 |
| `backend/app/routers/mock_ldap.py` | 新建 | 平台运维 API：`status/all`、`status`、`start`、`stop`、`log`、`data`、`checklist` |
| `backend/app/models.py` | 修改 | 新增 `MockLdap` 模型（`mock_ldaps` 表，`(host, port)` 唯一） |
| `backend/app/schemas.py` | 修改 | 新增 `MockLdapCreate` / `MockLdapResponse`（含 DN、规模、端口校验） |
| `backend/app/routers/crud.py` | 修改 | `TABLE_CONFIG` 与 `_MOCK_HOSTPORT_TABLES` 各登记一行 |
| `backend/app/database.py` | 修改 | `mock_ldaps` 建唯一索引与补列兜底（与 `mock_files`/`mock_tools` 同一套幂等写法） |
| `backend/app/mock_manager.py` | 修改 | 新增 kind `ldap`（脚本/前缀 `mkldap-`/数据目录/启停状态五点登记）；**并修掉 Windows 上 `_pid_alive` 的既有缺陷**（见 §6） |
| `backend/app/main.py` | 修改 | 注册 `mock_ldap` 路由 |
| `frontend/src/api/mock_ldap.ts` | 新建 | 前端 API 封装（启停/状态/留痕/快照/清单 + 环境下拉） |
| `frontend/src/components/MockLdapModal.vue` | 新建 | 配置 CRUD + 启停 + 连接信息（可复制 LDAP URL/DN）+ 目录快照 + 协议留痕 + 人工接入清单（模式/目标环境/镜像三选择 + 分段复制） |
| `frontend/src/components/ToolsPanel.vue` | 修改 | 新增「Mock LDAP」卡片 |
| `frontend/src/App.vue` | 修改 | 接线新的 Modal |
| `scripts/smoke_mock_ldap_server.sh` | 新建 | 服务端契约冒烟（bash + `check` 断言；协议断言由独立客户端程序完成；TLS 分支在同端口再跑一遍全部协议断言） |
| `scripts/gen_mock_certs.sh` | 修改 | 修掉 Git Bash 下证书生成失败（MSYS 把 `-subj "/CN=..."` 当路径转换，只出 key 不出 cert） |
| `.gitignore` | 修改 | 忽略 `backend/tools/certs/`（本机生成、含私钥，不入库） |
| `README.md` | 修改 | 版本号与版本记录、功能条目、API 概览（补 Mock 运行控制端点）、数据表清单与模型计数（顺带修正既有的过期数字） |

顺带修正的 README 过期内容（都是事实性错误，顺手改掉，均非本功能引入）：
版本记录表缺 `0.3.1.7` 一行（顶部"当前版本"早已是 0.3.1.7）；"ORM 模型（7 张表）"
与实际 12 个模型不符；数据表清单漏了 `mock_tools` / `mock_files` / `mock_sites`；
API 概览表被一个空行截断成两张表。

顺带修掉的另一处既有缺陷：`scripts/gen_mock_certs.sh` 在 Git Bash 下**生不出证书**——
MSYS 会把 `-subj "/CN=FastGPT-Mock-Tools"` 当路径转换成 `D:/software/Git/CN=...`，
openssl 报 "subject name is expected to be in the format ..."，结果是写出 `key.pem`
但没有 `cert.pem`，随后服务端因缺证书拒绝启动（所有需要 TLS 的 Mock 都受影响）。
脚本内加 `MSYS_NO_PATHCONV=1`（Linux 上无副作用）。同时把 `backend/tools/certs/`
加进 `.gitignore`：它含**私钥**，不该有被误提交的机会。

## 5 实测验证

### 5.1 服务端契约冒烟：83 项断言，全绿

`bash scripts/smoke_mock_ldap_server.sh`（起服务 → 打全部端点 → 断言 → 停服务）。
断言分三层，都是"能抓到真错"的那类：

- **同端口双协议**：curl 打 HTTP `/health` 与协议程序连同一端口的 LDAP，两半合起来
  才等于"两种协议同端口"（只测一半的话，控制面可能在另一个端口上而冒烟照样全绿）。
- **协议层**（由 `tools/ldap_client.py` 这个独立实现完成，不看服务端代码）：
  正确口令 `resultCode=0` / 错误口令回 `49 invalidCredentials`、Root DSE 的
  `namingContexts`、base/one/sub 三种 scope（one 的层级恰好多 1）、
  `(uid=*)` 比 `(objectClass=inetOrgPerson)` 恰好少 1 条（无 uid 的反例记录被挡住）、
  精确匹配、`(&(uid=*)(!(uid=x)))` = 总数 − 1、子串匹配大小写不敏感、
  Unicode 属性值经 BER 往返无损、含逗号的部门可按转义 DN 精确取回、
  `page_size=2` 与 `500` 条数相同且确实翻了多页、四种模式都能按模式表取到部门与用户、
  posix 模式返回无成员组（空部门用例可见）。
- **跨实现对齐**：`scope=sub` 的条数必须等于 `/data` 的 `total_entries`
  （早先这里漏加用户，摘要说 29 个用户而 LDAP 只搜出骨架，两边各自都自洽——
  只有拿外部的期望值来比才查得出来）；`/log` 记下了被拒的绑定、`search` 的 base 与绑定 DN。

本次运行观测值：`users=29 importable=29 depts=10 depth=3 total=57`（骨架 28 + 用户 29）。

### 5.1.1 TLS 分支：冒烟当场抓出一个致命缺陷

冒烟原本缺 `backend/tools/certs/`，该分支会打印显式的"**未验证**"。生成证书后**第一次**
跑 TLS 分支就失败了，原因是一个只在 TLS 下才暴露的致命缺陷：

同端口分派用的是 `recv(1, socket.MSG_PEEK)`，而 **`SSLSocket.recv()` 不允许非零 flags**，
直接抛 `ValueError: non-zero flags not allowed in calls to recv()`。后果：`--enable-tls 1`
时**每一个连接**（ldaps 与 https 都一样）都在分派处抛异常，进程照旧监听但谁都不应答
（curl 只看到 "server closed abruptly"）。明文路径完全正常，所以不跑 TLS 就发现不了。

修法是**不再依赖 peek**：真读 1 字节，再用 `_PrefixedConn`（薄包装，只转发
`recv`/`sendall`）把这一字节退回给处理函数——两个处理函数只用到这两个方法，
语义与 peek 后重读等价，且对明文与 TLS 同样成立。

修后 TLS 分支的 30 项断言（就绪 + 28 项协议断言 + 条数校验）全绿，总数 53 → **83 项，0 失败**。

> 这一条同时说明了"缺证书时打印未验证、不静默跳过"这条约定的价值：若按静默跳过的写法，
> 这个缺陷会原封不动上线，而使用者恰好会在"目标环境要求 ldaps"时才踩到它。

### 5.2 平台级 e2e：真 uvicorn + 真 HTTP + 真 JWT + 真 manager + 真协议

不 mock 任何被测对象，8 个环节全部通过（`全部通过`，退出码 0）：
登录 → CRUD 校验链路（同 `(host,port)` 重复、`bind_dn` 不在 `base_dn` 下、
`user_count` 超限、`base_dn` 不像 DN 四类拒绝）→ 启动（`/health` 就绪门 + 附带目录快照）
→ `/data` 快照 → 四种模式的清单 → 非法参数（`mode`、`env_id`、不存在的配置）
→ 协议留痕 → 未运行时的降级 → 删除配置。

四种模式的预览（seed 20260930，20 用户，深度 3，边界用例开）：

| 模式 | 部门（含虚拟根） | FastGPT 层级 | 用户 | 无部门 | 成员归属 |
| --- | --- | --- | --- | --- | --- |
| `user_attribute` | 10 + 1 | 4 | 29 | 2 | 43 |
| `group_member_dn` | 12 + 1 | 2 | 29 | 0 | 63 |
| `user_member_of` | 12 + 1 | 2 | 29 | 2 | 32 |
| `posix_member_uid` | 13 + 1 | 2 | 29 | 0 | 63 |

留痕计数（四种模式各连一次）：`connect 10 / bind_ok 5 / search 10 / search_result 10 / unbind 5`，
每条 `search` 都带 `base=… scope=2 paged=True page_size=500`。

### 5.3 降级路径

- 实例未运行 → 清单仍可生成（含"未运行"警告），预览标记 `available:false` 并给出原因，
  **不编造数字**；`/data`、`/log` 都如实返回 `running:false` 与说明。
- 实例在跑却读不到 `/config` → 预览显式不可用，而不是退回用库里的值猜
  （那会让清单里的 DN 与实例实际提供的目录不一致）。

### 5.4 前端构建

`cd frontend && npm run build`（`vue-tsc -b && vite build`）通过，137 modules transformed。

### 5.5 修复的一处前端缺陷（构建通过也会漏的那种）

前端"不指定目标环境"（清单面板的默认选项）把 `env_id` 发成空串，而后端签名是
`env_id: int | None`，空串被 pydantic 判 **422 `int_parsing`**——即默认选项永远生成不出清单，
界面上只表现为一句"生成清单失败"。已改为 null 时**整条参数省掉**。
（这条只有真打接口才会暴露：类型检查、构建、静态审查都过。）

## 6 顺带修掉的既有缺陷

两处都**不是本功能引入的**，都可以单独拆成提交（已在实测中确认可独立复现/复现原因）：

### 6.1 Windows 上 `_pid_alive` 不是探测

`mock_manager._pid_alive()` 用 `os.kill(pid, 0)` 探测存活，这在 Windows 上不成立：
对已退出但父进程仍持有句柄的子进程它照样"成功"，对不存在的 pid 抛 `WinError 87`
（裸 `OSError`，穿过 `ProcessLookupError` 分支）。后果是 `_terminate_pid` 认为进程一直活着
→ 熬过 5 s 宽限 → 对已死的 pid 发 SIGKILL → `PermissionError [WinError 5]` →
`stop` 返回 500 且 pidfile 永不清理。

**这不是本功能引入的**：在 `mock_sites` 上用同样步骤可原样复现（已实测），
它影响 5 类 Mock 在 Windows 上的停止操作。修法是新增 `_win_pid_alive()`
（`OpenProcess` + `GetExitCodeProcess` 判 `STILL_ACTIVE`），在 `_pid_alive` 开头按
`os.name == "nt"` 分派，**Linux 路径逐字节不变**，并在既有 kind（`site`）上回归验证。

### 6.2 Git Bash 下 `gen_mock_certs.sh` 生不出证书

见 §4 末尾的说明（MSYS 路径转换把 `-subj` 参数吃掉，只出 key 不出 cert），
影响所有需要 TLS 的 Mock 服务。

## 7 尚未验证 / 已知限制

- **SSO 侧的真实导入只由人工执行**（本功能只产出清单），所以"照清单做完之后
  FastGPT 里真的出现 N 个部门和成员"没有自动化验证——这是设计取舍，不是遗漏。
  **这是目前唯一未覆盖的环节。**
- **`ldaps://` 与 `https://` 同端口共存已验证**（需要 `scripts/gen_mock_certs.sh` 生成证书）；
  首次开启该分支即抓到上面 §5.1.1 的致命缺陷并修掉。
- 目标环境类型**只支持 k8s/helm**。
- LDAP 只实现 SSO 需要的子集：Bind(simple) / Search(base|one|sub) / Unbind + Root DSE +
  分页控件。无 StartTLS（有 `LDAP_TLS_*` 时用 `ldaps://`）、无 Modify / PasswordModify / SASL。
- 目录数据是合成的，不含真实人员信息；绑定口令是实例的假口令，保护的是合成目录。

## 8 运维注意

- **端口**：默认 `19004`（前四类依次 `19001`/`19002`/`19003`）；`(host, port)` 跨表唯一，
  真撞端口由启动时的 TCP 探测按 409 拒绝。
- **数据目录**：`data/runtime/mockldap/<id>/directory/`（`MOCK_LDAP_DIR` 可覆盖），
  启动时清空重建；`directory.json` 是生成留痕，可离线查看。
- **SSO 侧的两个必改项**（清单里已写明）：`SYNC_MEMBER_CRON` 用 `'* * * * *'`
  只是为了快速验证，**验完务必改回低频**（如 `0 0 * * *`）；
  pro 侧 `kubectl set env` 的结果会被 helm 重新渲染覆盖，长期生效要写进 values。
- **镜像**：清单第 2 步要求填 FastGPT 侧的内网 Harbor 镜像引用
  （`fastgpt-sso-service`），外网镜像在目标环境里拉不到。平台不代拉、不代部署。
