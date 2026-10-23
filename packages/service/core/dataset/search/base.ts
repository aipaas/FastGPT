import { DatasetDataIndexTypeEnum } from '@fastgpt/global/core/dataset/data/constants';
import { addLog } from '../../../common/system/log';
import { RerankMethodEnum, SearchScoreTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { recallFromVectorStore } from '../../../common/vectorDB/controller';
import { getVectorsByText } from '../../ai/embedding';
import { getEmbeddingModelById } from '../../ai/model';
import { MongoDatasetData } from '../data/schema';
import { MongoDatasetCollection } from '../collection/schema';
import { readFromSecondary } from '../../../common/mongo/utils';
import { formatDatasetDataValue } from '../data/controller';
import { getCollectionSourceData } from '@fastgpt/global/core/dataset/collection/utils';
import type {
  DatasetCollectionSchemaType,
  DatasetDataSchemaType
} from '@fastgpt/global/core/dataset/type';
import type { SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';

// 数据库查询字段定义
export const datasetDataSelectField =
  '_id datasetId collectionId updateTime q a imageId imageDescMap chunkIndex indexes metadata';
export const datasetCollectionSelectField =
  '_id name fileId rawLink apiFileId externalFileId externalFileUrl';

/* ============= rerank 输入控制 ============= */
// 只重排前 N 条候选；最终结果只保留重排后的 topN，并按 rerank + 一阶段 RRF 排名融合（fused topN）。
export const getRerankTopN = (value?: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 20;
};
const RERANK_DOC_MAX_CHARS = 500;

/** 批量取 topN 数据的 summary 索引文本；失败时降级为空 map（q+a） */
export const getRerankSummaryMap = async (dataIds: string[]) => {
  const map = new Map<string, string>();
  if (dataIds.length === 0) return map;

  try {
    const docs = await MongoDatasetData.find({ _id: { $in: dataIds } }, '_id indexes', {
      ...readFromSecondary
    }).lean();
    docs.forEach((doc) => {
      const summary = doc.indexes?.find(
        (index) => index.type === DatasetDataIndexTypeEnum.summary
      )?.text;
      if (summary) map.set(String(doc._id), summary);
    });
  } catch (error) {
    addLog.warn('[rerank] Get summary failed, fallback to q+a', { error });
  }
  return map;
};

export const buildRerankText = (
  item: { id: string; q: string; a?: string },
  summaryMap: Map<string, string>,
  rerankMethod: RerankMethodEnum
) => {
  if (rerankMethod === RerankMethodEnum.question) return item.q;

  if (rerankMethod === RerankMethodEnum.summary_q) {
    const summary = summaryMap.get(item.id);
    const text = summary ? `${summary}\n${item.q}` : item.a ? `${item.q}\n${item.a}` : item.q;
    return text.length > RERANK_DOC_MAX_CHARS ? text.slice(0, RERANK_DOC_MAX_CHARS) : text;
  }

  return item.a ? `${item.q}\n${item.a}` : item.q;
};

/** 在线 rerank 的优先级 header（由网关/渠道识别；未配置时不影响旧行为） */
export const getRerankHeaders = () => {
  const header = process.env.RERANK_PRIORITY_HEADER;
  const value = process.env.RERANK_PRIORITY_VALUE;
  return header && value ? { [header]: value } : undefined;
};

export const embeddingRecall = async ({
  teamId,
  datasetIds,
  queries,
  modelId,
  limit,
  forbidCollectionIdList = [],
  filterCollectionIdList
}: {
  teamId: string;
  datasetIds: string[];
  queries: string[];
  modelId: string;
  limit: number;
  forbidCollectionIdList?: string[];
  filterCollectionIdList?: string[];
}): Promise<{
  embeddingRecallResults: SearchDataResponseItemType[][];
  tokens: number;
}> => {
  if (limit === 0) {
    return {
      embeddingRecallResults: [],
      tokens: 0
    };
  }

  const { vectors, tokens } = await getVectorsByText({
    model: getEmbeddingModelById(modelId),
    input: queries,
    type: 'query'
  });

  const recallResults = await Promise.all(
    vectors.map(async (vector) => {
      return await recallFromVectorStore({
        teamId,
        datasetIds,
        vector,
        limit,
        forbidCollectionIdList,
        filterCollectionIdList
      });
    })
  );

  // Get data and collections
  const collectionIdList = Array.from(
    new Set(recallResults.map((item) => item.results.map((item) => item.collectionId)).flat())
  );
  const indexDataIds = Array.from(
    new Set(recallResults.map((item) => item.results.map((item) => item.id?.trim())).flat())
  );

  const [dataMaps, collectionMaps] = await Promise.all([
    MongoDatasetData.find(
      {
        teamId,
        datasetId: { $in: datasetIds },
        collectionId: { $in: collectionIdList },
        'indexes.dataId': { $in: indexDataIds }
      },
      datasetDataSelectField,
      { ...readFromSecondary }
    )
      .lean()
      .then((res) => {
        const map = new Map<string, DatasetDataSchemaType>();

        res.forEach((item) => {
          item.indexes.forEach((index) => {
            map.set(String(index.dataId), item);
          });
        });

        return map;
      }),
    MongoDatasetCollection.find(
      {
        _id: { $in: collectionIdList },
        deleteTime: null
      },
      datasetCollectionSelectField,
      { ...readFromSecondary }
    )
      .lean()
      .then((res) => {
        const map = new Map<string, DatasetCollectionSchemaType>();

        res.forEach((item) => {
          map.set(String(item._id), item);
        });

        return map;
      })
  ]);

  const embeddingRecallResults = await Promise.all(
    recallResults.map(async (item) => {
      const set = new Set<string>();
      const results: SearchDataResponseItemType[] = [];

      for (let index = 0; index < item.results.length; index++) {
        const recallItem = item.results[index];
        const collection = collectionMaps.get(String(recallItem.collectionId));
        if (!collection) {
          console.log('Collection is not found', recallItem);
          continue;
        }

        const data = dataMaps.get(String(recallItem.id));
        if (!data) {
          console.log('Data is not found', recallItem);
          continue;
        }

        // 多个向量对应一个数据，每一路召回，保障数据只有一份
        if (set.has(data._id.toString())) {
          continue;
        }
        set.add(data._id.toString());

        const result: SearchDataResponseItemType = {
          id: String(data._id),
          updateTime: data.updateTime,
          ...formatDatasetDataValue({
            q: data.q,
            a: data.a,
            imageId: data.imageId,
            imageDescMap: data.imageDescMap
          }),
          chunkIndex: data.chunkIndex,
          datasetId: String(data.datasetId),
          collectionId: String(data.collectionId),
          ...getCollectionSourceData(collection),
          score: [
            {
              type: SearchScoreTypeEnum.embedding,
              value: recallItem?.score || 0,
              index: results.length
            }
          ]
        };

        results.push(result);
      }

      return results;
    })
  );

  return {
    embeddingRecallResults,
    tokens
  };
};
