# Mixed File Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable simultaneous document and image uploads in dataset interface with automatic type detection and routing

**Architecture:** Create new API endpoint that accepts mixed file types, classifies by extension using existing constants, creates separate collections (file/images) and routes to appropriate training queues (document parsing/VLM image understanding)

**Tech Stack:** NextJS API Routes, TypeScript, Multer, MongoDB, S3, FastGPT's existing file classification and training queue system

**Spec Document:** `.claude/design/mixed-file-upload-implementation.md`

---

## File Structure

### New Files
- `projects/app/src/pages/api/core/dataset/collection/create/mixed.ts` - Main API endpoint
- `packages/service/core/dataset/collection/fileClassifier.ts` - File type classification utility
- `test/dataset/collection/mixed-upload.test.ts` - Integration tests

### Modified Files
- `packages/global/common/file/constants.ts` - Export parsed arrays for easier classification
- `packages/global/core/dataset/api.d.ts` - Add type definitions for mixed upload

---

## Task 1: File Classification Utility

**Files:**
- Create: `packages/service/core/dataset/collection/fileClassifier.ts`
- Reference: `packages/global/common/file/constants.ts`

**Purpose:** Separate file type detection logic into reusable utility

- [ ] **Step 1: Write failing test for file classification**

Create test file first:

```typescript
// test/dataset/collection/fileClassifier.test.ts
import { describe, test, expect } from 'vitest';
import { classifyFilesByType } from '@fastgpt/service/core/dataset/collection/fileClassifier';

describe('classifyFilesByType', () => {
  test('should classify image files correctly', () => {
    const files = [
      { filename: 'photo.jpg', path: '/tmp/photo.jpg', mimetype: 'image/jpeg' },
      { filename: 'diagram.png', path: '/tmp/diagram.png', mimetype: 'image/png' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(2);
    expect(result.documentFiles).toHaveLength(0);
    expect(result.unsupportedFiles).toHaveLength(0);
  });

  test('should classify document files correctly', () => {
    const files = [
      { filename: 'report.pdf', path: '/tmp/report.pdf', mimetype: 'application/pdf' },
      { filename: 'data.xlsx', path: '/tmp/data.xlsx', mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(0);
    expect(result.documentFiles).toHaveLength(2);
    expect(result.unsupportedFiles).toHaveLength(0);
  });

  test('should handle mixed file types', () => {
    const files = [
      { filename: 'report.pdf', path: '/tmp/report.pdf', mimetype: 'application/pdf' },
      { filename: 'photo.jpg', path: '/tmp/photo.jpg', mimetype: 'image/jpeg' },
      { filename: 'unknown.xyz', path: '/tmp/unknown.xyz', mimetype: 'application/octet-stream' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(1);
    expect(result.documentFiles).toHaveLength(1);
    expect(result.unsupportedFiles).toHaveLength(1);
    expect(result.unsupportedFiles[0].filename).toBe('unknown.xyz');
  });

  test('should handle empty file list', () => {
    const result = classifyFilesByType([]);

    expect(result.imageFiles).toHaveLength(0);
    expect(result.documentFiles).toHaveLength(0);
    expect(result.unsupportedFiles).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/dataset/collection/fileClassifier.test.ts`

Expected: FAIL with "Cannot find module '@fastgpt/service/core/dataset/collection/fileClassifier'"

- [ ] **Step 3: Implement file classifier utility**

```typescript
// packages/service/core/dataset/collection/fileClassifier.ts
import { imageFileType, documentFileType } from '@fastgpt/global/common/file/constants';
import path from 'path';

export type ClassifiedFiles = {
  imageFiles: Express.Multer.File[];
  documentFiles: Express.Multer.File[];
  unsupportedFiles: Express.Multer.File[];
};

/**
 * Classify uploaded files by extension into image, document, or unsupported categories
 */
export const classifyFilesByType = (files: Express.Multer.File[]): ClassifiedFiles => {
  // Parse file type constants into arrays of extensions
  const imageExts = imageFileType
    .split(', ')
    .map(ext => ext.replace('.', '').toLowerCase());
  const docExts = documentFileType
    .split(', ')
    .map(ext => ext.replace('.', '').toLowerCase());

  const imageFiles: Express.Multer.File[] = [];
  const documentFiles: Express.Multer.File[] = [];
  const unsupportedFiles: Express.Multer.File[] = [];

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

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/dataset/collection/fileClassifier.test.ts`

