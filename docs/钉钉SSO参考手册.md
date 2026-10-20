# 钉钉 SSO 参考手册

> **这份手册给谁看**：出问题时查资料、或者想搞清楚原理的人。
> **一线部署人员第一次操作不用看这份**——看同目录的《钉钉SSO操作手册》就行。
>
> **本文对应**：Sangfor Agent Builder 1.4.0 平台，2026-10-10 在 `59.37.133.113` 实测。
> 本文里凡是没有实测的，都会明确标注。

---

## 一、这套东西长什么样

### 1.1 三个部件在协作

```
        ┌──────────────┐
        │   钉钉云端    │   ← 只认凭证，不管你是谁部署的
        └──────┬───────┘
               │ ① 拉通讯录   ② 换登录 token
        ┌──────▼───────┐
        │ fastgpt-sso  │   ← 独立组件。专门负责「跟第三方身份系统打交道」
        │   (容器)      │      钉钉的全部细节都关在这一个组件里
        └──────┬───────┘
               │ ③ 对内 HTTP 接口（带 AUTH_TOKEN）
        ┌──────▼───────┐
        │ fastgpt-pro  │   ← FastGPT 主服务。负责「把同步下来的成员存进用户表」
        │   (容器)      │
        └──────┬───────┘
               │ ④ 用户在浏览器里访问
        ┌──────▼───────┐
        │ 浏览器 / 用户 │
        └──────────────┘
```

**为什么要拆成两个组件**：因为支持的第三方身份系统不止钉钉（还有飞书、LDAP、CAS 等）。
`fastgpt-pro` 只认一套内部的统一用户接口；「怎么跟钉钉说话」这件事整个封在 `fastgpt-sso` 里。
所以**换身份系统只动 sso，不动 pro**。

> 这个拆分决定了排查方向：**钉钉相关的报错，几乎全在 `fastgpt-sso` 的日志里**。
> pro 那边只会打一句「同步开始／完成」，它根本不知道钉钉发生了什么。

### 1.2 有**两条互不相干**的链路 —— 登录 和 同步

这是**最容易搞混、也最容易白忙一场**的地方。

| | **登录链路** | **同步链路** |
|---|---|---|
| 目的 | 用户点「钉钉登录」→ 进 FastGPT | 把钉钉的部门／成员**批量拉进** FastGPT |
| 触发方式 | 人点了才走 | 定时任务自己跑 |
| 打哪个域名 | `api.dingtalk.com` | `oapi.dingtalk.com` |
| 换哪种 token | **用户级** userAccessToken（OAuth 用户流） | **企业级** access_token（gettoken） |
| 凭证 | `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` | **同一对**（见下） |
| 关键变量 | `SSO_TARGET_URL`、`DINGTALK_OAUTH_TOKEN_URL`、`DINGTALK_GET_USER_INFO_URL` | `DINGTALK_APP_ACCESS_TOKEN_URL`、`DINGTALK_TOPAPI_BASE_URL` |

**⚠️ 最反直觉的一点**：这两条链打的是**两个完全不同的域名**，换的是**两种完全不同的 token**，
但用的是**同一对凭证**。代码里同步换 token 时写死了：

```js
axios.get(appAccessTokenUrl, { params: { appkey: clientId, appsecret: clientSecret } })
```

—— `appkey` 就是 `DINGTALK_CLIENT_ID`，`appsecret` 就是 `DINGTALK_CLIENT_SECRET`。
在钉钉控制台里，这就是同一个企业内部应用的 **Client ID / Client Secret**（老叫法 AppKey / AppSecret）。

> **所以：不需要配两套密钥。但「登录能跳转」完全不代表「同步能跑」。**
> 反过来也一样。**验证时必须分别验两条。**

### 1.3 同步是「拉」（pull），不是「推」（push）

- ❌ 不是「钉钉那边改了，主动通知 FastGPT」
- ✅ 是「FastGPT 每 N 分钟去钉钉问一次：现在有哪些部门、哪些人？」

这带来两个直接后果：

1. **钉钉改了，不会立刻生效**，要等下一个同步周期。
2. **周期不能设太短**。设成每分钟就是每分钟打一次钉钉 API —— 测试可以，生产不行（钉钉有调用频率限制）。

