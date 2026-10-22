import { describe, expect, it } from 'vitest';
import {
  detectSandboxImageMime,
  formatBytes,
  toSandboxImageContent
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/sub/sandbox/image';

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16)
]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]);
const bmp = Buffer.concat([Buffer.from('BM'), Buffer.alloc(16)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const svgWithXml = Buffer.from(
  '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'
);

describe('sandbox image helpers', () => {
  it.each([
    ['png', png, 'image/png'],
    ['jpg', jpeg, 'image/jpeg'],
    ['jpeg', jpeg, 'image/jpeg'],
    ['gif', gif, 'image/gif'],
    ['bmp', bmp, 'image/bmp'],
    ['webp', webp, 'image/webp'],
    ['svg', svg, 'image/svg+xml'],
    ['svg with xml declaration', svgWithXml, 'image/svg+xml']
  ])('detects %s from magic bytes', (_name, buffer, mimeType) => {
    expect(detectSandboxImageMime(buffer)).toBe(mimeType);
  });

  it('falls back to the file extension', () => {
    expect(detectSandboxImageMime(Buffer.from('not magic'), 'photo.jpg')).toBe('image/jpeg');
    expect(detectSandboxImageMime(Buffer.from('not magic'), 'photo.PNG')).toBe('image/png');
    expect(detectSandboxImageMime(Buffer.from('not magic'), 'photo.webp')).toBe('image/webp');
    expect(detectSandboxImageMime(Buffer.from('not magic'), 'photo.svg')).toBe('image/svg+xml');
    expect(detectSandboxImageMime(Buffer.from('plain text'), 'notes.txt')).toBeUndefined();
    expect(detectSandboxImageMime(Buffer.alloc(0))).toBeUndefined();
  });

  it('converts image bytes to ImageContent', () => {
    expect(toSandboxImageContent(png, 'image/png')).toEqual({
      type: 'image',
      data: png.toString('base64'),
      mimeType: 'image/png'
    });
    expect(toSandboxImageContent(Buffer.alloc(0), 'image/png')).toBeUndefined();
    expect(toSandboxImageContent(png, 'text/plain')).toBeUndefined();
    expect(toSandboxImageContent(png, 'image/png', 1)).toBeUndefined();
  });

  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
  });
});
