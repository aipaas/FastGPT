import { describe, expect, it } from 'vitest';
import {
  formatFileInput,
  resolveFileReadInputs
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/sub/file/utils';

const filesMap = {
  '1': 'http://example.com/document.pdf'
};
const allFilesMap = {
  '1': { url: 'http://example.com/document.pdf', name: 'document.pdf', type: 'file' },
  '2': { url: 'http://example.com/a.png', name: 'a.png', type: 'image' }
};

describe('resolveFileReadInputs', () => {
  it('returns readable document files', () => {
    expect(
      resolveFileReadInputs({
        fileIndexes: ['1'],
        filesMap,
        allFilesMap,
        canViewImages: false
      })
    ).toEqual({
      files: [{ index: '1', url: 'http://example.com/document.pdf' }],
      errors: []
    });
  });

  it('guides image indexes to sandbox_read_image when vision is enabled', () => {
    const result = resolveFileReadInputs({
      fileIndexes: ['2'],
      filesMap,
      allFilesMap,
      canViewImages: true
    });

    expect(result.files).toEqual([]);
    expect(result.errors[0]).toContain('sandbox_fetch_user_file');
    expect(result.errors[0]).toContain('sandbox_read_image');
  });

  it('does not guide to image tools when vision is disabled', () => {
    const result = resolveFileReadInputs({
      fileIndexes: ['2'],
      filesMap,
      allFilesMap,
      canViewImages: false
    });

    expect(result.errors[0]).toContain('cannot be read as text');
    expect(result.errors[0]).not.toContain('sandbox_read_image');
  });

  it('reports unknown indexes, dedupes and keeps valid files', () => {
    const result = resolveFileReadInputs({
      fileIndexes: ['1', '1', '99'],
      filesMap,
      allFilesMap,
      canViewImages: true
    });

    expect(result.files).toEqual([{ index: '1', url: 'http://example.com/document.pdf' }]);
    expect(result.errors[0]).toContain('File 99');
  });
});

describe('formatFileInput image guidance', () => {
  it('lists images and guides to sandbox_read_image when vision is enabled', () => {
    const { prompt } = formatFileInput({
      fileUrls: ['https://example.com/a.png'],
      maxFiles: 10,
      histories: [],
      useSkill: false,
      canViewImages: true
    });

    expect(prompt).toContain('a.png');
    expect(prompt).toContain('sandbox_read_image');
  });

  it('does not list images for non-vision text-only agents', () => {
    const { prompt } = formatFileInput({
      fileUrls: ['https://example.com/a.png'],
      maxFiles: 10,
      histories: [],
      useSkill: false,
      canViewImages: false
    });

    expect(prompt).toBe('');
  });
});
