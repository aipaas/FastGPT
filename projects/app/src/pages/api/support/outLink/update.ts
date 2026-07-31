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
  connectWecomWsAndVerify,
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
        // 配置变更时若链接已过期：置 expired 不建连，避免前端先显示 online 再跳 expired
        const expiredTime = limit?.expiredTime;
        if (expiredTime && new Date(expiredTime).getTime() < Date.now()) {
          await MongoOutLink.updateOne(
            { shareId: doc.shareId },
            { $set: { 'app.status': 'expired' } }
          );
        } else {
          // 状态先置 online，同步验证 botId/secret 是否正确
          await MongoOutLink.updateOne(
            { shareId: doc.shareId },
            { $set: { 'app.status': 'online' } }
          );
          try {
            await connectWecomWsAndVerify(doc.shareId);
          } catch (e: any) {
            logger.error('wecom ws update verify failed', {
              shareId: doc.shareId,
              error: e?.message || e
            });
            // 保留记录（status 已由 verify 置为 error），让用户修正配置后重试
            return Promise.reject(e?.message || '连接失败，请检查 Bot ID 和 Secret 是否正确');
          }
        }
      }

      // 过期恢复：链接曾因 expiredTime 到期被置 expired，
      // 用户改回有效时间（或清除过期时间）→ 置 online 让 30s 健康检查自愈重连。
      // 不显式 connectWecomWs：多实例下靠抢锁接管最安全（延迟 ≤30s）。
      // 仅 configChanged=false 时执行，避免与上面的重连分支冲突（该分支已置 online）。
      if (!configChanged) {
        const current = (await MongoOutLink.findById(_id, {
          'app.status': 1,
          limit: 1
        }).lean()) as unknown as {
          app: { status?: string };
          limit?: { expiredTime?: Date };
        } | null;
        if (current?.app?.status === 'expired') {
          const et = current.limit?.expiredTime;
          // 清除过期时间（永久）或改为未来时间 → 恢复
          if (!et || new Date(et).getTime() >= Date.now()) {
            await MongoOutLink.updateOne({ _id }, { $set: { 'app.status': 'online' } }).catch(
              () => {}
            );
          }
        }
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
