import { PerResourceTypeEnum } from '@fastgpt/global/support/permission/constant';
import { getGroupsByTmbId } from '../memberGroup/controllers';
import { getOrgsByTmbId } from '../org/controllers';
import { MongoResourcePermission } from '../schema';
import { getCollaboratorId } from '@fastgpt/global/support/permission/utils';
import { isProVersion } from '../../../common/system/constants';
import { MongoSystemModel } from '../../../core/ai/config/schema';

export const getMyModels = async ({
  teamId,
  tmbId,
  isTeamOwner
}: {
  teamId: string;
  tmbId: string;
  isTeamOwner: boolean;
}) => {
  // 获取所有 DB 中的自定义模型
  const dbModels = await MongoSystemModel.find({}).lean();
  const dbModelMap = new Map(dbModels.map((db) => [db.model, db]));

  if (isTeamOwner || !isProVersion()) {
    // 非 Pro 版或团队 owner：返回所有有权限的模型
    return global.systemModelList
      .filter((model) => {
        if (!model.isCustom) return true;
        if (isTeamOwner) return true;
        const dbModel = dbModelMap.get(model.model);
        if (dbModel?.isGlobal) return true;
        if (dbModel?.owner?.toString() === tmbId) return true;
        return false;
      })
      .map((m) => m.model);
  }

  const [groups, orgs] = await Promise.all([
    getGroupsByTmbId({
      teamId,
      tmbId
    }),
    getOrgsByTmbId({
      teamId,
      tmbId
    })
  ]);

  const myIdSet = new Set([tmbId, ...groups.map((g) => g._id), ...orgs.map((o) => o._id)]);

  const rps = await MongoResourcePermission.find({
    teamId,
    resourceType: PerResourceTypeEnum.model
  }).lean();

  const permissionConfiguredModelSet = new Set(rps.map((rp) => rp.resourceName));
  const unconfiguredModels = global.systemModelList.filter(
    (model) => !permissionConfiguredModelSet.has(model.model)
  );

  const myModels = rps.filter((rp) => myIdSet.has(getCollaboratorId(rp)));

  // 对未配置权限的模型，增加 owner/isGlobal 过滤
  const filteredUnconfigured = unconfiguredModels.filter((model) => {
    if (!model.isCustom) return true;
    const dbModel = dbModelMap.get(model.model);
    if (dbModel?.isGlobal) return true;
    if (dbModel?.owner?.toString() === tmbId) return true;
    return false;
  });

  return [...filteredUnconfigured.map((m) => m.model), ...myModels.map((m) => m.resourceName)];
};
