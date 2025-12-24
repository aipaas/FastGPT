# API 索引

## 概览

- **接口总数**: 263
- **认证方式**: JWT Token / API Key
- **基础路径**: `/api`

FastGPT 提供了完整的 RESTful API，涵盖应用管理、知识库、对话、评估、用户管理等核心功能。所有 API 均基于 NextJS API Routes 实现。

## 接口分类

### 1. 管理员接口 (Admin)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/admin/clearInvalidData | 清理无效数据 | 是 | `pages/api/admin/clearInvalidData.ts:handler` | - |
| POST | /api/admin/initv471 | 初始化v4.7.1版本 | 是 | `pages/api/admin/initv471.ts:handler` | - |
| POST | /api/admin/initv481 | 初始化v4.8.1版本 | 是 | `pages/api/admin/initv481.ts:handler` | - |
| POST | /api/admin/initv486 | 初始化v4.8.6版本 | 是 | `pages/api/admin/initv486.ts:handler` | - |
| POST | /api/admin/initv488 | 初始化v4.8.8版本 | 是 | `pages/api/admin/initv488.ts:handler` | - |
| POST | /api/admin/initv490 | 初始化v4.9.0版本 | 是 | `pages/api/admin/initv490.ts:handler` | - |
| POST | /api/admin/initv491 | 初始化v4.9.1版本 | 是 | `pages/api/admin/initv491.ts:handler` | - |
| POST | /api/admin/initv4101 | 初始化v4.10.1版本 | 是 | `pages/api/admin/initv4101.ts:handler` | - |
| POST | /api/admin/initv4120 | 初始化v4.12.0版本 | 是 | `pages/api/admin/initv4120.ts:handler` | - |
| POST | /api/admin/initv4121 | 初始化v4.12.1版本 | 是 | `pages/api/admin/initv4121.ts:handler` | - |
| POST | /api/admin/resetMilvus | 重置Milvus向量库 | 是 | `pages/api/admin/resetMilvus.ts:handler` | - |

### 2. 应用管理 (App)

#### 2.1 应用基础操作

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/create | 创建应用 | 是 | `pages/api/core/app/create.ts:handler` | parentId, name, type, modules |
| POST | /api/core/app/copy | 复制应用 | 是 | `pages/api/core/app/copy.ts:handler` | appId, name |
| POST | /api/core/app/del | 删除应用 | 是 | `pages/api/core/app/del.ts:handler` | appId |
| GET | /api/core/app/detail | 获取应用详情 | 是 | `pages/api/core/app/detail.ts:handler` | appId |
| POST | /api/core/app/update | 更新应用 | 是 | `pages/api/core/app/update.ts:handler` | appId, name, avatar, intro |
| POST | /api/core/app/list | 获取应用列表 | 是 | `pages/api/core/app/list.ts:handler` | parentId, type, searchKey |
| GET | /api/core/app/getBasicInfo | 获取应用基本信息 | 是 | `pages/api/core/app/getBasicInfo.ts:handler` | appId |
| POST | /api/core/app/transitionWorkflow | 工作流转换 | 是 | `pages/api/core/app/transitionWorkflow.ts:handler` | appId |
| POST | /api/core/app/resumeInheritPermission | 恢复继承权限 | 是 | `pages/api/core/app/resumeInheritPermission.ts:handler` | appId |

#### 2.2 应用文件夹

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/folder/create | 创建应用文件夹 | 是 | `pages/api/core/app/folder/create.ts:handler` | parentId, name |
| GET | /api/core/app/folder/path | 获取文件夹路径 | 是 | `pages/api/core/app/folder/path.ts:handler` | parentId |

#### 2.3 应用版本管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/core/app/version/detail | 获取版本详情 | 是 | `pages/api/core/app/version/detail.ts:handler` | versionId |
| GET | /api/core/app/version/latest | 获取最新版本 | 是 | `pages/api/core/app/version/latest.ts:handler` | appId |
| POST | /api/core/app/version/list | 获取版本列表 | 是 | `pages/api/core/app/version/list.ts:handler` | appId |
| POST | /api/core/app/version/publish | 发布版本 | 是 | `pages/api/core/app/version/publish.ts:handler` | appId, nodes, edges |
| POST | /api/core/app/version/update | 更新版本 | 是 | `pages/api/core/app/version/update.ts:handler` | versionId, versionName |

#### 2.4 插件管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/plugin/getPreviewNode | 获取插件预览节点 | 是 | `pages/api/core/app/plugin/getPreviewNode.ts:handler` | appId |
| GET | /api/core/app/plugin/getSystemPluginTemplates | 获取系统插件模板 | 是 | `pages/api/core/app/plugin/getSystemPluginTemplates.ts:handler` | - |
| GET | /api/core/app/plugin/getVersionList | 获取插件版本列表 | 是 | `pages/api/core/app/plugin/getVersionList.ts:handler` | appId |
| GET | /api/core/app/plugin/path | 获取插件路径 | 是 | `pages/api/core/app/plugin/path.ts:handler` | parentId |

#### 2.5 HTTP插件

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/httpPlugin/create | 创建HTTP插件 | 是 | `pages/api/core/app/httpPlugin/create.ts:handler` | parentId, name, avatar |
| POST | /api/core/app/httpPlugin/update | 更新HTTP插件 | 是 | `pages/api/core/app/httpPlugin/update.ts:handler` | appId, name, avatar |
| POST | /api/core/app/httpPlugin/getApiSchemaByUrl | 根据URL获取API Schema | 是 | `pages/api/core/app/httpPlugin/getApiSchemaByUrl.ts:handler` | url |

