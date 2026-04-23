import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import type { ModelTypeEnum } from '@fastgpt/global/core/ai/model';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { MongoSystemModel } from '@fastgpt/service/core/ai/config/schema';

export type listQuery = {};

export type listBody = {};

export type listResponse = {
  type: `${ModelTypeEnum}`;
  name: string;
  avatar: string | undefined;
  provider: string;
  model: string;
  charsPointsPrice?: number;
  inputPrice?: number;
  outputPrice?: number;

  isActive: boolean;
  isCustom: boolean;
  isTuned: boolean;
  isGlobal?: boolean;

  // Tag
  contextToken?: number;
  vision?: boolean;
  toolChoice?: boolean;
}[];

async function handler(
  req: ApiRequestProps<listBody, listQuery>,
  res: ApiResponseType<any>
): Promise<listResponse> {
  const { teamId, tmbId, isRoot, tmb } = await authUserPer({
    req,
    authToken: true,
    per: ReadPermissionVal
  });

  const isTeamOwner = tmb.role === 'owner' || isRoot;

  // 获取所有 DB 中的自定义模型（用于权限判断）
  const dbModels = await MongoSystemModel.find({}).lean();
  const dbModelMap = new Map(dbModels.map((db) => [db.model, db]));

  // 过滤模型列表
  const visibleModels = global.systemModelList.filter((model) => {
    // 系统内置模型（来自 plugin，非自定义）始终可见
    if (!model.isCustom) return true;

    // root / 团队 owner 看所有模型
    if (isTeamOwner) return true;

    // 普通用户：检查 owner 和 isGlobal
    const dbModel = dbModelMap.get(model.model);
    if (dbModel?.isGlobal) return true;
    if (dbModel?.owner?.toString() === tmbId) return true;

    return false;
  });

  return visibleModels.map((model) => ({
    type: model.type,
    provider: model.provider,
    model: model.model,
    name: model.name,
    avatar: model.avatar,
    charsPointsPrice: model.charsPointsPrice,
    inputPrice: model.inputPrice,
    outputPrice: model.outputPrice,
    isActive: model.isActive ?? false,
    isCustom: model.isCustom ?? false,
    isTuned: model.isTuned ?? false,
    isGlobal: (model as any)._isGlobal ?? false,

    // Tag
    contextToken:
      'maxContext' in model ? model.maxContext : 'maxToken' in model ? model.maxToken : undefined,
    vision: 'vision' in model ? model.vision : undefined,
    toolChoice: 'toolChoice' in model ? model.toolChoice : undefined
  }));
}

export default NextAPI(handler);
