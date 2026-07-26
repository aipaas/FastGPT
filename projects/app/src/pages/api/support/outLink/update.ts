import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import type { OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import type { WecomAppType } from '@fastgpt/global/support/outLink/type';
import { authOutLinkCrud } from '@fastgpt/service/support/permission/publish/authLink';
import { ManagePermissionVal } from '@fastgpt/global/support/permission/constant';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { CommonErrEnum } from '@fastgpt/global/common/error/code/common';
import { addAuditLog } from '@fastgpt/service/support/user/audit/util';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';
import { getI18nAppType } from '@fastgpt/service/support/user/audit/util';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import {
  connectWecomWs,
  disconnectWecomWsClient
} from '@fastgpt/service/support/outLink/wecom/connection';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

export type OutLinkUpdateQuery = {};

// {
// _id?: string; // Outlink 的 ID
// name: string; // Outlink 的名称
// responseDetail?: boolean; // 是否开启详细回复
// immediateResponse?: string; // 立即回复的内容
// defaultResponse?: string; // 默认回复的内容
// limit?: OutLinkSchemaType<T>['limit']; // 限制
// app?: T; // 平台的配置
// }
export type OutLinkUpdateBody = OutLinkEditType;

export type OutLinkUpdateResponse = string;

async function handler(
  req: ApiRequestProps<OutLinkUpdateBody, OutLinkUpdateQuery>
): Promise<OutLinkUpdateResponse> {
  const {
    _id,
    name,
    showCite,
    limit,
    app,
    canDownloadSource,
    showRunningStatus,
    showSkillReferences,
    showFullText,
    allowAnonymous
  } = req.body;

  if (!_id) {
    return Promise.reject(CommonErrEnum.missingParams);
  }

  const {
    tmbId,
    teamId,
    outLink,
    app: logApp
  } = await authOutLinkCrud({
    req,
    outLinkId: _id,
    authToken: true,
    per: ManagePermissionVal
  });

  const doc = await MongoOutLink.findByIdAndUpdate(_id, {
    name,
    showCite,
    canDownloadSource,
    showRunningStatus,
    showSkillReferences,
    showFullText,
    allowAnonymous,
    limit,
    app
  });

  // 企微渠道配置变更：按 mode 触发长连接建连 / 断开（设计 6.13.2）。
  // 多实例下：保存请求落在本实例才即时生效，否则等锁过期 ~60s（A 项默认）。
  if (outLink.type === 'wecom' && doc?.shareId) {
    const wecomApp = app as WecomAppType | undefined;
    const mode = wecomApp?.mode ?? 'webhook';
    if (mode === 'websocket' && wecomApp?.botId && wecomApp?.secret) {
      // 仅当 mode / botId / secret 任一发生变化时才断开重建，避免无变更导致不必要的断线重连（设计 6.13.2）
      const oldApp = (outLink.app || {}) as WecomAppType;
      const configChanged =
        (oldApp.mode ?? 'webhook') !== 'websocket' ||
        oldApp.botId !== wecomApp.botId ||
        oldApp.secret !== wecomApp.secret;

      if (configChanged) {
        // 先断开本实例旧连接（用新 botId/secret 重连），再调度
        await disconnectWecomWsClient(doc.shareId);
        // 状态先置 online，由 onReady 在真实连接建立后再次确认（设计 6.13.1）
        await MongoOutLink.updateOne(
          { shareId: doc.shareId },
          { $set: { 'app.status': 'online' } }
        );
        connectWecomWs(doc.shareId).catch((e) => {
          logger.error('wecom ws connect failed', { shareId: doc.shareId, error: e });
          MongoOutLink.updateOne(
            { shareId: doc.shareId },
            { $set: { 'app.status': 'error', 'app.lastError': '连接失败' } }
          ).catch(() => {});
        });
      }
    } else {
      // 切回 webhook 或配置不全：断开本实例长连接
      await disconnectWecomWsClient(doc.shareId);
      await MongoOutLink.updateOne(
        { shareId: doc.shareId },
        { $set: { 'app.status': 'offline' }, $unset: { 'app.lastError': '' } }
      );
    }
  }

  (async () => {
    addAuditLog({
      tmbId,
      teamId,
      event: AuditEventEnum.UPDATE_APP_PUBLISH_CHANNEL,
      params: {
        appName: logApp.name,
        channelName: outLink.name,
        appType: getI18nAppType(logApp.type)
      }
    });
  })();
  return doc?.shareId!;
}
export default NextAPI(handler);
