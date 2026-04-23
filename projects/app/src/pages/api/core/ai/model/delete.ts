import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { MongoSystemModel } from '@fastgpt/service/core/ai/config/schema';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { findModelFromAlldata } from '@fastgpt/service/core/ai/model';
import { updatedReloadSystemModel } from '@fastgpt/service/core/ai/config/utils';

export type deleteQuery = {
  model: string;
};

export type deleteBody = {};

export type deleteResponse = {};

async function handler(
  req: ApiRequestProps<deleteBody, deleteQuery>,
  res: ApiResponseType<any>
): Promise<deleteResponse> {
  const { tmbId, isRoot, tmb } = await authUserPer({
    req,
    authToken: true,
    per: ReadPermissionVal
  });

  const { model } = req.query;

  const modelData = findModelFromAlldata(model);

  if (!modelData) {
    return Promise.reject('Model not found');
  }

  if (!modelData.isCustom) {
    return Promise.reject('System model cannot be deleted');
  }

  const dbModel = await MongoSystemModel.findOne({ model }).lean();
  const isTeamOwner = tmb.role === 'owner' || isRoot;

  // 权限检查：非 owner 只能删除自己创建的模型
  if (!isTeamOwner && dbModel?.owner?.toString() !== tmbId) {
    return Promise.reject('You can only delete your own model');
  }

  await MongoSystemModel.deleteOne({ model });

  await updatedReloadSystemModel();

  return {};
}

export default NextAPI(handler);
