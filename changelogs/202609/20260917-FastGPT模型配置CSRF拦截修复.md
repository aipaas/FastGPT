# FastGPT 模型配置失效（CSRF 拦截 + update schema 收紧 + p2t 端口迁移）— 2026-09-17

> 现象：模型配置三种类型全部失败，报「获取模型列表失败: 无系统管理员权限,新版模型管理要求
> 以 root 账号登录(Missing fastgpt-web-request header)」。
> 排查发现是**三个独立缺陷**，都由目标环境这一次升级引入（与 9-11 那版的版本漂移同源）：
> 1. 新版 CSRF 中间件拦截「带 `fastgpt_token` Cookie 的 GET」，模型配置**在第一步就挂**；
> 2. update 接口 schema 收紧为 `.strict()` 且 omit 掉 `model`，**重配已有模型必失败**；
> 3. p2t 的 `updateConfig` 从独立 Admin 服务的 `:29443` 迁到主端口 `:19443`，且是**整文档覆盖**语义。
> 改动：`backend/app/routers/model_config.py` 三处。已在 `10.109.96.138` 端到端验证并部署。

---

## 0 先回答：跟 root 登录有没有关系

**没有。** 文案里的「无系统管理员权限,新版模型管理要求以 root 账号登录」是**我们自己代码写的
提示**（`_ADMIN_HTTP_HINT[403]`），不是 FastGPT 的判定。服务端真实返回在括号里：

```
{"code":403,"statusText":"csrf_invalid","message":"Missing fastgpt-web-request header","data":null}
```

即 `_ADMIN_HTTP_HINT` 把「HTTP 403」一律归因成「非 root」，把排查方向带偏了。登录链路本身
一直是成功的（登录失败会在更早的 `获取FastGPT Token失败` 处中断）。

## 1 缺陷一：新版 CSRF 中间件拦截

### 根因（源码 + 实测双向确认）

FastGPT main 新增 CSRF 防护（commit `e0b86964a` `feat: CSRF Prevention (#7687)`，2026-09-10），
在**所有 `NextAPI` 路由**上生效，且 `CSRF_ENABLED` 默认 `true`：

```ts
// packages/service/env.ts
CSRF_ENABLED: BoolSchema.default(true)

// projects/app/src/service/middleware/entry.ts
if (options.csrf !== false && serviceEnv.CSRF_ENABLED) {
  await checkCsrf({ req, res });
}
```

```ts
// packages/next/middle/csrf.ts
export async function checkCsrf({ req, res }) {
  // 只拦 GET；带 rootkey / Authorization 的请求放行
  if (req.method !== 'GET' || req.headers.rootkey || req.headers.authorization
      || !shouldValidateWebRequest({ headers: req.headers })) return;
  if (isValidWebRequest({ headers: req.headers })) return;
  res.status(403).json({ code: 403, statusText: 'csrf_invalid',
    message: 'Missing fastgpt-web-request header', data: null });
}
```

判定条件恰好命中我们：`_admin_request` 发的正是 **GET + `Cookie: fastgpt_token=...`，
且不带 rootkey / Authorization**。`isValidWebRequest` 只要求 `fastgpt-web-request`
是**非空字符串**（前端常量 `FASTGPT_WEB_REQUEST_VALUE = '1'`）。

### 实测证据

哑 token（不含真实密码）即可隔离出 CSRF 层，证明它先于鉴权生效：

```
Cookie only                     -> HTTP 403 {"code":403,"statusText":"csrf_invalid",
                                            "message":"Missing fastgpt-web-request header"}
Cookie + fastgpt-web-request: 1 -> HTTP 401 unAuthorization   ← CSRF 已过，落到鉴权
无 Cookie                       -> HTTP 401 unAuthorization   ← 无 Cookie 根本不校验 CSRF
```

真实 root 登录态下，同一接口只切换该头：

```
[BEFORE fix (no header)] GET /api/admin/settings/model/list
    code=403  statusText='csrf_invalid'  message='Missing fastgpt-web-request header'
[AFTER  fix (with header)] GET /api/admin/settings/model/list
    code=200  statusText=''  models=0
```

### 影响面

