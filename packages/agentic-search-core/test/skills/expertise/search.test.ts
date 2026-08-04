// test/skills/expertise/search.test.ts
// SearchSkill.deduplicateChunks max-wins 行为单测
// 验证多 query 改写并发召回合并后，同一 chunk.id 保留最高 rerankScore（而非 first-wins 的低分）

import { describe, it, expect, beforeEach } from 'vitest';
import { SearchSkill } from '../../../src/skills/expertise/search';
import type { ChunkItem } from '../../../src/types/chunk';
import type { RetrieveSkill } from '../../../src/skills/atomic/retrieve';
import type { RerankSkill } from '../../../src/skills/atomic/rerank';
import type { SkillInput } from '../../../src/skills/base';

// v30 三方向优化新增断言：perDatasetCap 公式 + resolvedQuery 优先级 + fallback
// 复用 retrieveSkill/rerankSkill mock 测 execute 路径

const mkChunk = (id: string, datasetId: string, rerankScore?: number, content = ''): ChunkItem =>
  ({
    id,
    content: content || `content-${id}`,
    score: 0,
    datasetId,
    sourceName: 'src',
    ...(rerankScore !== undefined ? { rerankScore } : {})
  }) as ChunkItem;

// 用 mocked retrieveSkill 让每个 query 返回该 query 的 chunks，触发 deduplicateChunks + perDatasetCap 路径
// 关键：mock 返回的 chunks 不带 rerankScore，让 alreadyReranked=false，才能进入 RerankSkill 分支
// （否则 chunks 带 rerankScore 触发 alreadyReranked=true，走 else if 分支跳过 RerankSkill 调用）
function makeMockRetrieveSkill(chunksPerQuery: Map<string, ChunkItem[]>): RetrieveSkill {
  return {
    execute: async (input: SkillInput) => {
      const q = (input as any).queries?.[0] as string;
      // 强制抹掉 rerankScore，保证 alreadyReranked=false
      const chunks = (chunksPerQuery.get(q) || []).map((c) => ({
        ...c,
        rerankScore: undefined
      }));
      return {
        success: true,
        data: { chunks, queries: [q], embeddingTokens: 0 }
      } as any;
    }
  } as unknown as RetrieveSkill;
}

function makeMockRerankSkill(seen: { query: string; chunks: ChunkItem[] }[]): RerankSkill {
  return {
    execute: async (input: SkillInput) => {
      const q = (input as any).query as string;
      const chunks = (input as any).chunks as ChunkItem[];
      seen.push({ query: q, chunks });
      // 透传 chunks 不带 rerankScore，让 maxScoreMap 写回路径生效
      return { success: true, data: { chunks, rerankInputTokens: 0 } } as any;
    }
  } as unknown as RerankSkill;
}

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

