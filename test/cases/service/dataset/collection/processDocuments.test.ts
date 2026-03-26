import { describe, test, expect, vi, beforeEach } from 'vitest';
import { processDocumentFiles } from '@/service/core/dataset/collection/mixedUpload/processDocuments';
import * as collectionController from '@fastgpt/service/core/dataset/collection/controller';
import { S3PrivateBucket } from '@fastgpt/service/common/s3/buckets/private';

vi.mock('@fastgpt/service/core/dataset/collection/controller');
vi.mock('@fastgpt/service/common/s3/buckets/private', () => ({
  S3PrivateBucket: vi.fn().mockImplementation(() => ({
    uploadFileByBuffer: vi.fn().mockResolvedValue(undefined)
  }))
}));
vi.mock('node:fs', () => ({
  promises: {
    readFile: vi.fn().mockResolvedValue(Buffer.from('file content'))
  }
}));

describe('processDocumentFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('should upload each file and create individual collections', async () => {
    const mockFiles = [
      { filename: 'abc123.pdf', originalname: 'doc1.pdf', path: '/tmp/abc123.pdf', mimetype: 'application/pdf' },
      { filename: 'def456.docx', originalname: 'doc2.docx', path: '/tmp/def456.docx', mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
    ] as Express.Multer.File[];

    vi.mocked(collectionController.createCollectionAndInsertData)
      .mockResolvedValueOnce({ collectionId: 'col-1', insertResults: [{ id: '1' }] } as any)
      .mockResolvedValueOnce({ collectionId: 'col-2', insertResults: [{ id: '2' }] } as any);

    const result = await processDocumentFiles({
      files: mockFiles,
      dataset: { _id: 'ds-123', agentModel: 'gpt-4', vectorModel: 'text-embedding-ada-002' } as any,
      teamId: 'team-123',
      tmbId: 'tmb-123',
      datasetId: 'ds-123',
      collectionName: 'Test Documents'
    });

    expect(result.collectionIds).toEqual(expect.arrayContaining(['col-1', 'col-2']));
    expect(result.fileCount).toBe(2);
    expect(result.insertResults).toHaveLength(2);
    expect(collectionController.createCollectionAndInsertData).toHaveBeenCalledTimes(2);

    // Verify each call passes individual fileId
    const calls = vi.mocked(collectionController.createCollectionAndInsertData).mock.calls;
    expect(calls[0][0].createCollectionParams).toMatchObject({ name: 'doc1.pdf' });
    expect(calls[1][0].createCollectionParams).toMatchObject({ name: 'doc2.docx' });
  });
});