`fastgpt_token` Cookie 在本仓库只出现于 `model_config.py`，故影响面就是模型配置：

| 调用 | 方法 | 是否被拦 | 说明 |
|---|---|---|---|
| `_admin_request` → `/api/admin/settings/model/list` | GET | **是** | 第一步就失败，三种类型同报「获取模型列表失败」 |
| `_admin_request` → `/api/admin/settings/model/detail` | GET | **是** | 同函数 |
| `_admin_request` → `create` / `update` | POST/PUT | 否 | `checkCsrf` 只拦 GET |
| `_get_fastgpt_token` → `preLogin` / `loginByPassword` | GET/POST | 否 | `preLogin` 虽是 GET，但**不带 Cookie**，不触发校验 |
| `_config_p2t` → `/api/admin/routes/settings/*` | GET/POST | GET 会 | 已迁到主端口 `:19443`，见 §7 |

—— 这解释了「登录成功、但三个类型都在查列表处同一步失败」。

### 改动

`_admin_request` 的 curl 参数补一个头（值取前端同名常量，服务端只校验非空）：

```python
'-H', 'fastgpt-web-request: 1',
```

GET/POST/PUT 统一带上，对非 GET 无副作用。

## 2 缺陷二：update 的 strict schema 拒绝 `model` 字段

修完缺陷一，端到端复测立刻暴露第二个缺陷：**首次创建成功，但重配（update 分支）必失败**。

### 根因（实测 zodError + 源码确认）

```
PUT /api/admin/settings/model/update
{"code":400,"statusText":"error","message":"Data validation error","data":null,
 "zodError":[{"code":"unrecognized_keys","keys":["model"],"path":["modelData"],
              "message":"Unrecognized key: \"model\""}]}
```

`detail` 返回的模型对象里有个字符串字段就叫 `model`（模型名）；`_config_model` 的合并
策略是「从 detail 读到什么就回传什么」，于是把 `model` 一起写回了 update。
而新版 update schema 是**各类型文档 omit 掉 `model` 后再 `.strict()`**：

```ts
// packages/global/openapi/admin/core/ai/model/api.ts
export const UpdateSystemModelDataSchema = z
  .discriminatedUnion('type', [
    LLMSystemModelDocumentSchema.omit({ model: true }).strict(),
    EmbeddingSystemModelDocumentSchema.omit({ model: true }).strict(),
    // ...
  ])
```

模型名由 `modelId` 标识，`model` 不再参与更新；`.strict()` 让多传的键直接报错。

> 讽刺的是，原实现对 `model` 这个同名陷阱是**有意识**的——见 `_config_model` 里
> 「模型对象自身也有个叫 model 的字符串字段(模型名)」那段注释，但当时只用它做了
> `detail` 形状判别，没把它一起从回写负载里剔掉。9-11 那版 update schema 不 strict，
> 所以没暴露。

### 改动

`_config_model` 的剔除名单加上 `model`：

```python
merged = {k: v for k, v in current.items() if k not in ('modelId', 'avatar', 'model')}
```

zodError 只报了 `model` 一个键，说明其余字段（`scope`/`priceTiers`/`provider`/`isActive`/
`requestUrl`/`requestAuth`/`type`/`config`/`name`）均被接受，无需再动。

## 3 共同背景：环境版本再次前进

`changelogs/202609/20260911-FastGPT模型配置适配main-V4.17.md` §5 记录的实测通过，用的是
当时那份更早的内网构建（该文档 §3.2 已记过版本漂移）。CSRF 提交时间为 09-10 18:25，
环境随后再次升级，于是同一份代码由通变不通。

旁证：该文档 §3.2 表格记录「线上 detail 的 data 直接就是模型对象，本地 main HEAD 是
`{model, channels}`」；**本次实测线上已返回 `{model, channels}`**——即线上已经追上/超过了
当时对照的本地 main HEAD，两个缺陷都由这次前进带来。

**这不是回归，是环境版本前进导致的前置条件变化。**

## 4 端到端验证（`10.109.96.138`，用部署后的生产代码）

用 venv 直接 import 部署目录下的 `backend.app.routers.model_config`，探针模型用后即删：