还有一层缓存：`DINGTALK_DIRECTORY_CACHE_SECONDS`（默认 **60 秒**）缓存目录结果。
所以**周期 1 分钟 + 缓存 60 秒 = 实际大约每 2 分钟才真打一次钉钉**，中间那次直接返回缓存。
排查时看到「这一分钟耗时 0ms」，不是没同步，是走了缓存。

### 1.4 登录链路的完整调用序列（源码级）

从 `FastGPT/pro/sso/src/provider/dingtalk.ts` 逐行确认，非猜测：

1. 浏览器 GET `{SSO_TARGET_URL}?client_id&redirect_uri&response_type=code&state&scope=openid&prompt=consent`
   （`dingtalk_redirectFn` 拼的，**只有这 6 个参数**）
2. 授权页 302 回 `{redirect_uri}?code=<code>&state=<state>`
   （`redirect_uri` 由**浏览器 origin** 决定 —— 这就是为什么钉钉后台填的重定向 URL 必须和用户实际访问地址逐字一致）
3. SSO 服务端 POST `{DINGTALK_OAUTH_TOKEN_URL}`，body `{clientId, clientSecret, code, grantType:"authorization_code"}`；
   **只校验响应里的 `accessToken` 非空** —— `corpId` 等字段代码根本不读
4. SSO 服务端 GET `{DINGTALK_GET_USER_INFO_URL}`，头 `x-acs-dingtalk-access-token`；
   **只校验 `unionId` 非空**，另读 `avatarUrl`（头像）/ `nick`（memberName）/ `mobile||email`（contact）
5. SSO 服务端 POST `{DINGTALK_TOPAPI_BASE_URL}/topapi/user/getbyunionid {unionid}` → 要 `result.userid` 非空
6. **最终身份 `username = "dingtalk-" + <第 5 步的 userid>`**；
   缺失一步就抛错（`Fail to get DingTalk OAuth access token` /
   `DingTalk OAuth user does not contain unionId` / `getbyunionid did not return userid`）

> **📌 上面这些不用反读镜像压缩包了**：源码就在仓库里 ——
> `FastGPT/pro/sso/src/provider/dingtalk.ts`，变量模板 `FastGPT/pro/sso/.env.dingtalk.template`，
> 官方文档 `FastGPT/document/content/guide/admin/sso.mdx`。
> 反读 `index.cjs` 只在拿不到源码时才做。

**⚠️ 第 5 步是登录与同步的接合点**：登录拿到的 `unionId` 要回 topapi 反解成 `userid`，
而 topapi base 和同步是同一个。所以**登录和通讯录同步必须指向同一个实例／同一套凭证** ——
只 mock／只改其中一个，另一个必挂（mock 的 unionId 在真企业查不到 → `40035`）。

---

## 二、变量总表

### 2.1 登录链路（3 个，都是 URL）

| 变量 | 默认值 | 作用 |
|---|---|---|
| `SSO_TARGET_URL` | `https://login.dingtalk.com/oauth2/auth` | 授权页地址。sso 会往上拼 `client_id` / `redirect_uri` / `response_type=code` / `state` / `scope=openid` / `prompt=consent` |
| `DINGTALK_OAUTH_TOKEN_URL`（旧名 `DINGTALK_TOKEN_URL` 仍兼容） | `https://api.dingtalk.com/v1.0/oauth2/userAccessToken` | 拿 `code` 换**用户级** token。**两个名字都设时，以 `DINGTALK_OAUTH_TOKEN_URL` 为准**（源码里 `process.env.DINGTALK_OAUTH_TOKEN_URL \|\| process.env.DINGTALK_TOKEN_URL`，后者只是向后兼容的兜底；官方 `.env.dingtalk.template` 原文即 "`DINGTALK_OAUTH_TOKEN_URL` is preferred; `DINGTALK_TOKEN_URL` remains compatible"） |
| `DINGTALK_GET_USER_INFO_URL` | `https://api.dingtalk.com/v1.0/contact/users/me` | 用用户 token 取用户信息（要 `unionId`） |