#### 2.6 MCP工具

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/mcpTools/create | 创建MCP工具 | 是 | `pages/api/core/app/mcpTools/create.ts:handler` | parentId, name |
| POST | /api/core/app/mcpTools/update | 更新MCP工具 | 是 | `pages/api/core/app/mcpTools/update.ts:handler` | appId, name |
| GET | /api/core/app/mcpTools/getChildren | 获取MCP工具子项 | 是 | `pages/api/core/app/mcpTools/getChildren.ts:handler` | parentId |

#### 2.7 应用模板

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/core/app/template/detail | 获取模板详情 | 是 | `pages/api/core/app/template/detail.ts:handler` | templateId |
| POST | /api/core/app/template/list | 获取模板列表 | 是 | `pages/api/core/app/template/list.ts:handler` | searchKey |

#### 2.8 应用日志

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/app/getChatLogs | 获取对话日志 | 是 | `pages/api/core/app/getChatLogs.ts:handler` | appId, dateStart, dateEnd |
| POST | /api/core/app/exportChatLogs | 导出对话日志 | 是 | `pages/api/core/app/exportChatLogs.ts:handler` | appId, dateStart, dateEnd |
| GET | /api/core/app/logs/getLogKeys | 获取日志键 | 是 | `pages/api/core/app/logs/getLogKeys.ts:handler` | appId |
| POST | /api/core/app/logs/updateLogKeys | 更新日志键 | 是 | `pages/api/core/app/logs/updateLogKeys.ts:handler` | appId, keys |

### 3. 对话接口 (Chat)

#### 3.1 对话基础操作

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/core/chat/init | 初始化对话 | 是 | `pages/api/core/chat/init.ts:handler` | appId, chatId |
| POST | /api/core/chat/chatTest | 测试对话 | 是 | `pages/api/core/chat/chatTest.ts:handler` | appId, messages |
| POST | /api/core/chat/getHistories | 获取对话历史 | 是 | `pages/api/core/chat/getHistories.ts:handler` | appId, chatId |
| POST | /api/core/chat/clearHistories | 清空对话历史 | 是 | `pages/api/core/chat/clearHistories.ts:handler` | appId |
| POST | /api/core/chat/delHistory | 删除对话历史 | 是 | `pages/api/core/chat/delHistory.ts:handler` | appId, chatId |
| POST | /api/core/chat/updateHistory | 更新对话历史 | 是 | `pages/api/core/chat/updateHistory.ts:handler` | appId, chatId, title |
| POST | /api/core/chat/getPaginationRecords | 获取分页记录 | 是 | `pages/api/core/chat/getPaginationRecords.ts:handler` | appId, chatId, offset, limit |
| POST | /api/core/chat/getResData | 获取响应数据 | 是 | `pages/api/core/chat/getResData.ts:handler` | appId, chatId, dataId |

#### 3.2 对话反馈

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/feedback/updateUserFeedback | 更新用户反馈 | 是 | `pages/api/core/chat/feedback/updateUserFeedback.ts:handler` | chatItemId, feedback |
| POST | /api/core/chat/feedback/adminUpdate | 管理员更新反馈 | 是 | `pages/api/core/chat/feedback/adminUpdate.ts:handler` | chatItemId, feedback |
| POST | /api/core/chat/feedback/closeCustom | 关闭自定义反馈 | 是 | `pages/api/core/chat/feedback/closeCustom.ts:handler` | chatItemId |

#### 3.3 输入引导

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/inputGuide/create | 创建输入引导 | 是 | `pages/api/core/chat/inputGuide/create.ts:handler` | appId, text |
| POST | /api/core/chat/inputGuide/list | 获取输入引导列表 | 是 | `pages/api/core/chat/inputGuide/list.ts:handler` | appId |
| POST | /api/core/chat/inputGuide/query | 查询输入引导 | 是 | `pages/api/core/chat/inputGuide/query.ts:handler` | appId, text |
| POST | /api/core/chat/inputGuide/update | 更新输入引导 | 是 | `pages/api/core/chat/inputGuide/update.ts:handler` | id, text |
| POST | /api/core/chat/inputGuide/delete | 删除输入引导 | 是 | `pages/api/core/chat/inputGuide/delete.ts:handler` | id |
| POST | /api/core/chat/inputGuide/deleteAll | 删除所有输入引导 | 是 | `pages/api/core/chat/inputGuide/deleteAll.ts:handler` | appId |
| GET | /api/core/chat/inputGuide/countTotal | 统计总数 | 是 | `pages/api/core/chat/inputGuide/countTotal.ts:handler` | appId |

#### 3.4 对话条目

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/item/delete | 删除对话条目 | 是 | `pages/api/core/chat/item/delete.ts:handler` | chatId, contentId |
| POST | /api/core/chat/item/getSpeech | 获取语音 | 是 | `pages/api/core/chat/item/getSpeech.ts:handler` | chatItemId, ttsConfig |

#### 3.5 引用与外链

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/chat/quote/getQuote | 获取引用 | 是 | `pages/api/core/chat/quote/getQuote.ts:handler` | chatItemId |
| POST | /api/core/chat/quote/getCollectionQuote | 获取集合引用 | 是 | `pages/api/core/chat/quote/getCollectionQuote.ts:handler` | collectionId |
| GET | /api/core/chat/outLink/init | 初始化外链对话 | 否 | `pages/api/core/chat/outLink/init.ts:handler` | shareId, chatId |
| GET | /api/core/chat/team/init | 初始化团队对话 | 是 | `pages/api/core/chat/team/init.ts:handler` | appId, chatId |

### 4. 知识库管理 (Dataset)

