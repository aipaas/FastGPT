import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import type { CreatePostPresignedUrlResponseType } from '@fastgpt/global/common/file/s3/type';
import { getS3ChatSource } from '@fastgpt/service/common/s3/sources/chat';
import { getAllowedExtensionsFromFileSelectConfig } from '@fastgpt/service/common/s3/utils/uploadConstraints';
import { MongoApp } from '@fastgpt/service/core/app/schema';
import { authChatCrud } from '@/service/support/permission/auth/chat';
import { authFrequencyLimit } from '@fastgpt/service/common/system/frequencyLimit/utils';
import { addSeconds } from 'date-fns';
import { PresignChatFilePostUrlSchema } from '@fastgpt/global/openapi/core/chat/file/api';
import { getTeamPlanStatus } from '@fastgpt/service/support/wallet/sub/utils';
import { S3ErrEnum } from '@fastgpt/global/common/error/code/s3';

async function handler(req: ApiRequestProps): Promise<CreatePostPresignedUrlResponseType> {
  const { filename, appId, chatId, outLinkAuthData, fileSelectConfig } =
    PresignChatFilePostUrlSchema.parse(req.body);

  const { teamId, uid } = await authChatCrud({
    req,
    authToken: true,
    authApiKey: true,
    appId,
    ...outLinkAuthData
  });

  const [planStatus, app] = await Promise.all([
    getTeamPlanStatus({ teamId }),
    MongoApp.findById(appId, 'chatConfig.fileSelectConfig').lean()
  ]);
  // fileSelectConfig 由前端在调试态或首页聊天时传入，已通过 authChatCrud 验证基本权限
  const effectiveFileSelectConfig = fileSelectConfig ?? app?.chatConfig?.fileSelectConfig;
  const allowedExtensions = getAllowedExtensionsFromFileSelectConfig(effectiveFileSelectConfig);

  if (allowedExtensions.length === 0) {
    return Promise.reject(S3ErrEnum.fileUploadDisabled);
  }

  await authFrequencyLimit({
    eventId: `${uid}-uploadfile`,
    maxAmount: planStatus.standard?.maxUploadFileCount || global.feConfigs.uploadFileMaxAmount,
    expiredTime: addSeconds(new Date(), 30) // 30s
  });

  return await getS3ChatSource().createUploadChatFileURL({
    appId,
    chatId,
    filename,
    uId: uid,
    allowedExtensions,
    maxFileSize: planStatus.standard?.maxUploadFileSize ?? global.feConfigs.uploadFileMaxSize
  });
}

export default NextAPI(handler);
