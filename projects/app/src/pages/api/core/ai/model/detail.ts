import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { type SystemModelItemType } from '@fastgpt/service/core/ai/type';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { findModelFromAlldata } from '@fastgpt/service/core/ai/model';
import { MongoSystemModel } from '@fastgpt/service/core/ai/config/schema';

export type detailQuery = {
  model: string;
};

export type detailBody = {};

export type detailResponse = SystemModelItemType;

async function handler(
  req: ApiRequestProps<detailBody, detailQuery>,
  res: ApiResponseType<any>
): Promise<detailResponse> {
  const { tmbId, isRoot, tmb } = await authUserPer({
    req,
    authToken: true,
    per: ReadPermissionVal
  });

  const { model } = req.query;
  const modelItem = findModelFromAlldata(model);

  if (!modelItem) {
    return Promise.reject('Model not found');
  }

  const isTeamOwner = tmb.role === 'owner' || isRoot;

  // 权限检查：非 owner 只能查看自己有权限的模型
  if (!isTeamOwner && modelItem.isCustom) {
    const dbModel = await MongoSystemModel.findOne({ model }).lean();
    if (!dbModel?.isGlobal && dbModel?.owner?.toString() !== tmbId) {
      return Promise.reject('Unauthorized');
    }
  }

  return modelItem;
}

export default NextAPI(handler);
