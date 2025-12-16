# API 索引

## 概览

- **接口总数**：263+ HTTP API 接口 + 多个公共库导出项
- **认证方式**：JWT Token、API Key、团队 Token、分享链接
- **API 版本**：v1、v2（主要聊天接口）、v3（内部接口）
- **项目类型**：混合型（提供 HTTP API 服务 + 公共库导出）

## HTTP API 接口列表

### 核心 AI 服务 (core/ai)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/ai/model/list | 获取 AI 模型列表 | 是 | `core/ai/model/list.ts:handler` | - |
| POST | /api/core/ai/model/detail | 获取 AI 模型详情 | 是 | `core/ai/model/detail.ts:handler` | modelId |
| POST | /api/core/ai/model/create | 创建 AI 模型 | 是 | `core/ai/model/create.ts:handler` | name, model |
| POST | /api/core/ai/model/update | 更新 AI 模型 | 是 | `core/ai/model/update.ts:handler` | modelId, config |
| POST | /api/core/ai/model/delete | 删除 AI 模型 | 是 | `core/ai/model/delete.ts:handler` | modelId |
| POST | /api/core/ai/model/test | 测试 AI 模型 | 是 | `core/ai/model/test.ts:handler` | model, messages |
| POST | /api/core/ai/token | 获取 Token 使用量 | 是 | `core/ai/token.ts:handler` | - |
| POST | /api/core/ai/optimizePrompt | 优化提示词 | 是 | `core/ai/optimizePrompt.ts:handler` | prompt |
| POST | /api/core/ai/agent/createQuestionGuide | 创建问题引导 | 是 | `core/ai/agent/createQuestionGuide.ts:handler` | appId, chatId |
| POST | /api/core/ai/agent/v2/createQuestionGuide | V2 问题引导 | 是 | `core/ai/agent/v2/createQuestionGuide.ts:handler` | appId, chatId |

### 应用管理 (core/app)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/list | 获取应用列表 | 是 | `core/app/list.ts:handler` | parentId, type |
| POST | /api/core/app/create | 创建应用 | 是 | `core/app/create.ts:handler` | name, type, modules |
| POST | /api/core/app/detail | 获取应用详情 | 是 | `core/app/detail.ts:handler` | appId |
| POST | /api/core/app/update | 更新应用 | 是 | `core/app/update.ts:handler` | appId, config |
| POST | /api/core/app/delete | 删除应用 | 是 | `core/app/del.ts:handler` | appId |
| POST | /api/core/app/copy | 复制应用 | 是 | `core/app/copy.ts:handler` | appId, name |
| POST | /api/core/app/getBasicInfo | 获取应用基本信息 | 是 | `core/app/getBasicInfo.ts:handler` | appId |
| POST | /api/core/app/exportChatLogs | 导���聊天记录 | 是 | `core/app/exportChatLogs.ts:handler` | appId |
| POST | /api/core/app/transitionWorkflow | 迁移工作流 | 是 | `core/app/transitionWorkflow.ts:handler` | appId |

#### 应用版本管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/version/list | 获取版本列表 | 是 | `core/app/version/list.ts:handler` | appId |
| POST | /api/core/app/version/detail | 获取版本详情 | 是 | `core/app/version/detail.ts:handler` | versionId |
| POST | /api/core/app/version/latest | 获取最新版本 | 是 | `core/app/version/latest.ts:handler` | appId |
| POST | /api/core/app/version/publish | 发布版本 | 是 | `core/app/version/publish.ts:handler` | appId, nodes |
| POST | /api/core/app/version/update | 更新版本 | 是 | `core/app/version/update.ts:handler` | versionId |

#### 应用插件管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/httpPlugin/create | 创建 HTTP 插件 | 是 | `core/app/httpPlugin/create.ts:handler` | name, url |
| POST | /api/core/app/httpPlugin/update | 更新 HTTP 插件 | 是 | `core/app/httpPlugin/update.ts:handler` | pluginId |
| POST | /api/core/app/httpPlugin/getApiSchemaByUrl | 获取 API Schema | 是 | `core/app/httpPlugin/getApiSchemaByUrl.ts:handler` | url |
| POST | /api/core/app/mcpTools/create | 创建 MCP 工具 | 是 | `core/app/mcpTools/create.ts:handler` | config |
| POST | /api/core/app/mcpTools/update | 更新 MCP 工具 | 是 | `core/app/mcpTools/update.ts:handler` | toolId |

