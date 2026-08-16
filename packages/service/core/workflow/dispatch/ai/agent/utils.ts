import type { localeType } from '@fastgpt/global/common/i18n/type';
import type { SkillToolType } from '@fastgpt/global/core/ai/skill/type';
import type { SubAppRuntimeType } from './type';
import { getAgentRuntimeTools } from './sub/tool/utils';
import type { ChatCompletionTool } from '@fastgpt/global/core/ai/llm/type';
import { readFileTool } from './sub/file/utils';
import { PlanAgentTool } from './sub/plan/constants';
import { datasetSearchTool } from './sub/dataset/utils';
import { SANDBOX_TOOLS } from '@fastgpt/global/core/ai/sandbox/constants';
import type { AIChatItemValueItemType } from '@fastgpt/global/core/chat/type';
import type { ChatCompletionMessageParam } from '@fastgpt/global/core/ai/llm/type';

/* 流输出关闭时：隐藏文本回答，不进聊天记录（与 AI 对话节点一致）；
   节点输出 answerText 仍保留，供下游节点二次处理 */
export const filterAnswerTextResponses = (
  responses: AIChatItemValueItemType[],
  isResponseAnswerText: boolean
): AIChatItemValueItemType[] =>
  isResponseAnswerText ? responses : responses.filter((item) => !item.text?.content);

/* 把 reasoningDurations（与 assistantMessages 索引对齐）补进转换后的 reasoning 项。
   前提：GPTMessages2Chats 转换时 reserveReason=true（每个带 reasoning_content 的消息
   恰好生成一个 reasoning 项），游标按消息顺序一一对应。 */
export const patchReasoningDuration = ({
  valueItems,
  messages,
  reasoningDurations
}: {
  valueItems: AIChatItemValueItemType[];
  messages: ChatCompletionMessageParam[];
  reasoningDurations: (number | undefined)[];
}): AIChatItemValueItemType[] => {
  let cursor = 0;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    const hasReasoning =
      typeof message.reasoning_content === 'string' && message.reasoning_content.length > 0;
    if (!hasReasoning) continue;

    while (cursor < valueItems.length && !valueItems[cursor].reasoning) {
      cursor++;
    }
    // 防御：reasoning 项被过滤（如未来传了 reserveReason=false）时游标耗尽，停止避免错位
    if (cursor >= valueItems.length) break;

    const duration = reasoningDurations[index];
    if (duration !== undefined && valueItems[cursor].reasoning) {
      valueItems[cursor].reasoning = {
        ...valueItems[cursor].reasoning!,
        duration
      };
    }
    cursor++;
  }
  return valueItems;
};

export const getSubapps = async ({
  tmbId,
  tools,
  lang,
  getPlanTool,
  hasDataset,
  hasFiles,
  useAgentSandbox,
  extraTools
}: {
  tmbId: string;
  tools: SkillToolType[];
  lang?: localeType;
  getPlanTool?: Boolean;
  hasDataset?: boolean;
  hasFiles: boolean;
  useAgentSandbox?: boolean;
  extraTools?: ChatCompletionTool[];
}): Promise<{
  completionTools: ChatCompletionTool[];
  subAppsMap: Map<string, SubAppRuntimeType>;
}> => {
  const subAppsMap = new Map<string, SubAppRuntimeType>();
  const completionTools: ChatCompletionTool[] = [];

  /* Plan */
  if (getPlanTool) {
    completionTools.push(PlanAgentTool);
  }
  /* File */
  if (hasFiles) {
    completionTools.push(readFileTool);
  }

  /* Dataset Search */
  if (hasDataset) {
    completionTools.push(datasetSearchTool);
  }

  /* Sandbox Shell */
  if (useAgentSandbox && global.feConfigs?.show_agent_sandbox) {
    completionTools.push(...SANDBOX_TOOLS);
  }

  /* Capability extra tools (e.g. sandbox skills) */
  if (extraTools && extraTools.length > 0) {
    completionTools.push(...extraTools);
  }

  /* System tool */
  const formatTools = await getAgentRuntimeTools({
    tools,
    tmbId,
    lang
  });
  formatTools.forEach((tool) => {
    completionTools.push(tool.requestSchema);
    subAppsMap.set(tool.id, {
      type: tool.type,
      id: tool.id,
      name: tool.name,
      avatar: tool.avatar,
      version: tool.version,
      toolConfig: tool.toolConfig,
      params: tool.params
    });
  });

  return {
    completionTools,
    subAppsMap
  };
};
