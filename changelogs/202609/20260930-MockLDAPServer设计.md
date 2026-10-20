# Mock LDAP Server 设计 — 2026-09-30

面向 FastGPT SSO「成员/组织同步」验证的第 5 类 Mock 服务。目标：在**不碰目标环境**的前提下，
把「接入一台 LDAP → 同步出正确的部门树与成员」这条链路变成可复现、可自检、可观测的。

## 1 要解决的问题

FastGPT 的 SSO（sso-service）支持用 LDAP 同步成员与组织，四种成员关系模式
（`user_attribute` / `group_member_dn` / `user_member_of` / `posix_member_uid`）。
真接一台 LDAP 来验这件事，痛点是：

1. **没有可控的目录数据**——真实 LDAP 里部门层级浅、用户少、没有边界数据（无部门用户、
   同名部门、空组、含逗号/Unicode 的显示名），跑通一次不代表配对了。
2. **配错了看不出来**——检索起点（`LDAP_*_ORG_BASE_DN`）写错时表现为"连得上但部门为空"，
   与"环境还没同步"长得一模一样。LDAP 客户端不会告诉你它搜了哪个 base。
3. **模式选择是一组参数**，四种模式的变量名、成员属性、值类型（DN / name / username）
   各不相同，靠人手抄极易抄错。
4. **生产改的是认证入口**，必须在受控环境里先验过。

本功能提供：**按 seed 生成可控目录数据的 LDAP 实例** + **同端口 HTTP 观测面** +
**四项同候选参数的人工接入清单** + **按 SSO 规则推算的导入结果预览**。

## 2 三个关键设计取舍

### 2.1 LDAP 与 HTTP 控制面共用同一个端口

这是本功能与其余四类 Mock 最大的结构差异：它说的不是 HTTP，而是 LDAP 协议。
但平台的四条既有规则都建立在"实例 = 一个 HTTP 端口"上：

- `(host, port)` 跨表唯一（端口台账）；
- 就绪门只认 `GET /health`（`_START_DEADLINE_S` 到点未就绪即启动失败）；
- 进程收养按 pidfile + argv 识别串（`mkldap-`）；
- 前端列表页的"运行中/已停止"只来自 `/status` 的 `running`。

若为 LDAP 另立一套规则（另一个控制端口、另一种就绪判据），这四条都要长出分支，
而分支正是"某一类 Mock 的停止按钮坏了半年没人发现"的来源。

因此服务端在**同一个端口**上按首字节分派：

```
recv(1) → 第一个字节 == 0x30  → LDAP（BER SEQUENCE，LDAPMessage 的第一个字节）
        否则                  → HTTP（ASCII 方法名 GET/POST/...）
```

**这个判定不能用 `MSG_PEEK`**（这是实现里踩到的坑，写在这里是因为它决定了代码形状）：
`SSLSocket.recv()` 不允许非零 flags，`recv(1, socket.MSG_PEEK)` 在 TLS 下直接抛
`ValueError: non-zero flags not allowed in calls to recv()`，表现为 **ldaps:// 与 https://
两种连接全都没人应答**（进程还在监听，curl 只看到 "server closed abruptly"），而明文下
完全正常。所以改成「真读 1 字节 + 用 `_PrefixedConn` 把它退回给处理函数」：
两个处理函数都只用 `recv` / `sendall`，在它们看来与 peek 之后重读完全等价，
且对明文与 TLS 同样成立。

于是：`/health` 照样可探（就绪门不变）、端口台账一行不改、pidfile 规则不变；
同时"端口通"这一个事实就同时蕴含"能探活"和"能连 LDAP"——清单第 0 步的连通性
验证用 curl 就能做，不必先给目标环境装 LDAP 客户端。

TLS 打开时先在裸 socket 上握手，之后照同样的首字节规则分派；`scheme` 相应变成
`ldaps` / `https`。**没有 StartTLS**：sso-service 在有 `LDAP_TLS_*` 时一律走 `ldaps://`，
StartTLS 会收到明确的拒绝消息（`use ldaps:// for TLS`），而不是静默降级成明文。