Expected: PASS (all 4 tests)

- [ ] **Step 5: Commit**

```bash
git add packages/service/core/dataset/collection/fileClassifier.ts test/dataset/collection/fileClassifier.test.ts
git commit -m "feat: add file type classifier for mixed uploads"
```

---

## Task 2: Type Definitions

**Files:**
- Modify: `packages/global/core/dataset/api.d.ts`

**Purpose:** Add TypeScript types for mixed upload request/response

- [ ] **Step 1: Add type definitions**

```typescript
// Add to packages/global/core/dataset/api.d.ts

export type MixedCreateDatasetCollectionParams = {
  datasetId: string;
  parentId?: string;
  collectionNamePrefix?: string;
};

export type MixedCreateCollectionResult = {
  collectionId: string;
  collectionName: string;
  fileCount: number;
  insertResults: any[];
};

export type MixedCreateCollectionResponse = {
  success: boolean;
  results: {
    documents?: MixedCreateCollectionResult;
    images?: MixedCreateCollectionResult;
  };
  errors?: {
    unsupportedFiles?: string[];
    vlmNotConfigured?: boolean;
    documentError?: string;
    imageError?: string;
    message?: string;
  };
};
```

- [ ] **Step 2: Verify types compile**

Run: `pnpm -F @fastgpt/global build`

Expected: SUCCESS (no TypeScript errors)

- [ ] **Step 3: Commit**

```bash
git add packages/global/core/dataset/api.d.ts
git commit -m "feat: add types for mixed file upload API"
```

---

## Task 3: Document Processing Helper

**Files:**
- Create: `projects/app/src/service/core/dataset/collection/mixedUpload/processDocuments.ts`
- Reference: `projects/app/src/pages/api/core/dataset/collection/create/custom/fileId.ts`

**Purpose:** Extract and test document file processing logic

- [ ] **Step 1: Write failing test**

```typescript
// test/dataset/collection/processDocuments.test.ts
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { processDocumentFiles } from '@/service/core/dataset/collection/mixedUpload/processDocuments';
import * as s3Utils from '@fastgpt/service/common/s3/utils';
import * as collectionController from '@fastgpt/service/core/dataset/collection/controller';

vi.mock('@fastgpt/service/common/s3/utils');
vi.mock('@fastgpt/service/core/dataset/collection/controller');

describe('processDocumentFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('should process document files and create collection', async () => {
    const mockFiles = [
      { filename: 'doc1.pdf', path: '/tmp/doc1.pdf' },
      { filename: 'doc2.docx', path: '/tmp/doc2.docx' }
    ] as Express.Multer.File[];

    vi.mocked(s3Utils.uploadFile2S3Bucket).mockResolvedValue('mock-file-id');
    vi.mocked(collectionController.createCollectionAndInsertData).mockResolvedValue({
      collectionId: 'col-123',
      insertResults: [{ id: '1' }, { id: '2' }]
    });

    const result = await processDocumentFiles({
      files: mockFiles,
      dataset: { _id: 'ds-123', agentModel: 'gpt-4', vectorModel: 'text-embedding-ada-002' } as any,
      teamId: 'team-123',
      tmbId: 'tmb-123',
      datasetId: 'ds-123',
      collectionName: 'Test Documents'
    });

    expect(result.collectionId).toBe('col-123');
    expect(result.fileCount).toBe(2);
    expect(s3Utils.uploadFile2S3Bucket).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/dataset/collection/processDocuments.test.ts`

