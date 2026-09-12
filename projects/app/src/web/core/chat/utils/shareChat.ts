import { hashStr } from '@fastgpt/global/common/string/tools';

export const getShareChatIdentity = ({
  shareId,
  allowAnonymous,
  authToken,
  customUid,
  localUId,
  loginUId
}: {
  shareId: string;
  allowAnonymous?: boolean;
  authToken?: string;
  customUid?: string;
  localUId?: string;
  loginUId?: string;
}) => {
  const outLinkUid =
    authToken ||
    customUid ||
    (allowAnonymous === false ? loginUId : localUId?.startsWith('shareChat-') ? localUId : '') ||
    '';
  const identityType = authToken ? 'token' : customUid ? 'custom' : 'local';

  return {
    outLinkUid,
    // Hash the scope so external authentication tokens are not persisted in storage keys.
    scope:
      shareId && outLinkUid
        ? hashStr(JSON.stringify([shareId, allowAnonymous !== false, identityType, outLinkUid]))
        : ''
  };
};