### 2.2 同步链路（2 个，都是 URL）

| 变量 | 默认值 | 作用 |
|---|---|---|
| `DINGTALK_APP_ACCESS_TOKEN_URL` | `https://oapi.dingtalk.com/gettoken` | 用 `appkey`/`appsecret` 换**企业级** token |
| `DINGTALK_TOPAPI_BASE_URL` | `https://oapi.dingtalk.com` | 通讯录接口的 base |

> 这两个在正常部署里**故意不写**，让它们用镜像默认值。
> 只有在要接 Mock 钉钉时才需要改。

### 2.3 凭证（两条链**共用**一对）

| 变量 | 说明 |
|---|---|
| `DINGTALK_CLIENT_ID` | = 钉钉的 AppKey / Client ID |
| `DINGTALK_CLIENT_SECRET` | = 钉钉的 AppSecret / Client Secret，**64 位**，可能以 `-` 开头，YAML 里必须加引号 |

### 2.4 同步行为调节（可选）

| 变量 | 默认 | 作用 |
|---|---|---|
| `DINGTALK_ROOT_DEPARTMENT_ID` | `1` | 从哪个部门开始往下拉 |
| `DINGTALK_USER_PAGE_SIZE` | `100` | 每页拉多少人（1–100） |
| `DINGTALK_DIRECTORY_CACHE_SECONDS` | `60` | 目录缓存秒数（0–3600）。**这是控制「多频繁真打钉钉」的更温和的旋钮** |
| `DINGTALK_REQUEST_TIMEOUT_MS` | `10000` | 单次请求超时 |
| `DINGTALK_REQUEST_MAX_RETRIES` | `3` | 临时性错误重试次数 |
| `DINGTALK_REQUEST_CONCURRENCY` | `3` | 并发请求数 |
| `DINGTALK_LANGUAGE` | `zh_CN` | 部门／成员名语言 |

### 2.5 内部变量（不是钉钉的）

| 变量 | 在哪 | 作用 |
|---|---|---|
| `AUTH_TOKEN` | sso 的 values | sso 校验调用方身份 |
| `externalUserSystemAuthToken` | pro 的 helm `--set` | 必须与上面**一致**，否则 `401` |
| `SYNC_MEMBER_CRON` | **硬编码在 chart 模板里** | 同步周期，UTC。**每次 helm upgrade 会被抹回 `0 0 * * *`** |

### 2.6 同步节奏：`SYNC_MEMBER_CRON` 为什么每次都要重设

`SYNC_MEMBER_CRON` 在 `fastgpt-chart/charts/fastgpt-pro/templates/deployment.yaml` 里是
**硬编码 `"0 0 * * *"`（UTC），不是 values 驱动**，所以**每次 `helm upgrade fastgpt-chart` 都会把它抹回去**。

改法：

```bash
kubectl set env deploy/fastgpt-pro -n default -c fastgptpro "SYNC_MEMBER_CRON=* * * * *"
```

**必须带 `-c fastgptpro`** —— 该 Pod 有**两个**容器：`fastgptpro` + `aipaas-sn`。

---

## 三、本环境的实际值（2026-10-10）

| 项 | 值 |
|---|---|
| 平台版本 | `Sangfor-Agent_Builder1.4.0_P-001` |
| 主机 / SSH | `59.37.133.113:10088`（root） |
| K8s | 单节点 `master-01`，openEuler 20.03，v1.30.4，containerd |
| 用户访问地址 | `https://59.37.133.113:10000`（NAT → 19443） |
| chart 原件 | `/boot/firmware/current/package/helms/*.tgz` |
| SSO release 名 | `fastgpt-sso-v4.11.1.tgz`（怪名字，见下） |
| SSO Deployment / 容器 | `fastgpt-sso` / `fastgpt-sso` |
| SSO Secret | `fastgpt-sso`（7 个 key，经 `envFrom` 注入） |
| SSO 镜像 | `fastgpt-sso-service:v1.0.0` |
| pro Deployment / 容器 | `fastgpt-pro` / `fastgptpro` + `aipaas-sn`（**两个**） |
| values 文件 | `/opt/fastgpt-sso-values.yaml` |
| 重放脚本 | `/opt/fastgpt-sso-dingtalk-replay.sh` |
| 钉钉重定向 URL | `https://59.37.133.113:10000/login/provider` |
| 钉钉出口 IP | `59.37.133.113` |
| 本手册写作时的同步周期 | `* * * * *`（**每分钟，测试节奏，生产应改回 `0 0 * * *`**） |

