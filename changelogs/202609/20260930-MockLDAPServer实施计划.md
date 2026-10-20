# Mock LDAP Server 实施计划

> **说明**：本文件在实现完成后整理定稿——任务拆分与验证步骤与实现过程同源，
> 勾选状态反映**实际完成情况**（未做的如实保持未勾选并给出原因）。
> 实施中出现的判断变更记录在 §9，不追改前文，便于后来者看到当时的取舍。

**Goal:** 新增平台托管的第 5 类 Mock 服务「Mock LDAP Server」——一台按 seed 生成确定性
目录数据的 LDAP 服务，供 FastGPT SSO 的成员/组织同步（四种成员关系模式）验证接入，
并产出**只含文本**的人工接入清单。

**Architecture:** 复用 `mock_manager.py` 既有的 **kind 泛化**机制，新增第 5 个 kind `ldap`。
服务端是独立 Python 进程（**纯标准库**，无 uvicorn / 无第三方），在**同一个端口**上按首字节
分派 LDAP（`0x30`）与 HTTP 控制面（ASCII 方法名），从而让平台的端口台账、`/health` 就绪门、
pidfile 进程收养三条既有规则**一条都不用改**。平台侧镜像 Mock 站点模块：一张表 + 一组路由
+ 一个前端 Modal + 工具面板卡片。清单与预览用**独立实现的 LDAP 客户端**
（`tools/ldap_client.py`）真查一遍实例后再按 sso-service 的规则推算。

**Tech Stack:** Python 3.10+ / FastAPI / SQLAlchemy / SQLite / Vue 3 + TypeScript + Vite；
**无新增 pip 或 npm 依赖**（LDAP 服务端与客户端都是手写 BER，只用标准库）。

**设计文档:** [`changelogs/202609/20260930-MockLDAPServer设计.md`](20260930-MockLDAPServer设计.md)

---

## Conventions（从代码库习得，与 Mock 站点计划同一套）

- **语言与框架**：Python 3.10+，FastAPI + SQLAlchemy 2.x + SQLite；Python 文件统一首行
  `from __future__ import annotations`
- **命名**：函数/变量 `snake_case`，类 `PascalCase`，模块级常量 `_UPPER`（私有）/ `UPPER`（公开）
- **注释与 docstring**：**中文**，密度高——重点不是"这段代码做了什么"，而是
  "**为什么必须这样写、不这样写会怎样**"
- **错误处理**：平台侧业务异常用 `mock_manager.MockError(message, status)`，路由层转成
  `HTTPException`；服务端进程内异常 `print(..., flush=True)` 后返回错误响应
- **进程托管**：`mock_manager` 不 import FastAPI 与 models；`cfg` 为鸭子类型
- **测试**：**本仓库没有 pytest 基建**。验证体例是 ① `scripts/smoke_*.sh`
  （bash + `check` 断言）做服务端契约验证；② 真 uvicorn + 真 HTTP 的平台级 e2e。
  **不新建 pytest 测试目录**
- **断言写法**：每条断言都要能回答"**哪种错误改法会让这一行退化成正恒真**"
- **行尾**：仓库是 **LF**；用 Python 写文件必须 `read_bytes`/`write_bytes`
- **前端**：Vue 3 `<script setup lang="ts">`；配置 CRUD 直接用 `fetch` 打 `/api/<表名>`，
  启停等操作走 `src/api/*.ts` 的 `client`（axios）；样式变量 `var(--border)` 等
- **提交信息**：中文动词开头 + `[FIX]`/`[FEAT]` 前缀

