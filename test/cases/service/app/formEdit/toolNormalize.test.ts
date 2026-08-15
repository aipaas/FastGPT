import { describe, it, expect } from 'vitest';
import {
  isValidAgentToolEntry,
  mergeToolConfigToInputs,
  normalizeToolConfig
} from '@fastgpt/global/core/app/formEdit/utils';

describe('normalizeToolConfig', () => {
  it('should return config as-is for { id, config } entries (agent v2 shape)', () => {
    const tool = { id: 'mcp-xxx/y', config: { a: 1, b: '' } };
    expect(normalizeToolConfig(tool)).toEqual({ a: 1, b: '' });
  });

  it('should derive config from inputs for full tool template entries (workflow node shape)', () => {
    const tool = {
      id: 'mcp-xxx/y',
      inputs: [
        { key: 'a', value: 1 },
        { key: 'b', value: undefined },
        { key: 'c', value: 0 },
        { key: 'd', value: false },
        { key: 'e', value: '' }
      ]
    };
    expect(normalizeToolConfig(tool)).toEqual({ a: 1, c: 0, d: false, e: '' });
  });

  it('should return empty config when neither config nor inputs exist', () => {
    expect(normalizeToolConfig({ id: 'x' })).toEqual({});
    expect(normalizeToolConfig({ id: 'x', inputs: [] })).toEqual({});
  });
});

describe('mergeToolConfigToInputs', () => {
  const defaultInputs = [
    { key: 'a', value: 'default-a' },
    { key: 'b', value: 'default-b' },
    { key: 'c', value: 0 }
  ] as any[];

  it('should merge config values over defaults', () => {
    const result = mergeToolConfigToInputs(defaultInputs, { a: 'configured-a', c: '' });
    expect(result.map((i) => i.value)).toEqual(['configured-a', 'default-b', '']);
  });

  it('should keep defaults when config value is undefined or missing', () => {
    const result = mergeToolConfigToInputs(defaultInputs, { a: undefined, x: 1 });
    expect(result.map((i) => i.value)).toEqual(['default-a', 'default-b', 0]);
  });

  it('should keep all defaults when config is empty', () => {
    expect(mergeToolConfigToInputs(defaultInputs, {}).map((i) => i.value)).toEqual([
      'default-a',
      'default-b',
      0
    ]);
    expect(mergeToolConfigToInputs(defaultInputs, undefined).map((i) => i.value)).toEqual([
      'default-a',
      'default-b',
      0
    ]);
  });
});

describe('isValidAgentToolEntry', () => {
  it('should reject reference-mode and malformed entries', () => {
    expect(isValidAgentToolEntry({ toolId: 'x' })).toBe(false);
    expect(isValidAgentToolEntry(null)).toBe(false);
    expect(isValidAgentToolEntry(undefined)).toBe(false);
    expect(isValidAgentToolEntry({ id: 123 })).toBe(false);
    expect(isValidAgentToolEntry({ id: '' })).toBe(false);
  });

  it('should accept entries with a valid string id', () => {
    expect(isValidAgentToolEntry({ id: 'mcp-xxx/y' })).toBe(true);
    expect(isValidAgentToolEntry({ id: 'appObjectId', config: {} })).toBe(true);
  });
});
