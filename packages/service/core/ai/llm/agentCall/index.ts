import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionMessageToolCall,
  CompletionFinishReason
} from '@fastgpt/global/core/ai/llm/type';
import { ChatCompletionRequestMessageRoleEnum } from '@fastgpt/global/core/ai/constants';
import type {
  ToolCallChildrenInteractive,
  WorkflowInteractiveResponseType
} from '@fastgpt/global/core/workflow/template/system/interactive/type';
import type { CreateLLMResponseProps, ResponseEvents } from '../request';
import { createLLMResponse } from '../request';
import type { ChatNodeUsageType } from '@fastgpt/global/support/wallet/bill/type';
import { compressRequestMessages, compressToolResponse } from '../compress';
import { filterGPTMessageByMaxContext } from '../utils';
import { getLLMModelById } from '../../model';
import { filterEmptyAssistantMessages } from './utils';
import { countGptMessagesTokens } from '../../../../common/string/tiktoken/index';
import { formatModelChars2Points } from '../../../../support/wallet/usage/utils';
import { i18nT } from '../../../../../global/common/i18n/utils';
import { getNanoid } from '@fastgpt/global/common/string/tools';

type RunAgentCallProps = {
  maxRunAgentTimes: number;
  compressTaskDescription?: string;

  body: CreateLLMResponseProps['body'] & {
    tools: ChatCompletionTool[];

    temperature?: number;
    top_p?: number;
    stream?: boolean;
  };

  usagePush: (usages: ChatNodeUsageType[]) => void;
  isAborted: CreateLLMResponseProps['isAborted'];
  userKey?: CreateLLMResponseProps['userKey'];

  childrenInteractiveParams?: ToolCallChildrenInteractive['params'];
  // LLM 压缩后回调
  onCompressContext?: (usage: {
    modelName: string;
    inputTokens?: number;
    outputTokens?: number;
    totalPoints: number;
    seconds: number;
  }) => void;
  // 工具压缩后回调
  onToolCompress?: (e: {
    call: ChatCompletionMessageToolCall;
    response: string;
    usage: {
      inputTokens: number;
      outputTokens: number;
      totalPoints: number;
    };
  }) => void;
  // 处理交互工具
  handleInteractiveTool: (e: ToolCallChildrenInteractive['params']) => Promise<{
    response: string;
    assistantMessages: ChatCompletionMessageParam[];
    usages: ChatNodeUsageType[];
    interactive?: WorkflowInteractiveResponseType;
    stop?: boolean;
  }>;
  // 处理工具响应
  handleToolResponse: (e: {
    call: ChatCompletionMessageToolCall;
    messages: ChatCompletionMessageParam[];
  }) => Promise<{
    response: string;
    assistantMessages: ChatCompletionMessageParam[];
    usages: ChatNodeUsageType[];
    interactive?: WorkflowInteractiveResponseType;
    stop?: boolean;
  }>;
} & ResponseEvents;

type RunAgentResponse = {
  requestIds: string[];
  error?: any;
  completeMessages: ChatCompletionMessageParam[]; // Step request complete messages
  assistantMessages: ChatCompletionMessageParam[]; // Step assistant response messages
  // Per-message reasoning duration (s), aligned by index with assistantMessages.
  reasoningDurations: (number | undefined)[];
  interactiveResponse?: ToolCallChildrenInteractive;

  // Usage
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  llmTotalPoints: number; // 每次 LLM 调用单独计价后的累计价格（用于梯度计费）
  compressInputTokens: number;
  compressOutputTokens: number;
  childrenUsages: ChatNodeUsageType[];

  finish_reason: CompletionFinishReason | undefined;
};