### 2.2 预览走真实 LDAP 检索，而不是读生成器的内存数据

「预计导入成什么」有两种做法：读生成器手里的数据自己算一遍，或者**真的按 SSO 的方式
查一遍**。这里是后者：

```
ldap_client.mode_entries(base_dn, org_base_dn, user_base_dn, mode, ...)
   ↓ 按该模式的 org_filter / user_filter 真检索（分页、BER 编解码全走真的）
ldap_preview.preview_from_entries(mode, org_entries, user_entries, ...)
   ↓ 按 sso-service 的映射规则推算：virtual root、按名匹配部门、缺用户名属性跳过、反向模式等
```

理由：**用生成器的规则验证生成器等于自证**。过滤这一步如果由被测实现自己完成，
那么它对过滤器的理解错了（比如把 `(uid=*)` 当成"取所有条目"），预览会跟着一起错，
而两边一致看起来"很可靠"。走真协议后，"LDAP 侧返回什么"由服务端决定，
"返回的东西映射成什么"由 SSO 规则决定，两者独立。

`backend/tools/ldap_client.py` 是**手写的第二个 BER 实现**（纯标准库）：
服务端与客户端各写一遍编解码，任何一侧写错都会在对接处暴露，而不是两边一起错。

### 2.3 清单与预览必须同源，且清单只产出文本

`ldap_checklist.resolve_dns(cfg, mode, instance)` 是**唯一**的取值来源：四个检索起点
（`base_dn` / `user_base_dn` / `group_base_dn` / `org_container_dn`）与两个过滤器
都在这里算一次，清单里的 `LDAP_*` 与预览实际用的检索起点都取它。
若两边各算一次，清单说 `LDAP_USER_ATTRIBUTE_ORG_BASE_DN=ou=company,...`
而预览去搜 `ou=people,...`，现象是"清单和预览都对得上但导入结果不对"——
这种错几乎不可能靠肉眼发现，所以从结构上让它不可能发生。

清单**只生成可复制的文本**：`LDAP_*` 环境变量、SSO 的 values YAML、
pro 的三个变量、7 步人工执行步骤（含验证与回滚）。

平台**不 SSH 到目标环境、不 kubectl、不 helm**。这一步改的是生产环境的认证入口，
顺序与回滚必须由人掌握；而且 `FastGPTEnv` 模型上本来也没有 SSH 凭证——
把"平台不代连"做成架构事实，而不是靠约定。目标环境类型只支持 k8s/helm。

## 3 生成的目录数据

按 seed 确定性生成（同 seed + 同参数 = 同一套数据，便于复现同步结果）：

| 形态 | 内容 |
| --- | --- |
| 部门树 | `ou=company` 下多层 OU，深度由 `--org-depth` 控制，名字含中英文 |
| 用户 | `ou=people` 下 `inetOrgPerson`，属性覆盖 SSO 会用到的全部字段（`uid` / `cn` / `sn` / `displayName` / `mail` / `ou`） |
| 组 | `ou=groups` 下 `groupOfNames`（`member`）与 `posixGroup`（`memberUid`），两种成员表示法各一套 |
| 边界用例 | 无部门用户、多部门用户、无 `uid` 记录、同名部门、空组、名字含逗号的部门、含 Unicode 的显示名 |

属性是按**四种模式并集**生成的，所以同一个实例可以切成任一模式验证，
不必为换模式重建实例（换模式只改 SSO 侧配置）。

## 4 数据不落库

平台侧的 `MockLdap` 表只存**生成参数**（`base_dn` / `bind_dn` / `user_count` /
`org_depth` / `seed` / `edge_cases` / `enable_tls` …），不存生成结果。
"生成了几个部门几个用户"、"预计导入几个"一律回环问运行中的实例（`/data`、`/config`）。