#### 应用文件夹管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/folder/create | 创建文件夹 | 是 | `core/app/folder/create.ts:handler` | parentId, name |
| POST | /api/core/app/folder/path | 获取文件夹路径 | 是 | `core/app/folder/path.ts:handler` | folderId |

### 聊天服务 (core/chat)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/init | 初始化聊天 | 是 | `core/chat/init.ts:handler` | appId |
| POST | /api/core/chat/chatTest | 聊天测试 | 是 | `core/chat/chatTest.ts:handler` | messages |
| POST | /api/core/chat/getHistories | 获取聊天历史 | 是 | `core/chat/getHistories.ts:handler` | appId, chatId |
| POST | /api/core/chat/updateHistory | 更新聊天历史 | 是 | `core/chat/updateHistory.ts:handler` | chatId, content |
| POST | /api/core/chat/delHistory | 删除聊天历史 | 是 | `core/chat/delHistory.ts:handler` | chatId |
| POST | /api/core/chat/clearHistories | 清空聊天历史 | 是 | `core/chat/clearHistories.ts:handler` | appId |
| POST | /api/core/chat/getPaginationRecords | 获取分页记录 | 是 | `core/chat/getPaginationRecords.ts:handler` | appId |
| POST | /api/core/chat/getResData | 获取响应数据 | 是 | `core/chat/getResData.ts:handler` | chatId |

#### 输入引导

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/inputGuide/list | 获取输入引导列表 | 是 | `core/chat/inputGuide/list.ts:handler` | appId |
| POST | /api/core/chat/inputGuide/create | 创建输入引导 | 是 | `core/chat/inputGuide/create.ts:handler` | text |
| POST | /api/core/chat/inputGuide/update | 更新输入引导 | 是 | `core/chat/inputGuide/update.ts:handler` | guideId |
| POST | /api/core/chat/inputGuide/delete | 删除输入引导 | 是 | `core/chat/inputGuide/delete.ts:handler` | guideId |
| POST | /api/core/chat/inputGuide/deleteAll | 删除所有引导 | 是 | `core/chat/inputGuide/deleteAll.ts:handler` | appId |

#### 聊天反馈

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/feedback/updateUserFeedback | 更新用户反馈 | 是 | `core/chat/feedback/updateUserFeedback.ts:handler` | chatId, feedback |
| POST | /api/core/chat/feedback/adminUpdate | 管理员更新反馈 | 是 | `core/chat/feedback/adminUpdate.ts:handler` | feedbackId |
| POST | /api/core/chat/feedback/closeCustom | 关闭自定义反馈 | 是 | `core/chat/feedback/closeCustom.ts:handler` | feedbackId |

### 知识库管理 (core/dataset)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/list | 获取知识库列表 | 是 | `core/dataset/list.ts:handler` | parentId |
| POST | /api/core/dataset/create | 创建知识库 | 是 | `core/dataset/create.ts:handler` | name, type |
| POST | /api/core/dataset/detail | 获取知识库详情 | 是 | `core/dataset/detail.ts:handler` | datasetId |
| POST | /api/core/dataset/update | 更新知识库 | 是 | `core/dataset/update.ts:handler` | datasetId |
| POST | /api/core/dataset/delete | 删除知识库 | 是 | `core/dataset/del.ts:handler` | datasetId |
| POST | /api/core/dataset/copy | 复制知识库 | 是 | `core/dataset/copy.ts:handler` | datasetId |

#### 知识库集合管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/collection/list | 获取集合列表 | 是 | `core/dataset/collection/list.ts:handler` | datasetId |
| POST | /api/core/dataset/collection/create | 创建集合 | 是 | `core/dataset/collection/create/index.ts:handler` | name, type |
| POST | /api/core/dataset/collection/detail | 获取集合详情 | 是 | `core/dataset/collection/detail.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/update | 更新集合 | 是 | `core/dataset/collection/update.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/delete | 删除集合 | 是 | `core/dataset/collection/delete.ts:handler` | collectionId |

#### 知识库数据管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/data/list | 获取数据列表 | 是 | `core/dataset/data/list.ts:handler` | collectionId |
| POST | /api/core/dataset/data/create | 创建数据 | 是 | `core/dataset/data/create/index.ts:handler` | collectionId, data |
| POST | /api/core/dataset/data/update | 更新数据 | 是 | `core/dataset/data/update.ts:handler` | dataId |
| POST | /api/core/dataset/data/delete | 删除数据 | 是 | `core/dataset/data/delete.ts:handler` | dataId |
| POST | /api/core/dataset/data/v2/create | V2 创建数据 | 是 | `core/dataset/data/v2/create.ts:handler` | data |

