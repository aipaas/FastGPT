import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { authModel } from '@fastgpt/service/support/permission/model/auth';
import {
  GetModelDetailQuerySchema,
  GetModelDetailResponseSchema,
  type GetModelDetailQuery,
  type GetModelDetailResponse
} from '@fastgpt/global/openapi/core/ai/model/api';

async function handler(
  req: ApiRequestProps<any, GetModelDetailQuery>,
  res: ApiResponseType<any>
): Promise<GetModelDetailResponse> {
  const { id } = GetModelDetailQuerySchema.parse(req.query);
  const { model: modelItem, permission } = await authModel({
    req,
    authToken: true,
    authApiKey: true,
    modelId: id,
    per: ReadPermissionVal
  });

  // 只有可写用户(创建者、可写/可管理协作者)才下发上游凭证；
  // 公开模型(isShared)的只读使用者仅需可调用该模型，不应拿到创建者的明文 requestUrl/requestAuth
  const data = permission.hasWritePer
    ? modelItem
    : { ...modelItem, requestUrl: undefined, requestAuth: undefined };

  return GetModelDetailResponseSchema.parse(data);
}

export default NextAPI(handler);
