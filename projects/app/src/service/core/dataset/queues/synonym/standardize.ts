import { MongoDatasetTraining } from '@fastgpt/service/core/dataset/training/schema';
import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import { MongoDatasetDataText } from '@fastgpt/service/core/dataset/data/dataTextSchema';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import {
  deleteDatasetDataVector,
  insertDatasetDataVector
} from '@fastgpt/service/common/vectorDB/controller';
import { getEmbeddingModel } from '@fastgpt/service/core/ai/model';
import { jiebaSplitWithCustomDict } from '@fastgpt/service/common/string/jieba';
import type {
  DatasetDataSchemaType,
  DatasetTrainingSchemaType
} from '@fastgpt/global/core/dataset/type';
import { Types } from '@fastgpt/service/common/mongo';
import { countPromptTokens } from '@fastgpt/service/common/string/tiktoken/index';
import { addLog } from '@fastgpt/service/common/system/log';
import { retryFn } from '@fastgpt/global/common/system/utils';

import { getDatasetSynonymConfig } from '@fastgpt/service/core/dataset/indexTransform/controller';
import {
  applySynonymTransform,
  restoreOriginalText
} from '@fastgpt/service/core/dataset/indexTransform/utils';

type TrainingDataType = DatasetTrainingSchemaType & {
  dataset: { vectorModel: string };
  collection: { name: string };
  data: {
    _id: string;
    q: string;
    a: string;
    indexes: DatasetDataSchemaType['indexes'];
  };
};

type ComputedItem = {
  dataId: Types.ObjectId;
  collectionId: Types.ObjectId;
  newIndexes: DatasetDataSchemaType['indexes'];
  qaHasTransformation: boolean;
  fullTextToken: string | null;
  customWords: string[];
  oldDataIds: string[];
  newTexts: string[];
};

const COMPUTE_CONCURRENCY = 10;

async function computeItem(
  item: any,
  synonymDict: Record<string, string[]>,
  synonymMappingMap: Record<string, string>,
  maxTokenLimit: number,
  synonymFileIds: string[],
  customWords: string[]
): Promise<ComputedItem> {
  const { _id, collectionId, q, a, indexes } = item;

  const qResult = applySynonymTransform(q || '', synonymDict, synonymMappingMap);
  const aResult = a ? applySynonymTransform(a, synonymDict, synonymMappingMap) : null;
  const qaHasTransformation =
    qResult.transformations.length > 0 ||
    (aResult && aResult.transformations.length > 0);

  const oldDataIds: string[] = [];
  const newTexts: string[] = [];
  const newIndexes = [];

  for (const index of indexes) {
    let original = index.text || '';
    const oldTransformations = index.synonymMetadata?.transformations;
    if (oldTransformations?.length > 0) {
      original = restoreOriginalText(original, oldTransformations);
    }
    const result = applySynonymTransform(original, synonymDict, synonymMappingMap);

    if (result.transformations.length > 0) {
      const tokenCount = await countPromptTokens(result.transformedText);
      if (tokenCount > maxTokenLimit) {
        addLog.warn('[SynonymStandardize] token overflow', {
          dataId: String(_id),
          tokenCount,
          maxTokenLimit
        });
        newIndexes.push({ ...index });
        continue;
      }
      oldDataIds.push(index.dataId);
      newTexts.push(result.transformedText);
      newIndexes.push({
        ...index,
        dataId: '',
        _newTextIdx: newTexts.length - 1,
        text: result.transformedText,
        synonymMetadata: {
          synonymFileIds,
          transformations: result.transformations
        }
      });
    } else {
      if (index.synonymMetadata) {
        newIndexes.push({
          ...index,
          synonymMetadata: { ...index.synonymMetadata, synonymFileIds }
        });
      } else {
        newIndexes.push({ ...index });
      }
    }
  }

  let fullTextToken: string | null = null;
  if (qaHasTransformation) {
    const fullText = aResult
      ? `${qResult.transformedText}\n${aResult.transformedText}`
      : qResult.transformedText;
    fullTextToken = await jiebaSplitWithCustomDict({ text: fullText, customWords });
  }

  return {
    dataId: _id,
    collectionId,
    newIndexes,
    qaHasTransformation,
    fullTextToken,
    customWords,
    oldDataIds,
    newTexts
  };
}

