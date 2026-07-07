// src/agent/hooks/convert_to_llm.ts
// AgentMessage → LLM Message format conversion.
// pi requires this as the convertToLlm hook.
// Handles: content array ↔ string, role mapping.

import type { LLMMessage, ToolCall } from '../../types/message';

interface AgentMessageBase {
  role: string;
  content:
    | Array<{
        type: string;
        text?: string;
        id?: string;
        name?: string;
        arguments?: Record<string, unknown>;
      }>
    | string;
  toolCallId?: string;
  toolCalls?: unknown[];
  timestamp?: number;
  id?: string;
}

/** Extract plain text from AgentMessage content (array or string) */
function extractText(content: AgentMessageBase['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((c) => c.type === 'text' && c.text)
      .map((c) => c.text!)
      .join('\n');
  }
  return '';
}

/** Extract pi tool calls from content array, convert to OpenAI ToolCall[] */
function extractToolCalls(content: AgentMessageBase['content']): ToolCall[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const tcs = content.filter((c) => c.type === 'toolCall' && c.name);
  if (tcs.length === 0) return undefined;
  return tcs.map((tc) => ({
    id: tc.id || '',
    type: 'function' as const,
    function: {
      name: tc.name!,
      arguments: JSON.stringify(tc.arguments || {})
    }
  }));
}

/** pi convertToLlm hook: AgentMessage[] → LLMMessage[] */
export function convertToLlm(messages: AgentMessageBase[]): LLMMessage[] {
  return messages
    .filter(
      (m) =>
        m.role === 'user' ||
        m.role === 'assistant' ||
        m.role === 'toolResult' ||
        m.role === 'system'
    )
    .map((m): LLMMessage => {
      const content = extractText(m.content);

      if (m.role === 'toolResult') {
        return {
          role: 'tool',
          content: content || ' ',
          toolCallId: m.toolCallId,
          ...(m.id ? { id: m.id } : {})
        };
      }

      // Extract pi tool calls from content array → OpenAI toolCalls
      const piToolCalls = extractToolCalls(m.content);

      return {
        role: m.role as 'user' | 'assistant' | 'system',
        content: content || (m.role === 'assistant' ? ' ' : content),
        ...(piToolCalls?.length ? { toolCalls: piToolCalls } : {}),
        ...(m.id ? { id: m.id } : {})
      };
    });
}
