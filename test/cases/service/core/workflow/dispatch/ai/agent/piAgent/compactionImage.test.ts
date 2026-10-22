import { describe, expect, it, vi } from 'vitest';
import {
  estimateTokens,
  serializeConversation,
  PI_IMAGE_TOKEN_ESTIMATE
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/piAgent/compaction';

vi.mock('@mariozechner/pi-ai', () => ({
  completeSimple: vi.fn()
}));

const imageBlock = {
  type: 'image',
  data: 'aW1hZ2U=',
  mimeType: 'image/png'
};

describe('piAgent compaction image handling', () => {
  it('counts user image blocks in the token estimate', () => {
    const message = {
      role: 'user',
      content: [{ type: 'text', text: '描述' }, imageBlock],
      timestamp: 1
    } as any;

    // 2 text chars + image estimate (converted to chars by * 4), then / 4.
    expect(estimateTokens(message)).toBe(Math.ceil((2 + PI_IMAGE_TOKEN_ESTIMATE * 4) / 4));
  });

  it('counts tool result image blocks in the token estimate', () => {
    const message = {
      role: 'toolResult',
      content: [{ type: 'text', text: 'ok' }, imageBlock],
      toolCallId: 'call-1',
      toolName: 'sandbox_execute',
      isError: false,
      timestamp: 1
    } as any;

    expect(estimateTokens(message)).toBe(Math.ceil((2 + PI_IMAGE_TOKEN_ESTIMATE * 4) / 4));
  });

  it('keeps the original text-only token estimate', () => {
    expect(estimateTokens({ role: 'user', content: 'hello', timestamp: 1 } as any)).toBe(2);
  });

  it('serializes image placeholders into the summary input', () => {
    const text = serializeConversation(
      [
        {
          role: 'user',
          content: [{ type: 'text', text: '描述' }, imageBlock],
          timestamp: 1
        } as any
      ],
      10000
    );

    expect(text).toContain('[User]: 描述[User image]');
  });

  it('serializes tool result image placeholders', () => {
    const text = serializeConversation(
      [
        {
          role: 'toolResult',
          content: [{ type: 'text', text: 'done' }, imageBlock],
          toolCallId: 'call-1',
          toolName: 'sandbox_execute',
          isError: false,
          timestamp: 1
        } as any
      ],
      10000
    );

    expect(text).toContain('[Tool result]: done[Tool image]');
  });
});
