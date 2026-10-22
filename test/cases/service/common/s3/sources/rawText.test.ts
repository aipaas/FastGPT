import { describe, expect, it } from 'vitest';
import { S3RawTextSource } from '@fastgpt/service/common/s3/sources/rawText/index';

describe('S3RawTextSource.getRawTextBuffer', () => {
  it('rejects an empty sourceId before touching S3', async () => {
    const source = Object.create(S3RawTextSource.prototype) as S3RawTextSource;

    await expect(
      source.getRawTextBuffer({ sourceId: '' } as Parameters<
        S3RawTextSource['getRawTextBuffer']
      >[0])
    ).rejects.toThrow('Invalid sourceId');
  });
});
