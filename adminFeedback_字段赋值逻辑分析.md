# adminFeedback 字段赋值逻辑分析

## 概述

`adminFeedback` 是聊天记录中用于存储**管理员标记**的字段，允许管理员将 AI 回复标记到知识库中，用于优化和改进 AI 的回答质量。

---

## 数据结构

### AdminFbkType 类型定义

```typescript
export type AdminFbkType = {
  feedbackDataId: string;    // 标记数据 ID
  datasetId: string;         // 数据集 ID
  collectionId: string;      // 集合 ID
  q: string;                 // 问题（用户输入）
  a?: string;                // 答案（AI 回复）
};
```

### 数据库 Schema

```typescript
adminFeedback: {
  type: {
    datasetId: String,
    collectionId: String,
    dataId: String,
    q: String,
    a: String
  }
}
```

---

## 赋值场景

### 唯一赋值入口：管理员标记功能

`adminFeedback` 字段**只有一个赋值场景**：管理员通过标记功能将 AI 回复添加到知识库。

---

## 完整赋值流程

### 1. 用户触发标记操作

#### 触发条件
- `showMarkIcon` 为 `true`（显示标记图标）
- 消息类型为 `AI` (`chat.obj === ChatRoleEnum.AI`)
- 管理员权限

#### 触发位置
```typescript
// ChatBox/index.tsx
const onMark = useMemoizedFn((chat: ChatSiteItemType, q = '') => {
  if (!showMarkIcon || chat.obj !== ChatRoleEnum.AI) return;

  return () => {
    if (!chat.dataId) return;

    if (chat.adminFeedback) {
      // 已有标记，编辑现有标记
      setAdminMarkData({
        dataId: chat.dataId,
        datasetId: chat.adminFeedback.datasetId,
        collectionId: chat.adminFeedback.collectionId,
        feedbackDataId: chat.adminFeedback.feedbackDataId,
        q: chat.adminFeedback.q || q || '',
        a: chat.adminFeedback.a
      });
    } else {
      // 新建标记
      setAdminMarkData({
        dataId: chat.dataId,
        q,
        a: formatChatValue2InputType(chat.value).text
      });
    }
  };
});
```

---

### 2. 打开标记选择弹窗

```typescript
{!!adminMarkData && (
  <SelectMarkCollection
    adminMarkData={adminMarkData}
    setAdminMarkData={(e) => setAdminMarkData({ ...e, dataId: adminMarkData.dataId })}
    onClose={() => setAdminMarkData(undefined)}
    onSuccess={(adminFeedback) => {
      // 保存标记
      updateChatAdminFeedback({
        appId,
        chatId,
        dataId: adminMarkData.dataId,
        ...adminFeedback
      });

      // 更新本地状态
      setChatRecords((state) =>
        state.map((chatItem) =>
          chatItem.dataId === adminMarkData.dataId
            ? {
                ...chatItem,
                adminFeedback
              }
            : chatItem
        )
      );

      // 如果存在用户反馈，同时关闭
      if (readFeedbackData && chatId && appId) {
        updateChatUserFeedback({
          appId,
          chatId,
          dataId: readFeedbackData.dataId,
          userBadFeedback: undefined
        });
        setChatRecords((state) =>
          state.map((chatItem) =>
            chatItem.dataId === readFeedbackData.dataId
              ? { ...chatItem, userBadFeedback: undefined }
              : chatItem
          )
        );
        setReadFeedbackData(undefined);
      }
    }}
  />
)}
```

---

### 3. 选择数据集和集合

**SelectMarkCollection 组件流程**：

#### 步骤 1: 选择数据集和集合
```typescript
<FilesCascader value={cascaderValue} onChange={handleCascaderChange} />
```

管理员通过级联选择器选择：
- 数据集 (`datasetId`)
- 集合 (`collectionId`)
- 或选择"不加入知识库" (`noKnowledgeBase`)