#### 4.1 知识库基础操作

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/create | 创建知识库 | 是 | `pages/api/core/dataset/create.ts:handler` | parentId, name, type, vectorModel |
| POST | /api/core/dataset/delete | 删除知识库 | 是 | `pages/api/core/dataset/delete.ts:handler` | datasetId |
| GET | /api/core/dataset/detail | 获取知识库详情 | 是 | `pages/api/core/dataset/detail.ts:handler` | datasetId |
| POST | /api/core/dataset/update | 更新知识库 | 是 | `pages/api/core/dataset/update.ts:handler` | datasetId, name, avatar |
| POST | /api/core/dataset/list | 获取知识库列表 | 是 | `pages/api/core/dataset/list.ts:handler` | parentId, searchKey |
| GET | /api/core/dataset/paths | 获取知识库路径 | 是 | `pages/api/core/dataset/paths.ts:handler` | parentId |
| POST | /api/core/dataset/searchTest | 搜索测试 | 是 | `pages/api/core/dataset/searchTest.ts:handler` | datasetId, text |
| POST | /api/core/dataset/exportAll | 导出全部数据 | 是 | `pages/api/core/dataset/exportAll.ts:handler` | datasetId |
| POST | /api/core/dataset/resumeInheritPermission | 恢复继承权限 | 是 | `pages/api/core/dataset/resumeInheritPermission.ts:handler` | datasetId |
| GET | /api/core/dataset/getdefaultPrompt | 获取默认提示词 | 是 | `pages/api/core/dataset/getdefaultPrompt.ts:handler` | - |