```
login as root: OK

[embedding] create=OK  reconf1=OK  reconf2=OK
            isActive=True url=https://10.109.96.128:8099/v1/embeddings authOk=True
            cfg=['batchSize','defaultToken','maxToken','normalization','weight']
[rerank   ] create=OK  reconf1=OK  reconf2=OK
            isActive=True url=https://10.109.96.128:8099/v1/rerank authOk=True cfg=['maxToken']
[LLM      ] create=OK  reconf1=OK  reconf2=OK
            isActive=True url=https://10.109.96.128:8099/v1/chat/completions authOk=True
            cfg=['maxContext','maxResponse','quoteMaxToken']

     purge probe-csrf-fix-llm -> OK
     purge probe-csrf-fix-rerank -> OK
     purge probe-csrf-fix-embedding -> OK
leftover probes: 0
```

- **走 create 分支**：首次配置成功。
- **走 update 分支且幂等**：连配两次（reconf1/reconf2）均成功，未报 `alreadyExists`、
  未产生重复模型——这正是缺陷二的失败路径，现已被覆盖。
- **合并不丢字段**：`config` 键集与 `_build_model_data` 预期一致，未砍掉内置能力开关。
- **落库真实性**：`isActive`/`requestUrl`/`requestAuth`/`config` 均经 `detail` 回读确认，
  不是只看接口返回码。
- **清理**：三个探针模型已删除，环境残留 0。

## 5 部署

- 已 `sync_to_remote` 推送到 `10.109.96.128`，md5 一致性核对通过（三处改动后的最终态）：
  `40f727c395b97678dfe69bf41b6be17d`。
- 已 `systemctl --user restart ai-builder-env.service`，服务 active/running、`/docs` 200、
  `NRestarts=0`；启动日志 `[mock] reconcile 完成: {total: 6, running: 3, adopted: 0, started: 0}`。
- **重启前确认过** `KillMode=process`（drop-in 已配），重启后三个 Mock 实例
  （`mock_llm_server:8080`、`mock_tool_server:19005`、`mock_file_server:19006`）**PID 未变**，
  `10.109.96.128:8080/v1/models` 探测 200，未被连带杀掉。

## 6 未验证 / 已知限制

- **提示文案归因仍不准**：HTTP 403 一律提示「无系统管理员权限」，而新版 403 还可能是 CSRF。
  本次已让 CSRF 不再触发，但只要 FastGPT 再引入别的 403 语义，仍会被误归因。建议后续把
  服务端 `statusText`/`message` 透传进提示（本次未做，避免超出根因范围）。
- **真实 p2t 解析未验证**：本次只证明了配置正确落库且不丢其余字段，没有真的拿一份 PDF
  走一遍自定义解析（探针 url 不可路由）。
- 未在 FastGPT 后台「模型管理」页面做人工目视确认（等价证据已由 `detail` 回读提供）。
- 未验证真实推理调用：探针 `requestUrl` 指向不可路由地址，只能证配置落库正确。
- 目标环境 `models` 列表当前为空，真实业务模型尚未配置，首次实际配置建议留意返回。

## 7 缺陷三：p2t 的 updateConfig 迁移端口且为整文档覆盖

### 根因

p2t 写的是系统配置里的 `systemEnv.customPdfParse`。原实现打的是
`https://{ip}:29443/api/admin/routes/settings/updateConfig`——`:29443` 是部署环境的
独立 Admin 服务。本次升级后该路由迁到 **FastGPT 主端口 `:19443`**（路径不变）：

```
POST https://10.109.96.138:29443/api/admin/routes/settings/updateConfig
  -> {"error_msg":"404 Route Not Found"}
POST https://10.109.96.138:19443/api/admin/routes/settings/updateConfig
  -> 进入 schema 校验（空 body 回 "fastgpt and fastgptPro cannot both be empty"）→ 路由存在
```

配套的读接口同时出现：`GET /api/admin/routes/settings/getConfig` → `{fastgpt, fastgptPro}`。

