import { describe, test, expect } from 'vitest';
import { classifyFilesByType } from '@fastgpt/service/core/dataset/collection/fileClassifier';

describe('classifyFilesByType', () => {
  test('should classify image files correctly', () => {
    const files = [
      { filename: 'photo.jpg', path: '/tmp/photo.jpg', mimetype: 'image/jpeg' },
      { filename: 'diagram.png', path: '/tmp/diagram.png', mimetype: 'image/png' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(2);
    expect(result.documentFiles).toHaveLength(0);
    expect(result.unsupportedFiles).toHaveLength(0);
  });

  test('should classify document files correctly', () => {
    const files = [
      { filename: 'report.pdf', path: '/tmp/report.pdf', mimetype: 'application/pdf' },
      { filename: 'data.xlsx', path: '/tmp/data.xlsx', mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(0);
    expect(result.documentFiles).toHaveLength(2);
    expect(result.unsupportedFiles).toHaveLength(0);
  });

  test('should handle mixed file types', () => {
    const files = [
      { filename: 'report.pdf', path: '/tmp/report.pdf', mimetype: 'application/pdf' },
      { filename: 'photo.jpg', path: '/tmp/photo.jpg', mimetype: 'image/jpeg' },
      { filename: 'unknown.xyz', path: '/tmp/unknown.xyz', mimetype: 'application/octet-stream' }
    ] as Express.Multer.File[];

    const result = classifyFilesByType(files);

    expect(result.imageFiles).toHaveLength(1);
    expect(result.documentFiles).toHaveLength(1);
    expect(result.unsupportedFiles).toHaveLength(1);
    expect(result.unsupportedFiles[0].filename).toBe('unknown.xyz');
  });

  test('should handle empty file list', () => {
    const result = classifyFilesByType([]);

    expect(result.imageFiles).toHaveLength(0);
    expect(result.documentFiles).toHaveLength(0);
    expect(result.unsupportedFiles).toHaveLength(0);
  });
});
