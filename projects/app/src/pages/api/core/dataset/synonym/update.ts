import type { NextApiRequest, NextApiResponse } from 'next';
import { authDataset } from '@fastgpt/service/support/permission/dataset/auth';
import { WritePermissionVal } from '@fastgpt/global/support/permission/constant';
import { multer } from '@fastgpt/service/common/file/multer';
import { removeFilesByPaths } from '@fastgpt/service/common/file/utils';
import { NextAPI } from '@/service/middleware/entry';
import { CommonErrEnum } from '@fastgpt/global/common/error/code/common';
import { DatasetErrEnum } from '@fastgpt/global/common/error/code/dataset';
import { parseSynonymCSV, parseExcelToCSV } from '@fastgpt/service/core/dataset/synonym/controller';
import { MongoDatasetSynonym } from '@fastgpt/service/core/dataset/synonym/schema';
import { MongoDatasetSynonymMapping } from '@fastgpt/service/core/dataset/synonym/mappingSchema';
import { MongoDatasetTraining } from '@fastgpt/service/core/dataset/training/schema';
import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import { MongoDataset } from '@fastgpt/service/core/dataset/schema';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import { Types } from '@fastgpt/service/common/mongo';
import { detectAndDecodeBuffer } from '@fastgpt/service/common/file/encoding';
import { getS3DatasetSource } from '@fastgpt/service/common/s3/sources/dataset';
import { removeS3TTL } from '@fastgpt/service/common/s3/utils';
import { createTrainingUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { UsageSourceEnum } from '@fastgpt/global/support/wallet/usage/constants';
import { getEmbeddingModelById } from '@fastgpt/service/core/ai/model';
import fs from 'node:fs';

export type UpdateSynonymFileBody = {
  datasetId: string;
};

export type UpdateSynonymFileResponse = {
  synonymId: string;
  fileName: string;
  size: number;
  uploadTime: Date;
  taskCount: number;
  totalDataCount: number;
};

async function handler(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<UpdateSynonymFileResponse> {
  let filePaths: string[] = [];

  try {
    // 1. Receive file
    const { fileMetadata: file, data } = await multer.resolveFormData<UpdateSynonymFileBody>({
      request: req,
      maxFileSize: 50
    });

    if (!file) throw new Error(CommonErrEnum.fileNotFound);

    filePaths = [file.path];
    const { datasetId } = data;

    // 2. Validate format
    const fileName = decodeURIComponent(file.originalname).toLowerCase();
    const isValidFormat =
      fileName.endsWith('.csv') || fileName.endsWith('.xlsx') || fileName.endsWith('.xls');
    if (!isValidFormat) throw new Error(DatasetErrEnum.synonymFileUnsupportedFormat);

    // 3. Auth
    const { teamId, tmbId } = await authDataset({
      req,
      authToken: true,
      authApiKey: true,
      datasetId,
      per: WritePermissionVal
    });

    // 4. Parse CSV/Excel
    const fileBuffer = fs.readFileSync(file.path);
    const fileExtension = fileName.split('.').pop();
    const isExcel = fileExtension === 'xlsx' || fileExtension === 'xls';

    let fileContent: string;
    if (isExcel) {
      fileContent = parseExcelToCSV(fileBuffer);
    } else {
      const { content } = detectAndDecodeBuffer(fileBuffer);
      fileContent = content;
    }
    const parsedData = await parseSynonymCSV(fileContent);

    // 5. Upload to S3
    const contentType = isExcel
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';
    const s3FileId = await getS3DatasetSource().upload({
      datasetId,
      filename: fileName,
      stream: fs.createReadStream(file.path),
      contentType
    });

    // 6. Clean old synonym data (no waiting for restore)
    await Promise.all([
      MongoDatasetSynonymMapping.deleteMany({
        datasetId: new Types.ObjectId(datasetId)
      }),
      MongoDatasetSynonym.deleteMany({
        datasetId: new Types.ObjectId(datasetId)
      }),
      MongoDatasetData.updateMany(
        { datasetId: new Types.ObjectId(datasetId) },
        { $unset: { synonymProcessing: null } }
      ),
      MongoDatasetTraining.deleteMany({
        datasetId: new Types.ObjectId(datasetId),
        mode: { $in: [TrainingModeEnum.synonymStandardize, TrainingModeEnum.synonymRestore] }
      })
    ]);

    // 7. Create new synonym file record
    const synonymFileId = new Types.ObjectId();
    await MongoDatasetSynonym.create({
      _id: synonymFileId,
      teamId: new Types.ObjectId(teamId),
      datasetId: new Types.ObjectId(datasetId),
      fileName,
      fileId: s3FileId,
      size: file.size,
      uploadTime: new Date(),
      uploaderId: new Types.ObjectId(tmbId)
    });

    // 8. Insert mappings
    const mappings = parsedData.map((d) => ({
      teamId: new Types.ObjectId(teamId),
      datasetId: new Types.ObjectId(datasetId),
      synonymFileId: synonymFileId,
      standardizedTerm: d.standardizedTerm,
      synonymTerms: d.synonymTerms,
      allTerms: d.allTerms,
      createdTime: new Date(),
      updatedTime: new Date()
    }));
    if (mappings.length > 0) {
      await MongoDatasetSynonymMapping.insertMany(mappings);
    }

    // 9. Update dataset synonymFiles
    await MongoDataset.findByIdAndUpdate(datasetId, {
      $set: { synonymFiles: [synonymFileId] }
    });

    // 10. Remove S3 TTL
    await removeS3TTL({ key: s3FileId, bucketName: 'private' });

    // 11. Mark all data for standardization
    const markResult = await MongoDatasetData.updateMany(
      {
        teamId: new Types.ObjectId(teamId),
        datasetId: new Types.ObjectId(datasetId)
      },
      {
        $set: {
          synonymProcessing: 'standardize',
          synonymFileIds: [String(synonymFileId)]
        }
      }
    );

    const totalDataCount = markResult.modifiedCount;

    // 12. Create K initial tasks
    const vectorMaxProcess = (global as any).systemEnv?.vectorMaxProcess || 10;
    const batchSize = (global as any).systemEnv?.synonymBatchSize || 50;
    const K = Math.min(vectorMaxProcess * 2, Math.ceil(totalDataCount / batchSize));

    const { usageId } = await createTrainingUsage({
      teamId,
      tmbId,
      appName: '同义词标准化',
      billSource: UsageSourceEnum.training,
      vectorModelId: getEmbeddingModelById(
        (await MongoDataset.findById(datasetId).select('vectorModelId').lean())?.vectorModelId
      )?.name
    });

    let taskCount = 0;
    for (let i = 0; i < K; i++) {
      const data = await MongoDatasetData.findOne(
        {
          synonymProcessing: 'standardize',
          teamId: new Types.ObjectId(teamId),
          datasetId: new Types.ObjectId(datasetId)
        },
        { _id: 1, collectionId: 1 }
      ).lean();
      if (!data) break;

      const existing = await MongoDatasetTraining.findOne({
        datasetId: new Types.ObjectId(datasetId),
        dataId: (data as any)._id,
        mode: TrainingModeEnum.synonymStandardize
      });
      if (!existing) {
        await MongoDatasetTraining.create({
          teamId: new Types.ObjectId(teamId),
          tmbId: new Types.ObjectId(tmbId),
          datasetId: new Types.ObjectId(datasetId),
          collectionId: (data as any).collectionId,
          mode: TrainingModeEnum.synonymStandardize,
          dataId: (data as any)._id,
          dataMetadata: {
            synonymFileIds: [String(synonymFileId)]
          },
          retryCount: 50,
          billId: usageId
        });
        taskCount++;
      }
    }

    // 13. Cleanup
    removeFilesByPaths(filePaths);

    return {
      synonymId: String(synonymFileId),
      fileName,
      size: file.size,
      uploadTime: new Date(),
      taskCount,
      totalDataCount
    };
  } catch (error) {
    removeFilesByPaths(filePaths);
    throw error;
  }
}

export const config = {
  api: {
    bodyParser: false
  }
};

export default NextAPI(handler);
