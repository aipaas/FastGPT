# 独立文档解析 API 设计文档

## 1. 概述

**目标**：提供一个独立的文档解析 API，供外部系统通过 API Key 调用，上传文件后返回解析的文本和图片 URL，不依赖知识库。

**核心特性**：
- 轻量无状态，一次请求完成
- 支持多种文档格式（txt/md/html/pdf/doc/docx/ppt/pptx/xlsx/csv）
- 返回原始文本 + 图片 URL 列表
- 图片临时存储（24小时有效期）
- 通过 API Key 鉴权

## 2. API 设计

### 2.1 端点

```
POST /api/v1/file/parse
```

### 2.2 请求格式

**Content-Type**: `multipart/form-data`

**Headers**:
```
Authorization: Bearer <apiKey>
```

**Body**:
```
file: <binary>              # 必填，上传的文件
customPdfParse: boolean     # 可选，是否使用自定义 PDF 解析服务（doc2x/textin）
getFormatText: boolean      # 可选，是否返回格式化文本（默认 true）
```

### 2.3 响应格式

**成功响应** (200):
```json
{
  "code": 200,
  "data": {
    "filename": "example.pdf",
    "extension": "pdf",
    "rawText": "解析出的原始文本...",
    "images": [
      {
        "index": 0,
        "url": "https://s3.../temp/xxx.jpg",
        "expiresAt": "2026-03-27T11:11:02.017Z"
      }
    ]
  }
}
```

**错误响应**:
```json
{
  "code": 500,
  "statusText": "File parsing failed",
  "message": "Unsupported file type: .unknown"
}
```

### 2.4 支持的文件类型

| 类型 | 扩展名 | 解析方式 |
|------|--------|----------|
| 文本 | txt, md | 直接读取 |
| HTML | html | cheerio 解析 |
| PDF | pdf | 系统解析 / 自定义服务 |
| Word | doc, docx | 自定义服务（doc2x） |
| PPT | ppt, pptx | 自定义服务（doc2x） |
| Excel | xlsx | xlsx 库 |
| CSV | csv | papaparse |

## 3. 技术实现

### 3.1 文件路径

```
projects/app/src/pages/api/v1/file/parse.ts
```

### 3.2 核心流程

```
1. 接收文件上传（multer）
2. API Key 鉴权
3. 频率限制检查
4. 调用 readS3FileContentByBuffer 解析
5. 图片上传到 S3 临时目录（24h 过期）
6. 返回文本 + 图片 URL
7. 清理临时文件
```

### 3.3 伪代码实现

```typescript
import { NextAPI } from '@/service/middleware/entry';
import { multer } from '@fastgpt/service/common/file/multer';
import { readS3FileContentByBuffer } from '@fastgpt/service/common/file/read/utils';
import { authApiKey } from '@fastgpt/service/support/permission/auth/common';
import { addDays } from 'date-fns';

async function handler(req: NextApiRequest) {
  const filepaths: string[] = [];

  try {
    // 1. 解析上传文件
    const result = await multer.resolveFormData({
      request: req,
      maxFileSize: global.feConfigs.uploadFileMaxSize
    });
    filepaths.push(result.fileMetadata.path);

    // 2. API Key 鉴权
    const { teamId, tmbId } = await authApiKey({
      req,
      authApiKey: true
    });

    // 3. 频率限制（可选）
    await authFrequencyLimit({
      eventId: `${tmbId}-parse-file`,
      maxAmount: 100,
      expiredTime: addSeconds(new Date(), 60)
    });

    // 4. 读取文件 buffer
    const buffer = await fs.promises.readFile(result.fileMetadata.path);
    const extension = path.extname(result.fileMetadata.originalname)
      .toLowerCase()
      .replace('.', '');

    // 5. 调用核心解析函数
    const { rawText, imageList } = await readS3FileContentByBuffer({
      teamId,
      tmbId,
      extension,
      buffer,
      encoding: 'utf-8',
      customPdfParse: result.data.customPdfParse || false,
      getFormatText: result.data.getFormatText !== false,
      imageKeyOptions: {
        prefix: `temp/${teamId}/${getNanoid()}`,
        expiredTime: addDays(new Date(), 1) // 24小时
      },
      filename: result.fileMetadata.originalname
    });

    // 6. 返回结果
    return {
      filename: result.fileMetadata.originalname,
      extension,
      rawText,
      images: imageList?.map((img, index) => ({
        index,
        url: img.url,
        expiresAt: addDays(new Date(), 1)
      })) || []
    };

  } finally {
    multer.clearDiskTempFiles(filepaths);
  }
}

export const config = {
  api: {
    bodyParser: false,
    responseLimit: '100mb'
  }
};

export default NextAPI(handler);
```