export const processSynonymStandardize = async ({
  trainingData
}: {
  trainingData: TrainingDataType;
}) => {
  if (!trainingData.data) {
    await MongoDatasetTraining.deleteOne({ _id: trainingData._id });
    return { tokens: 0 };
  }

  const { teamId, datasetId, tmbId, dataMetadata } = trainingData;
  const synonymFileIds = dataMetadata?.synonymFileIds || [];

  const synonymConfig = await getDatasetSynonymConfig({
    teamId: String(teamId),
    datasetId: String(datasetId)
  });
  if (!synonymConfig) {
    await MongoDatasetTraining.deleteOne({ _id: trainingData._id });
    return { tokens: 0 };
  }
  const { synonymDict, synonymMappingMap } = synonymConfig;

  const customWords: string[] = [];
  Object.entries(synonymDict).forEach(([std, syns]) => {
    customWords.push(std);
    customWords.push(...syns);
  });

  const embeddingModel = getEmbeddingModel(trainingData.dataset.vectorModel);
  const maxTokenLimit = embeddingModel?.maxToken || 8000;

  // Recover stale processing items from previous crash
  await MongoDatasetData.updateMany(
    {
      synonymProcessing: 'processing' as any,
      teamId,
      datasetId: trainingData.datasetId
    },
    { $set: { synonymProcessing: 'standardize' } }
  );

  const batchSize = (global as any).systemEnv?.synonymBatchSize || 50;

  // Claim batch
  const batch: any[] = [];
  for (let i = 0; i < batchSize; i++) {
    const data = await MongoDatasetData.findOneAndUpdate(
      {
        synonymProcessing: 'standardize',
        teamId,
        datasetId: trainingData.datasetId
      },
      { $set: { synonymProcessing: 'processing' } }
    )
      .select({ _id: 1, collectionId: 1, q: 1, a: 1, indexes: 1 })
      .lean();
    if (!data) break;
    batch.push(data);
  }

  if (batch.length === 0) {
    await MongoDatasetTraining.deleteOne({ _id: trainingData._id });
    return { tokens: 0 };
  }

  addLog.info(`[SynonymStandardize] batch: ${batch.length} items`);

  // Concurrent compute
  const computed: ComputedItem[] = [];
  for (let i = 0; i < batch.length; i += COMPUTE_CONCURRENCY) {
    const chunk = batch.slice(i, i + COMPUTE_CONCURRENCY);
    const results = await Promise.all(
      chunk.map((item) =>
        computeItem(
          item,
          synonymDict,
          synonymMappingMap,
          maxTokenLimit,
          synonymFileIds,
          customWords
        )
      )
    );
    computed.push(...results);
  }

  // Collect vector operations
  const allOldDataIds: string[] = [];
  const allNewTexts: string[] = [];
  const insertionMap: Array<{ computedIdx: number; idxIdx: number; insertPos: number }> = [];

  for (let ci = 0; ci < computed.length; ci++) {
    const c = computed[ci];
    for (let ii = 0; ii < c.newIndexes.length; ii++) {
      const idx = c.newIndexes[ii] as any;
      if (idx._newTextIdx !== undefined) {
        allOldDataIds.push(c.oldDataIds[idx._newTextIdx]);
        insertionMap.push({ computedIdx: ci, idxIdx: ii, insertPos: allNewTexts.length });
        allNewTexts.push(c.newTexts[idx._newTextIdx]);
      }
    }
  }

  let totalTokens = 0;

  // Insert new vectors first (before delete, for crash safety)
  let insertIds: string[] = [];
  if (allNewTexts.length > 0) {
    const insertResult = await insertDatasetDataVector({
      inputs: allNewTexts,
      model: embeddingModel,
      teamId: String(teamId),
      datasetId: String(trainingData.datasetId),
      collectionId: String(trainingData.collectionId)
    });
    totalTokens += insertResult.tokens;
    insertIds = insertResult.insertIds;
  }

  // Backfill dataIds
  for (const m of insertionMap) {
    const idx: any = computed[m.computedIdx].newIndexes[m.idxIdx];
    idx.dataId = insertIds[m.insertPos];
    delete idx._newTextIdx;
  }

  // Bulk update MongoDB
  const dataOps = computed.map((c) => ({
    updateOne: {
      filter: { _id: c.dataId },
      update: { $set: { indexes: c.newIndexes } }
    }
  }));
  await retryFn(
    async () => {
      await MongoDatasetData.bulkWrite(
        dataOps.map((op) => op.updateOne),
        { ordered: false }
      );
    },
    5
  );

  // Delete old vectors (idempotent, after MongoDB update)
  if (allOldDataIds.length > 0) {
    await deleteDatasetDataVector({
      teamId: String(teamId),
      idList: allOldDataIds
    });
  }

  // Clear processing flags
  await MongoDatasetData.updateMany(
    {
      synonymProcessing: 'processing' as any,
      datasetId: trainingData.datasetId
    },
    { $unset: { synonymProcessing: null } }
  );

  // Update full-text search
  const textOps = computed
    .filter((c) => c.qaHasTransformation && c.fullTextToken)
    .map((c) => ({
      updateOne: {
        filter: { dataId: c.dataId },
        update: {
          $set: {
            teamId,
            datasetId: trainingData.datasetId,
            collectionId: c.collectionId,
            fullTextToken: c.fullTextToken
          }
        },
        upsert: true
      }
    }));
  if (textOps.length > 0) {
    await retryFn(
      async () => {
        await MongoDatasetDataText.bulkWrite(
          textOps.map((op) => op.updateOne),
          { ordered: false }
        );
      },
      5
    );
  }

  // Self-replenish: create 1 new task if queue non-empty
  const remaining = await MongoDatasetData.countDocuments({
    synonymProcessing: 'standardize',
    datasetId: trainingData.datasetId
  });
  if (remaining > 0) {
    const next = await MongoDatasetData.findOne(
      { synonymProcessing: 'standardize', datasetId: trainingData.datasetId },
      { _id: 1, collectionId: 1, synonymFileIds: 1 }
    ).lean();
    if (next) {
      await MongoDatasetTraining.create({
        teamId,
        tmbId,
        datasetId: trainingData.datasetId,
        collectionId: (next as any).collectionId,
        mode: TrainingModeEnum.synonymStandardize,
        dataId: (next as any)._id,
        dataMetadata: {
          synonymFileIds: (next as any).synonymFileIds
        },
        retryCount: 50
      });
    }
  }

  // Delete current task
  await MongoDatasetTraining.deleteOne({ _id: trainingData._id });

  addLog.info(`[SynonymStandardize] batch done: ${batch.length} items, ${allNewTexts.length} vectors`);

  return { tokens: totalTokens };
};