---

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `backend/tools/mock_ldap_server.py` | 新建 | 独立 LDAP 服务：目录生成、BER 编解码、Bind/Search/Unbind、Root DSE、真分页、同端口 HTTP 控制面、协议留痕、CLI |
| `backend/tools/ldap_client.py` | 新建 | 纯标准库 LDAP 客户端（第二个 BER 实现）+ 四种模式的模式表 `MEMBERSHIP_MODES` |
| `backend/app/ldap_preview.py` | 新建 | 按 sso-service 映射规则推算导入结果 |
| `backend/app/ldap_checklist.py` | 新建 | 接入清单生成（纯文本），`resolve_dns` 为检索起点唯一来源 |
| `backend/app/routers/mock_ldap.py` | 新建 | 平台运维 API：status/all、status、start、stop、log、data、checklist |
| `backend/app/models.py` | 修改 | 新增 `MockLdap`（`mock_ldaps` 表，`(host, port)` 唯一） |
| `backend/app/schemas.py` | 修改 | 新增 `MockLdapCreate` / `MockLdapResponse` |
| `backend/app/routers/crud.py` | 修改 | `TABLE_CONFIG` / `_MOCK_HOSTPORT_TABLES` 各登记一行 |
| `backend/app/database.py` | 修改 | `mock_ldaps` 唯一索引 + 补列兜底（与既有幂等写法一致） |
| `backend/app/mock_manager.py` | 修改 | kind `ldap` 五点登记；并修 Windows `_pid_alive` 缺陷 |
| `backend/app/main.py` | 修改 | 注册 `mock_ldap` 路由 |
| `frontend/src/api/mock_ldap.ts` | 新建 | 前端 API 封装 |
| `frontend/src/components/MockLdapModal.vue` | 新建 | 配置 CRUD + 启停 + 连接信息 + 目录快照 + 协议留痕 + 人工接入清单 |
| `frontend/src/components/ToolsPanel.vue` | 修改 | 新增「Mock LDAP」卡片与 emit |
| `frontend/src/App.vue` | 修改 | 接线新的 Modal |
| `scripts/smoke_mock_ldap_server.sh` | 新建 | 服务端契约冒烟（bash + `check` 断言 + 独立客户端的协议断言 + TLS 分支） |
| `scripts/gen_mock_certs.sh` | 修改 | 修 Git Bash 下生不出 `cert.pem`（MSYS 路径转换吃掉 `-subj`） |
| `.gitignore` | 修改 | 忽略 `backend/tools/certs/`（含私钥） |
| `README.md` | 修改 | 版本号与版本记录、功能条目、API 概览（补 Mock 运行控制端点）、数据表清单与模型计数（顺带修正既有的过期数字） |
| `changelogs/202609/20260930-MockLDAPServer.md` | 新建 | 变更记录（背景 / 本版新增 / 兼容性 / 验证） |

---

## 任务总览

| # | 任务 | 产出 | 依赖 | 状态 |
|---|---|---|---|---|
| 1 | 目录生成（部门树 / 用户 / 组 / 边界用例，按 seed 确定） | `mock_ldap_server.py`（生成部分） | — | ✅ |
| 2 | 协议层：BER 编解码、Bind、Search（base/one/sub、过滤器、分页）、Root DSE、Unbind | 同上（协议部分） | 1 | ✅ |
| 3 | 同端口 HTTP 控制面（首字节分派）+ 留痕 | 同上（完成） | 2 | ✅ |
| 4 | 第二个 BER 实现：`ldap_client.py` + 模式表 | 客户端 | 2 | ✅ |
| 5 | 服务端契约冒烟脚本 | `scripts/smoke_mock_ldap_server.sh`，全绿 | 3、4 | ✅ |
| 6 | 数据模型 | `models.py` / `schemas.py` / `crud.py` / `database.py` | — | ✅ |
| 7 | 平台托管 kind=ldap | `mock_manager.py` | 3 | ✅ |
| 8 | 导入结果推算（复刻 SSO 映射） | `ldap_preview.py` | 4 | ✅ |
| 9 | 接入清单生成 | `ldap_checklist.py` | 8 | ✅ |
| 10 | 平台 API | `routers/mock_ldap.py` + `main.py` | 6、7、9 | ✅ |
| 11 | 平台级 e2e | 真 uvicorn/HTTP/JWT 全绿 | 10 | ✅ |
| 12 | 前端 Modal 与接线 | `mock_ldap.ts` / `MockLdapModal.vue` / `ToolsPanel.vue` / `App.vue` | 10 | ✅ |
| 13 | 文档与版本 | 三份 changelog + README | 全部 | ✅ |
| 14 | 同步到远端并部署 | — | — | ⬜ **未做**（见 §8） |

---

## 1 目录生成

- [x] 部门树：`ou=company` 下多层 OU，深度由 `--org-depth` 控制
- [x] 用户：`ou=people` 下 `inetOrgPerson`，属性取**四种模式的并集**
      （`uid`/`cn`/`sn`/`displayName`/`mail`/`ou`/`memberOf`），换模式不必重建实例
