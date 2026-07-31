import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import { authApp } from '@fastgpt/service/support/permission/app/auth';
import type { OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import type { WecomAppType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { ManagePermissionVal } from '@fastgpt/global/support/permission/constant';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { addAuditLog } from '@fastgpt/service/support/user/audit/util';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';
import { getI18nAppType } from '@fastgpt/service/support/user/audit/util';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import { connectWecomWsAndVerify } from '@fastgpt/service/support/outLink/wecom/connection';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

export type OutLinkCreateQuery = {};
export type OutLinkCreateBody = OutLinkEditType &
  OutLinkEditType & {
    appId: string;
    type: PublishChannelEnum;
  };
export type OutLinkCreateResponse = string;

async function handler(
  req: ApiRequestProps<OutLinkCreateBody, OutLinkCreateQuery>
): Promise<OutLinkCreateResponse> {
  const { appId, ...props } = req.body;

  const { teamId, tmbId, app } = await authApp({
    req,
    authToken: true,
    appId,
    per: ManagePermissionVal
  });

  const shareId = getNanoid(24);
  const wecomApp = props.app as WecomAppType | undefined;
  const isWebsocket =
    props.type === PublishChannelEnum.wecom &&
    wecomApp?.mode === 'websocket' &&
    wecomApp.botId &&
    wecomApp.secret;

  // 企微长连接渠道：先验证 botId/secret，认证成功才落库（避免失败留 error 记录）。
  // 非长连接模式走原流程（直接落库）。
  if (isWebsocket) {
    const botId = wecomApp!.botId!;
    const secret = wecomApp!.secret!;
    const expiredTime = props.limit?.expiredTime;
    const isExpired = !!(expiredTime && new Date(expiredTime).getTime() < Date.now());

    if (!isExpired) {
      // 认证成功 → onCreate 落库（status 直接置 online，跳过 connecting 中间态）
      const persist = async () => {
        await MongoOutLink.create({
          shareId,
          teamId,
          tmbId,
          appId,
          ...props,
          app: {
            ...((props.app as unknown as WecomAppType) || {}),
            status: 'online' as const
          }
        });
      };
      try {
        await connectWecomWsAndVerify(shareId, 15_000, {
          botId,
          secret,
          onCreate: persist
        });
      } catch (e: any) {
        logger.error('wecom ws create verify failed', {
          shareId,
          error: e?.message || e
        });
        // 认证失败：未落库，无脏数据，直接反馈
        return Promise.reject(e?.message || '连接失败，请检查 Bot ID 和 Secret 是否正确');
      }
    } else {
      // 创建时链接已过期：不发起连接，直接落库置 expired
      await MongoOutLink.create({
        shareId,
        teamId,
        tmbId,
        appId,
        ...props,
        app: {
          ...((props.app as unknown as WecomAppType) || {}),
          status: 'expired' as const
        }
      });
    }
  } else {
    await MongoOutLink.create({
      shareId,
      teamId,
      tmbId,
      appId,
      ...props
    });
  }

  (async () => {
    addAuditLog({
      tmbId,
      teamId,
      event: AuditEventEnum.CREATE_APP_PUBLISH_CHANNEL,
      params: {
        appName: app.name,
        channelName: props.name,
        appType: getI18nAppType(app.type)
      }
    });
  })();

  return shareId;
}

export default NextAPI(handler);