### 平台形态（决定了改动要往哪落）

设备是 `Sangfor-Agent_Builder1.4.0_P-001`。所有 chart 原件在 **`/boot/firmware/current/package/helms/*.tgz`**
（`current` 是指向 `Sangfor-Agent_Builder<ver>_P-<n>` 的软链）。
安装逻辑在 `/sf/deployment/include/chart.sh`：解包到 `helms/tmp/` → `helm install --timeout 15m <release> <tgz> <params>`，
`params` 来自 chart 内的 `generate_params.sh`（fastgpt 这几个 chart 都没有该文件，
所以**全部是按 chart 默认值装的**）。

- release 名有个 quirk：`chart_name=$(basename $tgz | sed 's/-[0-9][\.0-9]*\.tgz//')`，
  `fastgpt-sso-v4.11.1.tgz` 因为 `-v` 不是数字而没被削掉，
  release 名字 literally 是 **`fastgpt-sso-v4.11.1.tgz`**。
- 外网出口 IP = `59.37.133.113`；用户浏览 FastGPT 的地址是 **`https://59.37.133.113:10000`**
  （NAT 映射到 19443），443 是平台控制台。
- **fastgpt-sso chart 是「通用配置型」**：`provideConfig[provider]` 里写什么 key，
  就原样渲成同名 Secret 的 base64 data，Deployment 用 `envFrom` 注入；`isDeploy=true` 才建资源。
  所以**加 provider 不用改 chart，只给 values**。
  **默认 `isDeploy:false`，平台装完是一个 Pod 都没有的空 release**（`helm get manifest` 为空）
  —— 排查「SSO 没生效」先看这个。

---

## 四、钉钉接口的真实返回形状（写 mock / 排查时对照用）

2026-10-10 用真实企业应用逐个抓取。

| 接口 | 返回形状要点 |
|---|---|
| `POST /topapi/v2/department/listsub` | `result` 是**数组**，每项**只有 5 个字段**：`auto_add_user / create_dept_group / dept_id / name / parent_id` |
| `POST /topapi/v2/department/get` | `result` 是**对象**，19 个字段；`dept_permits` / `user_permits` 是**数组 `[]`**，不是字符串 |
| `POST /topapi/v2/user/list` | **`cursor` 必填**（不传 → `{"errcode":40,"errmsg":"Missing required arguments:cursor"}`）；每项 **13 个字段**，其中是**标量** `dept_order`（不是 `dept_order_list`）；**没有 `mobile`** |
| `POST /topapi/v2/user/get` | 与 `user/list` **形状不同**：多 `create_time`(ISO 字符串) / `dept_order_list[{dept_id,order}]`（这里才是数组）/ `leader_in_dept` / `real_authed` / `role_list` / `senior`；同样**没有 `mobile`** |
| `POST /topapi/user/getbyunionid` | `result` 是**扁平** `{contact_type, userid}`，**不是用户对象**；查不到 → `40035` |
| `POST /topapi/user/listid` | `{"result":{"userid_list":[...]}}` |
| `POST /topapi/v2/department/listsubid` | `{"result":{"dept_id_list":[...]}}`（**顺序与 listsub 不一致，别依赖序**） |

**通用规律**：

- **旧版**响应：HTTP **200** + `{errcode, errmsg, result, request_id}`，**靠 `errcode` 判断成败**
- **v1.0** 响应：HTTP **4xx** + `{code, message, requestid}`，响应头带 `x-acs-request-id`（**成功响应也带**）
- 成员**没有手机号是正常的** —— 字段权限未开通时钉钉**根本不下发该字段**，不是结构性缺失
- v1.0 侧只有 `/v1.0/oauth2/accessToken`、`GET /v1.0/contact/users/me`、
  `GET /v1.0/contact/users/{unionId}`（**收的是 unionId**）是真的；
  **`/v1.0/contact/departments*`、`/v1.0/contact/users`（列表）、`/v1.0/contact/users/count`、
  `/v1.0/contact/users/lists` 全部返回 `InvalidAction.NotFound`** —— 这些路径不存在

