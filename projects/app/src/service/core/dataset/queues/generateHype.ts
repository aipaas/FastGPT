import { MongoDatasetTraining } from '@fastgpt/service/core/dataset/training/schema';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import { DatasetDataIndexTypeEnum } from '@fastgpt/global/core/dataset/data/constants';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import { addMinutes } from 'date-fns';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { delay } from '@fastgpt/service/common/bullmq';
import type { DatasetTrainingSchemaType } from '@fastgpt/global/core/dataset/type';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { getEmbeddingModelById, getLLMModelById } from '@fastgpt/service/core/ai/model';
import { createLLMResponse } from '@fastgpt/service/core/ai/llm/request';
import { insertDatasetDataVector } from '@fastgpt/service/common/vectorDB/controller';
import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import { pushLLMTrainingUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { UsageItemTypeEnum } from '@fastgpt/global/support/wallet/usage/constants';

const logger = getLogger(LogCategories.MODULE.DATASET.SMALL2BIG);

const reduceQueue = () => {
  global.hypeQueueLen = global.hypeQueueLen > 0 ? global.hypeQueueLen - 1 : 0;
  return global.hypeQueueLen === 0;
};

type PopulateType = {
  dataset: { agentModelId: string; vectorModelId: string };
  collection: { hypeIndexPrompt?: string };
  data: { _id: string; q: string; a?: string; indexes: any[] };
};
type TrainingDataType = DatasetTrainingSchemaType & PopulateType;

const defaultHypePrompt = `You are a search query generator. Given a question and answer pair, generate 3-5 hypothetical search queries that a user might type to find this information.

Rules:
- Generate queries in the same language as the original text.
- Queries should be short (under 30 characters each).
- Queries should be diverse - use different phrasings, synonyms, and perspectives.
- Output each query on a new line, no numbering.

Question: {{q}}
Answer: {{a}}

Hypothetical search queries:`;

async function processHypeTask(data: TrainingDataType) {
  const startTime = Date.now();
  try {
    const promptTemplate = data.collection?.hypeIndexPrompt || defaultHypePrompt;
    const prompt = promptTemplate.replace('{{q}}', data.q || '').replace('{{a}}', data.a || '');

    const llmModel = getLLMModelById(data.dataset.agentModelId);
    const vectorModel = getEmbeddingModelById(data.dataset.vectorModelId);

    const { answerText, usage } = await createLLMResponse({
      body: {
        modelId: llmModel.id,
        temperature: 0.3,
        messages: [{ role: 'user', content: prompt }],
        stream: true
      }
    });

    // Parse generated queries - one per line
    const queries = answerText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'))
      .slice(0, 10);

    if (queries.length === 0) {
      logger.info('Hype task skipped: no queries generated', {
        trainingId: data._id,
        dataId: data.dataId
      });
      await MongoDatasetTraining.deleteOne({ _id: data._id });
      return;
    }

    // Embed generated queries
    const embedResult = await insertDatasetDataVector({
      inputs: queries,
      model: vectorModel,
      teamId: data.teamId,
      datasetId: data.datasetId,
      collectionId: data.collectionId
    });

    // Append hype indexes to existing data
    const hypeIndexes = queries.map((text, i) => ({
      type: DatasetDataIndexTypeEnum.hype,
      text,
      dataId: embedResult.insertIds[i]
    }));

    await mongoSessionRun(async (session) => {
      if (data.dataId && data.data) {
        const existingIndexes = data.data.indexes || [];
        await MongoDatasetData.updateOne(
          { _id: data.data._id },
          { $set: { indexes: [...existingIndexes, ...hypeIndexes] } },
          { session }
        );
      }

      await MongoDatasetTraining.deleteOne({ _id: data._id }, { session });
    });

    pushLLMTrainingUsage({
      teamId: data.teamId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      usageId: data.billId,
      modelId: llmModel.id,
      type: UsageItemTypeEnum.training_qa
    });

    logger.info('Hype task finished', {
      durationMs: Date.now() - startTime,
      queriesGenerated: queries.length,
      trainingId: data._id,
      datasetId: data.datasetId,
      collectionId: data.collectionId,
      usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
    });
  } catch (error) {
    logger.error('Hype processing task failed', {
      error,
      trainingId: data._id,
      timeMs: Date.now() - startTime
    });

    await MongoDatasetTraining.updateOne(
      { _id: data._id },
      {
        errorMsg: getErrText(error, 'Hype processing error'),
        lockTime: new Date('2000/1/1')
      }
    );
  }
}

export async function generateHype(): Promise<any> {
  logger.debug('Hype queue size check', { queueSize: global.hypeQueueLen });

  const max = global.systemEnv?.qaMaxProcess || 10;
  if (global.hypeQueueLen >= max) return;
  global.hypeQueueLen++;

  try {
    while (true) {
      const {
        data,
        done = false,
        error = false
      } = await (async () => {
        try {
          const data = await MongoDatasetTraining.findOneAndUpdate(
            {
              mode: TrainingModeEnum.hype,
              retryCount: { $gt: 0 },
              lockTime: { $lte: addMinutes(new Date(), -3) }
            },
            {
              lockTime: new Date(),
              $inc: { retryCount: -1 }
            }
          )
            .populate<PopulateType>([
              {
                path: 'dataset',
                select: 'agentModelId vectorModelId'
              },
              {
                path: 'collection',
                select: 'hypeIndexPrompt'
              },
              {
                path: 'data',
                select: '_id q a indexes'
              }
            ])
            .lean();

          if (!data) {
            return { done: true };
          }
          return { data };
        } catch (error) {
          return { error: true };
        }
      })();

      if (done || !data) {
        break;
      }
      if (error) {
        logger.error('Hype queue fetch task failed', { error });
        await delay(500);
        continue;
      }

      if (!data.dataset || !data.collection) {
        logger.warn('Hype queue task skipped: dataset or collection missing', {
          datasetId: data.datasetId,
          collectionId: data.collectionId,
          trainingId: data._id
        });
        await MongoDatasetTraining.deleteOne({ _id: data._id });
        continue;
      }

      logger.info('Hype processing chunk', {
        trainingId: data._id,
        dataId: data.dataId,
        qLen: data.q?.length || 0
      });
      await processHypeTask(data);
      await delay(100);
    }
  } catch (error) {
    logger.error('Hype queue loop failed', { error });
  }

  if (reduceQueue()) {
    logger.info('Hype queue drained', { queueSize: global.hypeQueueLen });
  }
  logger.debug('Hype queue loop exit', { queueSize: global.hypeQueueLen });
}