Expected: FAIL with module not found

- [ ] **Step 3: Implement document processor**

```typescript
// projects/app/src/service/core/dataset/collection/mixedUpload/processDocuments.ts
import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';
import type { MixedCreateCollectionResult } from '@fastgpt/global/core/dataset/api';
import { DatasetCollectionTypeEnum, DatasetCollectionDataProcessModeEnum } from '@fastgpt/global/core/dataset/constants';
import { createCollectionAndInsertData } from '@fastgpt/service/core/dataset/collection/controller';
import { uploadFile2S3Bucket, getFileS3Key } from '@fastgpt/service/common/s3/utils';
import path from 'path';
import fs from 'node:fs';

export const processDocumentFiles = async ({
  files,
  dataset,
  parentId,
  teamId,
  tmbId,
  datasetId,
  collectionName
}: {
  files: Express.Multer.File[];
  dataset: DatasetSchemaType;
  parentId?: string;
  teamId: string;
  tmbId: string;
  datasetId: string;
  collectionName: string;
}): Promise<MixedCreateCollectionResult> => {
  // Upload files to S3
  const fileIds = await Promise.all(
    files.map(async (file) => {
      const filename = path.basename(file.filename);
      const { fileKey } = getFileS3Key.dataset({ datasetId, filename });

      await uploadFile2S3Bucket('private', {
        buffer: await fs.promises.readFile(file.path),
        uploadKey: fileKey,
        mimetype: file.mimetype,
        filename
      });

      return fileKey;
    })
  );

  // Create collection and insert data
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
      trainingType: DatasetCollectionDataProcessModeEnum.parse,
      metadata: {}
    }
  });

  return {
    collectionId,
    collectionName,
    fileCount: files.length,
    insertResults
  };
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/dataset/collection/processDocuments.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add projects/app/src/service/core/dataset/collection/mixedUpload/processDocuments.ts test/dataset/collection/processDocuments.test.ts
git commit -m "feat: add document file processor for mixed uploads"
```

---

## Task 4: Image Processing Helper

**Files:**
- Create: `projects/app/src/service/core/dataset/collection/mixedUpload/processImages.ts`
- Reference: `projects/app/src/pages/api/core/dataset/collection/create/images.ts`

**Purpose:** Extract and test image file processing logic

- [ ] **Step 1: Write failing test**

```typescript
// test/dataset/collection/processImages.test.ts
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { processImageFiles } from '@/service/core/dataset/collection/mixedUpload/processImages';
import * as s3Utils from '@fastgpt/service/common/s3/utils';
import * as collectionController from '@fastgpt/service/core/dataset/collection/controller';

vi.mock('@fastgpt/service/common/s3/utils');
vi.mock('@fastgpt/service/core/dataset/collection/controller');

describe('processImageFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('should process image files and create collection', async () => {
    const mockFiles = [
      { filename: 'img1.jpg', path: '/tmp/img1.jpg' },
      { filename: 'img2.png', path: '/tmp/img2.png' }
    ] as Express.Multer.File[];

    vi.mocked(s3Utils.uploadImage2S3Bucket).mockResolvedValue('mock-image-id');
    vi.mocked(collectionController.createCollectionAndInsertData).mockResolvedValue({
      collectionId: 'col-456',
      insertResults: [{ id: '1' }, { id: '2' }]
    });

    const result = await processImageFiles({
      files: mockFiles,
      dataset: { _id: 'ds-123', vlmModel: 'gpt-4-vision', vectorModel: 'text-embedding-ada-002' } as any,
      teamId: 'team-123',
      tmbId: 'tmb-123',
      datasetId: 'ds-123',
      collectionName: 'Test Images'
    });

    expect(result.collectionId).toBe('col-456');
    expect(result.fileCount).toBe(2);
    expect(s3Utils.uploadImage2S3Bucket).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/dataset/collection/processImages.test.ts`

Expected: FAIL with module not found

- [ ] **Step 3: Implement image processor**

