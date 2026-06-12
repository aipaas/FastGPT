import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { authDatasetCollection } from '@fastgpt/service/support/permission/dataset/auth';
import { WritePermissionVal } from '@fastgpt/global/support/permission/constant';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import { MongoDatasetTraining } from '@fastgpt/service/core/dataset/training/schema';
import { pushDataListToTrainingQueue } from '@fastgpt/service/core/dataset/training/controller';
import { createTrainingUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { UsageSourceEnum } from '@fastgpt/global/support/wallet/usage/constants';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import { CommonErrEnum } from '@fastgpt/global/common/error/code/common';
import {
  TriggerEnhanceBodySchema,
  TriggerEnhanceResponseSchema,
  type TriggerEnhanceResponseType
} from '@fastgpt/global/openapi/core/dataset/collection/createApi';
import { addAuditLog } from '@fastgpt/service/support/user/audit/util';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';

async function handler(req: ApiRequestProps): Promise<TriggerEnhanceResponseType> {
  const { collectionId, datasetId, autoIndexes, hypeIndexes, small2bigIndexes } =
    TriggerEnhanceBodySchema.parse(req.body);

  if (!autoIndexes && !hypeIndexes && !small2bigIndexes) {
    throw new Error(CommonErrEnum.missingParams);
  }

  // Auth
  const { teamId, tmbId, collection } = await authDatasetCollection({
    req,
    authToken: true,
    authApiKey: true,
    collectionId,
    per: WritePermissionVal
  });

  if ((autoIndexes || hypeIndexes || small2bigIndexes) && !global.feConfigs?.isPlus) {
    throw new Error('Enhance features require Plus subscription');
  }

  // Query existing chunks
  const chunks = await MongoDatasetData.find(
    {
      teamId,
      datasetId,
      collectionId
    },
    '_id q a chunkIndex indexes'
  ).lean();

  const totalChunks = chunks.length;

  if (totalChunks === 0) {
    return TriggerEnhanceResponseSchema.parse({
      qaCount: 0,
      small2bigCount: 0,
      hypeCount: 0,
      totalChunks: 0
    });
  }

  const result = await mongoSessionRun(async (session) => {
    const { usageId: billId } = await createTrainingUsage({
      teamId: String(teamId),
      tmbId: String(tmbId),
      appName: collection.name || 'enhance',
      billSource: UsageSourceEnum.training,
      vectorModelId: collection.dataset.vectorModelId,
      agentModelId: collection.dataset.agentModelId,
      vllmModelId: collection.dataset.vlmModelId,
      session
    });

    const dataset = collection.dataset;

    let qaCount = 0;
    let small2bigCount = 0;
    let hypeCount = 0;

    // autoIndexes → push as qa mode
    if (autoIndexes) {
      const qaData = chunks
        .filter((c) => c.q)
        .map((c) => ({
          q: c.q,
          a: c.a,
          chunkIndex: c.chunkIndex
        }));
      if (qaData.length > 0) {
        const { insertLen } = await pushDataListToTrainingQueue({
          teamId: String(teamId),
          tmbId: String(tmbId),
          datasetId,
          collectionId,
          mode: TrainingModeEnum.qa,
          data: qaData,
          agentModelId: dataset.agentModelId,
          vectorModelId: dataset.vectorModelId,
          vlmModelId: dataset.vlmModelId,
          billId,
          session
        });
        qaCount = insertLen;
      }
    }

    // small2bigIndexes → push with dataId + existing indexes
    if (small2bigIndexes) {
      const sbData = chunks
        .filter((c) => c.a && c.a.trim().length > 0)
        .map((c) => ({
          id: String(c._id),
          q: c.q,
          a: c.a,
          chunkIndex: c.chunkIndex,
          indexes: c.indexes
        }));
      if (sbData.length > 0) {
        const { insertLen } = await pushDataListToTrainingQueue({
          teamId: String(teamId),
          tmbId: String(tmbId),
          datasetId,
          collectionId,
          mode: TrainingModeEnum.small2Big,
          data: sbData,
          agentModelId: dataset.agentModelId,
          vectorModelId: dataset.vectorModelId,
          vlmModelId: dataset.vlmModelId,
          billId,
          session
        });
        small2bigCount = insertLen;
      }
    }

    // hypeIndexes → direct insert (no pushDataList wrapper for hype mode)
    if (hypeIndexes) {
      const hypeData = chunks.filter((c) => c.q);
      if (hypeData.length > 0) {
        await MongoDatasetTraining.insertMany(
          hypeData.map((c) => ({
            teamId: String(teamId),
            tmbId: String(tmbId),
            datasetId,
            collectionId,
            mode: TrainingModeEnum.hype,
            q: c.q,
            a: c.a || '',
            chunkIndex: c.chunkIndex ?? 0,
            dataId: c._id,
            retryCount: 5,
            billId
          })),
          { session, ordered: true }
        );
        hypeCount = hypeData.length;
      }
    }

    return { qaCount, small2bigCount, hypeCount };
  });

  (async () => {
    addAuditLog({
      tmbId: String(tmbId),
      teamId: String(teamId),
      event: AuditEventEnum.RETRAIN_COLLECTION,
      params: {
        collectionName: collection.name,
        datasetName: collection.dataset?.name || '',
        datasetType: 'dataset'
      }
    });
  })();

  return TriggerEnhanceResponseSchema.parse({
    ...result,
    totalChunks
  });
}

export default NextAPI(handler);
