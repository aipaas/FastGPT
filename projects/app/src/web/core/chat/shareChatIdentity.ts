import { hashStr } from '@fastgpt/global/common/string/tools';

export const getShareChatIdentity = ({
  appId,
  shareId,
  allowAnonymous,
  authToken,
  customUid,
  localUId,
  loginTmbId
}: {
  appId: string;
  shareId: string;
  allowAnonymous?: boolean;
  authToken?: string;
  customUid?: string;
  localUId?: string;
  loginTmbId?: string;
}) => {
  const requiresLogin = allowAnonymous === false;
  const anonymousUid = localUId?.startsWith('shareChat-') ? localUId : '';
  const outLinkUid =
    requiresLogin && !loginTmbId
      ? ''
      : authToken || customUid || (requiresLogin ? loginTmbId : anonymousUid) || '';
  const scope = outLinkUid
    ? hashStr(
        JSON.stringify([
          appId,
          shareId,
          requiresLogin,
          authToken ? 'token' : customUid ? 'custom' : requiresLogin ? 'login' : 'anonymous',
          outLinkUid,
          requiresLogin ? loginTmbId : ''
        ])
      )
    : '';

  return { outLinkUid, scope };
};
