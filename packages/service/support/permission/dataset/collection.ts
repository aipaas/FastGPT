import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { type DatasetCollectionSchemaType } from '@fastgpt/global/core/dataset/type';
import { OwnerRoleVal, PerResourceTypeEnum } from '@fastgpt/global/support/permission/constant';
import { DatasetPermission } from '@fastgpt/global/support/permission/dataset/controller';
import { sumPer } from '@fastgpt/global/support/permission/utils';
import { MongoResourcePermission } from '../schema';

export type CollectionPermissionItemType = Pick<
  DatasetCollectionSchemaType,
  '_id' | 'tmbId' | 'parentId' | 'inheritPermission' | 'type'
>;

type OwnRoleType = { role: number; isOwner: boolean };

/** 按 resourceId 分组权限记录 */
function groupRolesByResourceId(roleList: any[]): Map<string, any[]> {
  const map = new Map<string, any[]>();
  for (const role of roleList) {
    const key = String(role.resourceId);
    const list = map.get(key) ?? [];
    list.push(role);
    map.set(key, list);
  }
  return map;
}

/**
 * 从已按当前用户过滤的权限记录中，算出该用户对某 resourceId 的自身角色与是否 owner。
 * - personal（tmbId）优先；否则 group/org 用 sumPer 合并。
 * - owner 以权限记录中的 owner clb（permission === OwnerRoleVal 的 tmbId 记录）为准，
 *   collection.tmbId 只是创建者，所有权可能已转移，不作为 owner 判断依据。
 */
function computeOwnRole(roles: any[], tmbId: string): OwnRoleType {
  const ownerRole = roles.find((role) => !!role.tmbId && role.permission === OwnerRoleVal);
  const isOwner = !!ownerRole && String(ownerRole.tmbId) === String(tmbId);

  const tmbRole = roles.find((role) => !!role.tmbId)?.permission;
  const groupAndOrgRole = sumPer(
    ...roles
      .filter((role) => !!role.groupId || !!role.orgId)
      .map((role) => role.permission)
  );

  return { role: tmbRole ?? groupAndOrgRole, isOwner };
}

/** 构造 MongoResourcePermission 查询：resourceId + 值匹配当前用户（tmbId/groupId/orgId） */
function buildPermissionQuery({
  teamId,
  resourceIds,
  tmbId,
  groupIds,
  orgIds
}: {
  teamId: string;
  resourceIds: string[];
  tmbId: string;
  groupIds: string[];
  orgIds: string[];
}) {
  return {
    resourceType: PerResourceTypeEnum.collection,
    teamId,
    resourceId: { $in: resourceIds },
    $or: [
      { tmbId },
      ...(groupIds.length ? [{ groupId: { $in: groupIds } }] : []),
      ...(orgIds.length ? [{ orgId: { $in: orgIds } }] : [])
    ]
  };
}

/**
 * fn1：输入已查好的 collection 元数据 + 当前用户，输出可读的 collection ids。
 * 继承型直接可读（父级已鉴权）；独立型仅当存在 personal/group/org 有效授权（hasReadPer）时可读。
 */
export async function getReadableCollectionIds({
  collections,
  tmbId,
  teamId,
  groupIds,
  orgIds
}: {
  collections: CollectionPermissionItemType[];
  tmbId: string;
  teamId: string;
  groupIds: string[];
  orgIds: string[];
}): Promise<string[]> {
  const readableIds: string[] = [];

  if (collections.length === 0) {
    return readableIds;
  }

  // 仅需要查询权限的 resourceId：独立型 collection
  const independentIds = collections
    .filter(
      (item) =>
        item.inheritPermission === false || item.type === DatasetCollectionTypeEnum.folder
    )
    .map((item) => String(item._id));

  // read 是最低权限：只要存在匹配当前用户的权限记录（tmbId/groupId/orgId 命中），即可读。
  // 只关心 resourceId，直接 distinct 去重读取，避免拉取整条权限文档。
  const readableResourceIds = new Set(
    independentIds.length > 0
      ? (
          await MongoResourcePermission.distinct(
            'resourceId',
            buildPermissionQuery({ teamId, resourceIds: independentIds, tmbId, groupIds, orgIds })
          )
        ).map(String)
      : []
  );

  for (const item of collections) {
    const itemId = String(item._id);
    const isIndependent =
      item.inheritPermission === false || item.type === DatasetCollectionTypeEnum.folder;

    if (isIndependent) {
      if (readableResourceIds.has(itemId)) {
        readableIds.push(itemId);
      }
    } else {
      // 继承型：父级（parentId 或 dataset）已鉴权，直接可读
      readableIds.push(itemId);
    }
  }

  return readableIds;
}

/**
 * fn2：输入已查好的 collection 元数据 + 当前用户 + 父级权限，输出真实权限 map。
 * - 独立型：真实权限 = 自身 personal/group/org 授权（owner 以 owner clb 为准）。
 * - 继承型：真实权限 = sumPer(parentPermission.role, 自身 clb 合并角色)，
 *   兼容旧数据中继承型残留的直接 clb（正常情况应为 0，等价于父级权限）。
 * 无授权的独立型不进入 map。
 */
export async function getCollectionPermissionsMap({
  collections,
  tmbId,
  teamId,
  groupIds,
  orgIds,
  parentPermission
}: {
  collections: CollectionPermissionItemType[];
  tmbId: string;
  teamId: string;
  groupIds: string[];
  orgIds: string[];
  parentPermission: DatasetPermission;
}): Promise<Map<string, DatasetPermission>> {
  const permissionsMap = new Map<string, DatasetPermission>();

  if (collections.length === 0) {
    return permissionsMap;
  }

  // 独立型与继承型都需要查自身 clb：
  // - 独立型：自身 clb 决定可读性与真实权限
  // - 继承型：真实权限 = 父级 + 自身 clb（兼容旧数据残留）
  const allIds = collections.map((item) => String(item._id));

  const roleList = await MongoResourcePermission.find(
    buildPermissionQuery({ teamId, resourceIds: allIds, tmbId, groupIds, orgIds })
  ).lean();

  const rolesByResourceId = groupRolesByResourceId(roleList);

  for (const item of collections) {
    const itemId = String(item._id);
    const isIndependent =
      item.inheritPermission === false || item.type === DatasetCollectionTypeEnum.folder;
    const { role, isOwner } = computeOwnRole(rolesByResourceId.get(itemId) ?? [], tmbId);

    if (isIndependent) {
      const per = new DatasetPermission({ role, isOwner });
      if (per.hasReadPer) {
        permissionsMap.set(itemId, per);
      }
    } else {
      // 继承型：真实权限 = 父级 + 自身
      permissionsMap.set(
        itemId,
        new DatasetPermission({ role: sumPer(parentPermission.role, role), isOwner })
      );
    }
  }

  return permissionsMap;
}
