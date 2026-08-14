import { describe, it, expect } from 'vitest';
import { resolveCustomChunkConfig } from '@fastgpt/service/core/dataset/collection/resolveCustomChunkConfig';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';

describe('resolveCustomChunkConfig', () => {
  it('custom 模式：使用前端传入值，缺省项兜底', () => {
    const result = resolveCustomChunkConfig({
      body: {
        chunkSettingMode: ChunkSettingModeEnum.custom,
        chunkSplitMode: DataChunkSplitModeEnum.size,
        chunkSize: 800,
        indexSize: 256
      },
      modeChunkConfig: { chunkSize: 1000, indexSize: 1024 },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.custom);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.size);
    expect(result.chunkSize).toBe(800);
    expect(result.indexSize).toBe(256);
    expect(result.paragraphChunkAIMode).toBe(ParagraphChunkAIModeEnum.forbid);
    expect(result.paragraphChunkDeep).toBe(5);
    expect(result.paragraphChunkMinSize).toBe(100);
    expect(result.chunkSplitter).toBe('');
  });

  it('custom 模式缺省 indexSize：用向量模型默认 defaultToken', () => {
    const result = resolveCustomChunkConfig({
      body: { chunkSettingMode: ChunkSettingModeEnum.custom },
      vectorModel: { defaultToken: 768 }
    });
    expect(result.indexSize).toBe(768);
  });

  it('auto 模式：回退到 importMode 配置', () => {
    const result = resolveCustomChunkConfig({
      body: { chunkSettingMode: ChunkSettingModeEnum.auto },
      modeChunkConfig: {
        chunkSize: 500,
        chunkSplitMode: DataChunkSplitModeEnum.char,
        chunkSplitter: '\\n'
      },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSize).toBe(500);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.char);
    expect(result.chunkSplitter).toBe('\\n');
  });

  it('未传 chunkSettingMode：等同 auto，走 importMode', () => {
    const result = resolveCustomChunkConfig({
      modeChunkConfig: { chunkSize: 500 },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSize).toBe(500);
  });

  it('空配置：全部使用默认值', () => {
    const result = resolveCustomChunkConfig({ vectorModel: { defaultToken: 512 } });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.paragraph);
    expect(result.paragraphChunkAIMode).toBe(ParagraphChunkAIModeEnum.forbid);
    expect(result.paragraphChunkDeep).toBe(5);
    expect(result.paragraphChunkMinSize).toBe(100);
    expect(result.chunkSize).toBe(1000);
    expect(result.chunkSplitter).toBe('');
    expect(result.indexSize).toBe(512);
  });
});