- [x] 组：`ou=groups` 下 `groupOfNames`（`member`）与 `posixGroup`（`memberUid`）两套表示法
- [x] 边界用例：无部门用户、多部门用户、无 `uid` 记录、同名部门、空组、
      名字含逗号的部门、含 Unicode 的显示名
- [x] 确定性：同 `--seed` + 同参数 → 同一套数据
- [x] 落盘 `directory.json` 便于离线核对

**验证**：`/data` 的 `counts` 中 `total_entries = directory_entries + users`
（骨架 + 用户，两者都算，不能只算一半），`users > --user-count`（边界用例例外）。

## 2 协议层

- [x] BER 编解码（TLV / 整型 / 字符串 / 序列 / 集合），`parse_tlv` 支持多字节长度
- [x] BindRequest(simple)：`bind_dn` + 口令比对，成功 `resultCode=0`、
      失败 `49 invalidCredentials`；`bind_dn` 留空时接受匿名绑定
- [x] SearchRequest：`base`(0) / `one`(1) / `sub`(2) 三种 scope
- [x] 过滤器：`&` `|` `!`、`present`、`equality`、`substring`（初/中/末），
      属性名与值大小写不敏感（`caseIgnoreMatch` 系）
- [x] RFC 4514 DN 转义（转义感知的 DN 切分）、RFC 4515 断言值转义
- [x] 真分页：`1.2.840.113556.1.4.319` 控件，offset cookie 真实推进
- [x] Root DSE（`namingContexts` / `supportedLDAPVersion`）
- [x] StartTLS 明确拒绝并提示 `use ldaps:// for TLS`（**不静默降级**）

**验证**：由 `tools/ldap_client.py`（独立实现）逐条断言，见 §5。

## 3 同端口 HTTP 控制面

- [x] `recv(1)` 分派：首字节 `0x30` → LDAP，否则 → HTTP
      （**不能用 `MSG_PEEK`**：`SSLSocket.recv` 拒绝非零 flags，TLS 下会导致所有连接无应答；
      改用「真读 1 字节 + `_PrefixedConn` 退回」，见 §9.4）
- [x] `/health`（含 `instance` / `tls`）、`/config`（DN 回显，**不回显口令**）、
      `/data`（目录快照）、`/log`（协议留痕 + 事件计数）
- [x] 只读：非 GET 返回 405；未知路径 404
- [x] `--enable-tls 1` 时先握手再分派，`scheme` 用 `https` / `ldaps`
- [x] 留痕：`connect` / `bind_ok` / `bind_fail` / `search`（**带 base、scope、分页**）/
      `search_result`（带命中数）/ `unbind`

**验证**：冒烟的 HTTP 段（身份核对、DN 回显、405/404、口令不回显）+ `/log` 段。

## 4 第二个 BER 实现（客户端）

- [x] `LdapClient`：`connect` / `bind`（**返回 resultCode，失败不抛异常**）/
      `search` / `root_dse` / `close`
- [x] `MEMBERSHIP_MODES`：四种模式的 `org_filter` / `org_name_attr` /
      `membership_attr` / `value_type` / `user_filter` / `env_prefix` / `member_keys`，
      **逐字对齐 sso-service 的取值**
- [x] `mode_overview()`：只回摘要（给人看）
- [x] `mode_entries()`：回**原始条目**（给预览推算用），属性清单覆盖映射会用到的全部属性

> `mode_entries` 为什么要单开一个而不是复用 `mode_overview`：后者每条只取一个名字，
> 映射侧会因此给出"取不到名称属性、走了 DN 回退"这类**假警告**——比不报更糟。

## 5 服务端契约冒烟

- [x] 三份"被判据"的断言层次：同端口双协议 / 协议层（独立实现）/ 跨实现对齐
- [x] 期望值由**外部**传入（`EXPECT_PORT` / `EXPECT_TOTAL`），不在被测程序内部自算
- [x] `DONE\t<n>` 条数校验，防止"程序中途挂了、断言少跑一半"的假绿
- [x] 端口预检（防孤儿进程让断言全打在它身上）、身份就绪门（`--instance-name`）、
      `trap cleanup EXIT` 在建目录前注册、`WINPATH` 解析
- [x] TLS 段：缺 `backend/tools/certs/` 时打印**显式的"未验证"**而非静默跳过；
      证书在位时把全部协议断言再在 `ldaps://`/`https://` 上跑一遍

**验证**：`bash scripts/smoke_mock_ldap_server.sh` → **83 项通过 / 0 项失败**
（明文 53 项 + TLS 分支 30 项）。