存副本就会有"库里说 29 个、实例里其实 30 个"的漂移，而**这种漂移只能靠人比对才发现**。
同理，接入清单里也不存目标环境信息：`env_id` / `sso_image` 是请求参数
（不是 `MockLdap` 的列），因为它们描述的是"这一次要接到哪里"，
换一次目标就变一次，落库只会积累过期值。

## 5 观测面

| 面 | 位置 | 用途 |
| --- | --- | --- |
| 协议留痕 | `/log`（前端「连接」面板） | 目标环境连上来之后，`bind` 用的 DN、`search` 的 **base/scope/filter/分页**、命中条数 |
| 目录快照 | `/data` | 本次实例实际生成了什么（含边界用例清单） |
| 接入清单 | `/checklist` | 可复制的参数、values、命令、验证与回滚步骤 |
| 导入预览 | `/checklist` 的 `preview` | 按 SSO 规则推算会导入成什么，带警告 |

`/log` 是**唯一能看出目标环境发了什么**的地方——排查"导入为空"时第一个要看的是
"它到底搜的哪个 base"。所以客户端的每次 `search` 都把 base 记进留痕
（`base=ou=companies,...` 这类拼错的起点一眼可见）。

## 6 Windows 上顺带修掉的一个既有缺陷

`mock_manager._pid_alive()` 用 `os.kill(pid, 0)` 探测进程存活。这在 Windows 上**不是探测**：

- 对已退出但父进程仍持有 Popen 句柄的子进程，它照样"成功"；
- 对不存在的 pid 抛 `WinError 87`（裸 `OSError`，穿过了 `ProcessLookupError` 分支）。

后果：`_terminate_pid` 认为进程一直活着 → 熬过 5s 宽限 → 对已死的 pid 发 SIGKILL →
拿到 `PermissionError [WinError 5]` → `stop` 接口 500，且 `_remove_pidfile` 永不执行
（下次启动还会读到脏 pidfile）。

这**不是本功能引入的**：在 `mock_sites` 上用同样步骤可原样复现（已实测）。
因为它在本地阻塞了本功能的启停验证，故一并修掉，做法是加 `_win_pid_alive()`
（`OpenProcess` + `GetExitCodeProcess` 判 `STILL_ACTIVE`）并在 `_pid_alive` 开头按
`os.name == "nt"` 分派；**Linux 路径逐字节不变**，且已在既有 kind（`site`）上回归验证。
它影响 5 类 Mock 在 Windows 上的停止操作，可单独拆成一个提交。

## 7 尚未验证 / 已知边界

- **SSO 侧的真实导入只由人工执行**：本功能产出清单，不代跑。因此
  "清单照做之后 FastGPT 里真的出现了 N 个部门"这一步没有自动化验证，属于设计上的取舍
  （见 2.3）。**这是目前唯一未覆盖的环节。**
- `ldaps://` 与 `https://` 同端口共存**已验证**：需要 `backend/tools/certs/{cert.pem,key.pem}`
  （`bash scripts/gen_mock_certs.sh` 生成），在位时冒烟会把全部协议断言再在 TLS 实例上过一遍。
  首次开启该分支时它当场抓出了一个致命缺陷（见 2.1 的 MSG_PEEK 说明）——
  这也说明"缺证书就打印未验证、不静默跳过"这条约定是必要的：静默跳过的话，
  这个缺陷会原封不动上线。
- LDAP 只实现 SSO 需要的子集：Bind(simple) / Search(base|one|sub) / Unbind +
  Root DSE + 分页控件。没有 StartTLS、Modify、PasswordModify、SASL。
  匿名绑定按 SSO 的语义支持（`LDAP_BIND_DN` 留空时）。
- 生成的目录数据是**合成的**，不含任何真实人员信息。
- 绑定口令是实例的假口令，明文存在平台库里（与其它 Mock 的 token 同级）；
  它保护的是一个合成目录，不是真实账号。