#### 步骤 2: 选择评测数据集（可选）
```typescript
<EvaluationDatasetSelector
  value={selectedEvaluationDataset}
  onChange={handleEvaluationDatasetChange}
/>
```

如果有评测权限，可以选择评测数据集。

#### 步骤 3: 确认并输入数据
```typescript
const handleConfirm = useCallback(() => {
  if (
    (adminMarkData.datasetId && adminMarkData.collectionId) ||
    (selectedEvaluationDataset && selectedEvaluationDataset !== 'null')
  ) {
    // 打开输入数据模态框
    setShowInputDataModal(true);
  }
}, [adminMarkData.datasetId, adminMarkData.collectionId, selectedEvaluationDataset]);
```

#### 步骤 4: 编辑问题和答案
```typescript
<InputDataModal
  collectionId={adminMarkData.collectionId || ''}
  evaluationDatasetId={selectedEvaluationDataset === 'null' ? '' : selectedEvaluationDataset}
  dataId={adminMarkData.feedbackDataId}
  defaultValue={{
    q: adminMarkData.q,
    a: adminMarkData.a
  }}
  onSuccess={(data) => {
    if (!data.q || !adminMarkData.datasetId || !adminMarkData.collectionId || !data.dataId) {
      return onClose();
    }

    onSuccess({
      feedbackDataId: data.dataId,
      datasetId: adminMarkData.datasetId,
      collectionId: adminMarkData.collectionId,
      q: data.q,
      a: data.a
    });
    onClose();
  }}
/>
```

管理员可以编辑：
- **问题 (q)**: 默认为上一条用户消息的内容
- **答案 (a)**: 默认为当前 AI 回复的内容
- **数据 ID (dataId)**: 自动生成或已存在的数据 ID

---

### 4. 调用 API 保存到数据库

#### API 端点
```
POST /api/core/chat/feedback/adminUpdate
```

#### 请求参数 (AdminUpdateFeedbackParams)
```typescript
{
  appId: string;          // 应用 ID
  chatId: string;         // 聊天 ID
  dataId: string;         // 聊天记录 ID
  datasetId: string;      // 数据集 ID
  feedbackDataId: string; // 标记数据 ID
  q: string;              // 问题
  a: string;              // 答案
}
```

#### API 实现
```typescript
// projects/app/src/pages/api/core/chat/feedback/adminUpdate.ts
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    const { appId, chatId, dataId, datasetId, feedbackDataId, q, a } = req.body;

    // 参数验证
    if (!dataId || !datasetId || !feedbackDataId || !q) {
      throw new Error('missing parameter');
    }

    // 权限验证
    await authChatCrud({
      req,
      authToken: true,
      authApiKey: true,
      appId,
      chatId
    });

    // 更新数据库
    await MongoChatItem.findOneAndUpdate(
      {
        appId,
        chatId,
        dataId
      },
      {
        adminFeedback: {
          datasetId,
          dataId: feedbackDataId,
          q,
          a
        }
      }
    );

    jsonRes(res);
  } catch (err) {
    jsonRes(res, {
      code: 500,
      error: err
    });
  }
}
```

#### 数据库操作
```typescript
await MongoChatItem.findOneAndUpdate(
  {
    appId,
    chatId,
    dataId
  },
  {
    $set: {
      adminFeedback: {
        datasetId,
        dataId: feedbackDataId,
        q,
        a
      }
    }
  }
);
```

---

### 5. 更新前端状态

```typescript
// 更新本地聊天记录
setChatRecords((state) =>
  state.map((chatItem) =>
    chatItem.dataId === adminMarkData.dataId
      ? {
          ...chatItem,
          adminFeedback  // 设置 adminFeedback
        }
      : chatItem
  )
);
```

---

## UI 展示

### 显示标记内容

当 `adminFeedback` 存在时，在 AI 消息下方显示标记内容：

