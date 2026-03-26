import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';
import type { MixedCreateCollectionResult } from '@fastgpt/global/core/dataset/api';
import {
  DatasetCollectionTypeEnum,
  DatasetCollectionDataProcessModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { createCollectionAndInsertData } from '@fastgpt/service/core/dataset/collection/controller';
import { getFileS3Key } from '@fastgpt/service/common/s3/utils';
import { S3PrivateBucket } from '@fastgpt/service/common/s3/buckets/private';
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
  const bucket = new S3PrivateBucket();
  const collectionIds: string[] = [];
  const allInsertResults: any[] = [];

  // Each file uploads to S3 and creates its own collection with an individual fileId
  await Promise.all(
    files.map(async (file) => {
      const filename = path.basename(file.filename);
      const { fileKey } = getFileS3Key.dataset({ datasetId, filename });

      await bucket.uploadFileByBuffer({
        key: fileKey,
        buffer: await fs.promises.readFile(file.path),
        contentType: file.mimetype
      });

      const { collectionId, insertResults } = await createCollectionAndInsertData({
        dataset,
        createCollectionParams: {
          parentId,
          teamId,
          tmbId,
          datasetId,
          type: DatasetCollectionTypeEnum.file,
          name: path.basename(decodeURIComponent(file.originalname)),
          fileId: fileKey,
          trainingType: DatasetCollectionDataProcessModeEnum.parse,
          metadata: {}
        }
      });

      collectionIds.push(collectionId);
      allInsertResults.push(...insertResults);
    })
  );

  return {
    collectionIds,
    collectionName,
    fileCount: files.length,
    insertResults: allInsertResults
  };
};
