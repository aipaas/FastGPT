import { getWorker, QueueNames, getQueue, type Job, type Queue } from '../../../common/bullmq';
import { MongoDatasetCollection } from './schema';
import { MongoDatasetData } from '../data/schema';
import { MongoDatasetTraining } from '../training/schema';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import { Types } from '../../../common/mongo';
import { getLogger, LogCategories } from '../../../common/logger';

const logger = getLogger(LogCategories.MODULE.DATASET.COLLECTION);

export type TrainingAggregationResult = {
  count: number;
  hasError: boolean;
  allParse: boolean;
  errorCount: number;
};

export type DataAggregationResult = {
  count: number;
  processedCount: number;
};

/**
 * Build the aggregation pipeline for computing training stats from dataset_trainings.
 * Returns { count, hasError, allParse, errorCount } for the given collection scope.
 *
 * hasError / errorCount: only terminal errors (retryCount <= 0 + errorMsg) count
 * allParse: true only if ALL training records (regardless of error state) are parse mode
 */
export const buildTrainingAggregationPipeline = (
  teamId: Types.ObjectId,
  datasetId: Types.ObjectId,
  collectionId: Types.ObjectId
) => [
  { $match: { teamId, datasetId, collectionId } },
  {
    $group: {
      _id: null,
      count: { $sum: 1 },
      hasError: {
        $max: {
          $cond: [
            { $and: [{ $ifNull: ['$errorMsg', false] }, { $lte: ['$retryCount', 0] }] },
            true,
            false
          ]
        }
      },
      allParse: {
        $min: { $eq: ['$mode', TrainingModeEnum.parse] }
      },
      errorCount: {
        $sum: {
          $cond: [{ $and: [{ $ifNull: ['$errorMsg', false] }, { $lte: ['$retryCount', 0] }] }, 1, 0]
        }
      }
    }
  }
];

/**
 * Build the aggregation pipeline for computing data stats from dataset_datas.
 * Returns { count, processedCount } for the given collection scope.
 */
export const buildDataAggregationPipeline = (
  teamId: Types.ObjectId,
  datasetId: Types.ObjectId,
  collectionId: Types.ObjectId
) => [
  { $match: { teamId, datasetId, collectionId } },
  {
    $group: {
      _id: null,
      count: { $sum: 1 },
      processedCount: {
        $sum: { $cond: [{ $ifNull: ['$indexingCompleteTime', false] }, 1, 0] }
      }
    }
  }
];

export type CollectionUpdateJobData = {
  teamId: string;
  datasetId: string;
  collectionId: string;
};

/**
 * Initialize Collection Update Worker
 * This worker handles collection updates (updateTime, etc.) with debounce mechanism
 */
