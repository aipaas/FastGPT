import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';
import type { MixedCreateCollectionResult } from '@fastgpt/global/core/dataset/api';
import {
  DatasetCollectionTypeEnum,
  DatasetCollectionDataProcessModeEnum
} from '@fastgpt/global/core/dataset/constants';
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