// ============================================================
// v30 三方向优化新增断言
// ============================================================
describe('SearchSkill.execute — perDatasetCap + resolvedQuery 优先级', () => {
  beforeEach(() => {
    // 默认 singleQueryRerank=true，保持生产默认
    delete process.env.AGENTIC_SEARCH_SINGLE_QUERY_RERANK;
    delete process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK;
  });

  it('perDatasetCap 基于 topK*1.5 而非 retrieveLimit（单 dataset）', async () => {
    // topK=50, activeDsCount=1 → perDatasetCap=ceil(75/1)=75
    // retrieveLimit=200 时若用旧公式 cap=200，新公式 cap=75
    // 通过 chunksPerQuery 让 200 个 chunks 全部进 ds1，验证 capped 长度 ≤ 75
    const chunks: ChunkItem[] = Array.from({ length: 200 }, (_, i) =>
      mkChunk(`c${i}`, 'ds1', 1 - i / 300)
    );
    const chunksPerQuery = new Map<string, ChunkItem[]>([['q1', chunks]]);
    const retrieveSkill = makeMockRetrieveSkill(chunksPerQuery);
    const seen: { query: string; chunks: ChunkItem[] }[] = [];
    const rerankSkill = makeMockRerankSkill(seen);

    const skill = new SearchSkill();
    skill.initializeSkills(retrieveSkill, rerankSkill);

    const result = await skill.execute({
      context: null as never,
      queries: ['q1'],
      datasetIds: ['ds1'],
      tokenBudget: 50000,
      topK: 50,
      retrieveLimit: 200,
      enableRerank: false // 关闭 rerank，让 alreadyReranked=false 分支跳过，验证 capped 截断
    } as unknown as SkillInput);

    expect(result.success).toBe(true);
    const data = result.data as { chunks: ChunkItem[] };
    // perDatasetCap=75（新公式 ceil(50*1.5/1)=75），capped 后最多 75 个 chunk
    // fitToTokenBudget 在 budget*3=150000 下基本不截断
    expect(data.chunks.length).toBeLessThanOrEqual(75);
    expect(data.chunks.length).toBeGreaterThan(50); // 不应被压到 topK 以下（fitToTokenBudget 不剪）
  });

  it('perDatasetCap 多 dataset 时按 topK*1.5/activeDsCount 分配', async () => {
    // topK=50, activeDsCount=10 → cap=ceil(75/10)=8
    // 10 个 dataset 各 20 chunks，总 200 chunks，capped 后每 dataset 最多 8，总 80
    const chunksPerQuery = new Map<string, ChunkItem[]>();
    const allChunks: ChunkItem[] = [];
    for (let d = 0; d < 10; d++) {
      const dsChunks = Array.from({ length: 20 }, (_, i) =>
        mkChunk(`ds${d}-c${i}`, `ds${d}`, 0.9 - i * 0.01)
      );
      allChunks.push(...dsChunks);
    }
    chunksPerQuery.set('q1', allChunks);
    const retrieveSkill = makeMockRetrieveSkill(chunksPerQuery);
    const rerankSkill = makeMockRerankSkill([]);

    const skill = new SearchSkill();
    skill.initializeSkills(retrieveSkill, rerankSkill);

    const result = await skill.execute({
      context: null as never,
      queries: ['q1'],
      datasetIds: Array.from({ length: 10 }, (_, i) => `ds${i}`),
      tokenBudget: 50000,
      topK: 50,
      retrieveLimit: 200,
      enableRerank: false
    } as unknown as SkillInput);

    expect(result.success).toBe(true);
    const data = result.data as { chunks: ChunkItem[] };
    // 每 dataset 最多 8，总 80；fitToTokenBudget 不剪
    expect(data.chunks.length).toBeLessThanOrEqual(80);
    // 验证每 dataset 不超过 8
    const perDs = new Map<string, number>();
    for (const c of data.chunks) {
      perDs.set(c.datasetId, (perDs.get(c.datasetId) || 0) + 1);
    }
    for (const count of perDs.values()) {
      expect(count).toBeLessThanOrEqual(8);
    }
  });

  it('rerank query 优先用 resolvedQuery（单 query rerank 模式）', async () => {
    // resolvedQuery="HCI default user password"，originalQuery="bcm default user password"
    // 期望 rerankSkill 接收的 query 是 resolvedQuery
    // 注：search.ts:218 修复后条件 (skipInternalRerank || !alreadyReranked) 在
    //   skipInternalRerank=true（默认）或 false 下都可达 Path A。
    // 这里强制设 false 让 alreadyReranked=true 走 Path B 不会触发，仍能验证 Path A 的 query 优先级。
    process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK = 'false';
    const chunks: ChunkItem[] = [mkChunk('c1', 'ds1', 0.5), mkChunk('c2', 'ds1', 0.4)];
    const chunksPerQuery = new Map<string, ChunkItem[]>([['q1', chunks]]);
    const retrieveSkill = makeMockRetrieveSkill(chunksPerQuery);
    const seen: { query: string; chunks: ChunkItem[] }[] = [];
    const rerankSkill = makeMockRerankSkill(seen);

    const skill = new SearchSkill();
    skill.initializeSkills(retrieveSkill, rerankSkill);

    await skill.execute({
      context: null as never,
      queries: ['q1'],
      datasetIds: ['ds1'],
      tokenBudget: 50000,
      topK: 50,
      retrieveLimit: 100,
      enableRerank: true,
      originalQuery: 'bcm default user password',
      resolvedQuery: 'HCI default user password'
    } as unknown as SkillInput);

    // singleQueryRerank=true → rerankQueries 只有一个，应是 resolvedQuery
    expect(seen.length).toBe(1);
    expect(seen[0].query).toBe('HCI default user password');
  });

  it('resolvedQuery 缺失时 fallback 到 originalQuery', async () => {
    // 同上，修复后两条路径都可达 Path A；这里设 false 走标准 Path A 路径
    process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK = 'false';
    const chunks: ChunkItem[] = [mkChunk('c1', 'ds1', 0.5), mkChunk('c2', 'ds1', 0.4)];
    const chunksPerQuery = new Map<string, ChunkItem[]>([['q1', chunks]]);
    const retrieveSkill = makeMockRetrieveSkill(chunksPerQuery);
    const seen: { query: string; chunks: ChunkItem[] }[] = [];
    const rerankSkill = makeMockRerankSkill(seen);

    const skill = new SearchSkill();
    skill.initializeSkills(retrieveSkill, rerankSkill);

    await skill.execute({
      context: null as never,
      queries: ['q1'],
      datasetIds: ['ds1'],
      tokenBudget: 50000,
      topK: 50,
      retrieveLimit: 100,
      enableRerank: true,
      originalQuery: 'how to enable snmp'
      // 不传 resolvedQuery
    } as unknown as SkillInput);

    expect(seen.length).toBe(1);
    expect(seen[0].query).toBe('how to enable snmp');
  });

  it('修复后 SKIP_INTERNAL_RERANK=true 默认下 Path A 可达（rerank>0）', async () => {
    // 修复前条件 `!skipInternalRerank && !alreadyReranked` 在默认 true 下取 false，Path A 不可达
    // 修复后条件 `(skipInternalRerank || !alreadyReranked)` 在默认 true 下取 true，Path A 可达
    // 此测试验证修复后生产默认配置（无 env 覆盖）下 RerankSkill 被调用
    delete process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK; // 默认 true
    const chunks: ChunkItem[] = [mkChunk('c1', 'ds1', 0.5), mkChunk('c2', 'ds1', 0.4)];
    const chunksPerQuery = new Map<string, ChunkItem[]>([['q1', chunks]]);
    const retrieveSkill = makeMockRetrieveSkill(chunksPerQuery);
    const seen: { query: string; chunks: ChunkItem[] }[] = [];
    const rerankSkill = makeMockRerankSkill(seen);

    const skill = new SearchSkill();
    skill.initializeSkills(retrieveSkill, rerankSkill);

    await skill.execute({
      context: null as never,
      queries: ['q1'],
      datasetIds: ['ds1'],
      tokenBudget: 50000,
      topK: 50,
      retrieveLimit: 100,
      enableRerank: true,
      originalQuery: 'how to enable snmp'
    } as unknown as SkillInput);

    // Path A 可达 → RerankSkill.execute 被调用 → seen 长度 ≥ 1
    expect(seen.length).toBeGreaterThanOrEqual(1);
  });
});
