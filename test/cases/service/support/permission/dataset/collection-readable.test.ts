/**
 * getReadableCollectionIds / getCollectionPermissionsMap 单元测试
 *
 * 覆盖语义（对应 listV2 权限优化需求）：
 *   1. 继承型 collection（非 folder 且 inheritPermission !== false）→ 直接可读（父级已鉴权）
 *   2. 独立型 collection（folder 或 inheritPermission === false）→ 仅查自身 MongoResourcePermission
 *   3. personal（tmbId 匹配）权限优先级高于 group/org
 *   4. group / org 权限可让独立型 collection 可读
 *   5. 无权限记录 → 不可读（不进入 readableIds / permissionsMap）
 *   6. owner 以权限记录中的 owner clb（permission === OwnerRoleVal 的 tmbId 记录）为准；
 *      collection.tmbId 只是创建者，所有权可能已转移，不作为 owner 判断依据
 *   7. MongoResourcePermission 只查独立型 resourceId（fn1），且 $or 只匹配当前用户相关的记录
 *   8. 继承型的真实权限 = sumPer(parentPermission.role, 自身 clb 合并角色)（fn2）
 *
 * 运行方式（从项目根目录）：
 *   node_modules/.bin/vitest run test/cases/service/support/permission/dataset/collection-readable.test.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ReadRoleVal,
  WriteRoleVal,
  ManageRoleVal,
  OwnerRoleVal,
  PerResourceTypeEnum
} from '@fastgpt/global/support/permission/constant';
import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { DatasetPermission } from '@fastgpt/global/support/permission/dataset/controller';

// ─── mock 底层依赖 ──────────────────────────────────────────────────────────
vi.mock('@fastgpt/service/support/permission/schema', () => ({
  MongoResourcePermission: { find: vi.fn(), distinct: vi.fn() }
}));

// ─── 被测函数 ───────────────────────────────────────────────────────────────
import { MongoResourcePermission } from '@fastgpt/service/support/permission/schema';
import {
  getReadableCollectionIds,
  getCollectionPermissionsMap
} from '@fastgpt/service/support/permission/dataset/collection';

// ─── 辅助 ───────────────────────────────────────────────────────────────────
const teamId = 'team-1';
const tmbId = 'tmb-1';
const groupIds = ['group-1', 'group-2'];
const orgIds = ['org-1', 'org-parent'];

const parentFolderPermission = new DatasetPermission({ role: ReadRoleVal });

function makeCollectionMeta(opts: {
  id?: string;
  parentId?: string | null;
  inheritPermission?: boolean;
  type?: DatasetCollectionTypeEnum;
}) {
  return {
    _id: opts.id ?? `col-${Math.random().toString(36).slice(2)}`,
    tmbId: 'other-tmb',
    parentId: opts.parentId ?? null,
    inheritPermission: opts.inheritPermission ?? true,
    type: opts.type ?? DatasetCollectionTypeEnum.file
  };
}

function mockFindPermissions(records: any[]) {
  vi.mocked(MongoResourcePermission.find).mockReturnValue({
    lean: () => Promise.resolve(records)
  } as any);
}

function mockDistinct(resourceIds: any[]) {
  vi.mocked(MongoResourcePermission.distinct).mockResolvedValue(resourceIds as any);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getReadableCollectionIds', () => {
  it('继承型（非 folder 且 inheritPermission !== false）直接可读，且不查 MongoResourcePermission', async () => {
    const inherited = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: true
    });

    const readableIds = await getReadableCollectionIds({
      collections: [inherited],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(readableIds).toEqual([String(inherited._id)]);
    expect(MongoResourcePermission.distinct).not.toHaveBeenCalled();
  });

  it('独立型存在当前用户 tmbId 的 clb → 可读', async () => {
    const indep = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    mockDistinct([indep._id]);

    const readableIds = await getReadableCollectionIds({
      collections: [indep],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(readableIds).toEqual([String(indep._id)]);
  });

  it('group/org 权限可让独立型可读，无权限的独立型不可读', async () => {
    const groupFile = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    const orgFile = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    const noPerFile = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    mockDistinct([groupFile._id, orgFile._id]);

    const readableIds = await getReadableCollectionIds({
      collections: [groupFile, orgFile, noPerFile],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(readableIds.sort()).toEqual([String(groupFile._id), String(orgFile._id)].sort());
  });

  it('创建者存在自己的 owner clb → 可读；无 owner clb（所有权已转移）→ 不可读', async () => {
    const owned = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    const transferred = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    mockDistinct([owned._id]);

    const readableIds = await getReadableCollectionIds({
      collections: [owned, transferred],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(readableIds).toContain(String(owned._id));
    expect(readableIds).not.toContain(String(transferred._id));
  });

  it('MongoResourcePermission 只查独立型 resourceId（distinct），$or 匹配当前用户 tmbId/groupId/orgId', async () => {
    const folder = makeCollectionMeta({ type: DatasetCollectionTypeEnum.folder });
    const indep = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    const inherited = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: true
    });
    mockDistinct([]);

    await getReadableCollectionIds({
      collections: [folder, indep, inherited],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(MongoResourcePermission.distinct).toHaveBeenCalledTimes(1);
    const [field, query] = vi.mocked(MongoResourcePermission.distinct).mock.calls[0];
    expect(field).toBe('resourceId');
    expect(query.resourceType).toBe(PerResourceTypeEnum.collection);
    expect(query.teamId).toBe(teamId);
    // 继承型不进入 $in
    expect(query.resourceId.$in).toEqual(
      expect.arrayContaining([String(folder._id), String(indep._id)])
    );
    expect(query.resourceId.$in).not.toContain(String(inherited._id));
    expect(query.$or).toEqual([
      { tmbId },
      { groupId: { $in: groupIds } },
      { orgId: { $in: orgIds } }
    ]);
  });

  it('空集合直接返回空数组，不触发任何查询', async () => {
    const readableIds = await getReadableCollectionIds({
      collections: [],
      tmbId,
      teamId,
      groupIds,
      orgIds
    });

    expect(readableIds.length).toBe(0);
    expect(MongoResourcePermission.distinct).not.toHaveBeenCalled();
  });
});

describe('getCollectionPermissionsMap', () => {
  it('独立型 clb → map 返回真实权限，personal 优先级高于 group/org', async () => {
    const f = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    mockFindPermissions([
      { resourceId: f._id, tmbId, permission: WriteRoleVal },
      { resourceId: f._id, groupId: groupIds[0], permission: ManageRoleVal }
    ]);

    const map = await getCollectionPermissionsMap({
      collections: [f],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission
    });

    const per = map.get(String(f._id))!;
    expect(per.hasReadPer).toBe(true);
    expect(per.hasWritePer).toBe(true);
    expect(per.hasManagePer).toBe(false);
  });

  it('继承型无自身 clb → 真实权限 = 父级权限（role 一致，非同一引用）', async () => {
    const inherited = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: true
    });
    mockFindPermissions([]);

    const map = await getCollectionPermissionsMap({
      collections: [inherited],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission
    });

    const per = map.get(String(inherited._id))!;
    expect(per.hasReadPer).toBe(true);
    expect(per.hasWritePer).toBe(false);
    // 重新计算后的新对象，而非父级对象引用
    expect(per).not.toBe(parentFolderPermission);
  });

  it('继承型 + 自身 clb → 真实权限 = sumPer(父级, 自身)', async () => {
    const inherited = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: true
    });
    mockFindPermissions([{ resourceId: inherited._id, tmbId, permission: WriteRoleVal }]);

    const map = await getCollectionPermissionsMap({
      collections: [inherited],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission // ReadRoleVal
    });

    const per = map.get(String(inherited._id))!;
    // 父级 Read + 自身 Write → 可读可写
    expect(per.hasReadPer).toBe(true);
    expect(per.hasWritePer).toBe(true);
  });

  it('无权限的独立型不进入 map；继承型始终进入 map', async () => {
    const noPer = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    const inherited = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: true
    });
    mockFindPermissions([]);

    const map = await getCollectionPermissionsMap({
      collections: [noPer, inherited],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission
    });

    expect(map.has(String(noPer._id))).toBe(false);
    expect(map.has(String(inherited._id))).toBe(true);
  });

  it('owner clb → map 中 isOwner 为 true', async () => {
    const owned = makeCollectionMeta({
      type: DatasetCollectionTypeEnum.file,
      inheritPermission: false
    });
    mockFindPermissions([{ resourceId: owned._id, tmbId, permission: OwnerRoleVal }]);

    const map = await getCollectionPermissionsMap({
      collections: [owned],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission
    });

    expect(map.get(String(owned._id))!.isOwner).toBe(true);
  });

  it('空集合直接返回空 Map，不触发任何查询', async () => {
    const map = await getCollectionPermissionsMap({
      collections: [],
      tmbId,
      teamId,
      groupIds,
      orgIds,
      parentPermission: parentFolderPermission
    });

    expect(map.size).toBe(0);
    expect(MongoResourcePermission.find).not.toHaveBeenCalled();
  });
});
