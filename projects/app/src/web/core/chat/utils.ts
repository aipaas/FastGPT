import { FlowNodeTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { type StoreNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { getWebLLMModel } from '@/web/common/system/utils';

/**
 * 计算分享链接(outLink)请求使用的 outLinkUid。
 *
 * 取值优先级：
 * 1. `authToken` / `customUid`：外部鉴权链接与自定义 uid，优先级最高
 * 2. 免密登录关闭（`allowAnonymous === false`）：登录用户的 `tmbId`，由页面内存态维护
 * 3. 免密登录开启：匿名身份 `localUId`（`shareChat-xxx`，持久化）
 *
 * 注意：登录态身份绝不能写入 `localUId`。该字段是浏览器内唯一的匿名身份槽位，
 * 一旦被 `tmbId` 覆盖，匿名分享页会判定为"残留"并重新生成 `shareChat-yyy`，
 * 导致该访客已有的对话（`MongoChat.outLinkUid = shareChat-xxx`）鉴权失败：
 * 「没有权限操作此对话记录」。
 */
export const getShareChatOutLinkUid = ({
  authToken,
  customUid,
  allowAnonymous,
  loginUId,
  localUId
}: {
  authToken?: string;
  customUid?: string;
  allowAnonymous?: boolean;
  /** 免密登录关闭场景下的登录用户 tmbId，仅存内存 */
  loginUId?: string;
  /** 免密登录开启场景下的匿名身份，持久化存储 */
  localUId?: string;
}): string => {
  return authToken || customUid || (allowAnonymous === false ? loginUId : localUId) || '';
};

export function checkChatSupportSelectFileByChatModels(models: string[] = []) {
  for (const model of models) {
    const modelData = getWebLLMModel(model);
    if (modelData?.vision) {
      return true;
    }
  }
  return false;
}

export function checkChatSupportSelectFileByModules(modules: StoreNodeItemType[] = []) {
  const chatModules = modules.filter(
    (item) =>
      item.flowNodeType === FlowNodeTypeEnum.chatNode ||
      item.flowNodeType === FlowNodeTypeEnum.toolCall
  );
  const models: string[] = chatModules.map(
    (item) => item.inputs.find((item) => item.key === 'model')?.value || ''
  );
  return checkChatSupportSelectFileByChatModels(models);
}

export function getAppQuestionGuidesByModules(modules: StoreNodeItemType[] = []) {
  const systemModule = modules.find((item) => item.flowNodeType === FlowNodeTypeEnum.systemConfig);
  const chatInputGuide = systemModule?.inputs.find(
    (item) => item.key === NodeInputKeyEnum.chatInputGuide
  )?.value;

  return chatInputGuide?.open ? chatInputGuide?.textList : [];
}

export function getAppQuestionGuidesByUserGuideModule(
  module: StoreNodeItemType,
  qGuideText: string[] = []
) {
  const chatInputGuide = module?.inputs.find(
    (item) => item.key === NodeInputKeyEnum.chatInputGuide
  )?.value;

  return chatInputGuide?.open ? qGuideText : [];
}