#### 4.2 知识库集合 (Collection)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/collection/create | 创建集合 | 是 | `pages/api/core/dataset/collection/create.ts:handler` | datasetId, name, type |
| POST | /api/core/dataset/collection/delete | 删除集合 | 是 | `pages/api/core/dataset/collection/delete.ts:handler` | collectionId |
| GET | /api/core/dataset/collection/detail | 获取集合详情 | 是 | `pages/api/core/dataset/collection/detail.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/update | 更新集合 | 是 | `pages/api/core/dataset/collection/update.ts:handler` | collectionId, name |
| POST | /api/core/dataset/collection/list | 获取集合列表 | 是 | `pages/api/core/dataset/collection/list.ts:handler` | datasetId |
| POST | /api/core/dataset/collection/listV2 | 获取集合列表v2 | 是 | `pages/api/core/dataset/collection/listV2.ts:handler` | datasetId, searchText |
| POST | /api/core/dataset/collection/scrollList | 滚动获取集合列表 | 是 | `pages/api/core/dataset/collection/scrollList.ts:handler` | datasetId, offset |
| GET | /api/core/dataset/collection/paths | 获取集合路径 | 是 | `pages/api/core/dataset/collection/paths.ts:handler` | parentId |
| POST | /api/core/dataset/collection/export | 导出集合 | 是 | `pages/api/core/dataset/collection/export.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/read | 读取集合 | 是 | `pages/api/core/dataset/collection/read.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/sync | 同步集合 | 是 | `pages/api/core/dataset/collection/sync.ts:handler` | collectionId |
| GET | /api/core/dataset/collection/trainingDetail | 获取训练详情 | 是 | `pages/api/core/dataset/collection/trainingDetail.ts:handler` | collectionId |

#### 4.3 集合创建（多种方式）

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/collection/create/text | 通过文本创建 | 是 | `pages/api/core/dataset/collection/create/text.ts:handler` | datasetId, text |
| POST | /api/core/dataset/collection/create/link | 通过链接创建 | 是 | `pages/api/core/dataset/collection/create/link.ts:handler` | datasetId, link |
| POST | /api/core/dataset/collection/create/fileId | 通过文件ID创建 | 是 | `pages/api/core/dataset/collection/create/fileId.ts:handler` | datasetId, fileId |
| POST | /api/core/dataset/collection/create/localFile | 通过本地文件创建 | 是 | `pages/api/core/dataset/collection/create/localFile.ts:handler` | datasetId, files |
| POST | /api/core/dataset/collection/create/images | 通过图片创建 | 是 | `pages/api/core/dataset/collection/create/images.ts:handler` | datasetId, images |
| POST | /api/core/dataset/collection/create/apiCollection | 通过API创建集合 | 是 | `pages/api/core/dataset/collection/create/apiCollection.ts:handler` | datasetId, data |
| POST | /api/core/dataset/collection/create/apiCollectionV2 | 通过APIv2创建集合 | 是 | `pages/api/core/dataset/collection/create/apiCollectionV2.ts:handler` | datasetId, data |
| POST | /api/core/dataset/collection/create/template | 通过模板创建 | 是 | `pages/api/core/dataset/collection/create/template.ts:handler` | datasetId, templateId |
| POST | /api/core/dataset/collection/create/backup | 创建备份 | 是 | `pages/api/core/dataset/collection/create/backup.ts:handler` | collectionId |
| POST | /api/core/dataset/collection/create/reTrainingCollection | 重新训练集合 | 是 | `pages/api/core/dataset/collection/create/reTrainingCollection.ts:handler` | collectionId |

#### 4.4 知识库数据 (Data)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/data/insertData | 插入数据 | 是 | `pages/api/core/dataset/data/insertData.ts:handler` | collectionId, q, a |
| POST | /api/core/dataset/data/insertImages | 插入图片 | 是 | `pages/api/core/dataset/data/insertImages.ts:handler` | collectionId, images |
| POST | /api/core/dataset/data/pushData | 推送数据 | 是 | `pages/api/core/dataset/data/pushData.ts:handler` | collectionId, data |
| POST | /api/core/dataset/data/delete | 删除数据 | 是 | `pages/api/core/dataset/data/delete.ts:handler` | dataId |
| GET | /api/core/dataset/data/detail | 获取数据详情 | 是 | `pages/api/core/dataset/data/detail.ts:handler` | dataId |
| POST | /api/core/dataset/data/update | 更新数据 | 是 | `pages/api/core/dataset/data/update.ts:handler` | dataId, q, a |
| POST | /api/core/dataset/data/list | 获取数据列表 | 是 | `pages/api/core/dataset/data/list.ts:handler` | collectionId, searchText |
| POST | /api/core/dataset/data/v2/list | 获取数据列表v2 | 是 | `pages/api/core/dataset/data/v2/list.ts:handler` | collectionId, searchText |
| POST | /api/core/dataset/data/getQuoteData | 获取引用数据 | 是 | `pages/api/core/dataset/data/getQuoteData.ts:handler` | dataIds |
| GET | /api/core/dataset/data/getPermission | 获取权限 | 是 | `pages/api/core/dataset/data/getPermission.ts:handler` | dataId |

#### 4.5 数据训练

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/training/deleteTrainingData | 删除训练数据 | 是 | `pages/api/core/dataset/training/deleteTrainingData.ts:handler` | dataId |
| POST | /api/core/dataset/training/getDatasetTrainingQueue | 获取训练队列 | 是 | `pages/api/core/dataset/training/getDatasetTrainingQueue.ts:handler` | datasetId |
| GET | /api/core/dataset/training/getQueueLen | 获取队列长度 | 是 | `pages/api/core/dataset/training/getQueueLen.ts:handler` | - |
| GET | /api/core/dataset/training/getTrainingDataDetail | 获取训练数据详情 | 是 | `pages/api/core/dataset/training/getTrainingDataDetail.ts:handler` | dataId |
| GET | /api/core/dataset/training/getTrainingError | 获取训练错误 | 是 | `pages/api/core/dataset/training/getTrainingError.ts:handler` | dataId |
| POST | /api/core/dataset/training/rebuildEmbedding | 重建向量 | 是 | `pages/api/core/dataset/training/rebuildEmbedding.ts:handler` | datasetId |
| POST | /api/core/dataset/training/updateTrainingData | 更新训练数据 | 是 | `pages/api/core/dataset/training/updateTrainingData.ts:handler` | dataId, q, a |

#### 4.6 API知识库

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/apiDataset/list | 获取API知识库列表 | 是 | `pages/api/core/dataset/apiDataset/list.ts:handler` | datasetId |
| POST | /api/core/dataset/apiDataset/getCatalog | 获取目录 | 是 | `pages/api/core/dataset/apiDataset/getCatalog.ts:handler` | datasetId |
| POST | /api/core/dataset/apiDataset/getPathNames | 获取路径名称 | 是 | `pages/api/core/dataset/apiDataset/getPathNames.ts:handler` | datasetId, path |
| POST | /api/core/dataset/apiDataset/listExistId | 列出存在的ID | 是 | `pages/api/core/dataset/apiDataset/listExistId.ts:handler` | datasetId, ids |

#### 4.7 数据库知识库

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/database/checkConnection | 检查连接 | 是 | `pages/api/core/dataset/database/checkConnection.ts:handler` | config |
| POST | /api/core/dataset/database/getConfiguration | 获取配置 | 是 | `pages/api/core/dataset/database/getConfiguration.ts:handler` | datasetId |
| POST | /api/core/dataset/database/detectChanges | 检测变更 | 是 | `pages/api/core/dataset/database/detectChanges.ts:handler` | datasetId |
| POST | /api/core/dataset/database/applyChanges | 应用变更 | 是 | `pages/api/core/dataset/database/applyChanges.ts:handler` | datasetId, changes |
| POST | /api/core/dataset/database/createCollections | 创建集合 | 是 | `pages/api/core/dataset/database/createCollections.ts:handler` | datasetId |
| POST | /api/core/dataset/database/createStructureCollection | 创建结构化集合 | 是 | `pages/api/core/dataset/database/createStructureCollection.ts:handler` | datasetId |
| POST | /api/core/dataset/database/preview | 预览 | 是 | `pages/api/core/dataset/database/preview.ts:handler` | datasetId, sql |
| POST | /api/core/dataset/database/searchTest | 搜索测试 | 是 | `pages/api/core/dataset/database/searchTest.ts:handler` | datasetId, query |

#### 4.8 同义词

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/synonym/list | 获取同义词列表 | 是 | `pages/api/core/dataset/synonym/list.ts:handler` | datasetId |
| POST | /api/core/dataset/synonym/upload | 上传同义词 | 是 | `pages/api/core/dataset/synonym/upload.ts:handler` | datasetId, file |
| POST | /api/core/dataset/synonym/download | 下载同义词 | 是 | `pages/api/core/dataset/synonym/download.ts:handler` | datasetId |
| POST | /api/core/dataset/synonym/delete | 删除同义词 | 是 | `pages/api/core/dataset/synonym/delete.ts:handler` | id |

#### 4.9 文件与图片

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/file/getPreviewChunks | 获取预览分块 | 是 | `pages/api/core/dataset/file/getPreviewChunks.ts:handler` | fileId |
| GET | /api/core/dataset/image/[imageId] | 获取图片 | 否 | `pages/api/core/dataset/image/[imageId].ts:handler` | imageId |

#### 4.10 文件夹

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/dataset/folder/create | 创建文件夹 | 是 | `pages/api/core/dataset/folder/create.ts:handler` | parentId, name |

### 5. 评估系统 (Evaluation)

#### 5.1 评估数据集

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/dataset/collection/create | 创建评估集合 | 是 | `pages/api/core/evaluation/dataset/collection/create.ts:handler` | name |
| POST | /api/core/evaluation/dataset/collection/delete | 删除评估集合 | 是 | `pages/api/core/evaluation/dataset/collection/delete.ts:handler` | collectionId |
| GET | /api/core/evaluation/dataset/collection/detail | 获取评估集合详情 | 是 | `pages/api/core/evaluation/dataset/collection/detail.ts:handler` | collectionId |
| POST | /api/core/evaluation/dataset/collection/update | 更新评估集合 | 是 | `pages/api/core/evaluation/dataset/collection/update.ts:handler` | collectionId, name |
| POST | /api/core/evaluation/dataset/collection/list | 获取评估集合列表 | 是 | `pages/api/core/evaluation/dataset/collection/list.ts:handler` | - |
| POST | /api/core/evaluation/dataset/collection/listv2 | 获取评估集合列表v2 | 是 | `pages/api/core/evaluation/dataset/collection/listv2.ts:handler` | searchText |
| POST | /api/core/evaluation/dataset/collection/qualityAssessmentBatch | 批量质量评估 | 是 | `pages/api/core/evaluation/dataset/collection/qualityAssessmentBatch.ts:handler` | collectionId |
| POST | /api/core/evaluation/dataset/collection/retryTask | 重试任务 | 是 | `pages/api/core/evaluation/dataset/collection/retryTask.ts:handler` | taskId |
| POST | /api/core/evaluation/dataset/collection/retryAllTask | 重试所有任务 | 是 | `pages/api/core/evaluation/dataset/collection/retryAllTask.ts:handler` | collectionId |
| POST | /api/core/evaluation/dataset/collection/deleteTask | 删除任务 | 是 | `pages/api/core/evaluation/dataset/collection/deleteTask.ts:handler` | taskId |
| POST | /api/core/evaluation/dataset/collection/failedTasks | 获取失败任务 | 是 | `pages/api/core/evaluation/dataset/collection/failedTasks.ts:handler` | collectionId |

#### 5.2 评估数据

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/dataset/data/create | 创建评估数据 | 是 | `pages/api/core/evaluation/dataset/data/create.ts:handler` | collectionId, input, output |
| POST | /api/core/evaluation/dataset/data/delete | 删除评估数据 | 是 | `pages/api/core/evaluation/dataset/data/delete.ts:handler` | dataId |
| GET | /api/core/evaluation/dataset/data/detail | 获取评估数据详情 | 是 | `pages/api/core/evaluation/dataset/data/detail.ts:handler` | dataId |
| POST | /api/core/evaluation/dataset/data/update | 更新评估数据 | 是 | `pages/api/core/evaluation/dataset/data/update.ts:handler` | dataId, input, output |
| POST | /api/core/evaluation/dataset/data/list | 获取评估数据列表 | 是 | `pages/api/core/evaluation/dataset/data/list.ts:handler` | collectionId |
| POST | /api/core/evaluation/dataset/data/import | 导入评估数据 | 是 | `pages/api/core/evaluation/dataset/data/import.ts:handler` | collectionId, file |
| POST | /api/core/evaluation/dataset/data/qualityAssessment | 质量评估 | 是 | `pages/api/core/evaluation/dataset/data/qualityAssessment.ts:handler` | dataId |
| POST | /api/core/evaluation/dataset/data/smartGenerate | 智能生成 | 是 | `pages/api/core/evaluation/dataset/data/smartGenerate.ts:handler` | collectionId, input |

#### 5.3 评估指标

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/metric/create | 创建评估指标 | 是 | `pages/api/core/evaluation/metric/create.ts:handler` | name, type |
| POST | /api/core/evaluation/metric/delete | 删除评估指标 | 是 | `pages/api/core/evaluation/metric/delete.ts:handler` | metricId |
| GET | /api/core/evaluation/metric/detail | 获取评估指标详情 | 是 | `pages/api/core/evaluation/metric/detail.ts:handler` | metricId |
| POST | /api/core/evaluation/metric/update | 更新评估指标 | 是 | `pages/api/core/evaluation/metric/update.ts:handler` | metricId, name |
| POST | /api/core/evaluation/metric/list | 获取评估指标列表 | 是 | `pages/api/core/evaluation/metric/list.ts:handler` | - |
| POST | /api/core/evaluation/metric/debug | 调试评估指标 | 是 | `pages/api/core/evaluation/metric/debug.ts:handler` | metricId, input |

#### 5.4 评估任务

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/task/create | 创建评估任务 | 是 | `pages/api/core/evaluation/task/create.ts:handler` | appId, datasetId, metricIds |
| POST | /api/core/evaluation/task/delete | 删除评估任务 | 是 | `pages/api/core/evaluation/task/delete.ts:handler` | taskId |
| GET | /api/core/evaluation/task/detail | 获取评估任务详情 | 是 | `pages/api/core/evaluation/task/detail.ts:handler` | taskId |
| POST | /api/core/evaluation/task/update | 更新评估任务 | 是 | `pages/api/core/evaluation/task/update.ts:handler` | taskId, status |
| POST | /api/core/evaluation/task/list | 获取评估任务列表 | 是 | `pages/api/core/evaluation/task/list.ts:handler` | appId |
| POST | /api/core/evaluation/task/start | 启动评估任务 | 是 | `pages/api/core/evaluation/task/start.ts:handler` | taskId |
| POST | /api/core/evaluation/task/stop | 停止评估任务 | 是 | `pages/api/core/evaluation/task/stop.ts:handler` | taskId |
| POST | /api/core/evaluation/task/retryFailed | 重试失败任务 | 是 | `pages/api/core/evaluation/task/retryFailed.ts:handler` | taskId |
| GET | /api/core/evaluation/task/stats | 获取任务统计 | 是 | `pages/api/core/evaluation/task/stats.ts:handler` | taskId |

#### 5.5 评估任务条目

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/task/item/delete | 删除任务条目 | 是 | `pages/api/core/evaluation/task/item/delete.ts:handler` | itemId |
| GET | /api/core/evaluation/task/item/detail | 获取任务条目详情 | 是 | `pages/api/core/evaluation/task/item/detail.ts:handler` | itemId |
| POST | /api/core/evaluation/task/item/list | 获取任务条目列表 | 是 | `pages/api/core/evaluation/task/item/list.ts:handler` | taskId |
| POST | /api/core/evaluation/task/item/retry | 重试任务条目 | 是 | `pages/api/core/evaluation/task/item/retry.ts:handler` | itemId |
| POST | /api/core/evaluation/task/item/update | 更新任务条目 | 是 | `pages/api/core/evaluation/task/item/update.ts:handler` | itemId, result |
| POST | /api/core/evaluation/task/item/export | 导出任务条目 | 是 | `pages/api/core/evaluation/task/item/export.ts:handler` | taskId |

#### 5.6 评估总结

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/evaluation/summary/create | 创建评估总结 | 是 | `pages/api/core/evaluation/summary/create.ts:handler` | taskId |
| GET | /api/core/evaluation/summary/detail | 获取评估总结详情 | 是 | `pages/api/core/evaluation/summary/detail.ts:handler` | summaryId |
| GET | /api/core/evaluation/summary/config/detail | 获取总结配置详情 | 是 | `pages/api/core/evaluation/summary/config/detail.ts:handler` | configId |
| POST | /api/core/evaluation/summary/config/update | 更新总结配置 | 是 | `pages/api/core/evaluation/summary/config/update.ts:handler` | configId, config |

### 6. AI模型管理 (AI)

#### 6.1 模型管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/ai/model/list | 获取模型列表 | 是 | `pages/api/core/ai/model/list.ts:handler` | - |
| GET | /api/core/ai/model/detail | 获取模型详情 | 是 | `pages/api/core/ai/model/detail.ts:handler` | modelId |
| POST | /api/core/ai/model/update | 更新模型 | 是 | `pages/api/core/ai/model/update.ts:handler` | modelId, config |
| POST | /api/core/ai/model/delete | 删除模型 | 是 | `pages/api/core/ai/model/delete.ts:handler` | modelId |
| POST | /api/core/ai/model/test | 测试模型 | 是 | `pages/api/core/ai/model/test.ts:handler` | modelId, prompt |
| GET | /api/core/ai/model/getConfigJson | 获取配置JSON | 是 | `pages/api/core/ai/model/getConfigJson.ts:handler` | - |
| POST | /api/core/ai/model/updateWithJson | 用JSON更新 | 是 | `pages/api/core/ai/model/updateWithJson.ts:handler` | json |
| GET | /api/core/ai/model/getDefaultConfig | 获取默认配置 | 是 | `pages/api/core/ai/model/getDefaultConfig.ts:handler` | - |
| POST | /api/core/ai/model/updateDefault | 更新默认配置 | 是 | `pages/api/core/ai/model/updateDefault.ts:handler` | config |

#### 6.2 AI助手

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/ai/agent/createQuestionGuide | 创建问题引导 | 是 | `pages/api/core/ai/agent/createQuestionGuide.ts:handler` | messages |
| POST | /api/core/ai/agent/v2/createQuestionGuide | 创建问题引导v2 | 是 | `pages/api/core/ai/agent/v2/createQuestionGuide.ts:handler` | messages |
| POST | /api/core/ai/optimizePrompt | 优化提示词 | 是 | `pages/api/core/ai/optimizePrompt.ts:handler` | prompt |
| POST | /api/core/ai/token | 计算Token数 | 是 | `pages/api/core/ai/token.ts:handler` | text, model |

### 7. 工作流 (Workflow)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/core/workflow/debug | 调试工作流 | 是 | `pages/api/core/workflow/debug.ts:handler` | appId, nodes, edges, variables |

### 8. 用户管理 (User)

#### 8.1 账户管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/user/account/loginByPassword | 密码登录 | 否 | `pages/api/support/user/account/loginByPassword.ts:handler` | username, password, code |
| POST | /api/support/user/account/loginout | 登出 | 是 | `pages/api/support/user/account/loginout.ts:handler` | - |
| POST | /api/support/user/account/tokenLogin | Token登录 | 否 | `pages/api/support/user/account/tokenLogin.ts:handler` | token |
| POST | /api/support/user/account/update | 更新账户信息 | 是 | `pages/api/support/user/account/update.ts:handler` | username, avatar |
| POST | /api/support/user/account/updatePasswordByOld | 通过旧密码更新密码 | 是 | `pages/api/support/user/account/updatePasswordByOld.ts:handler` | oldPassword, newPassword |
| POST | /api/support/user/account/preLogin | 预登录 | 否 | `pages/api/support/user/account/preLogin.ts:handler` | username |
| POST | /api/support/user/account/checkPswExpired | 检查密码是否过期 | 是 | `pages/api/support/user/account/checkPswExpired.ts:handler` | - |
| POST | /api/support/user/account/resetExpiredPsw | 重置过期密码 | 是 | `pages/api/support/user/account/resetExpiredPsw.ts:handler` | newPassword |

#### 8.2 团队管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/user/team/update | 更新团队信息 | 是 | `pages/api/support/user/team/update.ts:handler` | name, avatar |
| GET | /api/support/user/team/plan/getTeamPlanStatus | 获取团队计划状态 | 是 | `pages/api/support/user/team/plan/getTeamPlanStatus.ts:handler` | - |
| POST | /api/support/user/team/thirtdParty/checkUsage | 检查第三方使用情况 | 是 | `pages/api/support/user/team/thirtdParty/checkUsage.ts:handler` | - |

#### 8.3 团队限制

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/support/user/team/limit/datasetSizeLimit | 知识库大小限制 | 是 | `pages/api/support/user/team/limit/datasetSizeLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/evalDatasetLimit | 评估数据集限制 | 是 | `pages/api/support/user/team/limit/evalDatasetLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/evalDatasetDataLimit | 评估数据集数据限制 | 是 | `pages/api/support/user/team/limit/evalDatasetDataLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/evalMetricLimit | 评估指标限制 | 是 | `pages/api/support/user/team/limit/evalMetricLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/evaluationTaskLimit | 评估任务限制 | 是 | `pages/api/support/user/team/limit/evaluationTaskLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/exportDatasetLimit | 导出数据集限制 | 是 | `pages/api/support/user/team/limit/exportDatasetLimit.ts:handler` | - |
| GET | /api/support/user/team/limit/webSyncLimit | 网页同步限制 | 是 | `pages/api/support/user/team/limit/webSyncLimit.ts:handler` | - |

