// src/types/message.ts
// LLM 消息类型

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LLMMessage {
  role: MessageRole;
  content: string;
  name?: string;
  id?: string;
  /** assistant 消息携带的 tool calls，标准 OpenAI function calling 上下文 */
  toolCalls?: ToolCall[];
  /** tool 消息携带的 tool_call_id，关联对应的 assistant tool_calls[].id */
  toolCallId?: string;
}

/**
 * LLM 调用选项
 */
export interface LLMCallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
  tools?: ToolDefinition[];
  toolChoice?: string | { type: 'function'; function: { name: string } };
  /** 启用思考/推理模式（deepseek-r1、Qwen3 等），会显著增加 token 消耗 */
  enableThinking?: boolean;
  /** 透传到 API body 的额外字段（如 enable_thinking、chat_template_kwargs 等） */
  extra?: Record<string, unknown>;
  /** 透传给底层 SDK 的请求选项（如 headers、path、timeout 等） */
  requestOptions?: unknown;
}

/**
 * LLM 调用默认选项。
 * diting-rag-ts 的 agentic search 过程要求默认禁用 thinking，避免 Qwen3 / deepseek-v4-pro 等模型
 * 默认开启思考模式导致：
 *   1. reasoningContent 占用 token，content 为空触发 retry（v26 日志 152 次 dim retry + 18 次 parse failed）
 *   2. 耗时增加（thinking 阶段额外几秒）
 *
 * 同时发送三种格式，兼容各模型：
 *   - enableThinking: false          → 通用字段
 *   - extra.enable_thinking: false   → Qwen3 系列
 *   - extra.chat_template_kwargs     → vLLM 部署的 Qwen3
 *   - extra.thinking.type=disabled   → deepseek-v4-pro
 */
export const DEFAULT_LLM_CALL_OPTIONS: LLMCallOptions = {
  enableThinking: false,
  extra: {
    enable_thinking: false,
    chat_template_kwargs: { enable_thinking: false },
    thinking: { type: 'disabled' }
  }
};

/**
 * Tool 定义（用于 function calling）
 */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

/**
 * LLM 响应
 */
export interface LLMResponse {
  content: string;
  reasoning?: string; // 思考过程（部分模型支持）
  toolCalls?: ToolCall[];
  usage?: {
    inputTokens?: number; // prompt tokens
    outputTokens?: number; // completion tokens
  };
  finishReason?: string;
  contentLen?: number;
  reasoningLen?: number;
}

/**
 * Tool 调用
 */
export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON 字符串
  };
}
