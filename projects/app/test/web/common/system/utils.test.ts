import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getWebDefaultEvaluationModel } from '@/web/common/system/utils';
import { useSystemStore } from '@/web/common/system/useSystemStore';

vi.mock('@/web/common/system/useSystemStore', () => ({
  useSystemStore: {
    getState: vi.fn()
  }
}));

describe('getWebDefaultEvaluationModel', () => {
  const firstModel = { id: 'llm-1', name: 'LLM 1' } as any;
  const defaultLlm = { id: 'llm-2', name: 'LLM 2' } as any;
  const defaultEvaluation = { id: 'llm-3', name: 'LLM 3' } as any;

  beforeEach(() => {
    vi.mocked(useSystemStore.getState).mockReturnValue({
      llmModelList: [firstModel, defaultLlm, defaultEvaluation],
      defaultModels: {
        llm: defaultLlm,
        evaluation: defaultEvaluation
      }
    } as any);
  });

  it('uses configured evaluation model without requiring useInEvaluation', () => {
    expect(
      getWebDefaultEvaluationModel([
        firstModel,
        defaultLlm,
        { ...defaultEvaluation, useInEvaluation: false }
      ])?.id
    ).toBe(defaultEvaluation.id);
  });

  it('falls back to the default language model when evaluation model is unavailable', () => {
    expect(getWebDefaultEvaluationModel([firstModel, defaultLlm])?.id).toBe(defaultLlm.id);
  });

  it('falls back to the first language model when neither configured default is available', () => {
    expect(getWebDefaultEvaluationModel([firstModel])?.id).toBe(firstModel.id);
  });
});