### 9. API密钥管理 (OpenAPI)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/openapi/create | 创建API密钥 | 是 | `pages/api/support/openapi/create.ts:handler` | appId, name, limit |
| POST | /api/support/openapi/delete | 删除API密钥 | 是 | `pages/api/support/openapi/delete.ts:handler` | id |
| POST | /api/support/openapi/list | 获取API密钥列表 | 是 | `pages/api/support/openapi/list.ts:handler` | appId |
| POST | /api/support/openapi/update | 更新API密钥 | 是 | `pages/api/support/openapi/update.ts:handler` | id, name, limit |

### 10. 外链分享 (OutLink)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/outLink/create | 创建外链 | 是 | `pages/api/support/outLink/create.ts:handler` | appId, name, type |
| POST | /api/support/outLink/delete | 删除外链 | 是 | `pages/api/support/outLink/delete.ts:handler` | shareId |
| POST | /api/support/outLink/list | 获取外链列表 | 是 | `pages/api/support/outLink/list.ts:handler` | appId |
| POST | /api/support/outLink/update | 更新外链 | 是 | `pages/api/support/outLink/update.ts:handler` | shareId, name |
| POST | /api/support/outLink/dingtalk/[token] | 钉钉机器人回调 | 否 | `pages/api/support/outLink/dingtalk/[token].ts:handler` | - |
| POST | /api/support/outLink/feishu/[token] | 飞书机器人回调 | 否 | `pages/api/support/outLink/feishu/[token].ts:handler` | - |
| POST | /api/support/outLink/wecom/[token] | 企业微信回调 | 否 | `pages/api/support/outLink/wecom/[token].ts:handler` | - |
| POST | /api/support/outLink/offiaccount/[token] | 公众号回调 | 否 | `pages/api/support/outLink/offiaccount/[token].ts:handler` | - |

