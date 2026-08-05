/**
 * 删除 dataset / collection 时清理 resource_permissions 的测试
 *
 * 覆盖：
 *   - delCollection 删除 collection 时同步删除其 resource_permissions
 *   - deleteDatasets 删除 dataset 时同步删除 dataset 及下属 collection 的 resource_permissions
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Types } from '@fastgpt/service/common/mongo';
import { MongoDataset } from '@fastgpt/service/core/dataset/schema';
import { MongoDatasetCollection } from '@fastgpt/service/core/dataset/collection/schema';
import { MongoResourcePermission } from '@fastgpt/service/support/permission/schema';
import { delCollection } from '@fastgpt/service/core/dataset/collection/controller';
import { deleteDatasets } from '@fastgpt/service/core/dataset/delete/processor';
import { PerResourceTypeEnum } from '@fastgpt/global/support/permission/constant';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';

const newId = () => String(new Types.ObjectId());

describe('删除 dataset / collection 时清理 resource_permissions', () => {
  let teamId: string;
  let tmbId: string;

  beforeEach(() => {
    teamId = newId();
    tmbId = newId();
  });

  it('delCollection 应删除对应 collection 的 resource_permissions', async () => {
    const dataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'test-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    const datasetId = String(dataset._id);

    const collection = await MongoDatasetCollection.create({
      teamId,
      tmbId,
      datasetId,
      parentId: null,
      name: 'test-collection',
      type: 'file',
      trainingType: 'chunk'
    });
    const collectionId = String(collection._id);

    // 创建 collection 权限
    await MongoResourcePermission.create({
      teamId,
      tmbId,
      resourceType: PerResourceTypeEnum.collection,
      resourceId: collectionId,
      permission: 1
    });

    expect(
      await MongoResourcePermission.countDocuments({
        teamId,
        resourceType: PerResourceTypeEnum.collection,
        resourceId: collectionId
      })
    ).toBe(1);

    await mongoSessionRun((session) =>
      delCollection({
        collections: [collection],
        delImg: false,
        delFile: false,
        session
      })
    );

    expect(
      await MongoResourcePermission.countDocuments({
        teamId,
        resourceType: PerResourceTypeEnum.collection,
        resourceId: collectionId
      })
    ).toBe(0);

    // dataset 权限不应被误删
    expect(
      await MongoResourcePermission.countDocuments({
        teamId,
        resourceType: PerResourceTypeEnum.dataset,
        resourceId: datasetId
      })
    ).toBe(0);
  });

  it('deleteDatasets 应删除 dataset 及下属 collection 的 resource_permissions', async () => {
    const dataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'test-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    const datasetId = String(dataset._id);

    const collection = await MongoDatasetCollection.create({
      teamId,
      tmbId,
      datasetId,
      parentId: null,
      name: 'test-collection',
      type: 'file',
      trainingType: 'chunk'
    });
    const collectionId = String(collection._id);

    // 创建 dataset 权限
    await MongoResourcePermission.create({
      teamId,
      tmbId,
      resourceType: PerResourceTypeEnum.dataset,
      resourceId: datasetId,
      permission: 1
    });

    // 创建 collection 权限
    await MongoResourcePermission.create({
      teamId,
      tmbId,
      resourceType: PerResourceTypeEnum.collection,
      resourceId: collectionId,
      permission: 1
    });

    await deleteDatasets({
      teamId,
      datasets: [{ _id: datasetId, avatar: '', teamId }]
    });

    expect(
      await MongoResourcePermission.countDocuments({
        teamId,
        resourceType: PerResourceTypeEnum.dataset,
        resourceId: datasetId
      })
    ).toBe(0);

    expect(
      await MongoResourcePermission.countDocuments({
        teamId,
        resourceType: PerResourceTypeEnum.collection,
        resourceId: collectionId
      })
    ).toBe(0);

    // dataset 和 collection 应已被物理删除
    expect(await MongoDataset.countDocuments({ _id: datasetId, teamId })).toBe(0);
    expect(await MongoDatasetCollection.countDocuments({ _id: collectionId, teamId })).toBe(0);
  });

  it('deleteDatasets 应删除子 dataset 及所有 collection 的 resource_permissions', async () => {
    const rootDataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'root-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    const rootDatasetId = String(rootDataset._id);

    const childDataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'child-dataset',
      type: 'dataset',
      parentId: rootDatasetId,
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    const childDatasetId = String(childDataset._id);

    const collection = await MongoDatasetCollection.create({
      teamId,
      tmbId,
      datasetId: childDatasetId,
      parentId: null,
      name: 'child-collection',
      type: 'file',
      trainingType: 'chunk'
    });
    const collectionId = String(collection._id);

    const resourceIds = [rootDatasetId, childDatasetId, collectionId];

    await MongoResourcePermission.insertMany(
      resourceIds.map((resourceId) => ({
        teamId,
        tmbId,
        resourceType: resourceId === collectionId
          ? PerResourceTypeEnum.collection
          : PerResourceTypeEnum.dataset,
        resourceId,
        permission: 1
      }))
    );

    await deleteDatasets({
      teamId,
      datasets: [
        { _id: rootDatasetId, avatar: '', teamId },
        { _id: childDatasetId, avatar: '', teamId }
      ]
    });

    const remaining = await MongoResourcePermission.countDocuments({
      teamId,
      resourceId: { $in: resourceIds }
    });
    expect(remaining).toBe(0);
  });
});