#### 知识库训练

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/training/create | 创建训练任务 | 是 | `core/dataset/training/create.ts:handler` | datasetId |
| POST | /api/core/dataset/training/list | 获取训练任务列表 | 是 | `core/dataset/training/list.ts:handler` | datasetId |
| POST | /api/core/dataset/training/checkPoint | 检查训练点 | 是 | `core/dataset/training/checkPoint.ts:handler` | trainingId |

### 评估管理 (core/evaluation)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/task/list | 获取评估任务列表 | 是 | `core/evaluation/task/list.ts:handler` | - |
| POST | /api/core/evaluation/task/create | 创建评估任务 | 是 | `core/evaluation/task/create.ts:handler` | config |
| POST | /api/core/evaluation/task/update | 更新评估任务 | 是 | `core/evaluation/task/update.ts:handler` | taskId |
| POST | /api/core/evaluation/summary/list | 获取评估摘要 | 是 | `core/evaluation/summary/list.ts:handler` | taskId |

### 工作流管理 (core/workflow)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/workflow/test | 测试工作流 | 是 | `core/workflow/test.ts:handler` | nodes, edges |
| POST | /api/core/workflow/run | 运行工作流 | 是 | `core/workflow/run.ts:handler` | workflowId |

### ��部 API (v1, v2)

#### v1 聊天接口

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/v1/chat/completions | OpenAI 兼容聊天接口 | 是 | `v1/chat/completions.ts:handler` | messages, stream |

#### v2 聊天接口

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/v2/chat/completions | V2 聊天接口 | 是 | `v2/chat/completions.ts:handler` | messages, appId |

### 用户支持 (support)

#### 用户管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/user/account/create | 创建账户 | 否 | `support/user/account/create.ts:handler` | username, password |
| POST | /api/support/user/account/login | 用户登录 | 否 | `support/user/account/loginByPassword.ts:handler` | username, password |
| POST | /api/support/user/account/register | 用户注册 | 否 | `support/user/account/register.ts:handler` | username, password |
| POST | /api/support/user/account/updatePassword | 更新密码 | 是 | `support/user/account/updatePassword.ts:handler` | oldPassword, newPassword |
| POST | /api/support/user/account/detail | 获取用户详情 | 是 | `support/user/account/detail.ts:handler` | - |
| POST | /api/support/user/account/update | 更新用户信息 | 是 | `support/user/account/update.ts:handler` | avatar, status |

#### 团队管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/user/team/list | 获取团队列表 | 是 | `support/user/team/list.ts:handler` | - |
| POST | /api/support/user/team/create | 创建团队 | 是 | `support/user/team/create.ts:handler` | name |
| POST | /api/support/user/team/detail | 获取团队详情 | 是 | `support/user/team/detail.ts:handler` | teamId |
| POST | /api/support/user/team/update | 更新团队信息 | 是 | `support/user/team/update.ts:handler` | teamId, name |
| POST | /api/support/user/team/limit/check | 检查团队限制 | 是 | `support/user/team/limit/check.ts:handler` | type |

#### 钱包使用量

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/wallet/usage/list | 获取使用量列表 | 是 | `support/wallet/usage/list.ts:handler` | - |
| POST | /api/support/wallet/usage/statistics | 获取使用量统计 | 是 | `support/wallet/usage/statistics.ts:handler` | startDate, endDate |

#### OpenAPI 管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/openapi/list | 获取 OpenAPI 列表 | 是 | `support/openapi/list.ts:handler` | - |
| POST | /api/support/openapi/create | 创建 OpenAPI Key | 是 | `support/openapi/create.ts:handler` | name, limit |
| POST | /api/support/openapi/update | 更新 OpenAPI Key | 是 | `support/openapi/update.ts:handler` | keyId |
| POST | /api/support/openapi/delete | 删除 OpenAPI Key | 是 | `support/openapi/delete.ts:handler` | keyId |

#### 外链管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/outLink/create | 创建外链 | 是 | `support/outLink/create.ts:handler` | appId, type |
| POST | /api/support/outLink/list | 获取外链列表 | 是 | `support/outLink/list.ts:handler` | appId |
| POST | /api/support/outLink/shareId/detail | 获取外链详情 | 否 | `support/outLink/shareId/detail.ts:handler` | shareId |

#### MCP 服务

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/mcp/server/list | 获取 MCP 服务器列表 | 是 | `support/mcp/server/list.ts:handler` | - |
| POST | /api/support/mcp/server/create | 创建 MCP 服务器 | 是 | `support/mcp/server/create.ts:handler` | name, config |
| POST | /api/support/mcp/client/list | 获取 MCP 客户端列表 | 是 | `support/mcp/client/list.ts:handler` | - |

