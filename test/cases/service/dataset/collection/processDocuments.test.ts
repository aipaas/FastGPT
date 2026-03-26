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

    vi.mocked(s3Utils.uploadFile2S3Bucket).mockResolvedValue(undefined as any);
    vi.mocked(collectionController.createCollectionAndInsertData).mockResolvedValue({
      collectionId: 'col-123',
      insertResults: [{ id: '1' }, { id: '2' }]
    } as any);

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
