import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import { authOutLinkCrud } from '@fastgpt/service/support/permission/publish/authLink';
import { OwnerPermissionVal } from '@fastgpt/global/support/permission/constant';
import type { WecomAppType } from '@fastgpt/global/support/outLink/type';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { addAuditLog } from '@fastgpt/service/support/user/audit/util';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';
import { getI18nAppType } from '@fastgpt/service/support/user/audit/util';
import { disconnectWecomWsClient } from '@fastgpt/service/support/outLink/wecom/connection';

export type OutLinkDeleteQuery = {
  id: string;
};
export type OutLinkDeleteBody = {};
export type OutLinkDeleteResponse = {};

/* delete a shareChat by shareChatId */
async function handler(
  req: ApiRequestProps<OutLinkDeleteBody, OutLinkDeleteQuery>
): Promise<OutLinkDeleteResponse> {
  const { id } = req.query;
  const { tmbId, teamId, outLink, app } = await authOutLinkCrud({
    req,
    outLinkId: id,
    authToken: true,
    per: OwnerPermissionVal
  });

  // 若被删的是长连接企微渠道：先置 offline（多实例下其他实例依赖状态字段触发清理），
  // 再断开本实例持有的连接，最后删除文档（设计 6.13.1 / 6.13.2）。
  if (outLink.type === 'wecom') {
    const wecomApp = outLink.app as WecomAppType | undefined;
    if (wecomApp?.mode === 'websocket') {
      await MongoOutLink.updateOne(
        { shareId: outLink.shareId },
        { $set: { 'app.status': 'offline' } }
      ).catch(() => {});
    }
    void disconnectWecomWsClient(outLink.shareId);
  }

  await MongoOutLink.findByIdAndDelete(id);

  (async () => {
    addAuditLog({
      tmbId,
      teamId,
      event: AuditEventEnum.DELETE_APP_PUBLISH_CHANNEL,
      params: {
        appName: app.name,
        channelName: outLink.name,
        appType: getI18nAppType(app.type)
      }
    });
  })();

  return {};
}

export default NextAPI(handler);
