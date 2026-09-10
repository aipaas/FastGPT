import { describe, it, expect } from 'vitest';
import {
  EmbeddingModelItemSchema,
  RerankModelItemSchema,
  LLMModelItemSchema
} from '@fastgpt/global/core/ai/model.schema';
import { SystemModelItemSchema } from '@fastgpt/global/openapi/core/ai/model/api';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/constants';

describe('model schema type-field isolation (regression for dirty label bug)', () => {
  it('embedding model with LLM-only fields strips them', () => {
    const dirty = {
      id: 'e1',
      type: ModelTypeEnum.embedding,
      model: 'text-embedding-3-small',
      name: 'Embedding',
      provider: 'OpenAI',
      batchSize: 10,
      maxContext: 16000,
      toolChoice: true,
      functionCall: true,
      maxResponse: 8000
    };
    const parsed = SystemModelItemSchema.safeParse(dirty);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect('maxContext' in parsed.data).toBe(false);
      expect('toolChoice' in parsed.data).toBe(false);
      expect('functionCall' in parsed.data).toBe(false);
      expect('maxResponse' in parsed.data).toBe(false);
    }
  });

  it('rerank model with LLM-only fields strips them', () => {
    const dirty = {
      id: 'r1',
      type: ModelTypeEnum.rerank,
      model: 'bge-reranker',
      name: 'Rerank',
      provider: 'BAAI',
      maxToken: 3000,
      maxContext: 16000,
      toolChoice: true
    };
    const parsed = SystemModelItemSchema.safeParse(dirty);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect('maxContext' in parsed.data).toBe(false);
      expect('toolChoice' in parsed.data).toBe(false);
    }
  });

  it('embedding model missing batchSize gets default 10 (detail API no longer 400)', () => {
    const pluginEmbedding = {
      id: 'e2',
      type: ModelTypeEnum.embedding,
      model: 'text-embedding-3-small',
      name: 'Embedding',
      provider: 'OpenAI',
      defaultToken: 512,
      maxToken: 3000
    };
    const parsed = SystemModelItemSchema.safeParse(pluginEmbedding);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.batchSize).toBe(10);
    }
  });

  it('LLM model keeps its own fields', () => {
    const llm = {
      id: 'l1',
      type: ModelTypeEnum.llm,
      model: 'gpt-5',
      name: 'gpt-5',
      provider: 'OpenAI',
      maxContext: 128000,
      toolChoice: true
    };
    const parsed = LLMModelItemSchema.safeParse(llm);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.maxContext).toBe(128000);
      expect(parsed.data.toolChoice).toBe(true);
    }
  });

  it('EmbeddingModelItemSchema batchSize has default 10', () => {
    const keys = Object.keys(EmbeddingModelItemSchema.shape);
    expect(keys).toContain('batchSize');
    expect(keys).not.toContain('maxContext');
    expect(keys).not.toContain('toolChoice');
    expect(Object.keys(RerankModelItemSchema.shape)).not.toContain('maxContext');
  });
});