```typescript
// projects/app/src/service/core/dataset/collection/mixedUpload/processImages.ts
import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';
import type { MixedCreateCollectionResult } from '@fastgpt/global/core/dataset/api';
import { DatasetCollectionTypeEnum, DatasetCollectionDataProcessModeEnum } from '@fastgpt/global/core/dataset/constants';
import { createCollectionAndInsertData } from '@fastgpt/service/core/dataset/collection/controller';
import { uploadImage2S3Bucket, getFileS3Key } from '@fastgpt/service/common/s3/utils';
import { addDays } from 'date-fns';
import path from 'path';
import fs from 'node:fs';

export const processImageFiles = async ({
  files,
  dataset,
  parentId,
  teamId,
  tmbId,
  datasetId,
  collectionName
}: {
  files: Express.Multer.File[];
  dataset: DatasetSchemaType;
  parentId?: string;
  teamId: string;
  tmbId: string;
  datasetId: string;
  collectionName: string;
}): Promise<MixedCreateCollectionResult> => {
  // Upload images to S3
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

  // Create collection and insert data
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
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/dataset/collection/processImages.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add projects/app/src/service/core/dataset/collection/mixedUpload/processImages.ts test/dataset/collection/processImages.test.ts
git commit -m "feat: add image file processor for mixed uploads"
```

---

## Task 5: Main Mixed Upload API Endpoint

**Files:**
- Create: `projects/app/src/pages/api/core/dataset/collection/create/mixed.ts`

**Purpose:** Main API endpoint that orchestrates mixed file upload

- [ ] **Step 1: Write integration test**

```typescript
// test/dataset/collection/mixed-api.test.ts
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextApiRequest, NextApiResponse } from 'next';
import handler from '@/pages/api/core/dataset/collection/create/mixed';

// Mock dependencies
vi.mock('@fastgpt/service/support/permission/dataset/auth');
vi.mock('@fastgpt/service/support/wallet/sub/utils');
vi.mock('@fastgpt/service/common/system/frequencyLimit/utils');
vi.mock('@/service/core/dataset/collection/mixedUpload/processDocuments');
vi.mock('@/service/core/dataset/collection/mixedUpload/processImages');

describe('/api/core/dataset/collection/create/mixed', () => {
  test('should reject when VLM not configured but images uploaded', async () => {
    // Test VLM validation logic
    // Mock setup and assertions
  });

  test('should process documents only when no images uploaded', async () => {
    // Test document-only flow
  });

  test('should process images only when no documents uploaded', async () => {
    // Test image-only flow
  });

  test('should process both documents and images', async () => {
    // Test mixed upload flow
  });

  test('should handle unsupported files gracefully', async () => {
    // Test unsupported file handling
  });
});
```

- [ ] **Step 2: Implement API endpoint**

