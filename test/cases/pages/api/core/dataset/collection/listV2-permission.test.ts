/**
 * listV2 handler 权限集成测试（真实 MongoDB）
 *
 * 覆盖两个核心需求：
 *   1. searchText 受 parentId 限制：folder 内搜索不会命中其他 folder / 根目录的匹配项
 *   2. 非团队 owner 时：
 *      - 继承型 collection（inheritPermission=true）直接可读（父级已鉴权）
 *      - 独立型 collection 仅当存在 personal/group/org 授权才可读
 *      - 分页结果中返回每个 collection 的真实权限
 *
 * 运行方式（从项目根目录）：
 *   node_modules/.bin/vitest run test/cases/pages/api/core/dataset/collection/listV2-permission.test.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ReadRoleVal,
  WriteRoleVal,
  PerResourceTypeEnum
} from '@fastgpt/global/support/permission/constant';
import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { DatasetPermission } from '@fastgpt/global/support/permission/dataset/controller';
import { MongoDatasetCollection } from '@fastgpt/service/core/dataset/collection/schema';
import { MongoDataset } from '@fastgpt/service/core/dataset/schema';
import { MongoResourcePermission } from '@fastgpt/service/support/permission/schema';
import { MongoMemberGroupModel } from '@fastgpt/service/support/permission/memberGroup/memberGroupSchema';
import { MongoGroupMemberModel } from '@fastgpt/service/support/permission/memberGroup/groupMemberSchema';

// ─── mock 中间件与鉴权 ──────────────────────────────────────────────────────
vi.mock('@/service/middleware/entry', () => ({
  NextAPI: (fn: any) => fn
}));

vi.mock('@fastgpt/service/support/permission/dataset/auth', () => ({
  authDataset: vi.fn(),
  authDatasetCollection: vi.fn()
}));

vi.mock('@fastgpt/service/support/user/team/controller', () => ({
  getTmbInfoByTmbId: vi.fn()
}));

import listV2Handler from '@/pages/api/core/dataset/collection/listV2';
import { authDataset, authDatasetCollection } from '@fastgpt/service/support/permission/dataset/auth';
import { getTmbInfoByTmbId } from '@fastgpt/service/support/user/team/controller';

const newId = () => String(new Types.ObjectId());
import { Types } from '@fastgpt/service/common/mongo';

const callHandler = (body: Record<string, any>) =>
  listV2Handler({ body } as any) as Promise<{ list: any[]; total: number }>;

describe('listV2 handler - searchText 受 parentId 限制', () => {
  let teamId: string;
  let tmbId: string;
  let datasetId: string;
  let folderA: string;
  let folderB: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    teamId = newId();
    tmbId = newId();

    const dataset = await MongoDataset.create({
      teamId,
      tmbId,
      name: 'search-test-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    datasetId = String(dataset._id);

    const createCol = async (name: string, parentId: string | null, type = DatasetCollectionTypeEnum.file) =>
      String(
        (
          await MongoDatasetCollection.create({
            teamId,
            tmbId,
            datasetId,
            parentId,
            type,
            name
          })
        )._id
      );

    folderA = await createCol('folder-a', null, DatasetCollectionTypeEnum.folder);
    folderB = await createCol('folder-b', null, DatasetCollectionTypeEnum.folder);
    await createCol('target-abc', folderA);
    await createCol('target-xyz', folderA);
    await createCol('target-root', null);
    await createCol('target-in-b', folderB);

    // 团队 owner：跳过 collection 级权限过滤
    vi.mocked(getTmbInfoByTmbId).mockResolvedValue({
      teamId,
      permission: { isOwner: true }
    } as any);
    vi.mocked(authDataset).mockResolvedValue({
      teamId,
      tmbId,
      permission: new DatasetPermission({ isOwner: true })
    } as any);
    vi.mocked(authDatasetCollection).mockResolvedValue({
      teamId,
      tmbId,
      permission: new DatasetPermission({ isOwner: true })
    } as any);
  });

  it('searchText + parentId=folderA → 只返回 folderA 内匹配项', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      searchText: 'target',
      simple: true,
      pageSize: 100,
      offset: 0
    });

    const names = list.map((item) => item.name).sort();
    expect(total).toBe(2);
    expect(names).toEqual(['target-abc', 'target-xyz']);
  });

  it('searchText + parentId=null（根目录）→ 只返回根目录匹配项', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: null,
      searchText: 'target',
      simple: true,
      pageSize: 100,
      offset: 0
    });

    const names = list.map((item) => item.name).sort();
    expect(total).toBe(1);
    expect(names).toEqual(['target-root']);
  });
});

describe('listV2 handler - 非 owner 权限过滤与真实权限', () => {
  let teamId: string;
  let viewerTmbId: string;
  let creatorTmbId: string;
  let datasetId: string;
  let folderA: string;
  let groupId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    teamId = newId();
    viewerTmbId = newId();
    creatorTmbId = newId();

    const dataset = await MongoDataset.create({
      teamId,
      tmbId: creatorTmbId,
      name: 'perm-test-dataset',
      type: 'dataset',
      vectorModelId: 'text-embedding-3-small',
      agentModelId: 'gpt-4o-mini'
    });
    datasetId = String(dataset._id);

    const group = await MongoMemberGroupModel.create({ teamId, name: 'viewer-group' });
    groupId = String(group._id);
    await MongoGroupMemberModel.create({ teamId, tmbId: viewerTmbId, groupId });

    const createCol = async (
      name: string,
      parentId: string | null,
      opts: { type?: DatasetCollectionTypeEnum; inheritPermission?: boolean } = {}
    ) =>
      String(
        (
          await MongoDatasetCollection.create({
            teamId,
            tmbId: creatorTmbId,
            datasetId,
            parentId,
            type: opts.type ?? DatasetCollectionTypeEnum.file,
            name,
            ...(opts.inheritPermission !== undefined
              ? { inheritPermission: opts.inheritPermission }
              : {})
          })
        )._id
      );

    folderA = await createCol('folder-a', null, { type: DatasetCollectionTypeEnum.folder });
    // 创建各文件
    await createCol('file-inherited', folderA, { inheritPermission: true });
    const personalFile = await createCol('file-independent-personal', folderA, {
      inheritPermission: false
    });
    await createCol('file-independent-none', folderA, { inheritPermission: false });
    const groupFile = await createCol('file-independent-group', folderA, {
      inheritPermission: false
    });

    // folderA 本身：查看者经 group 获得读权限 → 继承型文件可直接读
    await MongoResourcePermission.create({
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId: folderA,
      permission: ReadRoleVal,
      groupId
    });
    // 独立型 personal：查看者自己的 WriteRole
    await MongoResourcePermission.create({
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId: personalFile,
      permission: WriteRoleVal,
      tmbId: viewerTmbId
    });
    // 独立型 group：经 group 授权
    await MongoResourcePermission.create({
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId: groupFile,
      permission: ReadRoleVal,
      groupId
    });

    // 普通成员
    vi.mocked(getTmbInfoByTmbId).mockResolvedValue({
      teamId,
      permission: { isOwner: false }
    } as any);
    // 查看者能访问 folderA（经 group 读权限）
    vi.mocked(authDatasetCollection).mockResolvedValue({
      teamId,
      tmbId: viewerTmbId,
      permission: new DatasetPermission({ role: ReadRoleVal })
    } as any);
    vi.mocked(authDataset).mockResolvedValue({
      teamId,
      tmbId: viewerTmbId,
      permission: new DatasetPermission({ role: ReadRoleVal })
    } as any);
  });

  it('非 owner 列出 folderA：继承型/有授权文件可见，无授权文件被过滤，并返回真实权限', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      simple: true,
      pageSize: 100,
      offset: 0
    });

    const names = list.map((item) => item.name).sort();
    // 继承型 + personal 授权 + group 授权 可见；无授权不可见
    expect(total).toBe(3);
    expect(names).toEqual([
      'file-independent-group',
      'file-independent-personal',
      'file-inherited'
    ]);

    const byName = new Map(list.map((item) => [item.name, item]));
    // 继承型：权限来自父级（folderA 的 ReadRole）
    expect(byName.get('file-inherited')!.permission.hasReadPer).toBe(true);
    expect(byName.get('file-inherited')!.permission.hasWritePer).toBe(false);
    // personal 授权：WriteRole
    expect(byName.get('file-independent-personal')!.permission.hasWritePer).toBe(true);
    // group 授权：ReadRole
    expect(byName.get('file-independent-group')!.permission.hasWritePer).toBe(false);
  });
});
