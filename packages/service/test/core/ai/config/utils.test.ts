import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/constants';
import { GetDefaultConfigResponseSchema } from '@fastgpt/global/openapi/core/ai/model/api';

const mockGetModelById = vi.fn(() => ({
  id: 'database-id',
  model: 'test-model',
  provider: 'test-provider',
  isCustom: false
}));

const mockListModels = vi.fn(async () => []);

vi.mock('@fastgpt/service/core/ai/model', () => ({
  getModelById: () => mockGetModelById()
}));

vi.mock('@fastgpt/service/thirdProvider/fastgptPlugin', () => ({
  PLUGIN_BASE_URL: '',
  PLUGIN_TOKEN: '',
  pluginClient: {
    listModels: () => mockListModels()
  }
}));

beforeEach(() => {
  mockGetModelById.mockReturnValue({
    id: 'database-id',
    model: 'test-model',
    provider: 'test-provider',
    isCustom: false
  });
  mockListModels.mockResolvedValue([]);
});

describe('getSystemModelConfig', () => {
  it('adds the database id and removes null optional fields from plugin config', async () => {
    mockListModels.mockResolvedValue([
      {
        type: ModelTypeEnum.llm,
        model: 'test-model',
        provider: 'plugin-provider',
        name: 'Test model',
        maxTemperature: null
      }
    ]);

    const { getSystemModelConfig } = await import('@fastgpt/service/core/ai/config/utils');

    const result = await getSystemModelConfig('database-id');
    const response = GetDefaultConfigResponseSchema.parse(result);

    expect(response.id).toBe('database-id');
    expect(response.maxTemperature).toBeUndefined();
  });

  it('embedding plugin model without batchSize gets default batchSize=10 and strips LLM-only fields', async () => {
    mockListModels.mockResolvedValue([
      {
        type: ModelTypeEnum.embedding,
        model: 'test-model',
        provider: 'plugin-provider',
        name: 'Embedding model',
        defaultToken: 512,
        maxToken: 3000,
        // 脏字段：不应出现在 embedding 模型上
        maxContext: 16000,
        toolChoice: true,
        functionCall: true
      }
    ]);

    const { getSystemModelConfig } = await import('@fastgpt/service/core/ai/config/utils');

    const result = await getSystemModelConfig('database-id');
    const response = GetDefaultConfigResponseSchema.parse(result);

    expect(response.type).toBe(ModelTypeEnum.embedding);
    expect(response.batchSize).toBe(10);
    expect('maxContext' in response).toBe(false);
    expect('toolChoice' in response).toBe(false);
    expect('functionCall' in response).toBe(false);
  });

  it('embedding plugin model with invalid field type falls back to known-fields-only (no cross-type leakage)', async () => {
    mockListModels.mockResolvedValue([
      {
        type: ModelTypeEnum.embedding,
        model: 'test-model',
        provider: 'plugin-provider',
        name: 'Embedding model',
        defaultToken: 512,
        // 非法类型触发 safeParse 失败，走失败回退路径
        maxToken: 'not-a-number',
        maxContext: 16000,
        toolChoice: true
      }
    ]);

    const { getSystemModelConfig } = await import('@fastgpt/service/core/ai/config/utils');

    const result = await getSystemModelConfig('database-id');

    // 失败回退只保留 embedding 已知字段，剔除 LLM 脏字段
    expect('maxContext' in result).toBe(false);
    expect('toolChoice' in result).toBe(false);
    expect('maxToken' in result).toBe(true);
  });

  it('rerank plugin model strips LLM-only fields', async () => {
    mockListModels.mockResolvedValue([
      {
        type: ModelTypeEnum.rerank,
        model: 'test-model',
        provider: 'plugin-provider',
        name: 'Rerank model',
        maxContext: 16000,
        toolChoice: true
      }
    ]);

    const { getSystemModelConfig } = await import('@fastgpt/service/core/ai/config/utils');

    const result = await getSystemModelConfig('database-id');
    const response = GetDefaultConfigResponseSchema.parse(result);

    expect(response.type).toBe(ModelTypeEnum.rerank);
    expect('maxContext' in response).toBe(false);
    expect('toolChoice' in response).toBe(false);
    expect(response.maxToken).toBe(3000);
  });
});
