// src/skills/expertise/search.ts
// Search Skill - 多查询并发 + Rerank 融合

import type { SkillInput, SkillOutput } from '../base';
import { BaseSkill } from '../base';
import type { RetrieveSkill } from '../atomic/retrieve';
import type { RerankSkill } from '../atomic/rerank';
import type { ChunkItem } from '../../types/chunk';
import { DEFAULT_SEARCH_CONFIG } from '../../utils/constants';

/**
 * Search 选项
 */
export interface SearchOptions {
  queries: string[]; // 改写后的查询列表
  datasetIds: string[];
  tokenBudget: number;
  enableRerank?: boolean;
  topK?: number;
  retrieveLimit?: number;
  originalQuery?: string; // 用户原始问题，rerank 时优先使用（比改写后的子查询更准确）
  /** Keywords to boost in post-retrieval scoring (NOT a hard filter).
   *  Chunks whose content/q/a contains these keywords get a score multiplier.
   *  e.g. "NGFW" boosts chunks mentioning NGFW without excluding others. */
  boostKeywords?: string[];
  /** 当前搜索轮次（来自 session.searchCount）。
   *  searchCount=0 用 'question' mode（短、快），>=1 用 'content' mode（精度高）。
   *  通过 MixedSearchProvider 透传给 capabilities.mixedRecall 的 rerankMethod。 */
  searchCount?: number;
}

/**
 * Search 结果
 */
export interface SearchResult {
  chunks: ChunkItem[];
  queries: string[];
  searchMode: string;
}

/**
 * Search Skill
 * 1. 并发执行多个查询的检索
 * 2. 合并去重
 * 3. Rerank 融合（可选）
 */
export class SearchSkill extends BaseSkill {
  name = 'search';
  description = 'Multi-query search with rerank fusion';

  private retrieveSkill?: RetrieveSkill;
  private rerankSkill?: RerankSkill;

  initializeSkills(retrieve: RetrieveSkill, rerank: RerankSkill): void {
    this.retrieveSkill = retrieve;
    this.rerankSkill = rerank;
  }

  async execute(input: SkillInput): Promise<SkillOutput> {
    const {
      queries,
      datasetIds,
      tokenBudget,
      enableRerank = true,
      topK = DEFAULT_SEARCH_CONFIG.RERANK_TOP_K,
      retrieveLimit = DEFAULT_SEARCH_CONFIG.RETRIEVE_LIMIT,
      originalQuery,
      boostKeywords,
      searchCount = 0
    } = input as unknown as SearchOptions;

    if (!this.retrieveSkill) {
      return this.fail('RetrieveSkill not initialized');
    }

    // 自适应 rerank mode：第 1 轮用 'question'（仅 chunk.q，短、快、token 少），
    // 第 2 轮+ 用 'content'（q+a 全文，精度高）。
    // 通过 MixedSearchProvider 透传给 capabilities.mixedRecall → rerank()。
    // rerank 在 mixedSearch 内部完成（启用 enableRerank），SearchSkill 后续检测 alreadyReranked 跳过 RerankSkill。
    const rerankMethod: 'question' | 'content' = searchCount === 0 ? 'question' : 'content';

    try {
      // 并发检索所有查询（对齐 Python asyncio.gather()）
      // 把 rerank 下放到 MixedSearchProvider 内部（mixedRecall.usingReRank=true），
      // 避免后续 RerankSkill 重复调一次 reranker（消除重复 rerank + 超长 400 风险）
      const enableRerankInMixedSearch = enableRerank && !!this.rerankSkill;
      const _t0 = Date.now();
      const retrieveResults = await Promise.all(
        queries.map((query) =>
          this.retrieveSkill!.execute({
            context: input.context,
            queries: [query],
            datasetIds,
            limit: retrieveLimit,
            searchMode: 'mixedRecall',
            enableRerank: enableRerankInMixedSearch,
            rerankMethod
          })
        )
      );
      const _elapsed = Date.now() - _t0;
      this.logger?.debug(
        `[search] event=retrieve_done elapsed=${_elapsed}ms queries=${queries.length} round=${searchCount} rerankMethod=${rerankMethod}`
      );

      const allChunks: ChunkItem[] = [];
      const allQueries: string[] = [];
      let totalEmbeddingTokens = 0;

      for (const result of retrieveResults) {
        if (result.success && result.data) {
          const data = result.data as {
            chunks: ChunkItem[];
            queries: string[];
            embeddingTokens?: number;
          };
          allChunks.push(...data.chunks);
          allQueries.push(...data.queries);
          totalEmbeddingTokens += data.embeddingTokens ?? 0;
        }
      }

      // 去重
      const deduped = this.deduplicateChunks(allChunks);

      // Layer 1: Per-dataset cap — 基于检索召回量（RETRIEVE_LIMIT）而非最终保留量（topK）
      const activeDsCount = new Set(deduped.map((c) => c.datasetId)).size;
      const perDatasetCap = Math.max(3, Math.ceil(retrieveLimit / Math.max(activeDsCount, 1)));

      // 启用 mixedSearch 内部 rerank 时，deduped 已带 rerankScore。
      // 按 rerankScore 降序排序后再 per-dataset cap，让高分 chunk 优先保留，
      // 避免 capped 中混入低分 chunk 占着 perDatasetCap 配额。
      const alreadyRerankedPre = deduped.some(
        (c) => typeof c.rerankScore === 'number' && c.rerankScore > 0
      );
      const sortedForCap = alreadyRerankedPre
        ? deduped.slice().sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0))
        : deduped;