export const initCollectionUpdateWorker = () => {
  const worker = getWorker<CollectionUpdateJobData>(
    QueueNames.collectionUpdate,
    async (job: Job<CollectionUpdateJobData>) => {
      const { collectionId } = job.data;

      try {
        const teamIdObj = new Types.ObjectId(job.data.teamId);
        const datasetIdObj = new Types.ObjectId(job.data.datasetId);
        const collectionIdObj = new Types.ObjectId(collectionId);

        // 1. Aggregate dataset_datas: count + processedCount
        // 2. Aggregate dataset_trainings: count + hasError + allParse
        // Run both in parallel since they query different collections
        const [[dataResult], [trainingResult]] = await Promise.all([
          MongoDatasetData.aggregate<DataAggregationResult | undefined>(
            buildDataAggregationPipeline(teamIdObj, datasetIdObj, collectionIdObj)
          ),
          MongoDatasetTraining.aggregate<TrainingAggregationResult | undefined>(
            buildTrainingAggregationPipeline(teamIdObj, datasetIdObj, collectionIdObj)
          )
        ]);

        const dataCount = dataResult?.count || 0;
        const processedCount = dataResult?.processedCount || 0;

        await MongoDatasetCollection.updateOne(
          {
            _id: collectionId
          },
          {
            $set: {
              dataAmount: dataCount,
              trainingAmount: trainingResult?.count || 0,
              processedCount: processedCount,
              remainingCount: dataCount - processedCount,
              hasError: trainingResult?.hasError || false,
              errorCount: trainingResult?.errorCount || 0,
              allParse: trainingResult ? trainingResult.allParse : true,
              statsUpdatedAt: new Date(),
              updateTime: new Date()
            }
          }
        );

        logger.debug('Collection stats updated', {
          collectionId,
          dataAmount: dataCount,
          trainingAmount: trainingResult?.count || 0
        });
      } catch (error) {
        logger.error('Failed to update collection', {
          collectionId,
          error
        });
        throw error;
      }
    },
    {
      concurrency: 3, // Process 3 jobs concurrently
      // ⚠️ 这两个值都是承重的，不要随手调大！
      // 去抖依赖固定 jobId，而 BullMQ 对「已存在的 jobId」执行 add 是 no-op，
      // 因此**任何已终结的 job key 残留都会永久占住 jobId**，使该 collection 之后所有 push
      // 被静默丢弃、stats 冻结在旧值。两者都必须是 { count: 0 }（终结即删）。
      // 已从 vendor 脚本验证（bullmq/dist/*/commands/moveToFinished-14.lua）：
      //   maxCount = opts['keepJobs']['count']；maxCount ~= 0 → 保留，== 0 → removeJobKeys
      removeOnComplete: {
        count: 0 // 完成的 job 立即删除
      },
      removeOnFail: {
        count: 0 // 失败的 job 立即删除 —— 失败原因已由下方 logger.error 记录
      }
    }
  );

  logger.info('Collection Update worker initialized');

  // 存量处理（fire-and-forget，不阻塞 worker 返回）。
  // 顺序敏感：必须先重试掉残留的僵尸 job，否则回填的 add 会被它们占用的 jobId 吞掉。
  retryStaleFailedJobs(getQueue<CollectionUpdateJobData>(QueueNames.collectionUpdate))
    .catch((err) => {
      logger.error('Retry stale collection update jobs failed', { error: err });
    })
    .then(() => enqueueBackfillCollectionStatsJobs())
    .catch((err) => {
      logger.error('Backfill collection stats failed', { error: err });
    });

  return worker;
};

/**
 * 重试存量的「僵尸」失败 job —— 启动时执行一次即可。
 *
 * 历史故障：去抖依赖固定 jobId，而 BullMQ 对「已存在的 jobId」执行 add 是 no-op ——
 * 既不新建也不重排 delay。已从 vendor 脚本验证
 * （bullmq/dist/{cjs,esm}/commands/addDelayedJob-6.lua:84-88）：
 *   if rcall("EXISTS", jobIdKey) == 1 then return handleDuplicatedJob(...)
 * 旧配置把失败的 job 保留 30 天，其 job key 因此长期占住 jobId，
 * 导致该 collection 之后**所有** push 被静默丢弃、stats 永久冻结在旧值
 * （表现为 processedCount 偏小且不涨）。
 *
 * 现在 worker 已改为终结即删（见 initCollectionUpdateWorker 的 removeOnComplete/removeOnFail），
 * 不会再产生新的僵尸，所以不需要在每次 push 时检查，只需启动时把存量处理一次。
 *
 * ⚠️ 这里必须是「重试」而不是「删除」：
 *   僵尸 job 对应的正是 stats 被冻结的 collection，删 job 只是释放 jobId、并不重算 stats；
 *   而这些 collection 的 statsUpdatedAt 停在故障发生那一刻，而回填的过滤条件是
 *   statsUpdatedAt: { $exists: false }，永远选不到它们 —— 删掉就永久停留在旧值。
 *   重试会把 job 搬回 wait 真正重跑一次聚合，从而修复这批数据。
 *   （两种结局都释放 jobId：成功 → completed 即删；再次失败 → failed 即删，不再形成僵尸。）
 *
 * 注意：moveJobsToWait 只清 finishedOn/processedOn/failedReason，不清 atm，
 * 而存量 job 的 atm 已达 attempts 上限，因此本次修复只有一次尝试机会 ——
 * 这对「修复历史数据」是够的：真失败说明确有故障，错误会由 logger.error 记录。
 *
 * 必须在 enqueueBackfillCollectionStatsJobs 之前调用，否则回填的 add 会被残留 jobId 吞掉。
 *
 * 本队列只有 updateCollection 一种 job，且 removeOnComplete 自引入起就是 { count: 0 }，
 * 因此存量只可能落在 failed 集合，无需处理 completed。
 */
