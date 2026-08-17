import { describe, expect, test } from 'vitest';
import { toDitingModelConfig } from '@fastgpt/service/core/evaluation/modelConfig';

describe('toDitingModelConfig', () => {
  test('removes FastGPT modelId from the DiTing request config', () => {
    const config = toDitingModelConfig({
      modelId: 'internal-model-id',
      name: 'gpt-4o-mini',
      baseUrl: 'https://example.com/v1',
      apiKey: 'secret',
      parameters: { temperature: 0.2 },
      timeout: 120
    });

    expect(config).toEqual({
      name: 'gpt-4o-mini',
      baseUrl: 'https://example.com/v1',
      apiKey: 'secret',
      parameters: { temperature: 0.2 },
      timeout: 120
    });
    expect(config).not.toHaveProperty('modelId');
  });

  test('only emits fields allowed by the DiTing ModelConfig contract', () => {
    const config = toDitingModelConfig({
      modelId: 'internal-model-id',
      name: 'gpt-4o-mini',
      extraInternalField: 'must-not-leak'
    } as any);

    expect(config).toEqual({
      name: 'gpt-4o-mini'
    });
  });

  test('returns undefined for an absent optional model config', () => {
    expect(toDitingModelConfig(undefined)).toBeUndefined();
  });

  test('rejects a config that has not resolved the DiTing model name', () => {
    expect(() =>
      toDitingModelConfig({
        modelId: 'internal-model-id'
      })
    ).toThrow('DiTing model name is required');
  });
});
