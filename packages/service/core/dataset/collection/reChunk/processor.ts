import type { Processor } from 'bullmq';
import type { DatasetReChunkJobData } from './index';
import { MongoDataset } from '../../schema';
import { MongoDatasetCollection } from '../schema';
import { delCollection, createCollectionAndInsertData } from '../controller';
import { collectionTagsToTagLabel } from '../utils';
import { mongoSessionRun } from '../../../../common/mongo/sessionRun';
import { addLog } from '../../../../common/system/log';
import type { DatasetSchemaType } from '@fastgpt/global/core/dataset/type';

export const datasetReChunkProcessor: Processor<DatasetReChunkJobData> = async (job) => {
  const { datasetId, chunkSettings } = job.data;
  const startTime = Date.now();

  const dataset = (await MongoDataset.findById(datasetId).lean()) as DatasetSchemaType | null;
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }

  const collections = await MongoDatasetCollection.find({ datasetId }).lean();

  addLog.info(`[Dataset ReChunk] Start re-chunking ${collections.length} collections`, {
    datasetId
  });

  for (const collection of collections) {
    try {
      await mongoSessionRun(async (session) => {
        // 删除旧 collection 的分块数据 + 向量（保留原始文件和图片，delFile/delImg 为 false）
        await delCollection({
          collections: [collection],
          delImg: false,
          delFile: false,
          session
        });

        // 用新分块配置重建 collection（重新分块）
        await createCollectionAndInsertData({
          dataset,
          createCollectionParams: {
            ...collection,
            ...chunkSettings,
            updateTime: new Date(),
            tags: (await collectionTagsToTagLabel({
              datasetId,
              tags: collection.tags
            })) as string[] | undefined
          }
        });
      });
    } catch (error) {
      addLog.error(`[Dataset ReChunk] Failed to re-chunk collection`, {
        datasetId,
        collectionId: String(collection._id),
        error
      });
      throw error; // 抛出错误让 BullMQ 重试
    }
  }

  addLog.info(`[Dataset ReChunk] Finished re-chunking ${collections.length} collections`, {
    duration: Date.now() - startTime,
    datasetId
  });
};
