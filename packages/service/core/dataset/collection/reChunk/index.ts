import { getQueue, getWorker, QueueNames } from '../../../../common/bullmq';
import { datasetReChunkProcessor } from './processor';

export type DatasetReChunkJobData = {
  datasetId: string;
  chunkSettings: Record<string, any>;
};

// 创建整库重训 worker
export const initDatasetReChunkWorker = () => {
  return getWorker<DatasetReChunkJobData>(QueueNames.datasetReChunk, datasetReChunkProcessor, {
    concurrency: 1, // 串行处理，避免大量集合重训时资源竞争
    removeOnFail: {
      age: 90 * 24 * 60 * 60,
      count: 10000
    }
  });
};

// 添加整库重训任务
export const addDatasetReChunkJob = (data: DatasetReChunkJobData) => {
  const queue = getQueue<DatasetReChunkJobData>(QueueNames.datasetReChunk, {
    defaultJobOptions: {
      attempts: 5,
      backoff: {
        type: 'exponential',
        delay: 5000
      },
      removeOnComplete: true,
      removeOnFail: { age: 30 * 24 * 60 * 60 }
    }
  });

  return queue.add('dataset_rechunk', data, {
    delay: 1000 // 延迟 1 秒执行，确保 API 响应完成
  });
};
