import { describe, expect, it } from 'vitest';
import { RerankMethodEnum } from '@fastgpt/global/core/dataset/constants';
import { buildRerankText, getRerankTopN } from '@fastgpt/service/core/dataset/search/base';

describe('getRerankTopN', () => {
  it('defaults to 20 when not provided', () => {
    expect(getRerankTopN()).toBe(20);
    expect(getRerankTopN(undefined)).toBe(20);
  });

  it('floors positive values', () => {
    expect(getRerankTopN(12.9)).toBe(12);
  });

  it('falls back to 20 for invalid values', () => {
    expect(getRerankTopN(0)).toBe(20);
    expect(getRerankTopN(-1)).toBe(20);
    expect(getRerankTopN(NaN)).toBe(20);
  });
});

describe('buildRerankText', () => {
  const item = { id: 'd1', q: 'question', a: 'answer' };

  it('content mode uses q+a', () => {
    expect(buildRerankText(item, new Map(), RerankMethodEnum.content)).toBe('question\nanswer');
  });

  it('question mode uses q only', () => {
    expect(buildRerankText(item, new Map(), RerankMethodEnum.question)).toBe('question');
  });

  it('summary_q uses summary+q when summary exists', () => {
    expect(buildRerankText(item, new Map([['d1', 'summary']]), RerankMethodEnum.summary_q)).toBe(
      'summary\nquestion'
    );
  });

  it('summary_q falls back to q+a when summary is missing', () => {
    expect(buildRerankText(item, new Map(), RerankMethodEnum.summary_q)).toBe('question\nanswer');
  });

  it('summary_q caps text at 500 chars', () => {
    const long = 'x'.repeat(600);
    const text = buildRerankText(
      { id: 'd1', q: long, a: '' },
      new Map(),
      RerankMethodEnum.summary_q
    );
    expect(text).toHaveLength(500);
  });
});