**SSO 实际只调 4 个接口**：`listsub` / `department/get` / `user/list` / `getbyunionid`。

---

## 五、官方参考文档的已知问题

官方文档是 `FastGPT/document/content/guide/admin/sso.mdx`
（对应 <https://doc.fastgpt.cn/zh-CN/guide/admin/sso>）。
2026-10-10 对照**源码 + 本环境实测**逐条核对后，发现下面几处会**直接把人带偏**：

| # | 文档怎么写的 | 实际情况 | 危害 |
|---|---|---|---|
| 1 | 能力表：钉钉「成员同步支持 = **否**」 | **支持**。`pro/sso/src/provider/dingtalk.ts` 里有完整实现（拉部门树 → 拉成员 → 合并多部门 → 缓存），本环境已实测每分钟同步成功 | **最误导的一条**：照文档读会以为钉钉不能做同步，直接放弃 |
| 2 | 钉钉章节只列了**登录**的 3 个权限 | 目录同步另需 **3 个 scope**（见操作手册步骤 2a），文档完全没提 | 只按文档开权限 → 同步必挂（`sub_code:60011`） |
| 3 | `DINGTALK_GET_USER_INFO_URL=https://oapi.dingtalk.com/v1.0/contact/users/me` | **代码默认值、chart 默认值、本环境实际生效值三者都是 `api.dingtalk.com`**，且登录实测可用 | 文档此处疑似笔误（v1.0 接口在 `api` 域；`oapi` 是旧版域） |
| 4 | 用 `DINGTALK_TOKEN_URL` | 可用，但**首选名是 `DINGTALK_OAUTH_TOKEN_URL`**；两者都设时以 OAUTH 为准 | 若同时设了两个且值不同，会以你以为没生效的那个为准 |

**可以直接参考的部分**：文档的「标准接口文档」章节（pro ↔ sso 之间的接口契约）与实测吻合
—— 本环境 SSO 日志里出现的 `GET /user/list` / `GET /org/list`，正是该章节描述的那两个接口。

---

## 六、完整故障排查

> **总原则**：**钉钉的错几乎全在 `fastgpt-sso` 日志里**。
> pro 只会说「开始了」和「完成了」，中间发生了什么它不知道。

| 症状 | 先看哪 | 最可能的原因 |
|---|---|---|
| 点登录跳钉钉正常，回来后登录失败 | sso 日志 | 重定向 URL 与浏览器地址不一致 |
| pro 只有 `started`、没有 `completed` | **sso 日志** | 见下面几行 |
| `40096 不合法的appKey或appSecret` | — | 凭证错。**先数字符串长度，必须是 64 位**；检查是否漏了开头的 `-` |
| `code:88 sub_code:60011 应用尚未开通所需权限` | — | 权限没开。**`88` 不是凭证问题**，看 `sub_code`；按操作手册步骤 2 开齐**两组**权限 |
| **同步正常，但登录失败** | sso 日志 | 多半是登录那 3 个权限没开（拿不到 `unionId`） |
| `40035` | — | unionid 在真企业通讯录里查不到（常见于混用了 mock） |
| 拉到的部门／人员数比钉钉后台少 | — | scope 只开了一部分；或该字段受字段权限限制（如手机号） |
| `SYNC_MEMBER_CRON` 改了但没生效 | — | 先确认带了 `-c fastgptpro`；再确认之后没跑过 `helm upgrade`（会抹回去） |
| `kubectl logs deploy/fastgpt-sso-v4.11.1.tgz` 报 NotFound | — | 用 release 名当 Deployment 名了。**Deployment 叫 `fastgpt-sso`** |
| `helm upgrade` 之后 mcp-server / plugin 地址被改 | — | `fastgpt.service` helper 的 lookup 副作用，显式钉住即可（见下） |