export const retryStaleFailedJobs = async (queue: Queue<CollectionUpdateJobData>) => {
  const failedCount = await queue.getFailedCount();
  if (failedCount === 0) return { retried: 0 };

  // state 默认 'failed'，内部按 1000 一批循环搬到搬空为止
  await queue.retryJobs();

  logger.info('Retried stale collection update jobs', { retried: failedCount });

  return { retried: failedCount };
};

/**
 * Push collection update job to queue with debounce
 * @param data - Job data containing teamId, datasetId, collectionId
 * @param delay - Delay in milliseconds (default: 5000ms = 5s). Pass 0 for backfill.
 */
export const pushCollectionUpdateJob = async (data: CollectionUpdateJobData, delay = 5000) => {
  const queue = getQueue<CollectionUpdateJobData>(QueueNames.collectionUpdate);

  // 固定 jobId 实现去抖：同一 collection 只保留一个待处理任务（后到的 push 不重排
  // 已有 job 的 delay —— 这是 BullMQ 的既有语义，见 retryStaleFailedJobs 的说明）。
  const jobId = `collection-update-${data.collectionId}`;

  try {
    await queue.add('updateCollection', data, {
      jobId, // Unique job ID for debounce
      delay,
      attempts: 3, // 限制重试 3 次，避免无限重试占用 worker 槽位
      backoff: {
        type: 'exponential',
        delay: 1000 // 首次重试 1s，随后指数退避
      }
    });

    logger.debug('Collection update job pushed', {
      collectionId: data.collectionId,
      delay
    });
  } catch (error) {
    logger.error('Failed to push collection update job', {
      collectionId: data.collectionId,
      error
    });
  }
};

/**
 * Enqueue stats update jobs for all non-deleted, non-folder collections.
 * Use this to backfill stats for existing data after the stats fields are added.
 *
 * @param batchSize - Number of collections to process per batch (default 500)
 */
export const enqueueBackfillCollectionStatsJobs = async (batchSize = 500) => {
  let offset = 0;
  let enqueued = 0;

  while (true) {
    const collections = await MongoDatasetCollection.find(
      {
        deleteTime: null,
        type: { $ne: 'folder' },
        statsUpdatedAt: { $exists: false } // 只回填尚未初始化 stats 的 collection
      },
      { _id: 1, teamId: 1, datasetId: 1 }
    )
      .skip(offset)
      .limit(batchSize)
      .lean();

    if (collections.length === 0) break;

    for (const col of collections) {
      await pushCollectionUpdateJob(
        {
          collectionId: String(col._id),
          datasetId: String(col.datasetId),
          teamId: String(col.teamId)
        },
        0 // Skip debounce delay for backfill
      );
      enqueued++;
    }

    offset += batchSize;
    logger.info('Backfill collection stats progress', { enqueued, offset });

    // 批次间短暂等待，避免瞬间向 Redis 涌入大量 job
    if (collections.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  logger.info('Backfill collection stats complete', { totalEnqueued: enqueued });
  return { totalEnqueued: enqueued };
};