```typescript
{showMarkIcon && item.adminFeedback && (
  <Box fontSize={'sm'}>
    <ChatBoxDivider
      icon="core/app/markLight"
      text={t('common:core.chat.Admin Mark Content')}
    />
    <Box whiteSpace={'pre-wrap'}>
      <Box color={'black'}>{item.adminFeedback.q}</Box>
      <Box color={'myGray.600'}>{item.adminFeedback.a}</Box>
    </Box>
  </Box>
)}
```

**显示内容**：
- 问题 (`adminFeedback.q`)
- 答案 (`adminFeedback.a`)

---

## 使用场景

### 1. 知识库优化
- 将优秀的 AI 回复添加到知识库
- 提高未来类似问题的回答质量

### 2. 质量控制
- 管理员审核和标记高质量对话
- 建立标准答案库

### 3. 数据集训练
- 收集真实对话数据
- 用于模型微调和评估

### 4. 评测数据集
- 将对话添加到评测数据集
- 用于自动化测试和评估

---

## 权限要求

### 必需权限
1. **聊天管理权限** (`authChatCrud`)
   - 需要身份验证 (`authToken: true`)
   - 需要 API 密钥验证 (`authApiKey: true`)
   - 必须是应用的所有者或有管理权限

2. **评测权限** (可选)
   - `hasEvaluationCreatePer`: 创建评测的权限
   - 用于选择评测数据集

---

## 相关 API

### 1. 更新管理员标记
```typescript
updateChatAdminFeedback(data: AdminUpdateFeedbackParams)
```

### 2. 获取聊天记录（包含 adminFeedback）
```typescript
// 查询字段包含 adminFeedback
'dataId obj value adminFeedback userGoodFeedback userBadFeedback time hideInUI durationSeconds'
```

### 3. 导出聊天记录（包含 adminFeedback）
```typescript
// 导出时包含 adminFeedback 字段
adminFeedback: 1
```

---

## 注意事项

### ⚠️ 重要限制

1. **仅 AI 消息可标记**
   - 用户消息不能被标记
   - 只有 `obj === ChatRoleEnum.AI` 的消息才能有 `adminFeedback`

2. **唯一赋值入口**
   - `adminFeedback` 只能通过管理员标记功能赋值
   - 没有其他自动或批量赋值的场景

3. **覆盖式更新**
   - 每次标记会完全覆盖之前的 `adminFeedback`
   - 不会保留历史标记记录

4. **数据一致性**
   - 标记的数据必须存在于指定的数据集和集合中
   - `feedbackDataId` 必须是有效的数据 ID

5. **权限验证**
   - 所有操作都需要通过权限验证
   - 防止未授权的标记操作

---

## 完整流程图

```
管理员点击标记按钮
  ↓
onMark() 被调用
  ↓
打开 SelectMarkCollection 弹窗
  ↓
选择数据集和集合
  ↓
选择评测数据集（可选）
  ↓
点击确认按钮
  ↓
打开 InputDataModal 编辑数据
  ↓
编辑问题和答案
  ↓
点击保存
  ↓
调用 updateChatAdminFeedback API
  ↓
API 验证权限和参数
  ↓
更新数据库 (MongoChatItem.findOneAndUpdate)
  ↓
返回成功
  ↓
更新前端状态 (setChatRecords)
  ↓
UI 显示标记内容
```

---

## 总结

`adminFeedback` 字段是 FastGPT 中用于**管理员标记和知识库优化**的核心功能：

- **唯一赋值场景**: 管理员通过标记功能手动赋值
- **赋值流程**: 选择数据集 → 编辑内容 → 保存到数据库
- **权限要求**: 需要聊天管理权限和评测权限（可选）
- **UI 展示**: 在 AI 消息下方显示标记的问题和答案
- **用途**: 知识库优化、质量控制、数据集训练、评测

这个功能是 FastGPT 实现人机协作和持续改进的重要机制！