> **关于 `88` 的一个细节**：源码把 `{88, 40014, 42001}` 归为「token 失效」——
> 遇到时它会**丢弃缓存的 token、重新换一次、再重试该接口一次**，仍然失败才报错。
> 所以权限类报错（`88` + `sub_code:60011`）在日志里可能**伴随一次多余的 `gettoken` 调用**，
> 那是正常行为，不是反复重试的征兆。

### 6.1 排查用的通用命令

```bash
# 1) 同步有没有在跑（pro 侧）
kubectl logs deploy/fastgpt-pro -n default -c fastgptpro --since=30m | grep -i "sync member"

# 2) 真正的错误（sso 侧）—— 失败时主要看这里
kubectl logs deploy/fastgpt-sso -n default --since=30m

# 3) 确认注入到 SSO 的配置对不对（看看 key 在不在、值对不对）
kubectl get secret fastgpt-sso -n default -o jsonpath='{.data}' | python3 -m json.tool

# 4) 确认 pro 拿到的 sso 地址
kubectl get deploy fastgpt-pro -n default -o json | \
  python3 -c "import json,sys;[print(e['name'],'=',e.get('value')) for c in json.load(sys.stdin)['spec']['template']['spec']['containers'] for e in c.get('env',[]) if 'EXTERNAL' in e['name']]"
```

> **Windows 控制台看日志会乱码**（GBK）。加一层过滤：
> `... | LC_ALL=C tr -cd '\11\12\15\40-\176'`

### 6.2 已解决过的两个真实故障（案例）

**案例 1：secret 复制漏了首字符 `-`**

最初报 `handleGetUserList error: DingTalk gettoken failed: 不合法的appKey或appSecret (code: 40096)`。
诊断链路：

1. `sha256sum` 逐字节比对 K8s Secret 里的值与用户给的串**完全一致** → 排除 YAML／传输截断，锁定是凭证值本身错
2. 直连两个接口复核：`oapi.dingtalk.com/gettoken` 返回 `40096`、`api.dingtalk.com/v1.0/oauth2/accessToken` 返回 `invalidClientIdOrSecret`
   → **两个都拒，就不是权限／端点问题**
3. 关键线索是**长度 63 位**（钉钉 secret 标准 **64 位**），怀疑复制掉字符 —— 用户重发后果然是**开头少了一个 `-`**（`-av6FL...`），补上后两个接口立刻 `errcode:0`

> **经验**：钉钉 secret 可以 `-` 开头，**长度对不上（≠64）优先怀疑复制丢字符**；
> YAML 里务必加引号写 `DINGTALK_CLIENT_SECRET: "-av6..."`。

**案例 2：目录同步需要 3 个权限点，默认全没开**

凭证修好后暴露，报 `code:88 / sub_code:60011 应用尚未开通所需权限`。
**可以拿可用 token 直接打这些接口、让钉钉在报错里把 scope 名吐出来**（比翻文档快）：

```bash
TOK=$(curl -s "https://oapi.dingtalk.com/gettoken?appkey=<appKey>&appsecret=<appSecret>" \
      | python3 -c "import json,sys;print(json.load(sys.stdin)['access_token'])")
for ep in topapi/v2/department/listsub topapi/v2/department/get topapi/v2/user/list topapi/user/getbyunionid; do
  echo "--- $ep"
  curl -s -X POST "https://oapi.dingtalk.com/$ep?access_token=$TOK" \
       -H 'Content-Type: application/json' -d '{"dept_id":1}' | grep -o 'requiredScopes=\[[^]]*\]'
done
```

| SSO 调用的接口 | 需要的 scope |
|---|---|
| `topapi/v2/department/listsub`、`topapi/v2/department/get` | `qyapi_get_department_list`（通讯录部门信息读权限） |
| `topapi/v2/user/list` | `qyapi_get_department_member`（通讯录部门成员读权限） |
| `topapi/user/getbyunionid` | `qyapi_get_member`（通讯录成员信息读权限） |

申请入口：`https://open-dev.dingtalk.com/appscope/apply?content=<appKey>%23<scope>`

---

## 七、平台侧改动的两个已知坑

### 7.1 `helm upgrade fastgpt-chart` **绝不能加 `--wait`**