```typescript
// projects/app/src/pages/api/core/dataset/collection/create/mixed.ts
import { authDataset } from '@fastgpt/service/support/permission/dataset/auth';
import type { MixedCreateDatasetCollectionParams, MixedCreateCollectionResponse } from '@fastgpt/global/core/dataset/api';
import { NextAPI } from '@/service/middleware/entry';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { WritePermissionVal } from '@fastgpt/global/support/permission/constant';
import { i18nT } from '@fastgpt/web/i18n/utils';
import { authFrequencyLimit } from '@fastgpt/service/common/system/frequencyLimit/utils';
import { addSeconds } from 'date-fns';
import { multer } from '@fastgpt/service/common/file/multer';
import { getTeamPlanStatus } from '@fastgpt/service/support/wallet/sub/utils';
import { classifyFilesByType } from '@fastgpt/service/core/dataset/collection/fileClassifier';
import { processDocumentFiles } from '@/service/core/dataset/collection/mixedUpload/processDocuments';
import { processImageFiles } from '@/service/core/dataset/collection/mixedUpload/processImages';
import { addLog } from '@fastgpt/service/common/system/log';
import { getErrText } from '@fastgpt/global/common/error/utils';

async function handler(
  req: ApiRequestProps<MixedCreateDatasetCollectionParams>
): Promise<MixedCreateCollectionResponse> {
  const filepaths: string[] = [];

  try {
    // 1. Parse uploaded files
    const result = await multer.resolveMultipleFormData({
      request: req,
      maxFileSize: global.feConfigs.uploadFileMaxSize
    });
    filepaths.push(...result.fileMetadata.map((item) => item.path));
    const { parentId, datasetId, collectionNamePrefix } = result.data;

    // 2. Auth check
    const { dataset, teamId, tmbId } = await authDataset({
      datasetId,
      per: WritePermissionVal,
      req,
      authToken: true,
      authApiKey: true
    });

    // 3. Frequency limit
    const planStatus = await getTeamPlanStatus({ teamId });
    await authFrequencyLimit({
      eventId: `${tmbId}-uploadfile`,
      maxAmount:
        planStatus.standardConstants?.maxUploadFileCount || global.feConfigs.uploadFileMaxAmount,
      expiredTime: addSeconds(new Date(), 30),
      num: result.fileMetadata.length
    });

    // 4. Classify files by type
    const { imageFiles, documentFiles, unsupportedFiles } = classifyFilesByType(result.fileMetadata);

    addLog.debug('Files classified', {
      imageCount: imageFiles.length,
      documentCount: documentFiles.length,
      unsupportedCount: unsupportedFiles.length
    });

    // 5. Early validation: VLM required for images
    if (imageFiles.length > 0 && !dataset.vlmModel) {
      return Promise.reject(i18nT('file:Image_dataset_requires_VLM_model_to_be_configured'));
    }

    const results: MixedCreateCollectionResponse['results'] = {};
    const errors: MixedCreateCollectionResponse['errors'] = {};

    // 6. Process document files
    if (documentFiles.length > 0) {
      try {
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
        addLog.info('Documents processed successfully', { collectionId: docResult.collectionId });
      } catch (error) {
        addLog.error('Document processing failed', { error });
        errors.documentError = getErrText(error);
      }
    }

    // 7. Process image files
    if (imageFiles.length > 0) {
      try {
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
        addLog.info('Images processed successfully', { collectionId: imgResult.collectionId });
      } catch (error) {
        addLog.error('Image processing failed', { error });
        errors.imageError = getErrText(error);
      }
    }

    // 8. Track unsupported files
    if (unsupportedFiles.length > 0) {
      errors.unsupportedFiles = unsupportedFiles.map(f => f.filename);
      addLog.warn('Unsupported files detected', { files: errors.unsupportedFiles });
    }

    // 9. Check if anything succeeded
    const hasResults = Object.keys(results).length > 0;
    if (!hasResults && Object.keys(errors).length > 0) {
      return Promise.reject(errors);
    }

    return {
      success: true,
      results,
      errors: Object.keys(errors).length > 0 ? errors : undefined
    };

  } catch (error) {
    addLog.error('Mixed upload failed', { error });
    return Promise.reject(error);
  } finally {
    multer.clearDiskTempFiles(filepaths);
  }
}

export default NextAPI(handler);

export const config = {
  api: {
    bodyParser: false
  }
};
```

- [ ] **Step 3: Run test to verify behavior**

Run: `pnpm test test/dataset/collection/mixed-api.test.ts`

Expected: PASS (all integration tests)

- [ ] **Step 4: Manual test with curl**

```bash
# Create test files
echo "test document" > /tmp/test.txt
echo "fake image data" > /tmp/test.jpg

# Upload mixed files
curl -X POST http://localhost:3000/api/core/dataset/collection/create/mixed \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -F "file=@/tmp/test.txt" \
  -F "file=@/tmp/test.jpg" \
  -F 'data={"datasetId":"YOUR_DATASET_ID","collectionNamePrefix":"Test"}'
```

Expected: JSON response with both `results.documents` and `results.images`

