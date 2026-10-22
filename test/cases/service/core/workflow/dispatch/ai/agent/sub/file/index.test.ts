import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchFileRead } from '@fastgpt/service/core/workflow/dispatch/ai/agent/sub/file';
import { getS3RawTextSource } from '@fastgpt/service/common/s3/sources/rawText/index';
import { getLLMModelById } from '@fastgpt/service/core/ai/model';

vi.mock('@fastgpt/service/common/s3/sources/rawText/index', () => ({
  getS3RawTextSource: vi.fn()
}));

vi.mock('@fastgpt/service/core/ai/model', () => ({
  getLLMModelById: vi.fn(() => ({ id: 'test-model', maxContext: 128000 }))
}));

vi.mock('@fastgpt/service/core/ai/llm/compress', () => ({
  compressLargeContent: vi.fn(async ({ content }: { content: string }) => ({
    compressed: content
  }))
}));

const getRawTextBuffer = vi.fn();

describe('dispatchFileRead guards', () => {
  beforeEach(() => {
    getRawTextBuffer.mockReset();
    vi.mocked(getS3RawTextSource).mockReturnValue({
      getRawTextBuffer,
      addRawTextBuffer: vi.fn()
    } as any);
    vi.mocked(getLLMModelById).mockReturnValue({ maxContext: 128000 } as any);
  });

  it('returns a text error for a missing file URL without calling S3', async () => {
    const result = await dispatchFileRead({
      files: [{ index: '1', url: undefined }],
      teamId: 'team',
      tmbId: 'tmb'
    });

    expect(result.response).toContain('missing file URL');
    expect(getRawTextBuffer).not.toHaveBeenCalled();
  });

  it('returns a per-file error when the raw text read fails', async () => {
    getRawTextBuffer.mockRejectedValue(new Error('read boom'));

    const result = await dispatchFileRead({
      files: [{ index: '2', url: 'http://example.com/file.txt' }],
      teamId: 'team',
      tmbId: 'tmb'
    });

    expect(result.response).toContain('read boom');
  });
});
