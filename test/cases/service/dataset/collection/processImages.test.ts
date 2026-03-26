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
    } as any);

    const result = await processImageFiles({
      files: mockFiles,
      dataset: {
        _id: 'ds-123',
        vlmModel: 'gpt-4-vision',
        vectorModel: 'text-embedding-ada-002'
      } as any,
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