### 通用服务 (common)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/common/file/upload | 文件上传 | 是 | `common/file/upload.ts:handler` | file |
| POST | /api/common/file/uploadImage | 图片上传 | 是 | `common/file/uploadImage.ts:handler` | file |
| POST | /api/common/file/read | 读取文件 | 是 | `common/file/read.ts:handler` | fileId |
| POST | /api/common/tools/urlFetch | URL 获取内容 | 是 | `common/tools/urlFetch.ts:handler` | url |
| POST | /api/common/system/getInitData | 获取初始化数据 | 否 | `common/system/getInitData.ts:handler` | - |
| POST | /api/common/system/unlockTask | 解锁任务 | 是 | `common/system/unlockTask.ts:handler` | taskId |
| POST | /api/common/tracks/push | 推送追踪数据 | 是 | `common/tracks/push.ts:handler` | events |

### 系统管理 (admin)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/admin/clearInvalidData | 清理无效数据 | 是 | `admin/clearInvalidData.ts:handler` | - |
| POST | /api/admin/resetMilvus | 重置 Milvus | 是 | `admin/resetMilvus.ts:handler` | - |
| POST | /api/admin/initv4xx | 各种版本初始化 | 是 | `admin/initv*.ts:handler` | version |

### AI 代理 (aiproxy)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/aiproxy/api/createChannel | 创建代理通道 | 是 | `aiproxy/api/createChannel.ts:handler` | config |
| ALL | /api/aiproxy/[...path] | AI 代理转发 | 是 | `aiproxy/[...path].ts:handler` | path |

### MCP 服务接口 (mcp)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/mcp/app/[key]/tools | 获取 MCP 工具列表 | 是 | `mcp/app/[key]/tools.ts:handler` | - |
| POST | /api/mcp/app/[key]/call | 调用 MCP 工具 | 是 | `mcp/app/[key]/call.ts:handler` | tool, arguments |

### 文件服务 (file)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/file/datasetImg | 获取数据集图片 | 是 | `file/datasetImg.ts:handler` | fileId |

### Pro API

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/proApi/chat/v2 | Pro 聊天接口 v2 | 是 | `proApi/chat/v2.ts:handler` | messages |

### LAF API

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/lafApi/function | LAF 函数调用 | 是 | `lafApi/function.ts:handler` | functionName |

## 公共库导出项

### @fastgpt/global 包

#### AI 模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| ChatCompletionRequestParams | 类型定义 | 聊天完成请求参数 | `core/ai/type.d.ts` |
| ChatCompletionMessageParam | 类型定义 | 聊天消息参数 | `core/ai/type.d.ts` |
| createQuestionGuide | 函数 | 创建问题引导 | `core/ai/functions/createQuestionGuide.ts` |

#### 应用模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| AppSchema | 类型定义 | 应用结构定义 | `core/app/type.d.ts` |
| AppTypeEnum | 常量 | 应用类型枚举 | `core/app/constants` |
| moduleTemplate | 常量 | 模块模板 | `core/app/workflow/template` |

#### 聊天模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| ChatItemSchema | 类型定义 | 聊天项目结构 | `core/chat/type.d.ts` |
| ChatRoleEnum | 常量 | 聊天角色枚举 | `core/chat/constants` |
| ChatSourceEnum | 常量 | 聊天来源枚举 | `core/chat/constants` |

#### 数据集模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| DatasetSchema | 类型定义 | 数据集结构 | `core/dataset/type.d.ts` |
| TrainingTypeEnum | 常量 | 训练类型枚举 | `core/dataset/constants` |
| SplitDataEnum | 常量 | 数据分割枚举 | `core/dataset/constants` |

#### 工作流模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| FlowNodeTemplate | 类型定义 | 流程节点模板 | `core/workflow/template/type.d.ts` |
| NodeOutputKeyEnum | 常量 | 节点输出键枚举 | `core/workflow/runtime/constants` |
| dispatchWorkFlow | 函数 | 分发工作流 | `core/workflow/dispatch/index.ts` |

#### 权限模块导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| WritePermissionVal | 常量 | 写权限值 | `support/permission/constant` |
| ReadPermissionVal | 常量 | 读权限值 | `support/permission/constant` |
| AuthUserTypeEnum | 常量 | 认证用户类型 | `support/permission/constant` |

### @fastgpt/service 包

