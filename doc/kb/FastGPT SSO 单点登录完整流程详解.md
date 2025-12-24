# FastGPT SSO 单点登录完整流程详解

## 一、架构概览

FastGPT 的 SSO 采用**三层架构**:



```
┌─────────────────┐      ┌──────────────────┐      ┌────────────────────┐
│  FastGPT 前端   │ ───> │ FastGPT 主服务   │ ───> │ FastGPT Pro 服务   │
│  (用户界面)     │      │  (API 代理)      │      │  (SSO 业务逻辑)    │
└─────────────────┘      └──────────────────┘      └────────────────────┘
                                                            │
                                                            ↓
                                                    ┌────────────────────┐
                                                    │  SSO 适配器服务    │
                                                    │ (外部身份提供商)   │
                                                    └────────────────────┘
```

## 二、详细流程步骤

### **第 1 步:用户点击 SSO 登录按钮**

**前端文件**: [projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx:123-150](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx#L123-L150)

**流程**:

1. 用户在登录页面看到 SSO 登录按钮(按钮文字和图标从 `feConfigs.sso` 配置中读取)

2. 点击按钮触发 `onClickOauth()` 函数

3. 生成随机 `state` 值(8位随机字符串,用于 CSRF 防护)

4. 将登录信息存储到本地状态:

   

   ```typescript
   setLoginStore({
     provider: 'sso',
     lastRoute: computedLastRoute,  // 登录成功后的跳转地址
     state: state.current           // CSRF 防护令牌
   })
   ```

**相关接口**: 无(纯前端状态管理)



------

### **第 2 步:请求 SSO 授权地址**

**前端文件**: [projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx:126-129](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx#L126-L129)

 

**API 调用**:

```typescript
POST /proApi/support/user/account/login/getAuthURL
```

**请求参数**:

```json
{
  "redirectUri": "https://your-domain.com/login/provider",
  "isWecomWorkTerminal": false  // 是否为企业微信终端
}
```

**API 代理文件**: [projects/app/src/pages/api/proApi/[...path\].ts](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/api/proApi/[...path].ts)

 

**转发逻辑**:



- 主服务将请求转发到 `FastGPT Pro` 服务 (`PRO_URL` 环境变量配置的地址)
- 实际请求地址: `{PRO_URL}/api/support/user/account/login/getAuthURL`

**响应数据**:

```json
{
  "authURL": "https://sso-service.com/login/oauth/getAuthURL?redirect_uri=xxx&state=xxx"
}
```

**后端处理**:



- FastGPT Pro 服务会调用 **SSO 适配器服务**
- SSO 适配器服务地址由环境变量配置:
  - `EXTERNAL_USER_SYSTEM_BASE_URL`: SSO 服务内网地址
  - `EXTERNAL_USER_SYSTEM_AUTH_TOKEN`: 鉴权 Token

**SSO 适配器接口**:

```bash
GET https://sso-service.com/login/oauth/getAuthURL?redirect_uri=xxx&state=xxx
Authorization: Bearer {EXTERNAL_USER_SYSTEM_AUTH_TOKEN}
```

**SSO 适配器响应**:

```json
{
  "success": true,
  "message": "",
  "authURL": "https://feishu.cn/oauth/authorize?client_id=xxx&redirect_uri=xxx&state=xxx"
}
```

------

### **第 3 步:跳转到外部身份提供商**

**前端文件**: [projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx:135](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pageComponents/login/LoginForm/FormLayout.tsx#L135)

 

**流程**:

```typescript
router.replace(redirectUrl, '_self')
```

**实际跳转地址示例**(飞书):

```
https://accounts.feishu.cn/open-apis/authen/v1/authorize?
  response_type=code
  &client_id=cli_xxxxx
  &redirect_uri=https://your-domain.com/login/provider
  &state=a1b2c3d4
```

**用户操作**:



- 用户在飞书/企业微信/钉钉等平台进行身份验证
- 验证成功后,身份提供商会跳转回 `redirect_uri`

------

### **第 4 步:OAuth 回调处理**

**前端文件**: [projects/app/src/pages/login/provider.tsx](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/login/provider.tsx)

 

**回调地址**:

```
https://your-domain.com/login/provider?code=xxx&state=a1b2c3d4
```

**流程**:



1. **验证 state 参数**(第 108-116 行):

   

   ```typescript
   if (state !== loginStore.state) {
     toast({ status: 'warning', title: 'security_failed' })
     return
   }
   ```

2. **清除旧 Token**(第 105 行):

   

   ```typescript
   await clearToken()
   ```

3. **提取回调参数**(第 30 行):

   

   ```typescript
   const { state, error, ...props } = router.query
   // props 包含: { code: 'xxx', state: 'xxx', ... }
   ```

------

### **第 5 步:调用 OAuth 登录接口**

**前端文件**: [projects/app/src/pages/login/provider.tsx:50-59](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/login/provider.tsx#L50-L59)

 

**API 调用**:



```typescript
POST /proApi/support/user/account/login/oauth
```

**请求参数**:

```json
{
  "type": "sso",
  "props": {
    "code": "授权码",
    "state": "状态参数"
  },
  "callbackUrl": "https://your-domain.com/login/provider",
  "inviterId": "邀请人ID(可选)",
  "bd_vid": "百度推广ID(可选)",
  "msclkid": "微软推广ID(可选)",
  "fastgpt_sem": "SEM参数(可选)",
  "sourceDomain": "来源域名(可选)"
}
```

**API 路径**:



- 前端 API 定义: [projects/app/src/web/support/user/api.ts:29-30](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L29-L30)
- API 代理: [projects/app/src/pages/api/proApi/[...path\].ts](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/api/proApi/[...path].ts)

**转发流程**:





```
前端 → /proApi/support/user/account/login/oauth 
     → {PRO_URL}/api/support/user/account/login/oauth
```

------

### **第 6 步:FastGPT Pro 处理 OAuth 登录**

**后端处理流程**(在 FastGPT Pro 服务中):



1. **调用 SSO 适配器获取用户信息**:

   

   ```bash
   GET https://sso-service.com/login/oauth/getUserInfo?code=xxx
   Authorization: Bearer {EXTERNAL_USER_SYSTEM_AUTH_TOKEN}
   ```

2. **SSO 适配器处理**:

   - 使用 `code` 换取 `access_token`
   - 使用 `access_token` 获取用户信息
   - 返回标准化的用户信息

3. **SSO 适配器响应**:

   

   ```json
   {
     "success": true,
     "message": "",
     "username": "sso-123456789",
     "avatar": "https://example.com/avatar.png",
     "contact": "+8613800138000",
     "memberName": "张三"
   }
   ```

4. **FastGPT Pro 业务处理**:

   - 根据 `username` 查找或创建用户
   - 如果用户不存在,创建新用户账号
   - 生成会话 Token (JWT)
   - 记录登录信息和营销参数

------

### **第 7 步:返回登录结果**

**API 响应**:





```typescript
// 类型定义: packages/global/support/api/userRes.d.ts
{
  "user": {
    "_id": "用户ID",
    "username": "sso-123456789",
    "avatar": "https://example.com/avatar.png",
    "timezone": "Asia/Shanghai",
    "openaiAccount": null,
    "team": {
      "teamId": "团队ID",
      "tmbId": "团队成员ID",
      "teamName": "团队名称",
      "avatar": "团队头像",
      "balance": 0,
      "tmbPermission": { ... },
      "tmbRole": "owner",
      "canWrite": true
    }
  },
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

------

### **第 8 步:前端保存用户信息并跳转**

**前端文件**: [projects/app/src/pages/login/provider.tsx:38-45](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/login/provider.tsx#L38-L45)

 

**流程**:



1. **保存用户信息到状态管理**:

   

   ```typescript
   setUserInfo(res.user)
   ```

   - 文件: [projects/app/src/web/support/user/useUserStore.ts](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/useUserStore.ts)
   - Token 会自动保存到 Cookie 中

2. **跳转到目标页面**:

   

   ```typescript
   router.replace(lastRoute)  // 默认: /dashboard/apps
   ```

3. **清除登录临时状态**:

   

   ```typescript
   setLoginStore(undefined)
   ```

------

## 三、完整接口列表

### 3.1 前端 API 接口

| 序号 | 接口路径                                        | 方法 | 说明              | 文件位置                                                     |
| ---- | ----------------------------------------------- | ---- | ----------------- | ------------------------------------------------------------ |
| 1    | `/proApi/support/user/account/login/getAuthURL` | POST | 获取 SSO 授权地址 | [api.ts:29](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L29) |
| 2    | `/proApi/support/user/account/login/oauth`      | POST | OAuth 登录        | [api.ts:29-30](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L29-L30) |
| 3    | `/proApi/support/user/account/sso`              | GET  | SSO 登录(备用)    | [api.ts:33](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L33) |
| 4    | `/support/user/account/tokenLogin`              | GET  | Token 自动登录    | [api.ts:27-28](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L27-L28) |
| 5    | `/support/user/account/loginout`                | GET  | 登出              | [api.ts:96](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/web/support/user/api.ts#L96) |

### 3.2 SSO 适配器标准接口

| 序号 | 接口路径                   | 方法 | 说明                   | 文档位置                                                     |
| ---- | -------------------------- | ---- | ---------------------- | ------------------------------------------------------------ |
| 1    | `/login/oauth/getAuthURL`  | GET  | 获取授权重定向地址     | [sso.mdx:420-462](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L420-L462) |
| 2    | `/login/oauth/getUserInfo` | GET  | 通过 code 获取用户信息 | [sso.mdx:465-506](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L465-L506) |
| 3    | `/org/list`                | GET  | 获取组织列表(成员同步) | [sso.mdx:508-557](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L508-L557) |
| 4    | `/user/list`               | GET  | 获取成员列表(成员同步) | [sso.mdx:560-618](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L560-L618) |

### 3.3 外部身份提供商接口(以飞书为例)

| 序号 | 接口地址                                                   | 说明              |
| ---- | ---------------------------------------------------------- | ----------------- |
| 1    | `https://accounts.feishu.cn/open-apis/authen/v1/authorize` | 飞书授权页面      |
| 2    | `https://open.feishu.cn/open-apis/authen/v2/oauth/token`   | 获取 access_token |
| 3    | `https://open.feishu.cn/open-apis/authen/v1/user_info`     | 获取用户信息      |

------

## 四、配置说明

### 4.1 环境变量配置

**FastGPT 主服务** (`projects/app`):





```bash
# Pro 服务地址
PRO_URL=http://fastgpt-pro:3000
```

**FastGPT Pro 服务**:





```bash
# SSO 适配器服务地址
EXTERNAL_USER_SYSTEM_BASE_URL=http://fastgpt-sso:3000
EXTERNAL_USER_SYSTEM_AUTH_TOKEN=your-secret-token

# 自动成员同步(可选)
SYNC_MEMBER_CRON=0 0 * * *  # 每天 0 点执行
```

**SSO 适配器服务** (`fastgpt-sso-service`):





```bash
# 飞书配置示例
SSO_PROVIDER=feishu
AUTH_TOKEN=your-secret-token
SSO_TARGET_URL=https://accounts.feishu.cn/open-apis/authen/v1/authorize
FEISHU_TOKEN_URL=https://open.feishu.cn/open-apis/authen/v2/oauth/token
FEISHU_GET_USER_INFO_URL=https://open.feishu.cn/open-apis/authen/v1/user_info
FEISHU_REDIRECT_URI=https://your-domain.com/login/provider
FEISHU_APP_ID=cli_xxxxx
FEISHU_APP_SECRET=xxxxx
```

### 4.2 前端配置(管理后台)

**位置**: 商业版后台 → 系统设置 → SSO 配置

 

**配置项**:



- 按钮文字: 例如 "飞书登录"
- 按钮图标: 图标 URL
- 自动登录: 是否开启自动 SSO 登录
- 成员同步: 是否开启外部成员同步

------

## 五、安全机制

### 5.1 CSRF 防护

**实现**: [provider.tsx:46,108-116](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/pages/login/provider.tsx#L46)





```typescript
const state = useRef(getNanoid(8))  // 生成随机 state

// 回调时验证
if (state !== loginStore.state) {
  toast({ status: 'warning', title: 'security_failed' })
}
```

### 5.2 Token 鉴权

**SSO 适配器调用**:





```bash
Authorization: Bearer {EXTERNAL_USER_SYSTEM_AUTH_TOKEN}
```

### 5.3 用户会话管理

- **Token 存储**: Cookie (HttpOnly, Secure)
- **Token 验证**: 每次 API 请求都会验证
- **认证中间件**: [auth.tsx:20-52](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/projects/app/src/components/Layout/auth.tsx#L20-L52)

------

## 六、支持的身份提供商

| 提供商    | SSO 支持 | 成员同步 | 配置文档                                                     |
| --------- | -------- | -------- | ------------------------------------------------------------ |
| 飞书      | ✅        | ✅        | [sso.mdx:136-191](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L136-L191) |
| 企业微信  | ✅        | ✅        | [sso.mdx:242-331](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L242-L331) |
| 钉钉      | ✅        | ❌        | [sso.mdx:193-240](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L193-L240) |
| SAML2.0   | ✅        | ❌        | -                                                            |
| OAuth2.0  | ✅        | ❌        | [sso.mdx:333-410](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L333-L410) |
| GitHub    | ✅        | ❌        | 内置支持                                                     |
| Google    | ✅        | ❌        | 内置支持                                                     |
| Microsoft | ✅        | ❌        | 内置支持                                                     |

------

## 七、常见问题

### Q1: 如何调试 SSO 登录?

**查看日志**:





```typescript
// provider.tsx:97
console.log('SSO', { initd, loginStore, props, state });
```

### Q2: 如何自定义 SSO 提供商?

**参考文档**: [sso.mdx:623-630](vscode-webview://0jgt6ke3qpkm3924kajoeaam7hr1pua7u721pf7tuk7g67ecevaq/document/content/docs/introduction/guide/admin/sso.mdx#L623-L630)



- 使用 [fastgpt-sso-template](https://github.com/labring/fastgpt-sso-template) 模板
- 实现 4 个标准接口
- 部署后配置 `EXTERNAL_USER_SYSTEM_BASE_URL`

### Q3: 成员同步如何工作?

**流程**:



1. FastGPT Pro 定期(Cron)调用 SSO 适配器的 `/org/list` 和 `/user/list`
2. 同步组织架构和成员信息
3. 更新团队成员关系

------

## 八、流程时序图



```
用户         前端          主服务        Pro服务       SSO适配器      身份提供商
 │            │             │             │              │              │
 │ 点击SSO     │             │             │              │              │
 │──────────>│             │             │              │              │
 │            │ POST        │             │              │              │
 │            │ getAuthURL  │             │              │              │
 │            │───────────>│             │              │              │
 │            │             │ 转发         │              │              │
 │            │             │───────────>│              │              │
 │            │             │             │ GET          │              │
 │            │             │             │ getAuthURL   │              │
 │            │             │             │────────────>│              │
 │            │             │             │              │ 返回授权URL    │
 │            │             │             │<────────────│              │
 │            │             │ 返回授权URL   │              │              │
 │            │<───────────│<───────────│              │              │
 │            │ 跳转到       │             │              │              │
 │            │ 身份提供商    │             │              │              │
 │            │─────────────────────────────────────────────────────>│
 │ 用户登录    │             │             │              │              │
 │──────────────────────────────────────────────────────────────────>│
 │            │             │             │              │  回调+code   │
 │<───────────│             │             │              │<─────────────│
 │            │ POST        │             │              │              │
 │            │ oauth       │             │              │              │
 │            │───────────>│             │              │              │
 │            │             │ 转发         │              │              │
 │            │             │───────────>│              │              │
 │            │             │             │ GET          │              │
 │            │             │             │ getUserInfo  │              │
 │            │             │             │────────────>│              │
 │            │             │             │              │ 换取token     │
 │            │             │             │              │────────────>│
 │            │             │             │              │ 返回token     │
 │            │             │             │              │<────────────│
 │            │             │             │              │ 获取用户信息   │
 │            │             │             │              │────────────>│
 │            │             │             │              │ 返回用户信息   │
 │            │             │             │              │<────────────│
 │            │             │             │ 返回用户信息   │              │
 │            │             │             │<────────────│              │
 │            │             │             │ 创建/查找用户  │              │
 │            │             │             │ 生成Token    │              │
 │            │             │ 返回用户+Token│              │              │
 │            │<───────────│<───────────│              │              │
 │            │ 保存用户信息  │             │              │              │
 │            │ 跳转首页     │             │              │              │
 │<───────────│             │             │              │              │
```

------

以上就是 FastGPT SSO 单点登录从前端到后端的完整流程说明,包含了每一步的接口调用、参数传递和文件位置。