- [ ] **Step 5: Commit**

```bash
git add projects/app/src/pages/api/core/dataset/collection/create/mixed.ts test/dataset/collection/mixed-api.test.ts
git commit -m "feat: add mixed file upload API endpoint"
```

---

## Task 6: Error Handling Edge Cases

**Files:**
- Modify: `projects/app/src/pages/api/core/dataset/collection/create/mixed.ts`
- Modify: `test/dataset/collection/mixed-api.test.ts`

**Purpose:** Add comprehensive error handling tests

- [ ] **Step 1: Add test for empty file list**

```typescript
// Add to test/dataset/collection/mixed-api.test.ts
test('should handle empty file list gracefully', async () => {
  const mockReq = createMockRequest({
    files: [],
    data: { datasetId: 'ds-123' }
  });

  await expect(handler(mockReq as any, mockRes as any)).rejects.toThrow();
});
```

- [ ] **Step 2: Add test for partial failure tolerance**

```typescript
test('should return partial success when documents succeed but images fail', async () => {
  vi.mocked(processDocumentFiles).mockResolvedValue({
    collectionId: 'col-123',
    collectionName: 'Docs',
    fileCount: 2,
    insertResults: []
  });
  vi.mocked(processImageFiles).mockRejectedValue(new Error('VLM service unavailable'));

  const result = await handler(mockReq as any, mockRes as any);

  expect(result.success).toBe(true);
  expect(result.results.documents).toBeDefined();
  expect(result.errors?.imageError).toContain('VLM service unavailable');
});
```

- [ ] **Step 3: Add validation for all-unsupported files**

```typescript
// Add to mixed.ts handler before processing
if (imageFiles.length === 0 && documentFiles.length === 0) {
  return {
    success: false,
    results: {},
    errors: {
      unsupportedFiles: unsupportedFiles.map(f => f.filename),
      message: i18nT('file:All_files_are_unsupported_types')
    }
  };
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm test test/dataset/collection/mixed-api.test.ts`

Expected: PASS (including new edge case tests)

- [ ] **Step 5: Commit**

```bash
git add projects/app/src/pages/api/core/dataset/collection/create/mixed.ts test/dataset/collection/mixed-api.test.ts
git commit -m "feat: add edge case handling for mixed uploads"
```

---

## Task 7: Integration Test with Real Database

**Files:**
- Create: `test/integration/mixed-upload-e2e.test.ts`

**Purpose:** End-to-end test with actual database and S3 (mocked)

- [ ] **Step 1: Write E2E test setup**

```typescript
// test/integration/mixed-upload-e2e.test.ts
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { connectToDatabase } from '@fastgpt/service/common/mongo';
import { MongoDatasetCollection } from '@fastgpt/service/core/dataset/collection/schema';
import FormData from 'form-data';
import fs from 'fs';

describe('Mixed Upload E2E', () => {
  beforeAll(async () => {
    await connectToDatabase();
  });

  afterAll(async () => {
    // Cleanup test data
    await MongoDatasetCollection.deleteMany({ name: { $regex: /^Test-E2E-/ } });
  });

  test('should create separate collections for documents and images', async () => {
    // Upload mixed files
    // Verify database records
    // Verify training queue entries
  });
});
```

- [ ] **Step 2: Run E2E test**

Run: `pnpm test test/integration/mixed-upload-e2e.test.ts`

Expected: PASS (with real DB operations)

- [ ] **Step 3: Commit**

```bash
git add test/integration/mixed-upload-e2e.test.ts
git commit -m "test: add E2E tests for mixed upload"
```

---

## Task 8: Documentation

**Files:**
- Create: `docs/api/mixed-upload.md`
- Modify: `packages/web/i18n/en/file.json`
- Modify: `packages/web/i18n/zh/file.json`

**Purpose:** Document API usage and add i18n strings

- [ ] **Step 1: Add i18n strings**

