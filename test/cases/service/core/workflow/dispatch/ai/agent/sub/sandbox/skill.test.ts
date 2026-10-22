import { describe, expect, it, vi } from 'vitest';
import {
  dispatchSandboxFetchUserFile,
  dispatchSandboxReadFile,
  dispatchSandboxReadImage
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/sub/sandbox/skill';
import type { AgentSandboxContext } from '@fastgpt/service/core/workflow/dispatch/ai/agent/sub/sandbox/types';

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16)
]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]);
const bmp = Buffer.concat([Buffer.from('BM'), Buffer.alloc(16)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

function makeCtx() {
  return {
    workDirectory: '/home/sandbox/workspace',
    sandbox: {
      readFiles: vi.fn(),
      writeFiles: vi.fn().mockResolvedValue(undefined)
    }
  } as unknown as AgentSandboxContext;
}

describe('sandbox multimodal dispatch', () => {
  describe('dispatchSandboxReadImage', () => {
    it.each([
      ['png', png, 'image/png'],
      ['jpg', jpeg, 'image/jpeg'],
      ['jpeg', jpeg, 'image/jpeg'],
      ['gif', gif, 'image/gif'],
      ['bmp', bmp, 'image/bmp'],
      ['webp', webp, 'image/webp'],
      ['svg', svg, 'image/svg+xml']
    ])('returns %s image content', async (_name, buffer, mimeType) => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([
        { path: '/home/sandbox/workspace/uploads/image.bin', content: buffer, error: null } as any
      ]);

      const result = await dispatchSandboxReadImage(
        ctx,
        { paths: ['uploads/image.bin'] },
        { useVision: true }
      );

      expect(result.response).toContain('Loaded 1 image');
      expect(result.content?.[1]).toEqual({
        type: 'image',
        data: buffer.toString('base64'),
        mimeType
      });
    });

    it('does not read files when vision is disabled', async () => {
      const ctx = makeCtx();
      const result = await dispatchSandboxReadImage(
        ctx,
        { paths: ['uploads/image.png'] },
        { useVision: false }
      );

      expect(result.response).toContain('unavailable');
      expect(ctx.sandbox.readFiles).not.toHaveBeenCalled();
      expect(result.content).toBeUndefined();
    });

    it('returns text for non-image files', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([
        {
          path: '/home/sandbox/workspace/notes.txt',
          content: Buffer.from('hello'),
          error: null
        } as any
      ]);

      const result = await dispatchSandboxReadImage(
        ctx,
        { paths: ['notes.txt'] },
        { useVision: true }
      );

      expect(result.response).toContain('not a supported image');
      expect(result.content).toBeUndefined();
    });

    it('handles per-file errors and read failures without throwing', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValueOnce([
        { path: '/home/sandbox/workspace/a.png', content: png, error: new Error('boom') } as any
      ]);
      const failed = await dispatchSandboxReadImage(ctx, { paths: ['a.png'] }, { useVision: true });
      expect(failed.response).toContain('read failed');

      vi.mocked(ctx.sandbox.readFiles).mockRejectedValueOnce(new Error('network'));
      const rejected = await dispatchSandboxReadImage(
        ctx,
        { paths: ['a.png'] },
        { useVision: true }
      );
      expect(rejected.response).toContain('Failed to read images');
    });

    it('limits the number of images per call', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([]);

      const result = await dispatchSandboxReadImage(
        ctx,
        { paths: ['a.png', 'b.png', 'c.png', 'd.png'] },
        { useVision: true }
      );

      expect(result.response).toContain('Skipped 1 path');
      expect(ctx.sandbox.readFiles).toHaveBeenCalledWith([
        '/home/sandbox/workspace/a.png',
        '/home/sandbox/workspace/b.png',
        '/home/sandbox/workspace/c.png'
      ]);
    });

    it('rejects paths outside the workspace', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([]);

      const result = await dispatchSandboxReadImage(
        ctx,
        { paths: ['../outside.png'] },
        { useVision: true }
      );

      expect(result.response).toContain('outside the sandbox workspace');
      expect(ctx.sandbox.readFiles).not.toHaveBeenCalled();
    });
  });

  describe('dispatchSandboxReadFile', () => {
    it('does not decode images as text', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([
        { path: '/home/sandbox/workspace/a.png', content: png, error: null } as any
      ]);

      const result = await dispatchSandboxReadFile(
        ctx,
        { paths: ['a.png'] },
        { canViewImages: true }
      );

      expect(result.response).toContain('sandbox_read_image');
      expect(result.response).not.toContain(png.toString('utf8'));
      expect(result.files?.[0]?.content).toContain('Binary image');
    });

    it('reads text files normally', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([
        { path: '/home/sandbox/workspace/a.txt', content: Buffer.from('hello'), error: null } as any
      ]);

      const result = await dispatchSandboxReadFile(ctx, { paths: ['a.txt'] });
      expect(result.response).toContain('hello');
    });

    it('reports file errors', async () => {
      const ctx = makeCtx();
      vi.mocked(ctx.sandbox.readFiles).mockResolvedValue([
        {
          path: '/home/sandbox/workspace/a.txt',
          content: Buffer.alloc(0),
          error: new Error('oops')
        } as any
      ]);

      const result = await dispatchSandboxReadFile(ctx, { paths: ['a.txt'] });
      expect(result.response).toContain('Read failed');
    });
  });

  describe('dispatchSandboxFetchUserFile', () => {
    const allFilesMap = {
      '1': { url: 'http://example.com/a.png', name: 'a.png', type: 'image' }
    };

    it('returns image content when vision is enabled', async () => {
      const ctx = makeCtx();

      const result = await dispatchSandboxFetchUserFile(
        ctx,
        { file_index: '1', target_path: 'uploads/a.png' },
        allFilesMap,
        { useVision: true, fetchFile: async () => png }
      );

      expect(ctx.sandbox.writeFiles).toHaveBeenCalled();
      expect(result.response).toContain('Image attached');
      expect(result.content?.[1]).toEqual({
        type: 'image',
        data: png.toString('base64'),
        mimeType: 'image/png'
      });
    });

    it('does not return image content when vision is disabled', async () => {
      const ctx = makeCtx();

      const result = await dispatchSandboxFetchUserFile(
        ctx,
        { file_index: '1', target_path: 'uploads/a.png' },
        allFilesMap,
        { useVision: false, fetchFile: async () => png }
      );

      expect(result.content).toBeUndefined();
    });

    it('validates index, url and target path', async () => {
      const ctx = makeCtx();
      const fetchFile = vi.fn();

      expect(
        (
          await dispatchSandboxFetchUserFile(
            ctx,
            { file_index: '9', target_path: 'a.png' },
            allFilesMap,
            { fetchFile }
          )
        ).response
      ).toContain('not found');

      expect(
        (
          await dispatchSandboxFetchUserFile(
            ctx,
            { file_index: '1', target_path: 'a.png' },
            { '1': { ...allFilesMap['1'], url: '' } },
            { fetchFile }
          )
        ).response
      ).toContain('no readable URL');

      expect(
        (
          await dispatchSandboxFetchUserFile(
            ctx,
            { file_index: '1', target_path: '../evil.png' },
            allFilesMap,
            { fetchFile }
          )
        ).response
      ).toContain('attempts to escape');
      expect(fetchFile).not.toHaveBeenCalled();
    });
  });
});
