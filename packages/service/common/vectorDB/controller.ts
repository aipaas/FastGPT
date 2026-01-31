/* vector crud */
import { PgVectorCtrl } from './pg';
import { ObVectorCtrl } from './oceanbase';
import { getVectorsByText } from '../../core/ai/embedding';
import type { EmbeddingRecallCtrlProps } from './controller.d';
import { type DelDatasetVectorCtrlProps, type InsertVectorProps } from './controller.d';
import { type EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.d';
import { MILVUS_ADDRESS, PG_ADDRESS, OCEANBASE_ADDRESS } from './constants';
import { MilvusCtrl } from './milvus';
import {
  setRedisCache,
  getRedisCache,
  delRedisCache,
  incrValueToCache,
  CacheKeyEnum,
  CacheKeyEnumTime
} from '../redis/cache';
import { throttle } from 'lodash';
import { retryFn } from '@fastgpt/global/common/system/utils';
import { DBDatasetVectorTableName, DBDatasetValueVectorTableName } from './constants';
import { addLog } from '../system/log';
const getVectorObj = () => {
  if (PG_ADDRESS) return new PgVectorCtrl();
  if (OCEANBASE_ADDRESS) return new ObVectorCtrl();
  if (MILVUS_ADDRESS) return new MilvusCtrl();

  return new PgVectorCtrl();
};

const getChcheKey = (teamId: string) => `${CacheKeyEnum.team_vector_count}:${teamId}`;
const onDelCache = throttle((teamId: string) => delRedisCache(getChcheKey(teamId)), 30000, {
  leading: true,
  trailing: true
});
const onIncrCache = (teamId: string) => incrValueToCache(getChcheKey(teamId), 1);

const Vector = getVectorObj();

export const initVectorStore = Vector.init;
export const recallFromVectorStore = (props: EmbeddingRecallCtrlProps) =>
  retryFn(() => Vector.embRecall(props));
export const databaseEmbeddingRecall = Vector.databaseEmbRecall;
export const getVectorDataByTime = Vector.getVectorDataByTime;

export const getVectorCountByTeamId = async (teamId: string) => {
  const key = getChcheKey(teamId);

  const countStr = await getRedisCache(key);
  if (countStr) {
    return Number(countStr);
  }

  const count = await Vector.getVectorCountByTeamId(teamId);

  await setRedisCache(key, count, CacheKeyEnumTime.team_vector_count);

  return count;
};

export const getVectorCountByDatasetId = Vector.getVectorCountByDatasetId;
export const getVectorCountByCollectionId = Vector.getVectorCountByCollectionId;

export const insertDatasetDataVector = async ({
  model,
  inputs,
  ...props
}: InsertVectorProps & {
  inputs: string[];
  model: EmbeddingModelItemType;
}) => {
  // 调试日志：打印每个分片的内容和长度
  const { countPromptTokens } = await import('../string/tiktoken/index');
  for (let i = 0; i < inputs.length; i++) {
    const chunkText = inputs[i];
    const chunkTokens = await countPromptTokens(chunkText);
    addLog.info(`[Embedding Debug] Chunk ${i + 1}/${inputs.length}`, {
      datasetId: props.datasetId,
      collectionId: props.collectionId,
      charLength: chunkText.length,
      tokenCount: chunkTokens,
      maxToken: model.maxToken,
      isOverToken: chunkTokens > model.maxToken,
      content: chunkText
    });
  }

  let vectors: number[][];
  let tokens: number;
  try {
    const result = await getVectorsByText({
      model,
      input: inputs,
      type: 'db'
    });
    vectors = result.vectors;
    tokens = result.tokens;
  } catch (error: any) {
    // 打印embedding失败时的分片详情
    addLog.error(`[Embedding Error] Failed to get vectors`, {
      datasetId: props.datasetId,
      collectionId: props.collectionId,
      inputCount: inputs.length,
      error: error?.message || error,
      chunks: inputs.map((text, idx) => ({
        index: idx,
        charLength: text.length,
        content: text
      }))
    });
    throw error;
  }
  // 使用分批插入
  const batchSize = 10;
  const allInsertIds: string[] = [];

  const insertData = async (startIndex: number) => {
    const batchVectors = vectors.slice(startIndex, startIndex + batchSize);

    if (batchVectors.length === 0) return;

    try {
      const { insertIds } = await retryFn(() =>
        Vector.insert({
          ...props,
          vectors: batchVectors
        })
      );

      if (insertIds) {
        allInsertIds.push(...insertIds);
      }
    } catch (error: any) {
      // 打印向量插入失败时的批次信息
      const batchInputs = inputs.slice(startIndex, startIndex + batchSize);
      addLog.error(`[Vector Insert Error] Failed to insert vectors`, {
        datasetId: props.datasetId,
        collectionId: props.collectionId,
        batchStartIndex: startIndex,
        batchSize: batchVectors.length,
        error: error?.message || error,
        chunks: batchInputs.map((text, idx) => ({
          index: startIndex + idx,
          charLength: text.length,
          content: text
        }))
      });
      throw error;
    }

    return insertData(startIndex + batchSize);
  };

  await insertData(0);

  onIncrCache(props.teamId);

  return {
    tokens,
    insertIds: allInsertIds
  };
};

export const deleteDatasetDataVector = async (props: DelDatasetVectorCtrlProps) => {
  const result = await retryFn(() => Vector.delete(props));
  onDelCache(props.teamId);
  return result;
};

/*Database Dataset specific operations*/
export const insertCoulmnDescriptionVector = async ({
  model,
  query,
  teamId,
  datasetId,
  collectionId,
  column_des_index
}: {
  model: EmbeddingModelItemType;
  query: string;
  teamId: string;
  datasetId: string;
  collectionId: string;
  column_des_index: string;
}) => {
  return retryFn(async () => {
    // Step 1: Get vectors from text (Embedding)
    let vectors: number[][];
    let tokens: number;
    try {
      const result = await getVectorsByText({
        model,
        input: query,
        type: 'db'
      });
      vectors = result.vectors;
      tokens = result.tokens;
    } catch (error: any) {
      throw new Error(`Embedding Error: ${error?.message || 'Unknown error'}`);
    }

    // Step 2: Insert vectors to database
    let insertIds: string[];
    try {
      const result = await Vector.insert({
        teamId,
        datasetId,
        collectionId,
        vectors: vectors,
        column_des_index,
        tableName: DBDatasetVectorTableName
      });
      insertIds = result.insertIds;
    } catch (error: any) {
      throw new Error(`Vector Insert Error: ${error?.message || 'Unknown error'}`);
    }

    addLog.debug('insertCoulmnDescriptionVector', { insertIds });
    onIncrCache(teamId);

    return {
      tokens,
      insertIds
    };
  });
};

export const insertColumnValueVector = async ({
  model,
  query,
  teamId,
  datasetId,
  collectionId,
  column_val_index
}: {
  model: EmbeddingModelItemType;
  query: string;
  teamId: string;
  datasetId: string;
  collectionId: string;
  column_val_index: string;
}) => {
  return retryFn(async () => {
    // Step 1: Get vectors from text (Embedding)
    let vectors: number[][];
    let tokens: number;
    try {
      const result = await getVectorsByText({
        model,
        input: query,
        type: 'db'
      });
      vectors = result.vectors;
      tokens = result.tokens;
    } catch (error: any) {
      throw new Error(`Embedding Error: ${error?.message || 'Unknown error'}`);
    }

    // Step 2: Insert vectors to database
    let insertIds: string[];
    try {
      const result = await Vector.insert({
        teamId,
        datasetId,
        collectionId,
        vectors: vectors,
        column_val_index,
        tableName: DBDatasetValueVectorTableName
      });
      insertIds = result.insertIds;
    } catch (error: any) {
      throw new Error(`Vector Insert Error: ${error?.message || 'Unknown error'}`);
    }

    return {
      tokens,
      insertIds
    };
  });
};