### 11. MCP服务 (MCP)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/mcp/create | 创建MCP配置 | 是 | `pages/api/support/mcp/create.ts:handler` | name, config |
| POST | /api/support/mcp/delete | 删除MCP配置 | 是 | `pages/api/support/mcp/delete.ts:handler` | id |
| POST | /api/support/mcp/list | 获取MCP配置列表 | 是 | `pages/api/support/mcp/list.ts:handler` | - |
| POST | /api/support/mcp/update | 更新MCP配置 | 是 | `pages/api/support/mcp/update.ts:handler` | id, name, config |
| POST | /api/support/mcp/client/getTools | 获取MCP工具 | 是 | `pages/api/support/mcp/client/getTools.ts:handler` | mcpId |
| POST | /api/support/mcp/client/runTool | 运行MCP工具 | 是 | `pages/api/support/mcp/client/runTool.ts:handler` | mcpId, toolName, params |
| POST | /api/support/mcp/server/toolCall | MCP服务端工具调用 | 否 | `pages/api/support/mcp/server/toolCall.ts:handler` | - |
| POST | /api/support/mcp/server/toolList | MCP服务端工具列表 | 否 | `pages/api/support/mcp/server/toolList.ts:handler` | - |
| POST | /api/mcp/app/[key]/mcp | MCP应用接口 | 否 | `pages/api/mcp/app/[key]/mcp.ts:handler` | - |

