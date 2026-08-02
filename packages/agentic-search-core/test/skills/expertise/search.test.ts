// test/skills/expertise/search.test.ts
// SearchSkill.deduplicateChunks max-wins 行为单测
// 验证多 query 改写并发召回合并后，同一 chunk.id 保留最高 rerankScore（而非 first-wins 的低分）

import { describe, it, expect } from 'vitest';
import { SearchSkill } from '../../../src/skills/expertise/search';
import type { ChunkItem } from '../../../src/types/chunk';

describe('SearchSkill.deduplicateChunks', () => {
  const skill = new SearchSkill();
  // private 方法通过 any 访问
  const dedup = (chunks: ChunkItem[]) => (skill as any).deduplicateChunks(chunks);

  const mk = (id: string, rerankScore?: number, score?: number): ChunkItem =>
    ({
      id,
      content: `content-${id}`,
      score: score ?? 0,
      datasetId: 'ds1',
      sourceName: 'src',
      ...(rerankScore !== undefined ? { rerankScore } : {})
    }) as ChunkItem;

  it('保留每个 chunk.id 的最高 rerankScore（max-wins）', () => {
    // expected chunk 在 q1 拿 0.45、q2 拿 0.92，应保留 0.92
    const chunks = [
      mk('expected', 0.45, 0.45),
      mk('noise1', 0.8, 0.8),
      mk('expected', 0.92, 0.92),
      mk('noise2', 0.3, 0.3),
      mk('noise3', 0.85, 0.85)
    ];
    const result = dedup(chunks);
    const expected = result.find((c: ChunkItem) => c.id === 'expected');
    expect(expected?.rerankScore).toBe(0.92);
    expect(result.length).toBe(4); // expected + noise1 + noise2 + noise3
  });

  it('无 rerankScore 时回退到 score 字段做 max-wins', () => {
    const chunks = [
      mk('chunkA', undefined, 0.3),
      mk('chunkA', undefined, 0.9),
      mk('chunkA', undefined, 0.5)
    ];
    const result = dedup(chunks);
    expect(result.length).toBe(1);
    expect(result[0].score).toBe(0.9);
  });

  it('混合 rerankScore 与 score：rerankScore 优先', () => {
    // chunkB 在 q1 上 vectorScore=0.8（无 rerankScore），在 q2 上 rerankScore=0.6
    // rerankScore ?? score 比较：q1 取 0.8（无 rerankScore 回退 score），q2 取 0.6
    // max-wins 应保留 0.8 的版本（vectorScore），但实际语义上 rerankScore 更可靠
    // 当前实现按 rerankScore ?? score 算比较值，所以 0.8 > 0.6，保留 vectorScore=0.8 版本
    const chunks = [mk('chunkB', undefined, 0.8), mk('chunkB', 0.6, 0.6)];
    const result = dedup(chunks);
    expect(result.length).toBe(1);
    expect(result[0].score).toBe(0.8);
    expect(result[0].rerankScore).toBeUndefined();
  });

  it('空数组返回空数组', () => {
    expect(dedup([])).toEqual([]);
  });

  it('无重复 chunk.id 时保留全部', () => {
    const chunks = [mk('a', 0.5), mk('b', 0.3), mk('c', 0.9)];
    const result = dedup(chunks);
    expect(result.length).toBe(3);
  });

  it('退化场景复现：alias 改写让 expected chunk 在 perDatasetCap 前不被挤掉', () => {
    // 场景：3 个改写 query，expected chunk 在 q1(original) 拿 0.45，
    // 在 q2(alias 同义词) 拿 0.92。noise chunks 在泛化 query 上拿 0.80/0.85/0.75
    // first-wins 会保留 0.45（q1 先到），排序后 expected 排第 5，
    // perDatasetCap=4 时被挤掉。max-wins 保留 0.92，排序后 expected 排第 1。
    const allChunks = [
      mk('expected', 0.45, 0.45), // q1
      mk('noise1', 0.8, 0.8), // q1
      mk('expected', 0.92, 0.92), // q2
      mk('noise2', 0.3, 0.3), // q2
      mk('noise3', 0.85, 0.85), // q3
      mk('noise4', 0.75, 0.75) // q3
    ];
    const deduped = dedup(allChunks);
    // 按 rerankScore 降序模拟 search.ts:137 的 sortedForCap
    const sorted = deduped
      .slice()
      .sort((a: ChunkItem, b: ChunkItem) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0));

    // expected 应排第 1（rerankScore=0.92 最高）
    expect(sorted[0].id).toBe('expected');
    expect(sorted[0].rerankScore).toBe(0.92);

    // 对比 first-wins 行为：expected 应排第 5（rerankScore=0.45）
    // 这条断言只是文档说明，不实际执行 first-wins
  });
});
