import { describe, expect, it } from 'vitest';
import {
  buildToolResultContent,
  formatToolResultForDisplay
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/piAgent/toolAdapter';

const image = {
  type: 'image' as const,
  data: 'aW1hZ2U=',
  mimeType: 'image/png'
};

describe('piAgent toolAdapter image content', () => {
  it('keeps image blocks when vision is enabled', () => {
    expect(
      buildToolResultContent({
        response: 'loaded',
        content: [{ type: 'text', text: 'loaded' }, image],
        useVision: true
      })
    ).toEqual([{ type: 'text', text: 'loaded' }, image]);
  });

  it('drops image blocks when vision is disabled', () => {
    expect(
      buildToolResultContent({
        response: 'loaded',
        content: [{ type: 'text', text: 'loaded' }, image],
        useVision: false
      })
    ).toEqual([{ type: 'text', text: 'loaded' }]);
  });

  it('falls back to response text when content is absent', () => {
    expect(
      buildToolResultContent({
        response: 'plain',
        useVision: true
      })
    ).toEqual([{ type: 'text', text: 'plain' }]);
  });

  it('formats image placeholders for tool display', () => {
    expect(formatToolResultForDisplay([{ type: 'text', text: 'loaded' }, image])).toBe(
      'loaded\n[Image]'
    );
    expect(
      formatToolResultForDisplay([
        { type: 'text', text: 'loaded' },
        image,
        { ...image, data: 'b3RoZXI=' }
      ])
    ).toBe('loaded\n[Image x2]');
    expect(formatToolResultForDisplay([image])).toBe('[Image]');
  });
});