### 12. 钱包与使用量 (Wallet)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/wallet/usage/createTrainingUsage | 创建训练使用记录 | 是 | `pages/api/support/wallet/usage/createTrainingUsage.ts:handler` | datasetId, tokens |

### 13. 营销与市场 (Marketing)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/support/marketing/fetchWorkflow | 获取营销工作流 | 是 | `pages/api/support/marketing/fetchWorkflow.ts:handler` | workflowId |

### 14. 公共接口 (Common)

#### 14.1 文件管理

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/common/file/upload | 上传文件 | 是 | `pages/api/common/file/upload.ts:handler` | file, bucketName |
| POST | /api/common/file/uploadImage | 上传图片 | 是 | `pages/api/common/file/uploadImage.ts:handler` | file |
| GET | /api/common/file/read | 读取文件 | 是 | `pages/api/common/file/read.ts:handler` | fileId |
| GET | /api/common/file/read/[filename] | 通过文件名读取文件 | 是 | `pages/api/common/file/read/[filename].ts:handler` | filename, token |

#### 14.2 系统接口

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/common/system/getInitData | 获取初始化数据 | 否 | `pages/api/common/system/getInitData.ts:handler` | - |
| POST | /api/common/system/unlockTask | 解锁任务 | 是 | `pages/api/common/system/unlockTask.ts:handler` | taskId |

#### 14.3 工具接口

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/common/tools/urlFetch | 获取URL内容 | 是 | `pages/api/common/tools/urlFetch.ts:handler` | url |

#### 14.4 埋点追踪

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/common/tracks/push | 推送埋点数据 | 否 | `pages/api/common/tracks/push.ts:handler` | event, data |

### 15. 系统资源 (System)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| GET | /api/system/img/[id] | 获取系统图片 | 否 | `pages/api/system/img/[id].ts:handler` | id |
| GET | /api/system/pluginImgs/[...path] | 获取插件图片 | 否 | `pages/api/system/pluginImgs/[...path].ts:handler` | path |
| GET | /api/file/datasetImg/[token] | 获取知识库图片 | 否 | `pages/api/file/datasetImg/[token].ts:handler` | token |

