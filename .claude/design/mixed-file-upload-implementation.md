# 混合文件上传设计文档

## 1. 概述

**目标**：扩展知识库文件上传功能，支持在同一界面同时上传文档和图片，后端自动识别文件类型并路由到相应的处理流程。

**核心原则**：
- 用户体验：单一上传界面，无需手动区分文件类型
- 自动识别：后端通过文件扩展名自动分类
- 独立处理：文档和图片使用各自的 Collection 和训练队列
- 复用逻辑：最大化复用现有的文件处理代码

## 2. 技术方案

### 2.1 整体架构

```
前端上传界面
    ↓
   [选择多个文件：doc, pdf, jpg, png, ...]
    ↓
后端 API: /api/core/dataset/collection/create/mixed
    ↓
文件类型检测（基于扩展名）
    ↓
    ├─→ 文档文件组 → 创建 file Collection → 文档解析训练队列
    │                                      ↓
    │                              TrainingModeEnum.parse/chunk/qa
    │
    └─→ 图片文件组 → 创建 images Collection → VLM图片理解训练队列
                                           ↓
                                   TrainingModeEnum.imageParse
```

### 2.2 文件类型识别

**使用现有常量**：
- `imageFileType`: `.jpg, .jpeg, .png, .gif, .bmp, .webp, ...`
- `documentFileType`: `.txt, .doc, .docx, .csv, .xlsx, .pdf, .md, .html, .ppt, .pptx`

**识别函数**：复用 `parseUrlToFileType` 或创建专用分类函数

```typescript
import { imageFileType, documentFileType } from '@fastgpt/global/common/file/constants';

const classifyFilesByType = (files: FileMetadata[]): {
  imageFiles: FileMetadata[];
  documentFiles: FileMetadata[];
  unsupportedFiles: FileMetadata[];
} => {
  const imageExts = imageFileType.split(', ').map(ext => ext.replace('.', ''));
  const docExts = documentFileType.split(', ').map(ext => ext.replace('.', ''));

  const imageFiles: FileMetadata[] = [];
  const documentFiles: FileMetadata[] = [];
  const unsupportedFiles: FileMetadata[] = [];

  files.forEach(file => {
    const ext = path.extname(file.filename).toLowerCase().replace('.', '');
    if (imageExts.includes(ext)) {
      imageFiles.push(file);
    } else if (docExts.includes(ext)) {
      documentFiles.push(file);
    } else {
      unsupportedFiles.push(file);
    }
  });

  return { imageFiles, documentFiles, unsupportedFiles };
};
```

## 3. API 设计

### 3.1 新建端点

**路径**：`/api/core/dataset/collection/create/mixed`

**请求参数**（FormData）：
- `datasetId`: string - 知识库ID
- `parentId`: string (可选) - 父集合ID
- `files`: File[] - 上传的文件列表
- `collectionNamePrefix`: string (可选) - 集合名称前缀

**响应格式**：
```typescript
type MixedUploadResponse = {
  success: boolean;
  results: {
    documents?: {
      collectionId: string;
      collectionName: string;
      fileCount: number;
      insertResults: any[];
    };
    images?: {
      collectionId: string;
      collectionName: string;
      fileCount: number;
      insertResults: any[];
    };
  };
  errors?: {
    unsupportedFiles?: string[];
    vlmNotConfigured?: boolean;
    message?: string;
  };
};
```

### 3.2 实现伪代码