/* 
  一个循环进行工具调用的 LLM 请求封装。

  AssistantMessages 组成：
  1. 调用 AI 时生成的 messages
  2. tool 内部调用产生的 messages
  3. tool 响应的值，role=tool，content=tool response

  RequestMessages 为模型请求的消息，组成:
  1. 历史对话记录
  2. 调用 AI 时生成的 messages
  3. tool 响应的值，role=tool，content=tool response

  memoryRequestMessages 为上一轮中断时，requestMessages 的内容
*/
export const runAgentCall = async ({
  maxRunAgentTimes,
  body: { modelId, messages, max_tokens, tools, ...body },

  userKey,
  usagePush,
  isAborted,

  onCompressContext,
  childrenInteractiveParams,
  handleInteractiveTool,
  handleToolResponse,
  onToolCompress,

  onReasoning,
  onStreaming,
  onToolCall,
  onToolParam
}: RunAgentCallProps): Promise<RunAgentResponse> => {
  const modelData = getLLMModelById(modelId);

  let runTimes = 0;
  let interactiveResponse: ToolCallChildrenInteractive | undefined;

  // Init messages
  // 本轮产生的 assistantMessages，包括 tool 内产生的
  const assistantMessages: ChatCompletionMessageParam[] = [];
  // 多轮运行时候的请求 messages
  let requestMessages = (
    await filterGPTMessageByMaxContext({
      messages,
      maxContext: modelData.maxContext - 8000 // 始终预留 8000 个 token 响应空间。
    })
  ).map((item) => {
    if (item.role === 'assistant' && item.tool_calls) {
      return {
        ...item,
        tool_calls: item.tool_calls.map((tool) => ({
          id: tool.id,
          type: tool.type,
          function: tool.function
        }))
      };
    }
    return item;
  });

  let inputTokens: number = 0;
  let outputTokens: number = 0;
  let llmTotalPoints: number = 0; // 每次 LLM 调用单独计价后累加，避免梯度计费错误
  let compressInputTokens = 0;
  let compressOutputTokens = 0;
  let finish_reason: CompletionFinishReason | undefined;
  let requestError: any;
  const childrenUsages: ChatNodeUsageType[] = [];

  // Per-message reasoning duration (s), aligned by index with assistantMessages pushes.
  const reasoningDurations: (number | undefined)[] = [];
  const pushReasoningDuration = (value: number | undefined) => reasoningDurations.push(value);
  const pushUndefinedDurations = (messages: unknown[]) =>
    reasoningDurations.push(...messages.map(() => undefined));
  // 每轮 LLM 一个思考段(含 length 续写),共享同一段 id。
  let roundReasoningId = '';
  let roundReasoningStart: number | undefined;
  let roundReasoningLast: number | undefined;
  const wrappedOnReasoning = (e: { text: string }) => {
    const now = Date.now();
    if (roundReasoningStart === undefined) {
      roundReasoningStart = now;
    }
    roundReasoningLast = now;
    onReasoning?.({ text: e.text, id: roundReasoningId });
  };
  const getRoundReasoningDuration = () =>
    roundReasoningStart !== undefined && roundReasoningLast !== undefined
      ? Math.round((roundReasoningLast - roundReasoningStart) / 1000) || 1
      : undefined;

  // 处理 tool 里的交互
  if (childrenInteractiveParams) {
    const {
      response,
      assistantMessages: toolAssistantMessages,
      usages,
      interactive,
      stop
    } = await handleInteractiveTool(childrenInteractiveParams);

    // 将 requestMessages 复原成上一轮中断时的内容，并附上 tool response
    requestMessages = childrenInteractiveParams.toolParams.memoryRequestMessages.map((item) =>
      item.role === 'tool' && item.tool_call_id === childrenInteractiveParams.toolParams.toolCallId
        ? {
            ...item,
            content: response
          }
        : item
    );

    // 只需要推送本轮产生的 assistantMessages
    const filteredToolAssistantMessages = filterEmptyAssistantMessages(toolAssistantMessages);
    assistantMessages.push(...filteredToolAssistantMessages);
    pushUndefinedDurations(filteredToolAssistantMessages);
    childrenUsages.push(...usages);
    usagePush?.(usages);

    // 相同 tool 触发了多次交互, 调用的 toolId 认为是相同的
    if (interactive) {
      // console.dir(interactive, { depth: null });
      interactiveResponse = {
        type: 'toolChildrenInteractive',
        params: {
          childrenResponse: interactive,
          toolParams: {
            memoryRequestMessages: requestMessages,
            toolCallId: childrenInteractiveParams.toolParams.toolCallId
          }
        }
      };
    }

    if (interactiveResponse || stop) {
      return {
        requestIds: [],
        modelId: modelData.id,
        inputTokens: 0,
        outputTokens: 0,
        llmTotalPoints: 0,
        compressInputTokens: 0,
        compressOutputTokens: 0,
        childrenUsages,
        completeMessages: requestMessages,
        assistantMessages,
        reasoningDurations,
        interactiveResponse,
        finish_reason: 'stop'
      };
    }

    // 正常完成该工具的响应，继续进行工具调用
  }

  // 自循环运行
  const requestIds: string[] = [];
  let consecutiveRequestToolTimes = 0; // 连续多次工具调用后会强制回答，避免模型自身死循环。
  while (runTimes < maxRunAgentTimes) {
    // TODO: 费用检测

    runTimes++;

    // Reset per-round reasoning timing.
    roundReasoningId = getNanoid();
    roundReasoningStart = undefined;
    roundReasoningLast = undefined;

    // 1. Compress request messages
    const compressStartTime = Date.now();
    const result = await compressRequestMessages({
      checkIsStopping: isAborted,
      messages: requestMessages,
      model: modelData,
      userKey
    });
    requestMessages = result.messages;
    if (result.usage) {
      compressInputTokens += result.usage.inputTokens || 0;
      compressOutputTokens += result.usage.outputTokens || 0;
      childrenUsages.push(result.usage);
      usagePush?.([result.usage]);
      onCompressContext?.({
        modelName: modelData.name,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalPoints: result.usage.totalPoints,
        seconds: +((Date.now() - compressStartTime) / 1000).toFixed(2)
      });
    }

    // 2. Request LLM
    let {
      requestId,
      answerText: answer,
      toolCalls = [],
      usage,
      responseEmptyTip,
      assistantMessage: llmAssistantMessage,
      finish_reason: finishReason,
      error
    } = await createLLMResponse({
      throwError: false,
      body: {
        ...body,
        max_tokens,
        modelId,
        messages: requestMessages,
        tool_choice: consecutiveRequestToolTimes > 5 ? 'none' : 'auto',
        toolCallMode: modelData.toolChoice ? 'toolChoice' : 'prompt',
        tools,
        parallel_tool_calls: true
      },
      userKey,
      isAborted,
      onReasoning: wrappedOnReasoning,
      onStreaming,
      onToolCall,
      onToolParam
    });

    finish_reason = finishReason;
    requestError = error;
    requestIds.push(requestId);

    if (requestError) {
      break;
    }
    if (responseEmptyTip) {
      return Promise.reject(responseEmptyTip);
    }
    if (toolCalls.length) {
      consecutiveRequestToolTimes++;
    }
    if (answer) {
      consecutiveRequestToolTimes = 0;
    }

    // Record usage
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    const totalPoints = userKey
      ? 0
      : formatModelChars2Points({
          modelId: modelData.id,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens
        }).totalPoints;
    llmTotalPoints += totalPoints; // 每次调用单独计价后累加，保证梯度计费正确

    usagePush?.([
      {
        moduleName: i18nT('account_usage:agent_call'),
        modelId: modelData.id,
        totalPoints,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens
      }
    ]);

    // 3. 更新 messages
    const cloneRequestMessages = requestMessages.slice();
    const roundReasoningDuration = getRoundReasoningDuration();
    // 推送 AI 生成后的 assistantMessages
    if (llmAssistantMessage) {
      assistantMessages.push(llmAssistantMessage);
      pushReasoningDuration(roundReasoningDuration);
      requestMessages.push(llmAssistantMessage);
    }

    // 4. Call tools
    let toolCallStep = false;
    for await (const tool of toolCalls) {
      const {
        response,
        assistantMessages: toolAssistantMessages,
        usages: toolUsages,
        interactive,
        stop
      } = await handleToolResponse({
        call: tool,
        messages: cloneRequestMessages
      });
      childrenUsages.push(...toolUsages);
      usagePush(toolUsages);

      // 5. Add tool response to messages
      // 获取当前 messages 的 token 数，用于动态调整 tool response 的压缩阈值（防止下一个工具直接打爆上下文）
      const currentMessagesTokens = await countGptMessagesTokens(requestMessages);

      const { compressed: compressed_context, usage: compressionUsage } =
        await compressToolResponse({
          response,
          model: modelData,
          currentMessagesTokens,
          toolLength: toolCalls.length,
          reservedTokens: 8000, // 预留 8k tokens 给输出
          userKey
        });
      if (compressionUsage) {
        childrenUsages.push(compressionUsage);
        usagePush?.([compressionUsage]);
        onToolCompress?.({
          call: tool,
          response: compressed_context,
          usage: {
            inputTokens: compressionUsage.inputTokens!,
            outputTokens: compressionUsage.outputTokens!,
            totalPoints: compressionUsage.totalPoints!
          }
        });
      }

      const toolMessage: ChatCompletionMessageParam = {
        tool_call_id: tool.id,
        role: ChatCompletionRequestMessageRoleEnum.Tool,
        content: compressed_context
      };
      assistantMessages.push(toolMessage);
      pushReasoningDuration(undefined);
      requestMessages.push(toolMessage);
      const filteredToolAssistantMessages = filterEmptyAssistantMessages(toolAssistantMessages); // 因为 toolAssistantMessages 也需要记录成 AI 响应，所以这里需要推送。
      assistantMessages.push(...filteredToolAssistantMessages);
      pushUndefinedDurations(filteredToolAssistantMessages);

      if (interactive) {
        interactiveResponse = {
          type: 'toolChildrenInteractive',
          params: {
            childrenResponse: interactive,
            toolParams: {
              memoryRequestMessages: [],
              toolCallId: tool.id
            }
          }
        };
      }
      if (stop) {
        toolCallStep = true;
      }
    }
    if (toolCalls.length === 0 || !!interactiveResponse || toolCallStep || isAborted?.()) {
      break;
    }
  }

  if (interactiveResponse) {
    interactiveResponse.params.toolParams.memoryRequestMessages = requestMessages;
  }

  return {
    requestIds,
    error: requestError,
    modelId: modelData.id,
    inputTokens,
    outputTokens,
    llmTotalPoints,
    compressInputTokens,
    compressOutputTokens,
    childrenUsages,
    completeMessages: requestMessages,
    assistantMessages,
    reasoningDurations,
    interactiveResponse,
    finish_reason
  };
};