## 4. 鉴权和安全

### 4.1 API Key 鉴权

复用现有的 `authApiKey` 函数：
- 从 `Authorization: Bearer <apiKey>` header 中提取
- 验证 API Key 有效性
- 获取对应的 teamId 和 tmbId

### 4.2 频率限制

```typescript
await authFrequencyLimit({
  eventId: `${tmbId}-parse-file`,
  maxAmount: 100,  // 每分钟最多 100 次
  expiredTime: addSeconds(new Date(), 60)
});
```

### 4.3 文件大小限制

- 默认：`global.feConfigs.uploadFileMaxSize`（通常 500MB）
- 可通过配置调整

### 4.4 安全考虑

- 临时文件立即清理（finally 块）
- 图片 URL 带过期时间（24小时）
- 不支持的文件类型直接拒绝
- 防止路径遍历攻击（multer 自动处理）

## 5. 错误处理

### 5.1 常见错误

| 错误码 | 场景 | 返回信息 |
|--------|------|----------|
| 401 | API Key 无效 | `Invalid API Key` |
| 413 | 文件过大 | `File too large. Maximum size: 500MB` |
| 415 | 不支持的文件类型 | `Unsupported file type: .xyz` |
| 429 | 频率限制 | `Too many requests` |
| 500 | 解析失败 | `File parsing failed: <reason>` |

### 5.2 错误响应格式

```json
{
  "code": 500,
  "statusText": "File parsing failed",
  "message": "详细错误信息"
}
```

## 6. 图片处理

### 6.1 图片存储路径

```
s3://bucket/temp/{teamId}/{randomId}/{uuid}.jpg
```

### 6.2 过期策略

- 存储时设置 `expiredTime: addDays(new Date(), 1)`
- S3 生命周期策略自动清理过期文件
- 返回的 URL 中包含过期时间信息

### 6.3 图片格式

支持的图片格式（从 PDF/Word 中提取）：
- jpg/jpeg
- png
- webp
- gif

## 7. 测试用例

### 7.1 基础测试

```bash
# 测试 PDF 解析
curl -X POST http://localhost:3000/api/v1/file/parse \
  -H "Authorization: Bearer <apiKey>" \
  -F "file=@test.pdf"

# 测试自定义 PDF 解析
curl -X POST http://localhost:3000/api/v1/file/parse \
  -H "Authorization: Bearer <apiKey>" \
  -F "file=@test.pdf" \
  -F "customPdfParse=true"
```

### 7.2 边界测试

- 空文件
- 超大文件（>500MB）
- 不支持的文件类型
- 损坏的文件
- 无 API Key
- 无效 API Key

## 8. 实现清单

- [x] 创建 `/api/v1/file/parse.ts`
- [x] 实现文件上传和解析逻辑
- [x] 添加 API Key 鉴权
- [x] 添加频率限制
- [x] 处理图片上传到临时目录
- [x] 错误处理和日志
- [ ] 编写单元测试
- [ ] 更新 API 文档
- [ ] 添加国际化文本

 使用示例：
  curl -X POST http://localhost:3000/api/v1/file/parse \
    -H "Authorization: Bearer <apiKey>" \
    -F "file=@document.pdf" \
    -F "customPdfParse=true"

  返回格式：
  {
    "filename": "document.pdf",
    "extension": "pdf",
    "rawText": "解析的文本内容...",
    "images": [
      {
        "index": 0,
        "url": "https://s3.../temp/xxx.jpg",
        "expiresAt": "2026-03-27T11:15:48.300Z"
      }
    ]
  }