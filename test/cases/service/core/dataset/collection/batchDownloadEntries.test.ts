import { describe, it, expect } from 'vitest';
import {
  getUniqueZipPath,
  buildImageCollectionZipEntries
} from '@fastgpt/service/core/dataset/collection/utils';

describe('getUniqueZipPath', () => {
  it('无冲突时原样返回，并写入 usedPaths', () => {
    const usedPaths = new Set<string>();
    expect(getUniqueZipPath('a.jpg', usedPaths)).toBe('a.jpg');
    expect(usedPaths.has('a.jpg')).toBe(true);
  });

  it('冲突时在扩展名前追加序号', () => {
    const usedPaths = new Set<string>();
    expect(getUniqueZipPath('a.jpg', usedPaths)).toBe('a.jpg');
    expect(getUniqueZipPath('a.jpg', usedPaths)).toBe('a(1).jpg');
    expect(getUniqueZipPath('a.jpg', usedPaths)).toBe('a(2).jpg');
  });

  it('无扩展名时序号追加在末尾', () => {
    const usedPaths = new Set<string>();
    expect(getUniqueZipPath('a', usedPaths)).toBe('a');
    expect(getUniqueZipPath('a', usedPaths)).toBe('a(1)');
  });

  it('带目录的路径只在文件名上追加序号', () => {
    const usedPaths = new Set<string>();
    expect(getUniqueZipPath('我的文件夹/a.jpg', usedPaths)).toBe('我的文件夹/a.jpg');
    expect(getUniqueZipPath('我的文件夹/a.jpg', usedPaths)).toBe('我的文件夹/a(1).jpg');
  });
});

describe('buildImageCollectionZipEntries', () => {
  it('单图 + 集合名带扩展名：直接用集合名', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [{ imageId: 'dataset/d1/a_x7Bk2p.jpg', chunkIndex: 0 }],
      usedPaths: new Set()
    });

    expect(entries).toEqual([{ fileId: 'dataset/d1/a_x7Bk2p.jpg', zipPath: 'a.jpg' }]);
  });

  it('单图 + 集合名无扩展名：用图片扩展名补齐', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: '封面图',
      images: [{ imageId: 'dataset/d1/cover_p3k9aa.jpg', chunkIndex: 0 }],
      usedPaths: new Set()
    });

    expect(entries).toEqual([{ fileId: 'dataset/d1/cover_p3k9aa.jpg', zipPath: '封面图.jpg' }]);
  });

  it('多图 + 集合名无扩展名：建目录，按 chunkIndex 升序编号', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: '产品照片',
      images: [
        { imageId: 'dataset/d1/c_q11aaa.jpg', chunkIndex: 0 },
        { imageId: 'dataset/d1/b_q22bbb.jpg', chunkIndex: 1 },
        { imageId: 'dataset/d1/a_q33ccc.png', chunkIndex: 2 }
      ],
      usedPaths: new Set()
    });

    expect(entries.map((e) => e.zipPath)).toEqual([
      '产品照片/1.jpg',
      '产品照片/2.jpg',
      '产品照片/3.png'
    ]);
  });

  it('多图 + 集合名带扩展名：目录名去掉扩展名', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [
        { imageId: 'dataset/d1/x_q11aaa.jpg', chunkIndex: 0 },
        { imageId: 'dataset/d1/y_q22bbb.jpg', chunkIndex: 1 }
      ],
      usedPaths: new Set()
    });

    expect(entries.map((e) => e.zipPath)).toEqual(['a/1.jpg', 'a/2.jpg']);
  });

  it('图片在文件夹内：带上父级路径', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [{ imageId: 'dataset/d1/a_x7Bk2p.jpg', chunkIndex: 0 }],
      basePath: '我的文件夹',
      usedPaths: new Set()
    });

    expect(entries).toEqual([{ fileId: 'dataset/d1/a_x7Bk2p.jpg', zipPath: '我的文件夹/a.jpg' }]);
  });

  it('imageId 为空或非 dataset 前缀：全部跳过，返回空数组', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [
        { imageId: undefined, chunkIndex: 0 },
        { imageId: '', chunkIndex: 1 },
        { imageId: 'chat/app1/u1/c1/a.jpg', chunkIndex: 2 }
      ],
      usedPaths: new Set()
    });

    expect(entries).toEqual([]);
  });

  it('输入 chunkIndex 乱序：按 chunkIndex 升序编号', () => {
    const entries = buildImageCollectionZipEntries({
      collectionName: '产品照片',
      images: [
        { imageId: 'dataset/d1/c_q33ccc.png', chunkIndex: 2 },
        { imageId: 'dataset/d1/a_q11aaa.jpg', chunkIndex: 0 },
        { imageId: 'dataset/d1/b_q22bbb.jpg', chunkIndex: 1 }
      ],
      usedPaths: new Set()
    });

    expect(entries).toEqual([
      { fileId: 'dataset/d1/a_q11aaa.jpg', zipPath: '产品照片/1.jpg' },
      { fileId: 'dataset/d1/b_q22bbb.jpg', zipPath: '产品照片/2.jpg' },
      { fileId: 'dataset/d1/c_q33ccc.png', zipPath: '产品照片/3.png' }
    ]);
  });

  it('路径冲突时追加序号，不影响 fileId', () => {
    const usedPaths = new Set<string>();

    const first = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [{ imageId: 'dataset/d1/a_x7Bk2p.jpg', chunkIndex: 0 }],
      usedPaths
    });
    const second = buildImageCollectionZipEntries({
      collectionName: 'a.jpg',
      images: [{ imageId: 'dataset/d1/a_q99zzz.jpg', chunkIndex: 0 }],
      usedPaths
    });

    expect(first[0]).toEqual({ fileId: 'dataset/d1/a_x7Bk2p.jpg', zipPath: 'a.jpg' });
    expect(second[0]).toEqual({ fileId: 'dataset/d1/a_q99zzz.jpg', zipPath: 'a(1).jpg' });
  });
});
