/**
 * getReadableCollectionIds / getCollectionPermissionsMap 集成测试（真实 MongoDB）
 *
 * 用真实 MongoResourcePermission + group/org 数据验证两个封装函数的数据链路：
 *   - 继承型 collection 直接可读（不依赖权限表）
 *   - 独立型 collection 通过 personal/group/org 权限可读
 *   - 无权限的独立型不可读
 *   - 继承型真实权限 = sumPer(父级, 自身 clb)
 *   - owner 以权限记录中的 owner clb 为准；collection.tmbId 只是创建者，所有权可能已转移
 *
 * 运行方式（从项目根目录）：
 *   node_modules/.bin/vitest run test/cases/service/support/permission/dataset/collection-readable.integration.test.ts
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Types } from '@fastgpt/service/common/mongo';
import {
  ReadRoleVal,
  WriteRoleVal,
  OwnerRoleVal,
  PerResourceTypeEnum
} from '@fastgpt/global/support/permission/constant';
import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { DatasetPermission } from '@fastgpt/global/support/permission/dataset/controller';
import { MongoDatasetCollection } from '@fastgpt/service/core/dataset/collection/schema';
import { MongoDataset } from '@fastgpt/service/core/dataset/schema';
import { MongoResourcePermission } from '@fastgpt/service/support/permission/schema';
import { MongoMemberGroupModel } from '@fastgpt/service/support/permission/memberGroup/memberGroupSchema';
import { MongoGroupMemberModel } from '@fastgpt/service/support/permission/memberGroup/groupMemberSchema';
import { MongoOrgModel } from '@fastgpt/service/support/permission/org/orgSchema';
import { MongoOrgMemberModel } from '@fastgpt/service/support/permission/org/orgMemberSchema';
import {
  getReadableCollectionIds,
  getCollectionPermissionsMap
} from '@fastgpt/service/support/permission/dataset/collection';

const newId = () => String(new Types.ObjectId());

describe('getReadableCollectionIds / getCollectionPermissionsMap - 真实 MongoDB 集成', () => {
  let teamId: string;
  let tmbId: string;
  let otherTmbId: string;
  let datasetId: string;
  let groupId: string;
  let orgId: string;

  const parentFolderPermission = new DatasetPermission({ role: ReadRoleVal });

  beforeEach(async () => {
    teamId = newId();
    tmbId = newId();
    otherTmbId = newId();

    const dataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'perm-test-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    datasetId = String(dataset._id);

    // group + 成员关系
    const group = await MongoMemberGroupModel.create({ teamId, name: 'perm-group' });
    groupId = String(group._id);
    await MongoGroupMemberModel.create({ teamId, tmbId, groupId });

    // org + 成员关系（无父级，path 为空串）
    const org = await MongoOrgModel.create({
      teamId,
      name: 'perm-org',
      path: '',
      pathId: 'root'
    });
    orgId = String(org._id);
    await MongoOrgMemberModel.create({ teamId, tmbId, orgId });
  });

  async function createCollection(opts: {
    name: string;
    type: DatasetCollectionTypeEnum;
    parentId?: string;
    inheritPermission?: boolean;
    creator?: string;
  }) {
    const col = await MongoDatasetCollection.create({
      teamId,
      tmbId: opts.creator ?? otherTmbId,
      datasetId,
      parentId: opts.parentId ?? null,
      type: opts.type,
      name: opts.name,
      ...(opts.inheritPermission !== undefined
        ? { inheritPermission: opts.inheritPermission }
        : {})
    });
    return String(col._id);
  }

  // 调用方传入元数据：按 ids 查 collection 元数据
  async function getCollectionMeta(ids: string[]) {
    return MongoDatasetCollection.find(
      { _id: { $in: ids.map((id) => new Types.ObjectId(id)) } },
      '_id tmbId parentId inheritPermission type'
    ).lean();
  }

  async function addClb(resourceId: string, clb: { tmbId?: string; groupId?: string; orgId?: string }, permission = ReadRoleVal) {
    await MongoResourcePermission.create({
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId,
      permission,
      ...clb
    });
  }

  it('继承型直接可读；独立型按 personal/group/org 权限过滤', async () => {
    // A: folder（独立权限，经 group 授权）
    const folderA = await createCollection({
      name: 'folder-a',
      type: DatasetCollectionTypeEnum.folder
    });
    // B: 继承型 file，父级为 A
    const inheritedB = await createCollection({
      name: 'file-b',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: true
    });
    // C: 独立型 file，personal WriteRole
    const indepC = await createCollection({
      name: 'file-c',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });
    // D: 独立型 file，无任何授权
    const indepD = await createCollection({
      name: 'file-d',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });
    // E: 独立型 file，经 group 授权
    const indepE = await createCollection({
      name: 'file-e',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });
    // F: 独立型 file，经 org 授权
    const indepF = await createCollection({
      name: 'file-f',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });

    await addClb(folderA, { groupId });
    await addClb(indepC, { tmbId }, WriteRoleVal);
    await addClb(indepE, { groupId });
    await addClb(indepF, { orgId });

    const ids = [folderA, inheritedB, indepC, indepD, indepE, indepF];
    const collections = await getCollectionMeta(ids);

    // fn1：可读 = folderA(group)、inheritedB(继承)、indepC(personal)、indepE(group)、indepF(org)
    const readableIds = await getReadableCollectionIds({
      collections,
      tmbId,
      teamId,
      groupIds: [groupId],
      orgIds: [orgId]
    });
    expect(readableIds.sort()).toEqual([folderA, inheritedB, indepC, indepE, indepF].sort());
    expect(readableIds).not.toContain(indepD);

    // fn2：真实权限校验
    const permissionsMap = await getCollectionPermissionsMap({
      collections,
      tmbId,
      teamId,
      groupIds: [groupId],
      orgIds: [orgId],
      parentPermission: parentFolderPermission
    });
    // 独立型 personal WriteRole
    expect(permissionsMap.get(indepC)!.hasWritePer).toBe(true);
    // 继承型 = 父级 Read + 自身(0) → 只读
    expect(permissionsMap.get(inheritedB)!.hasReadPer).toBe(true);
    expect(permissionsMap.get(inheritedB)!.hasWritePer).toBe(false);
    // folder 经 group 只读
    expect(permissionsMap.get(folderA)!.hasReadPer).toBe(true);
    expect(permissionsMap.get(folderA)!.hasWritePer).toBe(false);
    // 无授权独立型不进入 map
    expect(permissionsMap.has(indepD)).toBe(false);
  });

  it('创建者存在自己的 owner clb → owner；所有权转移后创建者不再 owner', async () => {
    const creatorFile = await createCollection({
      name: 'file-creator',
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false,
      creator: tmbId
    });
    const transferredFile = await createCollection({
      name: 'file-transferred',
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false,
      creator: tmbId
    });
    // 创建时的 owner clb（createResourceDefaultCollaborators 写入 {tmbId, permission: OwnerRoleVal}）
    await addClb(creatorFile, { tmbId }, OwnerRoleVal);
    // 所有权已转移：owner clb 属于 otherTmbId
    await addClb(transferredFile, { tmbId: otherTmbId }, OwnerRoleVal);

    const collections = await getCollectionMeta([creatorFile, transferredFile]);

    const readableIds = await getReadableCollectionIds({
      collections,
      tmbId,
      teamId,
      groupIds: [groupId],
      orgIds: [orgId]
    });
    expect(readableIds).toContain(creatorFile);
    expect(readableIds).not.toContain(transferredFile);

    const permissionsMap = await getCollectionPermissionsMap({
      collections,
      tmbId,
      teamId,
      groupIds: [groupId],
      orgIds: [orgId],
      parentPermission: parentFolderPermission
    });
    expect(permissionsMap.get(creatorFile)!.isOwner).toBe(true);
    expect(permissionsMap.has(transferredFile)).toBe(false);
  });

  it('权限查询命中 resourceId 索引（无 COLLSCAN），$or 作为过滤条件精确命中', async () => {
    const folderA = await createCollection({
      name: 'folder-a',
      type: DatasetCollectionTypeEnum.folder
    });
    const inheritedB = await createCollection({
      name: 'file-b',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: true
    });
    const personal = await createCollection({
      name: 'file-personal',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });
    const groupFile = await createCollection({
      name: 'file-group',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });
    const orgFile = await createCollection({
      name: 'file-org',
      type: DatasetCollectionTypeEnum.file,
      parentId: folderA,
      inheritPermission: false
    });

    await addClb(personal, { tmbId });
    await addClb(groupFile, { groupId });
    await addClb(orgFile, { orgId });

    // 噪音数据：同 team、同 resourceType，但 resourceId 不在本次查询范围内（用于验证非全表扫描）
    for (let i = 0; i < 10; i++) {
      await addClb(newId(), { tmbId: otherTmbId });
    }

    // 确保 schema 声明的 partial 索引已建立，否则 explain 会退回 COLLSCAN
    await MongoResourcePermission.syncIndexes();

    // 复刻 getReadableCollectionIds 内部 buildPermissionQuery 的查询形状
    const independentIds = [folderA, personal, groupFile, orgFile];
    const query = {
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId: { $in: independentIds },
      $or: [{ tmbId }, { groupId: { $in: [groupId] } }, { orgId: { $in: [orgId] } }]
    };

    const explain = await MongoResourcePermission.find(query).explain('executionStats');

    // 未走 COLLSCAN
    const winningPlanStr = JSON.stringify(explain.queryPlanner.winningPlan);
    expect(winningPlanStr).not.toContain('COLLSCAN');

    // 命中 resourceId 通用索引（resourceType_1_teamId_1_resourceId_1）
    expect(winningPlanStr).toContain('resourceType_1_teamId_1_resourceId_1');

    // 精确命中：只返回 3 条授权记录，且未多扫描无关文档（噪音数据存在时 COLLSCAN 会扫描全部 13 条）
    expect(explain.executionStats.nReturned).toBe(3);
    expect(explain.executionStats.totalDocsExamined).toBe(explain.executionStats.nReturned);
  });
});
