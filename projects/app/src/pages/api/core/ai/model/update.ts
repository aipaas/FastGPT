import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { MongoSystemModel } from '@fastgpt/service/core/ai/config/schema';
import { findModelFromAlldata } from '@fastgpt/service/core/ai/model';
import { updatedReloadSystemModel } from '@fastgpt/service/core/ai/config/utils';

export type updateQuery = {};

export type updateBody = {
  model: string;
  metadata?: Record<string, any>;
  isGlobal?: boolean;
};

export type updateResponse = {};

async function handler(
  req: ApiRequestProps<updateBody, updateQuery>,
  res: ApiResponseType<any>
): Promise<updateResponse> {
  const { tmbId, isRoot, tmb } = await authUserPer({
    req,
    authToken: true,
    per: ReadPermissionVal
  });

  let { model, metadata, isGlobal } = req.body;
  if (!model) return Promise.reject(new Error('model is required'));
  model = model.trim();

  const dbModel = await MongoSystemModel.findOne({ model }).lean();
  const modelData = findModelFromAlldata(model);
  const isTeamOwner = tmb.role === 'owner' || isRoot;

  // 权限检查
  if (!isTeamOwner) {
    // 非 owner 不能编辑系统模型
    if (modelData && !modelData.isCustom) {
      return Promise.reject('System model cannot be modified');
    }
    // 非 owner 只能编辑自己创建的模型
    if (dbModel && dbModel.owner?.toString() !== tmbId) {
      return Promise.reject('You can only edit your own model');
    }
    // 非 owner 不能设置全局可见
    if (isGlobal !== undefined) {
      return Promise.reject('Only root can set global visibility');
    }
  }

  const metadataConcat: Record<string, any> = {
    ...modelData, // system config
    ...dbModel?.metadata, // db config
    ...metadata // user config
  };
  delete metadataConcat.avatar;
  delete metadataConcat.isCustom;

  // 强制赋值 model，避免脏的 metadata 覆盖真实 model
  metadataConcat.model = model;
  metadataConcat.name = metadataConcat?.name?.trim();
  // Delete null value
  Object.keys(metadataConcat).forEach((key) => {
    if (metadataConcat[key] === null || metadataConcat[key] === undefined) {
      delete metadataConcat[key];
    }
  });

  // 确定 owner：新模型且非 root 创建 = 当前用户；否则保持原值
  const owner = dbModel?.owner || (!isTeamOwner ? tmbId : null);

  // 确定 isGlobal：仅 root 可设置，否则保持原值或默认 false
  const finalIsGlobal = isTeamOwner
    ? (isGlobal ?? dbModel?.isGlobal ?? false)
    : (dbModel?.isGlobal ?? false);

  await MongoSystemModel.updateOne(
    { model },
    {
      model,
      metadata: metadataConcat,
      owner,
      isGlobal: finalIsGlobal
    },
    {
      upsert: true
    }
  );

  await updatedReloadSystemModel();

  return {};
}

export default NextAPI(handler);