#### 核心服务导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| NextAPI | 函数 | NextAPI 中间件 | `common/middle/entry.ts` |
| authApp | 函数 | 应用认证 | `support/permission/app/auth.ts` |
| authCert | 函数 | 证书认证 | `support/permission/auth/common.ts` |
| mongoSessionRun | 函数 | MongoDB 会话运行 | `common/mongo/sessionRun.ts` |
| dispatchWorkFlow | 函数 | 工作流分发 | `core/workflow/dispatch/index.ts` |

#### AI 服务导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| gpt4VisionReg | 函数 | GPT-4 Vision 处理 | `core/ai/image/gpt4VisionReg.ts` |
| createTextToSpeech | 函数 | 创建文本转语音 | `core/ai/audio/speech.ts` |
| createTranscriptions | 函数 | 创建音频转录 | `core/ai/audio/transcriptions.ts` |

#### 数据库服务导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| MongoApp | 类 | MongoDB 应用模型 | `core/app/schema.ts` |
| MongoDataset | 类 | MongoDB 数据集模型 | `core/dataset/schema.ts` |
| MongoChat | 类 | MongoDB 聊天模型 | `core/chat/chatSchema.ts` |

#### 工具函数导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| pushTrack | 函数 | 推送追踪数据 | `common/middle/tracks/utils.ts` |
| createChatUsage | 函数 | 创建聊天使用记录 | `support/wallet/usage/controller.ts` |
| addLog | 函数 | 添加日志 | `common/system/log.ts` |

### @fastgpt/web 包

#### 组件导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| MyIcon | 组件 | 图标组件 | `components/Icon.tsx` |
| MyTooltip | 组件 | 提示框组件 | `components/Tooltip/MyTooltip.tsx` |
| Loading | 组件 | 加载组件 | `components/Loading.tsx` |
| EmptyTip | 组件 | 空提示组件 | `components/EmptyTip.tsx` |

#### Hook 导出

| 名称 | 类型 | 功能摘要 | 代码位置 |
|------|------|----------|----------|
| useI18n | Hook | 国际化 Hook | `web/hooks/useI18n.ts` |
| useToast | Hook | 提示框 Hook | `web/hooks/useToast.ts` |
| useQuery | Hook | 查询 Hook | `web/hooks/useQuery.ts` |

## 快速查找指南

### 修改接口步骤
1. 在表格中找到目标接口
2. 查看"代码位置"列，找到文件和函数名
3. 打开文件直接修改

### 了解接口详细参数
1. 找到代码位置
2. 查看请求体的结构定义（如 TypeScript interface）
3. 查看验证规则和注释

### 认证方式说明
- **JWT Token**: 通过 Authorization Bearer 头传递
- **API Key**: 通过 API-Key 头传递
- **团队 Token**: 特定的团队空间访问令牌
- **分享链接**: 通过 shareId 和 outLinkUid 访问

## 常用接口快速链接

- **用户登录**: `POST /api/support/user/account/loginByPassword` → `support/user/account/loginByPassword.ts:handler`
- **创建应用**: `POST /api/core/app/create` → `core/app/create.ts:handler`
- **聊天对话**: `POST /api/v1/chat/completions` → `v1/chat/completions.ts:handler`
- **创建知识库**: `POST /api/core/dataset/create` → `core/dataset/create.ts:handler`
- **上传文件**: `POST /api/common/file/upload` → `common/file/upload.ts:handler`
- **获取模型列表**: `POST /api/core/ai/model/list` → `core/ai/model/list.ts:handler`
- **创建 OpenAPI Key**: `POST /api/support/openapi/create` → `support/openapi/create.ts:handler`

## API 响应格式

### 成功响应
```json
{
  "code": 200,
  "status": "Success",
  "data": {
    // 响应数据
  }
}
```

### 错误响应
```json
{
  "code": 500,
  "message": "错误信息",
  "status": "Error"
}
```

### 流式响应 (SSE)
- Event: `answer` - AI 回答内容
- Event: `flowResponses` - 工作流响应数据
- Event: `error` - 错误信息
- Data: `[DONE]` - 结束标记

## 注意事项

1. **认证要求**: 大部分 API 需要认证，请确保在请求头中包含正确的认证信息
2. **请求体格式**: POST 请求使用 JSON 格式，Content-Type: application/json
3. **分页参数**: 列表接口支持分页，参数为 `pageNum` 和 `pageSize`
4. **ID 参数**: 大部分操作需要提供对应资源的 ID（appId、datasetId 等）
5. **权限控制**: 部分接口需要特定的权限才能访问
6. **速率限制**: API 可能有调用频率限制，请合理使用