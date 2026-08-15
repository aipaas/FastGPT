import { describe, it, expect } from 'vitest';
import { getReasoningDurationTargetIndex } from '@/components/core/chat/ChatContainer/ChatBox/utils';
import type { ChatItemValueItemType } from '@fastgpt/global/core/chat/type';

const reasoning = (opts: { id?: string; duration?: number } = {}) =>
  ({
    id: opts.id,
    reasoning: { content: 'thinking', duration: opts.duration }
  }) as ChatItemValueItemType;

const text = () => ({ text: { content: 'answer' } }) as ChatItemValueItemType;

describe('getReasoningDurationTargetIndex', () => {
  it('按 responseValueId 精确命中对应的 reasoning 项', () => {
    const value = [reasoning({ id: 'seg-a' }), text(), reasoning({ id: 'seg-b' })];
    expect(getReasoningDurationTargetIndex(value, 'seg-b')).toBe(2);
  });

  it('responseValueId 命中的项非 reasoning 时返回 -1', () => {
    const value = [reasoning({ id: 'seg-a' }), text()];
    expect(getReasoningDurationTargetIndex(value, 'nonexistent')).toBe(-1);
    // id 存在但不是 reasoning 项
    const value2 = [{ id: 'seg-b', text: { content: 'x' } } as ChatItemValueItemType];
    expect(getReasoningDurationTargetIndex(value2, 'seg-b')).toBe(-1);
  });

  it('fallback:仅当无 duration 的 reasoning 项唯一且为末位时命中', () => {
    const value = [text(), reasoning()];
    expect(getReasoningDurationTargetIndex(value)).toBe(1);
    expect(getReasoningDurationTargetIndex(value, 'not-found')).toBe(1);
  });

  it('fallback:多个无 duration 的 reasoning 项时不误伤(并行分支场景)', () => {
    const value = [reasoning(), text(), reasoning()];
    expect(getReasoningDurationTargetIndex(value, 'not-found')).toBe(-1);
  });

  it('fallback:无 duration 的 reasoning 项非末位时不命中', () => {
    const value = [reasoning(), text()];
    expect(getReasoningDurationTargetIndex(value, 'not-found')).toBe(-1);
  });

  it('已有 duration 的 reasoning 项不参与 fallback', () => {
    const value = [reasoning({ id: 'done', duration: 3 }), text(), reasoning()];
    expect(getReasoningDurationTargetIndex(value, 'not-found')).toBe(2);
  });

  it('无任何 reasoning 项时返回 -1', () => {
    expect(getReasoningDurationTargetIndex([text()], 'not-found')).toBe(-1);
    expect(getReasoningDurationTargetIndex([], 'not-found')).toBe(-1);
  });
});