```typescript
async function handler(req: ApiRequestProps): Promise<MixedUploadResponse> {
  const filepaths: string[] = [];

  try {
    // 1. 解析上传的文件
    const result = await multer.resolveMultipleFormData({
      request: req,
      maxFileSize: global.feConfigs.uploadFileMaxSize
    });
    filepaths.push(...result.fileMetadata.map(item => item.path));

    const { parentId, datasetId, collectionNamePrefix } = result.data;

    // 2. 权限验证
    const { dataset, teamId, tmbId } = await authDataset({
      datasetId,
      per: WritePermissionVal,
      req,
      authToken: true,
      authApiKey: true
    });

    // 3. 频率限制
    const planStatus = await getTeamPlanStatus({ teamId });
    await authFrequencyLimit({
      eventId: `${tmbId}-uploadfile`,
      maxAmount: planStatus.standardConstants?.maxUploadFileCount || global.feConfigs.uploadFileMaxAmount,
      expiredTime: addSeconds(new Date(), 30),
      num: result.fileMetadata.length
    });

    // 4. 文件分类
    const { imageFiles, documentFiles, unsupportedFiles } = classifyFilesByType(result.fileMetadata);

    // 5. 提前验证：如果有图片但没有VLM模型，直接拒绝
    if (imageFiles.length > 0 && !dataset.vlmModel) {
      return Promise.reject(
        i18nT('file:Image_dataset_requires_VLM_model_to_be_configured')
      );
    }

    const results: MixedUploadResponse['results'] = {};
    const errors: MixedUploadResponse['errors'] = {};

    // 6. 处理文档文件
    if (documentFiles.length > 0) {
      const docResult = await processDocumentFiles({
        files: documentFiles,
        dataset,
        parentId,
        teamId,
        tmbId,
        datasetId,
        collectionName: collectionNamePrefix ? `${collectionNamePrefix}-documents` : 'Documents'
      });
      results.documents = docResult;
    }

    // 7. 处理图片文件
    if (imageFiles.length > 0) {
      const imgResult = await processImageFiles({
        files: imageFiles,
        dataset,
        parentId,
        teamId,
        tmbId,
        datasetId,
        collectionName: collectionNamePrefix ? `${collectionNamePrefix}-images` : 'Images'
      });
      results.images = imgResult;
    }

    // 8. 记录不支持的文件
    if (unsupportedFiles.length > 0) {
      errors.unsupportedFiles = unsupportedFiles.map(f => f.filename);
    }

    return {
      success: true,
      results,
      errors: Object.keys(errors).length > 0 ? errors : undefined
    };

  } catch (error) {
    return Promise.reject(error);
  } finally {
    multer.clearDiskTempFiles(filepaths);
  }
}
```

### 3.3 文档处理函数

```typescript
async function processDocumentFiles({
  files,
  dataset,
  parentId,
  teamId,
  tmbId,
  datasetId,
  collectionName
}: {
  files: FileMetadata[];
  dataset: any;
  parentId?: string;
  teamId: string;
  tmbId: string;
  datasetId: string;
  collectionName: string;
}) {
  // 复用现有的文档上传逻辑
  // 参考: projects/app/src/pages/api/core/dataset/collection/create/custom/fileId.ts

  // 1. 上传文件到S3
  const fileIds = await Promise.all(
    files.map(async (file) => {
      const filename = path.basename(file.filename);
      const { fileKey } = getFileS3Key.dataset({ datasetId, filename });
      // ... S3上传逻辑
      return fileKey;
    })
  );

  // 2. 创建集合并插入数据
  const { collectionId, insertResults } = await createCollectionAndInsertData({
    dataset,
    fileIds,
    createCollectionParams: {
      parentId,
      teamId,
      tmbId,
      datasetId,
      type: DatasetCollectionTypeEnum.file,
      name: collectionName,
      trainingType: DatasetCollectionDataProcessModeEnum.parse, // 根据文件类型选择
      metadata: {}
    }
  });

  return {
    collectionId,
    collectionName,
    fileCount: files.length,
    insertResults
  };
}
```

### 3.4 图片处理函数