## 6 数据模型

- [x] `MockLdap`：`name` / `host` / `port` / `description` / `keep_running` /
      `base_dn` / `bind_dn` / `bind_password` / `user_count` / `org_count` /
      `org_depth` / `seed` / `edge_cases` / `enable_tls` / `creator`
- [x] `(host, port)` 唯一约束 + `database.py` 幂等补列兜底
- [x] `crud.py` 登记 `TABLE_CONFIG` 与 `_MOCK_HOSTPORT_TABLES`

> **不存** `sso_image` 与 `env_id`：它们描述"这一次要接到哪里"，换一次目标就变一次，
> 落库只会积累过期值；所以做成 `/checklist` 的**查询参数**（与目标环境信息不落库同理）。

## 7 平台托管 kind=ldap

五点登记：`_KIND_INFO`（脚本 / argv 识别串 `mock_ldap_server.py` / 前缀 `mkldap-`）、
`_START_FN`、`_STOP_FN`、`_DATA_DIRS`、reconcile 目标列表，以及 `_start_locked` 里的
kind 分支。

- [x] 数据目录 `data/runtime/mockldap/<id>/directory/`（末级固定名，把会被 `rmtree`
      的那棵树限定在语义明确的目录下）
- [x] 就绪门沿用 `/health`（同端口 HTTP 控制面使其成立）
- [x] 修掉 Windows `_pid_alive` 缺陷（否则本地连启停都验不了），Linux 路径逐字节不变

## 8 同步与部署

- [ ] **未做**：本功能只在本地完成实现与验证，未同步到任何远端、未部署。
      远端部署事实（主机 / 服务方式 / 重启流程）需按 Mock 站点计划的同名字段另行确认后再执行，
      本计划不复制那些值，避免过期事实被当作现状。

## 9 实施中的判断变更

1. **`sso_image` 从"数据库列"改为"查询参数"**：最初按"配置项"考虑过给它加一列，
   但 `MockLdap` 的定位是**生成参数**——目标环境信息属于"这次要接到哪"，
   与 `env_id` 同类，落在表里只会积累过期值。改动因此少了一次迁移 + 4 个文件改动。
2. **Windows `_pid_alive` 由"绕开"改为"修掉"**：起初只想让本地验证能跑起来，
   实测确认它在 `mock_sites` 上同样可复现（既有缺陷，非本功能引入）后才决定修，
   并保持 Linux 路径不变 + 在既有 kind 上回归。
3. **`env_id` 空串 422 的修复放在前端**：后端签名 `int | None` 是正确契约，
   空串应视为"没传"的是调用方；因此修前端（null 时省掉整条参数），不放宽后端契约。
4. **同端口分派由 `MSG_PEEK` 改为「真读 + 退回」**：`MSG_PEEK` 在明文下工作得很好，
   但 `SSLSocket.recv` 不允许非零 flags，TLS 一开就**所有连接无应答**。
   这是冒烟的 TLS 分支第一次跑起来时当场抓到的（如果当时按"缺证书就静默跳过"处理，
   它会原封不动上线）。改法见设计文档 §2.1。
5. **`gen_mock_certs.sh` 一并修掉**：为了跑通 TLS 分支必须先生成证书，而该脚本在
   Git Bash 下因 MSYS 路径转换生不出 `cert.pem`。它属于既有缺陷（影响所有需要 TLS 的
   Mock），但正好卡在本次验证路径上，故一并修掉并加 `.gitignore` 防止私钥被提交。

---

## 10 验证记录（复现用）

```bash
# 服务端契约冒烟（83 项断言：明文 53 + TLS 30；TLS 分支需先有自签证书）
cd D:/project/AI_Builder_ENV && bash scripts/gen_mock_certs.sh && bash scripts/smoke_mock_ldap_server.sh

# 平台级 e2e（真 uvicorn + 真 HTTP + 真 JWT + 真 manager + 真协议）
cd D:/project/AI_Builder_ENV/backend && ./venv/Scripts/python.exe <e2e 脚本>   # 全部通过 / 退出码 0

# 前端类型检查与构建
cd D:/project/AI_Builder_ENV/frontend && npm run build
```

结果见变更记录 §5。唯一未覆盖的环节是「照清单做完之后 FastGPT 侧真的出现 N 个部门与成员」——
它由人工执行，属设计取舍（清单只出文本）。
