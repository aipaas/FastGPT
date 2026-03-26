import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';
import type { MixedCreateCollectionResult } from '@fastgpt/global/core/dataset/api';
import {
  DatasetCollectionTypeEnum,
  DatasetCollectionDataProcessModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { createCollectionAndInsertData } from '@fastgpt/service/core/dataset/collection/controller';
import { uploadImage2S3Bucket, getFileS3Key } from '@fastgpt/service/common/s3/utils';
import { addDays } from 'date-fns';
import path from 'path';
import fs from 'node:fs';
import { Semaphore } from '@fastgpt/service/common/concurrency/semaphore';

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
  // Upload images to S3 with semaphore concurrency control
  const concurrency = global.systemEnv?.imageUploadConcurrency || 5;
  const semaphore = new Semaphore(concurrency);

  const imageIds = await Promise.all(
    files.map((file) =>
      semaphore.execute(async () => {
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
    )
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
    collectionIds: [collectionId],
    collectionName,
    fileCount: files.length,
    insertResults
  };
};