```typescript
async function processImageFiles({
  files,
  dataset,
  parentId,
  teamId,
  tmbId,
  datasetId,
  collectionName
}: {
  files: FileMetadata[];
  dataset: any;
  parentId?: string;
  teamId: string;
  tmbId: string;
  datasetId: string;
  collectionName: string;
}) {
  // 复用现有的图片上传逻辑
  // 参考: projects/app/src/pages/api/core/dataset/collection/create/images.ts

  // 1. 上传图片到S3
  const imageIds = await Promise.all(
    files.map(async (file) => {
      const filename = path.basename(file.filename);
      const { fileKey } = getFileS3Key.dataset({ datasetId, filename });
      return uploadImage2S3Bucket('private', {
        base64Img: (await fs.promises.readFile(file.path)).toString('base64'),
        uploadKey: fileKey,
        mimetype: file.mimetype,
        filename,
        expiredTime: addDays(new Date(), 7)
      });
    })
  );

  // 2. 创建集合并插入数据
  const { collectionId, insertResults } = await createCollectionAndInsertData({
    dataset,
    imageIds,
    createCollectionParams: {
      parentId,
      teamId,
      tmbId,
      datasetId,
      type: DatasetCollectionTypeEnum.images,
      name: collectionName,
      trainingType: DatasetCollectionDataProcessModeEnum.imageParse
    }
  });

  return {
    collectionId,
    collectionName,
    fileCount: files.length,
    insertResults
  };
}
```

## 4. 错误处理

### 4.1 VLM模型未配置

**检测时机**：在文件分类后、处理前

```typescript
if (imageFiles.length > 0 && !dataset.vlmModel) {
  return Promise.reject({
    code: 'VLM_NOT_CONFIGURED',
    message: i18nT('file:Image_dataset_requires_VLM_model_to_be_configured')
  });
}
```

**前端处理**：显示友好提示，引导用户配置VLM模型

### 4.2 部分文件类型不支持

**处理策略**：继续处理支持的文件，返回结果中标记不支持的文件

```typescript
if (unsupportedFiles.length > 0) {
  errors.unsupportedFiles = unsupportedFiles.map(f => f.filename);
}
```

**前端处理**：显示警告信息，列出未处理的文件

### 4.3 部分文件处理失败

**处理策略**：
- 文档处理失败：尝试继续处理图片
- 图片处理失败：尝试继续处理文档
- 记录错误日志，返回部分成功的结果

```typescript
try {
  results.documents = await processDocumentFiles(...);
} catch (error) {
  addLog.error('Document processing failed', { error });
  errors.documentError = getErrText(error);
}

try {
  results.images = await processImageFiles(...);
} catch (error) {
  addLog.error('Image processing failed', { error });
  errors.imageError = getErrText(error);
}
```

### 4.4 文件上传限制

**继续使用现有限制**：
- 单个文件大小：`global.feConfigs.uploadFileMaxSize`
- 文件数量频率限制：`planStatus.standardConstants?.maxUploadFileCount`

## 5. 前端适配

### 5.1 文件选择器配置

```typescript
// 原有配置
accept: '.txt,.doc,.docx,.csv,.xlsx,.pdf,.md,.html,.ppt,.pptx'

// 新配置：合并文档和图片类型
accept: '.txt,.doc,.docx,.csv,.xlsx,.pdf,.md,.html,.ppt,.pptx,.jpg,.jpeg,.png,.gif,.bmp,.webp,...'
```

### 5.2 上传前预览

**建议添加**：
- 显示选中文件列表
- 按类型分组展示（文档/图片）
- 显示每种类型的文件数量

### 5.3 上传进度反馈

```typescript
上传中... (15个文件)
- 文档: 10个
- 图片: 5个
```

### 5.4 结果展示

```typescript
上传完成！
✓ 文档集合 "Documents": 10个文件已处理
✓ 图片集合 "Images": 5个文件已处理
⚠ 不支持的文件: test.unknown
```

## 6. 数据库影响

### 6.1 Collection记录

**文档集合**：
```json
{
  "_id": "...",
  "type": "file",
  "name": "Documents",
  "trainingType": "parse",
  "parentId": "...",
  "datasetId": "..."
}
```

**图片集合**：
```json
{
  "_id": "...",
  "type": "images",
  "name": "Images",
  "trainingType": "imageParse",
  "parentId": "...",
  "datasetId": "..."
}
```

### 6.2 训练队列

**文档数据**：
```json
{
  "mode": "parse", // 或 chunk, qa
  "vectorModel": "...",
  "agentModel": "...",
  "datasetId": "...",
  "collectionId": "...",
  "data": [{ /* 文档数据 */ }]
}
```