### 16. 代理接口 (Proxy)

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| ALL | /api/aiproxy/[...path] | AI代理转发 | 是 | `pages/api/aiproxy/[...path].ts:handler` | - |
| POST | /api/aiproxy/api/createChannel | 创建AI代理通道 | 是 | `pages/api/aiproxy/api/createChannel.ts:handler` | name, baseUrl, apiKey |
| ALL | /api/proApi/[...path] | Pro API转发 | 是 | `pages/api/proApi/[...path].ts:handler` | - |
| ALL | /api/lafApi/[...path] | Laf API转发 | 是 | `pages/api/lafApi/[...path].ts:handler` | - |

### 17. 标准OpenAI兼容接口

| 方法 | 路径 | 功能说明 | 认证 | 代码位置 | 主要参数 |
|------|------|----------|------|----------|----------|
| POST | /api/v1/chat/completions | OpenAI标准对话接口 | 是 | `pages/api/v1/chat/completions.ts:handler` | messages, model, stream |
| POST | /api/v2/chat/completions | OpenAI标准对话接口v2 | 是 | `pages/api/v2/chat/completions.ts:handler` | messages, model, stream |
| POST | /api/v1/audio/transcriptions | 音频转录 | 是 | `pages/api/v1/audio/transcriptions.ts:handler` | file, model |

---

## 快速查找指南

### 修改接口步骤

1. 在上面的表格中找到目标接口
2. 查看"代码位置"列，找到文件和函数名
3. 使用编辑器打开对应文件
4. 定位到handler函数进行修改

### 了解接口详细参数

1. 找到代码位置（例如：`pages/api/core/app/create.ts:handler`）
2. 打开文件查看类型定义（通常在文件开头）
3. 查看请求参数的TypeScript类型定义
4. 查看handler函数中的验证逻辑和注释

### 接口认证说明

FastGPT使用两种认证方式：

1. **JWT Token认证**: 用于Web应用，通过Cookie或Authorization头传递
2. **API Key认证**: 用于外部调用，通过Authorization头传递，格式：`Bearer fastgpt-xxxxx`

大部分接口同时支持两种认证方式，通过`authCert`、`authToken`、`authApiKey`等函数实现。

### NextJS API Routes说明

FastGPT基于NextJS，API路径与文件路径直接对应：

- 文件路径：`projects/app/src/pages/api/core/app/create.ts`
- 对应接口：`POST /api/core/app/create`
- 动态路由：`[id].ts` 对应 `:id` 参数
- 通配路由：`[...path].ts` 对应多级路径

## 常用接口快速链接

### 应用相关
- **创建应用**: `POST /api/core/app/create` → `pages/api/core/app/create.ts:handler`
- **获取应用列表**: `POST /api/core/app/list` → `pages/api/core/app/list.ts:handler`
- **更新应用**: `POST /api/core/app/update` → `pages/api/core/app/update.ts:handler`
- **删除应用**: `POST /api/core/app/del` → `pages/api/core/app/del.ts:handler`

### 对话相关
- **初始化对话**: `GET /api/core/chat/init` → `pages/api/core/chat/init.ts:handler`
- **OpenAI标准接口**: `POST /api/v1/chat/completions` → `pages/api/v1/chat/completions.ts:handler`
- **获取对话历史**: `POST /api/core/chat/getHistories` → `pages/api/core/chat/getHistories.ts:handler`

### 知识库相关
- **创建知识库**: `POST /api/core/dataset/create` → `pages/api/core/dataset/create.ts:handler`
- **插入数据**: `POST /api/core/dataset/data/insertData` → `pages/api/core/dataset/data/insertData.ts:handler`
- **搜索测试**: `POST /api/core/dataset/searchTest` → `pages/api/core/dataset/searchTest.ts:handler`

### 用户认证
- **密码登录**: `POST /api/support/user/account/loginByPassword` → `pages/api/support/user/account/loginByPassword.ts:handler`
- **Token登录**: `POST /api/support/user/account/tokenLogin` → `pages/api/support/user/account/tokenLogin.ts:handler`

### 文件上传
- **上传文件**: `POST /api/common/file/upload` → `pages/api/common/file/upload.ts:handler`
- **上传图片**: `POST /api/common/file/uploadImage` → `pages/api/common/file/uploadImage.ts:handler`

## 接口开发规范

### 1. 文件结构
每个API文件通常包含：
- 类型定义（Request/Response类型）
- handler函数（主要业务逻辑）
- 导出NextAPI包装的handler
- 可选的config配置（如bodyParser、responseLimit）

### 2. 认证流程
```typescript
// 示例：使用authApp进行应用权限认证
const { teamId, tmbId, app } = await authApp({
  req,
  authToken: true,    // 支持Token认证
  authApiKey: true,   // 支持API Key认证
  appId,
  per: ReadPermissionVal  // 所需权限级别
});
```

### 3. 错误处理
所有接口都通过Promise.reject返回错误，错误会被NextAPI中间件统一处理。

### 4. 数据库操作
使用Mongoose进行MongoDB操作，支持事务（mongoSessionRun）。

## 技术栈说明

- **框架**: NextJS 13+ (App Router)
- **语言**: TypeScript
- **数据库**: MongoDB (Mongoose ORM)
- **认证**: JWT + API Key
- **中间件**: NextAPI包装器（统一错误处理、日志记录）
- **文件上传**: Multer
- **向量数据库**: PostgreSQL (pgvector) / Milvus

## 相关文档

- [NextJS API Routes文档](https://nextjs.org/docs/api-routes/introduction)
- [FastGPT开发文档](../../README.md)
- [认证系统说明](./认证系统.md)
- [数据库Schema](./数据库Schema.md)
