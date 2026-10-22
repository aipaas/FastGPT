import path from 'path';
import {
  detectImageTypeFromBuffer,
  isValidImageContentType
} from '../../../../../../../common/file/image/utils';
import { resolveMimeType } from '../../../../../../../common/s3/utils/mime';
import type { AgentToolResultContent } from '../../type';

export const SANDBOX_IMAGE_MAX_FILES = 3;
export const SANDBOX_IMAGE_MAX_BASE64_CHARS = 20 * 1024 * 1024;
export const SANDBOX_IMAGE_MAX_BYTES = Math.floor((SANDBOX_IMAGE_MAX_BASE64_CHARS * 3) / 4);

export const SUPPORTED_SANDBOX_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/bmp',
  'image/webp',
  'image/svg+xml',
  'image/tiff',
  'image/x-icon'
]);

type SandboxImageContent = Extract<AgentToolResultContent, { type: 'image' }>;

const normalizeImageMime = (mimeType?: string | false): string | undefined => {
  if (!mimeType) return;
  const normalized = mimeType.split(';')[0]?.trim().toLowerCase();
  if (!normalized) return;
  if (normalized === 'image/jpg') return 'image/jpeg';
  if (normalized === 'image/vnd.microsoft.icon' || normalized === 'image/ico') {
    return 'image/x-icon';
  }
  return isValidImageContentType(normalized) ? normalized : undefined;
};

/** Detect an image MIME from magic bytes, extension, or SVG text. */
export const detectSandboxImageMime = (buffer: Buffer, filePath?: string): string | undefined => {
  if (!buffer || buffer.length === 0) return;

  const detected = normalizeImageMime(detectImageTypeFromBuffer(buffer));
  if (detected) return detected;

  // SVG may start with an XML declaration, so the `<svg` magic can miss it.
  try {
    const head = buffer.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
    if (/^<svg[\s>]/i.test(head) || (/^<\?xml/i.test(head) && /<svg[\s>]/i.test(head))) {
      return 'image/svg+xml';
    }
  } catch {}

  if (!filePath) return;
  const byExtension = normalizeImageMime(resolveMimeType([filePath, path.extname(filePath)], ''));
  return byExtension;
};

/** Convert image bytes to the pi-agent-core ImageContent shape. */
export const toSandboxImageContent = (
  buffer: Buffer,
  mimeType: string,
  maxBytes = SANDBOX_IMAGE_MAX_BYTES
): SandboxImageContent | undefined => {
  if (!buffer || buffer.length === 0) return;
  if (!SUPPORTED_SANDBOX_IMAGE_MIME_TYPES.has(mimeType)) return;
  if (buffer.length > maxBytes) return;

  return {
    type: 'image',
    data: buffer.toString('base64'),
    mimeType
  };
};

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