**图片数据**：
```json
{
  "mode": "imageParse",
  "vlmModel": "...",
  "vectorModel": "...",
  "datasetId": "...",
  "collectionId": "...",
  "data": [{ "imageId": "..." }]
}
```

## 7. 测试策略

### 7.1 单元测试

1. **文件分类函数测试**
   - 正确识别文档文件
   - 正确识别图片文件
   - 正确识别不支持的文件
   - 混合文件分类

2. **VLM配置检查测试**
   - VLM已配置，允许上传图片
   - VLM未配置，拒绝上传图片
   - 仅上传文档时，不检查VLM

### 7.2 集成测试

1. **纯文档上传**
   - 上传3个PDF → 创建1个file集合
   - 验证训练队列mode为parse

2. **纯图片上传**
   - 上传5个JPG → 创建1个images集合
   - 验证训练队列mode为imageParse
   - 验证VLM模型配置检查

3. **混合上传**
   - 上传2个PDF + 3个PNG → 创建2个集合
   - 验证各自的训练队列
   - 验证返回结果包含两部分

4. **包含不支持文件**
   - 上传2个PDF + 1个.unknown → PDF正常处理
   - 验证errors中包含unsupportedFiles

5. **VLM未配置场景**
   - 上传1个PDF + 1个JPG → 整体失败
   - 验证错误信息为VLM_NOT_CONFIGURED

### 7.3 边界测试

1. **空文件列表**
2. **超大文件**
3. **超过数量限制**
4. **权限不足**
5. **并发上传**

## 8. 实现清单

### 8.1 后端任务

- [ ] 创建 `/api/core/dataset/collection/create/mixed.ts`
- [ ] 实现 `classifyFilesByType` 函数
- [ ] 实现 `processDocumentFiles` 函数
- [ ] 实现 `processImageFiles` 函数
- [ ] 添加VLM配置提前检查
- [ ] 添加错误处理和日志
- [ ] 编写单元测试
- [ ] 编写集成测试

### 8.2 前端任务

- [ ] 扩展文件选择器accept配置
- [ ] 添加文件分组预览
- [ ] 实现上传进度显示
- [ ] 实现结果展示（成功/失败/警告）
- [ ] 添加VLM未配置的友好提示
- [ ] 更新相关文档

### 8.3 国际化

- [ ] 添加相关提示文本的翻译
  - `file:mixed_upload_success`
  - `file:documents_uploaded`
  - `file:images_uploaded`
  - `file:unsupported_files_warning`

## 9. 风险和注意事项

### 9.1 性能风险

**问题**：同时上传大量文件可能导致内存占用过高

**缓解措施**：
- 继续使用现有的文件数量限制
- 考虑分批处理：先处理文档，再处理图片
- 监控内存使用情况

### 9.2 事务一致性

**问题**：文档处理成功但图片处理失败，可能导致用户困惑

**缓解措施**：
- 清晰的错误信息，说明哪部分成功、哪部分失败
- 提供重试机制
- 考虑实现事务回滚（如果需要）

### 9.3 向后兼容

**问题**：现有代码调用原有API

**解决方案**：
- 保留原有API不变
- 新API作为额外选项
- 前端可以选择使用新API或原有API

### 9.4 VLM模型配置

**问题**：用户可能不知道需要配置VLM模型

**解决方案**：
- 在上传前检查并提示
- 提供配置指引链接
- 考虑在知识库设置页面添加提醒

## 10. 上线计划

### 10.1 阶段1：后端实现（1周）
- 实现API端点
- 编写测试
- 代码审查

### 10.2 阶段2：前端适配（3天）
- 修改文件选择器
- 实现UI反馈
- 测试用户体验

### 10.3 阶段3：测试和优化（3天）
- 集成测试
- 性能测试
- Bug修复

### 10.4 阶段4：文档和发布（2天）
- 更新用户文档
- 发布Release Notes
- 监控上线效果

## 11. 未来优化方向

1. **智能识别**：除了扩展名，增加文件内容判断
2. **批量优化**：大量文件的分批上传
3. **进度跟踪**：实时显示每个文件的处理进度
4. **预处理**：在前端进行文件压缩、格式转换
5. **断点续传**：支持上传中断后恢复