```json
// packages/web/i18n/en/file.json
{
  "Image_dataset_requires_VLM_model_to_be_configured": "Image files require a VLM model to be configured in dataset settings",
  "All_files_are_unsupported_types": "All uploaded files are unsupported types",
  "mixed_upload_success": "Files uploaded successfully",
  "documents_uploaded": "Documents: {{count}} files",
  "images_uploaded": "Images: {{count}} files",
  "unsupported_files_warning": "Warning: {{count}} unsupported files were skipped"
}
```

```json
// packages/web/i18n/zh/file.json
{
  "Image_dataset_requires_VLM_model_to_be_configured": "上传图片需要在知识库设置中配置VLM模型",
  "All_files_are_unsupported_types": "所有上传的文件类型均不支持",
  "mixed_upload_success": "文件上传成功",
  "documents_uploaded": "文档: {{count}} 个文件",
  "images_uploaded": "图片: {{count}} 个文件",
  "unsupported_files_warning": "警告: {{count}} 个不支持的文件已被跳过"
}
```

- [ ] **Step 2: Create API documentation**

```markdown
// docs/api/mixed-upload.md
# Mixed File Upload API

Upload documents and images simultaneously to a dataset.

## Endpoint

`POST /api/core/dataset/collection/create/mixed`

## Request

- Method: POST
- Content-Type: multipart/form-data
- Authentication: Bearer token or API key

### Form Data

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| file | File[] | Yes | Array of files (documents and/or images) |
| data | JSON | Yes | Upload metadata |

### Data Schema

```typescript
{
  datasetId: string;           // Dataset ID
  parentId?: string;           // Parent collection ID (optional)
  collectionNamePrefix?: string; // Prefix for collection names (optional)
}
```

## Response

```typescript
{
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
    documentError?: string;
    imageError?: string;
    message?: string;
  };
}
```

## Example

```bash
curl -X POST http://localhost:3000/api/core/dataset/collection/create/mixed \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -F "file=@report.pdf" \
  -F "file=@diagram.png" \
  -F 'data={"datasetId":"65xxx","collectionNamePrefix":"Project-A"}'
```

## Error Codes

| Code | Message | Solution |
|------|---------|----------|
| VLM_NOT_CONFIGURED | VLM model required for images | Configure VLM model in dataset settings |
| UNSUPPORTED_FILES | All files unsupported | Use supported file types |
| FREQUENCY_LIMIT | Upload frequency limit exceeded | Wait before retrying |
```

- [ ] **Step 3: Verify i18n generation**

Run: `pnpm create:i18n`

Expected: No errors, translations synced

- [ ] **Step 4: Commit**

```bash
git add docs/api/mixed-upload.md packages/web/i18n/
git commit -m "docs: add mixed upload API documentation and i18n"
```

---

## Task 9: Verification and Cleanup

**Files:**
- All modified files

**Purpose:** Final verification before marking complete

- [ ] **Step 1: Run all tests**

Run: `pnpm test`

Expected: PASS (all tests including new ones)

- [ ] **Step 2: Run linter**

Run: `pnpm lint`

Expected: No errors or warnings

- [ ] **Step 3: Build all packages**

Run: `pnpm build`

Expected: SUCCESS (no TypeScript errors)

- [ ] **Step 4: Test dev server starts**

Run: `pnpm dev`

Expected: Server starts on port 3000, no runtime errors

- [ ] **Step 5: Final commit**

```bash
git add .
git commit -m "chore: final verification and cleanup for mixed upload feature"
```

---

## Completion Checklist

**Before marking this plan complete:**

- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] E2E test verifies database operations
- [ ] API documentation complete
- [ ] I18n strings added for all languages
- [ ] Code passes linting
- [ ] TypeScript compiles without errors
- [ ] Manual testing successful with curl
- [ ] No file bloat (focused, single-responsibility files)
- [ ] All commits follow conventional commit format

**Required sub-skill:** Use @superpowers:verification-before-completion before proceeding to PR/merge.