`fastgpt-agent-sandbox-proxy` 长期 `ImagePullBackOff`
（chart 默认镜像指 `mirrors.sangfor.com/labring/fastgpt-agent-sandbox-proxy:v0.3.0`，
本机缓存的是另一个名字 `.../fastgpt-agent-sandbox:v0.3.1`），
`--wait` 必然等到超时并把 release 打成 `failed`。

而且**如果在 SSH 通道里干等，通道超时会打断 helm，release 会卡在 `pending-upgrade`**
—— 所以长 helm 命令要 `nohup ... &` 落日志再轮询。
清干净的姿势：等它自己超时变 `failed`，再不带 `--wait` 重跑一次即得 `deployed`。

### 7.2 `fastgpt.service` helper 的 lookup 会顺手改掉 mcp-server / plugin 的地址

helper 定义在 `fastgpt-mcp-server/templates/_helpers.tpl`，优先级是
**「显式 `connection.fastgptEndpoint` 覆盖 > `agent-builder-backend` Service 存在 > `fastgpt`」**。

**`helm install` 那一刻 Service 还不存在**，所以首次渲染成 `http://fastgpt.default:3000`；
之后任何 `helm upgrade` 都能查到该 Service，会静默把 `FASTGPT_ENDPOINT` / `FASTGPT_BASE_URL`
改指 `agent-builder-backend`。不想被牵连就显式钉住：

```bash
--set fastgpt-mcp-server.connection.fastgptEndpoint=http://fastgpt.default:3000 \
--set fastgpt-plugin.connection.fastgptEndpoint=http://fastgpt.default:3000
```

（plugin 的 values 里没有这个 key，`--set` 能新建。）

**改之前务必 `helm upgrade --dry-run=server` 出全量 manifest 再 diff。**
`helm template` 会因缺 cluster 权限产生**假 diff**：
`.Capabilities.APIVersions.Has "cilium.io/v2"` 判 false 导致 CiliumNetworkPolicy 整个消失；
`randAlphaNum` 类的 `ROOT_KEY` / `AIPAAS_SN_*_GWID` 因为有 `lookup $existingSecret` 兜底也是假的。

> **另外**：CRD 是 `{{ if and .Values.crds.install (not $existing) }}` + `helm.sh/resource-policy: keep`，
> 所以 upgrade 后 manifest 里没有它、但也不会被删。看到 dry-run 里 CRD 消失别慌。

---

## 八、日常运维

### 改同步周期

```bash
kubectl set env deploy/fastgpt-pro -n default -c fastgptpro "SYNC_MEMBER_CRON=<新值>"
```

改完自动重启，下一个整点／整分生效。

> ⚠️ **测试完记得改回 `0 0 * * *`**，否则会一直高频打钉钉 API。

### 判断同步是不是「卡住」了

**唯一可靠的办法是看 `completed` 有没有周期性出现**：

```bash
kubectl logs deploy/fastgpt-pro -n default -c fastgptpro --since=1h | grep -c "Sync members and organizations completed"
```

周期是每分钟的话，1 小时应该接近 60 次。明显偏少 = 有问题 → **去查 sso 日志**。

### 平台重装之后：一键恢复

平台重装／重新部署会把 chart 恢复成默认值，所有改动都会丢。用重放脚本恢复：

```bash
bash /opt/fastgpt-sso-dingtalk-replay.sh
```

**这个脚本做三件事**（顺序不能换）：

1. `helm upgrade` 装 sso（带 `-f /opt/fastgpt-sso-values.yaml`）
2. `helm upgrade` 装 pro（打开 SSO + 钉住 mcp/plugin 地址）
3. `kubectl set env` 补 `SYNC_MEMBER_CRON`
   —— **必须放最后**，因为第 2 步会把它抹回 `0 0 * * *`

**脚本里的 `AUTH_TOKEN` 是明文写死的** —— 它就是 `values.yaml` 里的那个值，两处必须一致。
（本文不抄录该值，需要时看 `/opt/fastgpt-sso-dingtalk-replay.sh`。）

---

*本手册基于 2026-10-10 在 `59.37.133.113` 上的实测。改动前请先确认当前环境是否仍是同一版本。*
