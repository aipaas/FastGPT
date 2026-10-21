/**
 * listV2 handler 权限回归测试（真实 MongoDB）
 *
 * 覆盖：
 *   1. 非 owner 浏览知识库目录时，继承型文件应可读（TD 2026092000201 回归）
 *   2. simple / 字段排序 / dataAmount / 状态筛选 / selectFolder 各分支权限过滤一致
 *   3. 根目录继承型文件仍可见
 *   4. 搜索仍为 dataset 级范围（不按 parentId 收窄）
 *
 * 运行方式（从 FastGPT 根目录）：
 *   node_modules/.bin/vitest run test/cases/pages/api/core/dataset/collection/listV2-permission.test.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ReadRoleVal,
  WriteRoleVal,
  PerResourceTypeEnum
} from '@fastgpt/global/support/permission/constant';
import {
  CollectionStatusEnum,
  DatasetCollectionTypeEnum
} from '@fastgpt/global/core/dataset/constants';
import { DatasetPermission } from '@fastgpt/global/support/permission/dataset/controller';
import { Types } from '@fastgpt/service/common/mongo';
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

const callHandler = (body: Record<string, any>) =>
  listV2Handler({ body } as any) as Promise<{ list: any[]; total: number }>;

describe('listV2 handler - 非 owner 目录浏览权限', () => {
  let teamId: string;
  let viewerTmbId: string;
  let creatorTmbId: string;
  let datasetId: string;
  let groupId: string;
  let folderA: string;
  let folderB: string;
  let inheritedFile: string;
  let personalFile: string;
  let groupFile: string;
  let noPerFile: string;
  let nestedFolder: string;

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
    await MongoGroupMemberModel.create({ groupId, tmbId: viewerTmbId });

    const readyStats = {
      dataAmount: 1,
      processedCount: 1,
      trainingAmount: 0,
      statsUpdatedAt: new Date()
    };

    const createCol = async (
      name: string,
      parentId: string | null,
      opts: {
        type?: DatasetCollectionTypeEnum;
        inheritPermission?: boolean;
        stats?: boolean;
        datasetId?: string;
      } = {}
    ) =>
      String(
        (
          await MongoDatasetCollection.create({
            teamId,
            tmbId: creatorTmbId,
            datasetId: opts.datasetId ?? datasetId,
            parentId,
            type: opts.type ?? DatasetCollectionTypeEnum.file,
            name,
            ...(opts.inheritPermission !== undefined
              ? { inheritPermission: opts.inheritPermission }
              : {}),
            ...(opts.stats ? readyStats : {})
          })
        )._id
      );

    const grantGroupRead = (resourceId: string) =>
      MongoResourcePermission.create({
        resourceType: PerResourceTypeEnum.collection,
        teamId,
        resourceId,
        permission: ReadRoleVal,
        groupId
      });

    folderA = await createCol('folder-a', null, { type: DatasetCollectionTypeEnum.folder });
    folderB = await createCol('folder-b', null, { type: DatasetCollectionTypeEnum.folder });

    // folderA 内的文件
    inheritedFile = await createCol('file-inherited', folderA, {
      inheritPermission: true,
      stats: true
    });
    personalFile = await createCol('file-independent-personal', folderA, {
      inheritPermission: false,
      stats: true
    });
    groupFile = await createCol('file-independent-group', folderA, {
      inheritPermission: false,
      stats: true
    });
    noPerFile = await createCol('file-independent-none', folderA, {
      inheritPermission: false,
      stats: true
    });
    nestedFolder = await createCol('nested-folder', folderA, {
      type: DatasetCollectionTypeEnum.folder
    });
    // 搜索用：folderA / folderB 内各一个匹配项
    await createCol('target-in-a', folderA, { inheritPermission: true, stats: true });
    await createCol('target-in-b', folderB, { inheritPermission: true });
    // 根目录继承型文件
    await createCol('file-root-inherited', null, { inheritPermission: true });

    // folderA 本身：查看者经 group 获得读权限 → 继承型文件可直接读
    await grantGroupRead(folderA);
    // folderB / nestedFolder：查看者经 group 获得读权限
    await grantGroupRead(folderB);
    await grantGroupRead(nestedFolder);
    // 独立型 personal：查看者自己的 WriteRole
    await MongoResourcePermission.create({
      resourceType: PerResourceTypeEnum.collection,
      teamId,
      resourceId: personalFile,
      permission: WriteRoleVal,
      tmbId: viewerTmbId
    });
    // 独立型 group：经 group 授权
    await grantGroupRead(groupFile);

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

  const namesOf = (list: any[]) => list.map((item) => item.name).sort();

  it('simple 模式：继承型/有授权文件可见，无授权文件被过滤，并返回真实权限', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      simple: true,
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(5);
    expect(namesOf(list)).toEqual([
      'file-independent-group',
      'file-independent-personal',
      'file-inherited',
      'nested-folder',
      'target-in-a'
    ]);
    expect(namesOf(list)).not.toContain('file-independent-none');

    const byName = new Map(list.map((item) => [item.name, item]));
    // 继承型：权限来自父级（folderA 的 ReadRole）
    expect(byName.get('file-inherited')!.permission.hasReadPer).toBe(true);
    expect(byName.get('file-inherited')!.permission.hasWritePer).toBe(false);
    // personal 授权：WriteRole
    expect(byName.get('file-independent-personal')!.permission.hasWritePer).toBe(true);
    // group 授权：ReadRole
    expect(byName.get('file-independent-group')!.permission.hasWritePer).toBe(false);
  });

  it('默认字段排序：继承型文件同样可见', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(5);
    expect(namesOf(list)).toContain('file-inherited');
    expect(namesOf(list)).not.toContain('file-independent-none');
  });

  it('dataAmount 排序：继承型文件同样可见', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      sortBy: 'dataAmount',
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(5);
    expect(namesOf(list)).toContain('file-inherited');
    expect(namesOf(list)).not.toContain('file-independent-none');
  });

  it('状态筛选（内存分页）：继承型文件可见，folder 被排除', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      status: [CollectionStatusEnum.ready],
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(4);
    expect(namesOf(list)).toEqual([
      'file-independent-group',
      'file-independent-personal',
      'file-inherited',
      'target-in-a'
    ]);
    expect(list.find((item) => item.name === 'file-inherited')!.status).toBe(
      CollectionStatusEnum.ready
    );
  });

  it('selectFolder：仅返回可见 folder，且权限来自自身 CLB', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      selectFolder: true,
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(1);
    expect(namesOf(list)).toEqual(['nested-folder']);
    expect(list[0].permission.hasReadPer).toBe(true);
  });

  it('根目录：继承型文件通过 dataset 权限可见', async () => {
    const { list } = await callHandler({
      datasetId,
      parentId: null,
      simple: true,
      pageSize: 100,
      offset: 0
    });

    expect(namesOf(list)).toContain('file-root-inherited');
  });

  it('搜索保持 dataset 级范围：folderA 内搜索可命中 folderB 的匹配项', async () => {
    const { list, total } = await callHandler({
      datasetId,
      parentId: folderA,
      searchText: 'target',
      simple: true,
      pageSize: 100,
      offset: 0
    });

    expect(total).toBe(2);
    expect(namesOf(list)).toEqual(['target-in-a', 'target-in-b']);
  });
});