      const cappedByDs = new Map<string, ChunkItem[]>();
      for (const c of sortedForCap) {
        const list = cappedByDs.get(c.datasetId) || [];
        if (list.length < perDatasetCap) {
          list.push(c);
          cappedByDs.set(c.datasetId, list);
        }
      }
      const capped = Array.from(cappedByDs.values()).flat();

      // Rerank 融合：对所有 queries 分别 rerank，每个 chunk 取最高分
      // 原因：agent 已做 alias 展开（如 "超融合 默认密码" + "HCI 默认密码"），
      //       reranker 对 "超融合" 不知道等价 "HCI"，但对 "HCI" 能正确评分。
      //       对所有 queries 求最高分，任意一个 query 命中即可保留 chunk。
      //
      // 但 maxScoreMap 抹平区分度：80% 劣化 case 是"不相关 chunk 通过某个改写 query 拿高分"
      // 挤掉 expected chunk（详见 .claude/design/agentic_search_radical_optimization_v2.md）。
      // 设 AGENTIC_SEARCH_SINGLE_QUERY_RERANK=true 时只用 originalQuery rerank 一次，对齐 baseline 工作流。
      let finalChunks = capped;
      let totalRerankInputTokens = 0;
      // 跳过 search.ts 内部 rerank：直接用 FastGPT API 返回的顺序（已经在 API 内部 rerank 过）
      // 适用于 FastGPTSearchTestMixedProvider 这类已经在 API 端 rerank 的场景
      const skipInternalRerank = process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK === 'true';
      // 检测 mixedSearch provider 是否已在内部完成 rerank（chunks 已带 rerankScore > 0）
      // 启用 enableRerankInMixedSearch 后，createFastGPTMixedSearchProvider 在 mixedRecall 内部 rerank，
      // 此时 chunks 已有 rerankScore，无需再调 RerankSkill 重复 reranker 调用（消除重复 rerank + 超长 400 风险）
      const alreadyReranked = capped.some(
        (c) => typeof c.rerankScore === 'number' && c.rerankScore > 0
      );
      if (alreadyReranked) {
        this.logger?.debug(
          `[SearchSkill] mixedSearch already reranked (rerankMethod=${rerankMethod}), skip internal RerankSkill`
        );
      }
      if (
        enableRerank &&
        this.rerankSkill &&
        capped.length > 1 &&
        !skipInternalRerank &&
        !alreadyReranked
      ) {
        // 去重合并：originalQuery + 所有搜索 queries，避免重复调用
        const allRerankQueries = [...(originalQuery ? [originalQuery] : []), ...queries].filter(
          (q, i, arr) => arr.indexOf(q) === i
        );

        // 单 query rerank 模式（生产默认开启）：只用 originalQuery（或第一个 query 作为 fallback）
        // 跳过 maxScoreMap 多 query rerank 抹平，对齐 baseline 工作流的单 query rerank 行为
        // 根因：§6 maxScoreMap 抹平让泛化 query 上的 GEN-Q/SPTEN 高分挤掉 expected chunk（79 回归 case）
        // 设 AGENTIC_SEARCH_SINGLE_QUERY_RERANK=false 可回退到多 query rerank 路径
        const singleQueryRerank = process.env.AGENTIC_SEARCH_SINGLE_QUERY_RERANK !== 'false';
        const rerankQueries = singleQueryRerank
          ? [originalQuery || allRerankQueries[0]].filter(Boolean)
          : allRerankQueries;

        // 并发 rerank：所有 queries 并发调用 reranker，取每个 chunk 的最高得分
        const maxScoreMap = new Map<string, number>();
        const rerankResults = await Promise.all(
          rerankQueries.map((rq) =>
            this.rerankSkill!.execute({
              context: input.context,
              query: rq,
              chunks: capped,
              topK: capped.length
            })
          )
        );
        for (const rerankResult of rerankResults) {
          if (rerankResult.success && rerankResult.data) {
            const rerankData = rerankResult.data as {
              chunks: ChunkItem[];
              rerankInputTokens?: number;
            };
            totalRerankInputTokens += rerankData.rerankInputTokens ?? 0;
            for (const c of rerankData.chunks) {
              const prev = maxScoreMap.get(c.id) ?? 0;
              const cur = c.rerankScore ?? 0;
              if (cur > prev) maxScoreMap.set(c.id, cur);
            }
          }
        }

        // 将最高分写回 chunk，按 rerankScore 降序排序，取 topK 作为上限。
        // 不在此处按 rerankScore 阈值过滤——低分 chunk 的判定交给 afterToolCall
        // 的三分量 composite（rerank + llm + vector 均值），那里有完整 LLM 分数。
        finalChunks = capped
          .map((c) => ({ ...c, rerankScore: maxScoreMap.get(c.id) ?? c.rerankScore }))
          .sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0))
          .slice(0, topK);
      } else if (alreadyReranked) {
        // mixedSearch provider 已在内部完成 rerank（chunks 已带 rerankScore > 0）
        // 直接按 rerankScore 降序排序 + topK 截断，跳过 RerankSkill 调用
        finalChunks = capped
          .slice()
          .sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0))
          .slice(0, topK);
      }

      // ── Keyword boost: post-retrieval score multiplier ──
      // Not a hard filter — chunks without keywords still appear via semantic
      // matching. Boost improves ranking for chunks containing agent-supplied
      // keywords (e.g. product names, error codes, version numbers).
      if (boostKeywords && boostKeywords.length > 0) {
        finalChunks = finalChunks.map((c) => {
          const haystack = [c.content || '', (c as any).q || '', (c as any).a || '']
            .join(' ')
            .toLowerCase();
          const matchCount = boostKeywords.filter((kw) =>
            haystack.includes(kw.toLowerCase())
          ).length;
          if (matchCount > 0) {
            const multiplier = 1 + matchCount * 0.3; // +30% per matched keyword
            return {
              ...c,
              score: (c.score ?? 0) * multiplier,
              rerankScore: (c.rerankScore ?? 0) * multiplier,
              vectorScore: (c.vectorScore ?? 0) * multiplier,
              _keywordBoost: matchCount
            };
          }
          return c;
        });
        // Re-sort after boosting
        finalChunks.sort(
          (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? b.score ?? 0)
        );
      }

      // Token budget: use a generous limit (3×) so chunk_selector later
      // sees the full retrieval picture. topK (rerankTopK=50) is the
      // effective cap. Cutting here before async scoring + composite filter
      // removes chunks that chunk_selector could still use for answer gen.
      const fitted = this.fitToTokenBudget(finalChunks, tokenBudget * 3);

      return this.success({
        chunks: fitted,
        queries: allQueries,
        searchMode: 'mixedRecall',
        embeddingTokens: totalEmbeddingTokens,
        rerankInputTokens: totalRerankInputTokens
      });
    } catch (error) {
      return this.fail(`Search failed: ${error}`);
    }
  }

  private deduplicateChunks(chunks: ChunkItem[]): ChunkItem[] {
    // max-wins：按 rerankScore ?? score 取最大值保留
    // 多 query 改写并发召回后合并，同一 chunk.id 可能从不同 query 上拿到不同分数：
    //   - alias 改写（如 "HCI 默认密码"）的 query 上 expected chunk 拿 0.92
    //   - originalQuery 上 expected chunk 只拿 0.45
    // first-wins 会保留先到 query 的低分，让 expected chunk 在 perDatasetCap/topK 截断时被
    // noise chunk（泛化 query 上的高分 0.80）挤掉。max-wins 让 expected chunk 拿到 alias 命中
    // 的高分，对齐 §6 修复目标（消除多 query 抹平导致的退化）。
    const best = new Map<string, ChunkItem>();
    for (const c of chunks) {
      const cur = best.get(c.id);
      if (!cur) {
        best.set(c.id, c);
        continue;
      }
      const cScore = c.rerankScore ?? c.score ?? 0;
      const curScore = cur.rerankScore ?? cur.score ?? 0;
      if (cScore > curScore) {
        best.set(c.id, c);
      }
    }
    return Array.from(best.values());
  }

  private fitToTokenBudget(chunks: ChunkItem[], budget: number): ChunkItem[] {
    // 简单实现：按分数排序后逐个添加
    const sorted = [...chunks].sort(
      (a, b) => (b.rerankScore ?? b.score) - (a.rerankScore ?? a.score)
    );
    let tokens = 0;
    const result: ChunkItem[] = [];

    for (const chunk of sorted) {
      const chunkTokens = Math.ceil(chunk.content.length / 4); // 粗略估算
      if (tokens + chunkTokens > budget) break;
      result.push(chunk);
      tokens += chunkTokens;
    }

    return result;
  }
}
