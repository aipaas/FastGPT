import { describe, it, expect } from 'vitest';
import { buildModelUpdate } from '@/pages/api/core/ai/model/update';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/constants';

describe('buildModelUpdate field filtering by type', () => {
  it('embedding model rejects LLM-only fields (maxContext/toolChoice/functionCall)', () => {
    const { $set, $unset } = buildModelUpdate({
      fields: {
        name: 'my embedding',
        batchSize: 5,
        isActive: true,
        maxContext: 16000,
        toolChoice: true,
        functionCall: true,
        maxResponse: 8000
      },
      modelItem: { id: 'e1', model: 'text-embedding-3-small', type: ModelTypeEnum.embedding }
    });

    expect($set.name).toBe('my embedding');
    expect($set.batchSize).toBe(5);
    expect($set.isActive).toBe(true);
    // LLM-only fields must not be written
    expect('maxContext' in $set).toBe(false);
    expect('toolChoice' in $set).toBe(false);
    expect('functionCall' in $set).toBe(false);
    expect('maxResponse' in $set).toBe(false);
    expect('maxContext' in $unset).toBe(false);
  });

  it('rerank model rejects LLM-only fields', () => {
    const { $set } = buildModelUpdate({
      fields: {
        maxToken: 4000,
        maxContext: 16000,
        toolChoice: true,
        isShared: true
      },
      modelItem: { id: 'r1', model: 'bge-reranker', type: ModelTypeEnum.rerank }
    });

    expect($set.maxToken).toBe(4000);
    expect($set.isShared).toBe(true);
    expect('maxContext' in $set).toBe(false);
    expect('toolChoice' in $set).toBe(false);
  });

  it('LLM model still accepts LLM-only fields', () => {
    const { $set } = buildModelUpdate({
      fields: {
        maxContext: 128000,
        toolChoice: true,
        maxResponse: 16000
      },
      modelItem: { id: 'l1', model: 'gpt-5', type: ModelTypeEnum.llm }
    });

    expect($set.maxContext).toBe(128000);
    expect($set.toolChoice).toBe(true);
    expect($set.maxResponse).toBe(16000);
  });

  it('null value on allowed field becomes $unset; null on disallowed field is ignored', () => {
    const { $set, $unset } = buildModelUpdate({
      fields: {
        name: null,
        maxContext: null,
        toolChoice: null
      },
      modelItem: { id: 'e1', model: 'text-embedding-3-small', type: ModelTypeEnum.embedding }
    });

    expect($unset.name).toBe(1);
    // embedding 模型不允许的字段即使传 null 也不应进入 $unset
    expect('maxContext' in $unset).toBe(false);
    expect('toolChoice' in $unset).toBe(false);
    expect(Object.keys($set).length).toBe(0);
  });

  it('unknown type falls back to no filtering (keeps current behavior)', () => {
    const { $set } = buildModelUpdate({
      fields: { foo: 'bar', maxContext: 16000 },
      modelItem: { id: 'x1', model: 'x', type: 'weird-type' as any }
    });

    expect($set.foo).toBe('bar');
    expect($set.maxContext).toBe(16000);
  });

  it('type field is never written via update (prevents model type tampering)', () => {
    // embedding 模型尝试把 type 改成 llm —— 必须被拒绝
    const { $set, $unset } = buildModelUpdate({
      fields: {
        type: 'llm',
        maxContext: 16000,
        toolChoice: true,
        isActive: true
      },
      modelItem: { id: 'e1', model: 'text-embedding-3-small', type: ModelTypeEnum.embedding }
    });

    expect('type' in $set).toBe(false);
    expect('type' in $unset).toBe(false);
    // LLM 专属字段同样被拒绝
    expect('maxContext' in $set).toBe(false);
    expect('toolChoice' in $set).toBe(false);
    expect($set.isActive).toBe(true);
  });
});