**只换端口是不够的**，因为 `updateConfig` 是**整文档覆盖（版本化插入）**——写什么就存什么。
原实现用本地硬编码的 `_build_p2t_config(api, key)` 模板（约 3.4KB，`feConfigs`/`subPlans`/
`fastgptPro` 大量字段是拍脑袋的默认值）整体 POST，等于**用模板冲掉该环境已存的系统配置**。
实测对比当前环境真实存储，模板与它差异巨大：

| | 环境实际存储 | 旧模板 |
|---|---|---|
| `fastgpt` 顶层键 | `feConfigs`(53 键) / `subPlans` / `systemEnv`(16 键) | 同三层但内容自造 |
| `fastgptPro` 顶层键 | **`auth` / `censor` / `teamMode`** | `auth` / `censor` / **`fastLogin` / `pay`** |
| `customPdfParse.timeout` | `10` | `"720"`（字符串） |

（这一点是被实测打脸后确认的：排查中我用旧模板对新接口发了一次探针，返回 200 且**真的把
环境存储的系统配置覆盖了**——`systemEnv` 由 16 键变 15 键、`timeout` 由 `10` 变 `"720"`、
`price` 由 `null` 变 `"0"`。已从 Mongo 的上一个版本文档逐字段还原并核对通过。）

### 改动

`_config_p2t` 改为**先读全量再合并**（与 `_config_model` 的 detail→合并→update 同理），
合并逻辑抽成可独立验证的纯函数 `_merge_p2t_config`：

1. `GET getConfig` 取当前整份系统配置（走 `_admin_request`，自动带上 §1 的 CSRF 头）；
2. 只覆盖 `fastgpt.systemEnv.customPdfParse` 的 `url`/`key` 两个叶子，其余字段**原样回传**；
3. `POST updateConfig` 写回。

护栏：读到的配置里 `fastgpt`/`fastgptPro` **两个顶层键都不在**时返回失败而**不写**，
避免契约变更时拿空对象把整个环境的系统配置冲成空。旧的 `_build_p2t_config` 模板
已成死代码，整体删除（80 余行）。

### 实测验证（`10.109.96.138`，用部署目录里的生产代码）

在 `10.109.96.128` 上 import 部署后的 `model_config`，直连 `:19443` 跑六步：

```
[STEP1] getConfig: OK   top-level=['fastgpt','fastgptPro']  feConfigs=53  systemEnv=16
        customPdfParse = {"url":"","key":"","timeout":10,"textinAppId":"","textinSecretCode":"","doc2xKey":"","price":null}
[STEP2] merge diff vs snapshot: 2 leaf change(s)   ONLY url/key changed: True
        timeout/sibling keys preserved: True
        guard(no fastgpt/fastgptPro) -> None
[STEP3] no-op write (url='', key=''): OK
[STEP4] re-read: OK   round-trip diff: 0 change(s)   RESULT: LOSSLESS
[STEP5] real-value write: OK   diff vs snapshot A: 2 leaf change(s)（恰好 2）
        WROTE CORRECTLY: True
[STEP6] restore: OK   final diff vs snapshot A: 0 change(s)   ENV RESTORED: YES
```

- **合并不丢字段**：53 个 `feConfigs` 键、16 个 `systemEnv` 键、`customPdfParse` 的兄弟键
  （`timeout`/`textinAppId`/`doc2xKey`/`price`）全部逐字段比对无变化，全量 diff 只有 2 个叶子。
- **整文档往返无损**：把当前值原样回写，重新读回与快照**零差异**——证明经 `updateConfig`
  的整文档往返不引入丢失（这正是旧模板踩的坑）。
- **真实值可写入**：换成探针 url/key 后恰好只有那 2 个叶子变，值正确落库。
- **环境已还原**：最后写回原值，与快照 A 零差异。

### 一个副产品：p2t 的真实值不在这一层

`getConfig` 读到的存储里 `customPdfParse.url`/`key` 都是**空字符串**，而部署的 ConfigMap
`fastgpt-config` 里是真值（`http://pdf2text.default:8088/v1/pdfparse`）。即 Mongo
`systemconfigs` 是**管理端覆盖层**，这一层原本没设 p2t，真值由 ConfigMap 提供。
平台「p2t 配置」的语义就是往这一层写覆盖值，本次改动未改变该语义，只是不再连带冲掉别的键。
