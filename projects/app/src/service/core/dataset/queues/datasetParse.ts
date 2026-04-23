/* Dataset collection source parse, not max size. */

import { ParagraphChunkAIModeEnum } from '@fastgpt/global/core/dataset/constants';
import {
  DatasetCollectionDataProcessModeEnum,
  DatasetCollectionTypeEnum,
  DatasetSourceReadTypeEnum,
  TrainingModeEnum,
  CollectionTrainingStatusEnum
} from '@fastgpt/global/core/dataset/constants';
import type {
  DatasetCollectionSchemaType,
  DatasetSchemaType
} from '@fastgpt/global/core/dataset/type';
import { addLog } from '@fastgpt/service/common/system/log';
import { MongoDatasetTraining } from '@fastgpt/service/core/dataset/training/schema';
import { addMinutes } from 'date-fns';
import { checkTeamAiPointsAndLock } from './utils';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { delay } from '@fastgpt/service/common/bullmq';
import { rawText2Chunks, readDatasetSourceRawText } from '@fastgpt/service/core/dataset/read';
import { getLLMModel } from '@fastgpt/service/core/ai/model';
import { getLLMMaxChunkSize } from '@fastgpt/global/core/dataset/training/utils';
import { checkDatasetIndexLimit } from '@fastgpt/service/support/permission/teamLimit';
import { predictDataLimitLength } from '@fastgpt/global/core/dataset/utils';
import { getTrainingModeByCollection } from '@fastgpt/service/core/dataset/collection/utils';
import { pushDataListToTrainingQueue } from '@fastgpt/service/core/dataset/training/controller';
import { DatasetDataIndexTypeEnum } from '@fastgpt/global/core/dataset/data/constants';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { MongoDatasetCollection } from '@fastgpt/service/core/dataset/collection/schema';
import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import { MongoDatasetDataText } from '@fastgpt/service/core/dataset/data/dataTextSchema';
import { hashStr } from '@fastgpt/global/common/string/tools';
import { POST } from '@fastgpt/service/common/api/plusRequest';
import { pushLLMTrainingUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { MongoImage } from '@fastgpt/service/common/file/image/schema';
import { UsageItemTypeEnum } from '@fastgpt/global/support/wallet/usage/constants';
import { getS3DatasetSource } from '@fastgpt/service/common/s3/sources/dataset';

const requestLLMPargraph = async ({
  rawText,
  model,
  billId,
  paragraphChunkAIMode
}: {
  rawText: string;
  model: string;
  billId: string;
  paragraphChunkAIMode?: ParagraphChunkAIModeEnum;
}) => {
  if (
    !global.feConfigs?.isPlus ||
    !paragraphChunkAIMode ||
    paragraphChunkAIMode === ParagraphChunkAIModeEnum.forbid
  ) {
    return {
      resultText: rawText,
      totalInputTokens: 0,
      totalOutputTokens: 0
    };
  }

  if (paragraphChunkAIMode === ParagraphChunkAIModeEnum.auto) {
    // Check if the text contains Markdown header structure
    const hasMarkdownHeaders = /^(#+)\s/m.test(rawText);
    const hasMultipleHeaders = (rawText.match(/^(#+)\s/g) || []).length > 1;

    const isMarkdown = hasMarkdownHeaders && hasMultipleHeaders;

    if (isMarkdown) {
      return {
        resultText: rawText,
        totalInputTokens: 0,
        totalOutputTokens: 0
      };
    }
  }

  const data = await POST<{
    resultText: string;
    totalInputTokens: number;
    totalOutputTokens: number;
  }>(
    '/core/dataset/training/llmPargraph',
    {
      rawText,
      model,
      billId
    },
    { timeout: 600000 }
  );

  return data;
};

const reduceGpuQueue = () => {
  global.datasetParseQueueLen =
    global.datasetParseQueueLen > 0 ? global.datasetParseQueueLen - 1 : 0;

  return global.datasetParseQueueLen === 0;
};

const reduceNonGpuQueue = () => {
  global.datasetParseNonGpuQueueLen =
    global.datasetParseNonGpuQueueLen > 0 ? global.datasetParseNonGpuQueueLen - 1 : 0;

  return global.datasetParseNonGpuQueueLen === 0;
};

const runParseQueue = async ({
  queueName,
  isGpuFilter,
  getQueueLen,
  incrementQueue,
  decrementQueue,
  max
}: {
  queueName: string;
  isGpuFilter: boolean | { $ne: boolean };
  getQueueLen: () => number;
  incrementQueue: () => void;
  decrementQueue: () => boolean;
  max: number;
}): Promise<any> => {
  addLog.debug(`[${queueName}] Queue size: ${getQueueLen()}`);
  if (max != null && max > 0 && getQueueLen() >= max) return;
  incrementQueue();
  const timeout = global.systemEnv.customPdfParse?.timeout || 10;

  try {
    while (true) {
      const startTime = Date.now();

      // 1. Get task and lock timeout minutes ago
      const {
        data,
        done = false,
        error = false
      } = await (async () => {
        try {
          const data = await MongoDatasetTraining.findOneAndUpdate(
            {
              mode: TrainingModeEnum.parse,
              useGpuQueue: isGpuFilter,
              retryCount: { $gt: 0 },
              lockTime: { $lte: addMinutes(new Date(), -timeout) }
            },
            {
              lockTime: new Date(),
              $inc: { retryCount: -1 }
            }
          )
            .populate<{
              dataset: DatasetSchemaType;
              collection: DatasetCollectionSchemaType;
            }>([
              {
                path: 'collection',
                select: '-qaPrompt'
              },
              {
                path: 'dataset'
              }
            ])
            .lean();

          // task preemption
          if (!data) {
            return {
              done: true
            };
          }
          return {
            data
          };
        } catch (error) {
          return {
            error: true
          };
        }
      })();

      if (done || !data) {
        break;
      }
      if (error) {
        addLog.error(`[${queueName}] Error`, error);
        await delay(500);
        continue;
      }
      // Check team points and lock(No mistakes will be thrown here)
      if (!(await checkTeamAiPointsAndLock(data.teamId))) {
        continue;
      }

      const dataset = data.dataset;
      const collection = data.collection;

      if (!dataset || !collection) {
        addLog.warn(`[${queueName}] data not found`, data);
        await MongoDatasetTraining.deleteOne({ _id: data._id });
        continue;
      }

      addLog.info(`[${queueName}] Start`);

      try {
        const trainingMode = getTrainingModeByCollection({
          trainingType: collection.trainingType,
          autoIndexes: collection.autoIndexes,
          imageIndex: collection.imageIndex,
          small2bigIndexes: collection.small2bigIndexes,
          syntheticIndex: collection.syntheticIndex
        });

        // 1. Parse rawtext
        const sourceReadType = await (async () => {
          if (collection.type === DatasetCollectionTypeEnum.link) {
            if (!collection.rawLink) return Promise.reject('rawLink is missing');
            return {
              type: DatasetSourceReadTypeEnum.link,
              sourceId: collection.rawLink,
              selector: collection.metadata?.webPageSelector
            };
          }
          if (collection.type === DatasetCollectionTypeEnum.file) {
            if (!collection.fileId) return Promise.reject('fileId is missing');
            return {
              type: DatasetSourceReadTypeEnum.fileLocal,
              sourceId: String(collection.fileId)
            };
          }
          if (collection.type === DatasetCollectionTypeEnum.apiFile) {
            if (!collection.apiFileId) return Promise.reject('apiFileId is missing');
            return {
              type: DatasetSourceReadTypeEnum.apiFile,
              sourceId: collection.apiFileId,
              apiDatasetServer: dataset.apiDatasetServer
            };
          }
          if (collection.type === DatasetCollectionTypeEnum.externalFile) {
            if (!collection.externalFileUrl) return Promise.reject('externalFileId is missing');
            return {
              type: DatasetSourceReadTypeEnum.externalFile,
              sourceId: collection.externalFileUrl,
              externalFileId: collection.externalFileId
            };
          }

          return null;
        })();

        if (!sourceReadType) {
          addLog.warn(`[${queueName}] Source read type is null, delete task`);
          await MongoDatasetTraining.deleteOne({
            _id: data._id
          });
          continue;
        }

        let { title, rawText } = await readDatasetSourceRawText({
          teamId: data.teamId,
          tmbId: data.tmbId,
          customPdfParse: collection.customPdfParse,
          usageId: data.billId,
          datasetId: data.datasetId,
          ...sourceReadType
        });

        // 3. LLM Pargraph
        const { resultText, totalInputTokens, totalOutputTokens } = await requestLLMPargraph({
          rawText,
          model: dataset.agentModel,
          billId: data.billId,
          paragraphChunkAIMode: collection.paragraphChunkAIMode
        });

        // 释放 rawText 内存，resultText 已包含处理后的内容
        rawText = null as any;

        // Push usage
        pushLLMTrainingUsage({
          teamId: data.teamId,
          model: dataset.agentModel,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          usageId: data.billId,
          type: UsageItemTypeEnum.training_paragraph
        });

        // 4. Chunk split
        const chunks = await rawText2Chunks({
          rawText: resultText,
          chunkTriggerType: collection.chunkTriggerType,
          chunkTriggerMinSize: collection.chunkTriggerMinSize,
          chunkSize: collection.chunkSize,
          paragraphChunkDeep: collection.paragraphChunkDeep,
          paragraphChunkMinSize: collection.paragraphChunkMinSize,
          maxSize: getLLMMaxChunkSize(getLLMModel(dataset.agentModel)),
          overlapRatio:
            collection.trainingType === DatasetCollectionDataProcessModeEnum.chunk ? 0.2 : 0,
          customReg: collection.chunkSplitter ? [collection.chunkSplitter] : [],
          backupParse: collection.trainingType === DatasetCollectionDataProcessModeEnum.backup
        });

        // Check dataset limit
        try {
          await checkDatasetIndexLimit({
            teamId: data.teamId,
            insertLen: predictDataLimitLength(trainingMode, chunks)
          });
        } catch (error) {
          addLog.info(`[${queueName}] Check dataset limit failed, lock the task`);
          await MongoDatasetTraining.updateOne(
            {
              _id: data._id
            },
            {
              errorMsg: getErrText(error, 'Over dataset limit'),
              lockTime: new Date('2999/5/5')
            }
          );
        }

        await mongoSessionRun(async (session) => {
          // 5. Clean up old data for idempotency (before pushing new training data)
          await Promise.all([
            MongoDatasetTraining.deleteMany({ collectionId: collection._id }, { session }),
            MongoDatasetData.deleteMany({ collectionId: collection._id }, { session }),
            MongoDatasetDataText.deleteMany({ collectionId: collection._id }, { session })
          ]);

          // 6. Update collection title(Link) and trainingStatus
          await MongoDatasetCollection.updateOne(
            { _id: collection._id },
            {
              ...(title && collection.type === DatasetCollectionTypeEnum.link && { name: title }),
              rawTextLength: resultText.length,
              hashRawText: hashStr(resultText),
              trainingStatus: CollectionTrainingStatusEnum.chunking
            },
            { session }
          );

          // 7. Push to chunk queue
          const trainingData = chunks.map((item, index) => ({
            ...item,
            indexes: item.indexes?.map((text) => ({
              type: DatasetDataIndexTypeEnum.custom,
              text
            })),
            chunkIndex: index
          }));

          await pushDataListToTrainingQueue({
            teamId: data.teamId,
            tmbId: data.tmbId,
            datasetId: dataset._id,
            collectionId: collection._id,
            agentModel: dataset.agentModel,
            vectorModel: dataset.vectorModel,
            vlmModel: dataset.vlmModel,
            indexSize: collection.indexSize,
            mode: trainingMode,
            billId: data.billId,
            data: trainingData,
            session
          });

          // 8. Delete task
          try {
            await MongoDatasetTraining.deleteOne(
              {
                _id: data._id
              },
              {
                session
              }
            );
          } catch (deleteErr: any) {
            // Session may have been aborted by server (e.g. transaction timeout).
            // Only safe to retry without session when pushDataListToTrainingQueue used its own
            // independent transactions (large dataset path: trainingData.length > 10000).
            // For small datasets, pushDataListToTrainingQueue reuses the outer session, so a
            // session abort means training data was also rolled back — rethrow to let the outer
            // error handler retry the entire parse task and avoid silent data loss.
            const usedIndependentTransaction = trainingData.length > 10000;
            if (
              usedIndependentTransaction &&
              (deleteErr?.codeName === 'NoSuchTransaction' ||
                deleteErr?.message?.includes('has been aborted'))
            ) {
              addLog.warn(`[${queueName}] deleteOne session aborted, retrying without session`);
              await MongoDatasetTraining.deleteOne({ _id: data._id });
            } else {
              throw deleteErr;
            }
          }
        });

        // Delete old vector data (outside transaction since vector DB doesn't support MongoDB sessions)
        try {
          const { deleteDatasetDataVector } = await import(
            '@fastgpt/service/common/vectorDB/controller'
          );
          const { DatasetVectorTableName } = await import(
            '@fastgpt/service/common/vectorDB/constants'
          );
          await deleteDatasetDataVector({
            teamId: data.teamId,
            datasetIds: [String(dataset._id)],
            collectionIds: [String(collection._id)],
            tableName: DatasetVectorTableName
          });
        } catch (vectorErr: any) {
          addLog.warn(`[${queueName}] Failed to delete old vector data`, getErrText(vectorErr));
        }

        addLog.debug(`[${queueName}] Finish`, {
          time: Date.now() - startTime
        });
      } catch (err) {
        addLog.error(`[${queueName}] Error`, err);

        await MongoDatasetTraining.updateOne(
          {
            _id: data._id
          },
          {
            errorMsg: getErrText(err, 'unknown error'),
            lockTime: addMinutes(new Date(), -10)
          }
        );

        await delay(100);
      }
    }
  } catch (error) {
    addLog.error(`[${queueName}] Error`, error);
  }

  if (decrementQueue()) {
    addLog.info(`[${queueName}] Done`);
  }

  addLog.debug(`[${queueName}] break loop`);
};

export const datasetParseQueue = async (): Promise<any> => {
  const max = global.systemEnv?.datasetParseMaxProcess || 10;
  return runParseQueue({
    queueName: 'Parse GPU Queue',
    isGpuFilter: true,
    getQueueLen: () => global.datasetParseQueueLen,
    incrementQueue: () => {
      global.datasetParseQueueLen++;
    },
    decrementQueue: reduceGpuQueue,
    max
  });
};

export const datasetParseNonGpuQueue = async (): Promise<any> => {
  const max = global.systemEnv?.datasetParseNonGpuMaxProcess || 100;
  return runParseQueue({
    queueName: 'Parse NonGPU Queue',
    isGpuFilter: { $ne: true },
    getQueueLen: () => global.datasetParseNonGpuQueueLen,
    incrementQueue: () => {
      global.datasetParseNonGpuQueueLen++;
    },
    decrementQueue: reduceNonGpuQueue,
    max
  });
};
