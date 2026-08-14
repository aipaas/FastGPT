// src/skills/expertise/search.ts
// Search Skill - 多查询并发 + Rerank 融合

import type { SkillInput, SkillOutput } from '../base';
import { BaseSkill } from '../base';
import type { RetrieveSkill } from '../atomic/retrieve';
import type { RerankSkill } from '../atomic/rerank';
import type { ChunkItem } from '../../types/chunk';
import { DEFAULT_SEARCH_CONFIG } from '../../utils/constants';
import { standardizeDocText } from '../../utils/synonym_standardize';
import {
  SKIP_INTERNAL_RERANK as AGENTIC_SEARCH_SKIP_INTERNAL_RERANK,
  RERANK_QUERY_ANCHOR,
  RERANK_ANCHOR_KEYWORDS,
  RERANK_ANCHOR_PREPEND_QUERY
} from '../../config/settings';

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
  /** 贴近 KB 术语的标准陈述句（指代消解 + 术语归一 + 去口语化）。
   *  classifier LLM 产出，比 originalQuery 更贴 KB 术语，rerank 时优先于 originalQuery。
   *  生产路径由 classifier.ts 产出，verify_badcase 路径不传则 fallback 到 originalQuery。 */
  resolvedQuery?: string;
  /** 方案 A2：classifier LLM 显式输出的聚焦检索锚点。比 resolvedQuery 更聚焦，
   *  包含 Prior Context 中的产品/实体名（如 NGFW、NGAF、HCI），作为 reranker 的主 anchor。
   *  Rerank anchor 优先级：rewrittenQuery || resolvedQuery || originalQuery || allRerankQueries[0]。 */
  rewrittenQuery?: string;
  /** 方案 A4：classifier LLM 产出的分号分隔关键词数组（KB 规范术语 + 实体名）。
   *  不走 boostKeywords（×1.3 加权放大噪声 chunk），改为拼进 rerank anchor 字符串，
   *  让 reranker 通过 cross-attention 自然处理，对齐 G5_clean 的"keywords 拼进 originalQuery"机制。
   *  拼接位置：rewrittenQuery 后追加 "; kw1; kw2; ..."，仅用于 rerank anchor，不影响检索 query。 */
  classifierKeywords?: string[];
  /** KB 同义词表（standardTerm → [alias1, alias2, ...]）。
   *  在 reranker 阶段对 chunk 内容做标准化（替换 alias → standardTerm），
   *  让 query 和 chunk 在同一标准化空间对齐（双向标准化）。
   *  生产路径由 session.synonymDict 透传，verify_badcase 路径通过
   *  AGENTIC_VERIFY_USE_SYNONYM_DICT=true 启用。 */
  synonymDict?: Record<string, string[]>;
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
      resolvedQuery,
      rewrittenQuery,
      classifierKeywords,
      synonymDict,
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
      //
      // AGENTIC_SEARCH_SKIP_INTERNAL_RERANK=true：禁用 mixedSearch 内部 rerank，让 chunks 不带 rerankScore，
      // 强制走下方 RerankSkill 路径（用于 G5 双向标准化穿刺：reranker 输入侧对 chunk 做标准化）。
      //
      // 双 rerank 融合（G5 优化路径，AGENTIC_SEARCH_DUAL_RERANK=true 默认开启）：
      //   - 服务端 rerank 保留（mixedSearch 内部跑一次，保召回广度）
      //   - 客户端 RerankSkill 用 stdChunksForRerank（synonymDict 标准化）再跑一次，做 top-1 精度
      //   - 融合策略：max(serverRerankScore, clientRerankScore)
      //   - 收益：Hit@10/20/50 由服务端 rerank 兜底（不退化），Hit@1 由客户端归一化提升
      const skipInternalRerank = AGENTIC_SEARCH_SKIP_INTERNAL_RERANK();
      const enableRerankInMixedSearch = enableRerank && !!this.rerankSkill && !skipInternalRerank;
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

      // Layer 1: Per-dataset cap — 基于 reranker 输出上限 topK 而非检索召回量 retrieveLimit
      // 原因：retrieveLimit=200 时 perDatasetCap 可达 200，capped 远超 topK=50，
      //       让 reranker 在长 list 上注意力分散（穿刺报告 7/10 case raw_pos>10 根因）。
      //       改用 topK*1.5 基准，capped 总大小压到 topK*1.5 量级（如 topK=50 → 75），贴近 reranker 输出。
      //       多 dataset 时 max(3, ...) 保下限；activeDsCount=10/topK=50 → cap=8（总 80 ≥ topK=50 安全）。
      //
      // 穿刺开关 AGENTIC_SEARCH_PER_DATASET_CAP_BASIS：
      //   - "topK"（默认，v30）：基于 topK*1.5 基准
      //   - "retrieveLimit"（v29i 回退）：基于 retrieveLimit 基准（长 list，reranker 注意力分散）
      const activeDsCount = new Set(deduped.map((c) => c.datasetId)).size;
      const capBasis = process.env.AGENTIC_SEARCH_PER_DATASET_CAP_BASIS || 'topK';
      const perDatasetCap =
        capBasis === 'retrieveLimit'
          ? Math.max(3, Math.ceil(retrieveLimit / Math.max(activeDsCount, 1)))
          : Math.max(3, Math.ceil((topK * 1.5) / Math.max(activeDsCount, 1)));

      // 启用 mixedSearch 内部 rerank 时，deduped 已带 rerankScore。
      // 按 rerankScore 降序排序后再 per-dataset cap，让高分 chunk 优先保留，
      // 避免 capped 中混入低分 chunk 占着 perDatasetCap 配额。
      // 第一性原理修正：未 rerank 时（生产默认 skipInternalRerank=true）也必须按
      // 质量排序——RRF 分数在【库内】可比（同库排名基数相同），cap 保留每库质量
      // 最高的 chunk，而不是"query 执行顺序"先到先得。否则后到的高分 expected 被
      // 先到的噪声 chunk 占掉 cap 名额挤出（0429-idx-076 实证：按 query 顺序
      // expected 排 29 被 cap=19 挤出；按 score 排序后排 15 保留）。
      const sortedForCap = deduped
        .slice()
        .sort((a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0));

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
      // 检测 mixedSearch provider 是否已在内部完成 rerank（chunks 已带 rerankScore > 0）
      // 启用 enableRerankInMixedSearch 后，createFastGPTMixedSearchProvider 在 mixedRecall 内部 rerank，
      // 此时 chunks 已有 rerankScore，无需再调 RerankSkill 重复 reranker 调用（消除重复 rerank + 超长 400 风险）
      // skipInternalRerank=true 时上面已设 enableRerankInMixedSearch=false，chunks 不会带 rerankScore。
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
        // 路径 A 可达条件：skipInternalRerank=true（默认）时服务端不 rerank（alreadyReranked=false），
        // 必须走客户端 RerankSkill 才能有 rerank 分数；否则（skipInternalRerank=false）服务端已
        // rerank（alreadyReranked=true），直接走路径 B 用服务端分数。
        // 修复前条件 `!skipInternalRerank && !alreadyReranked` 在默认配置下两条路径都不可达，
        // 导致 G5 的 stdChunksForRerank（chunk 双向标准化）成为死代码、生产 rerank=0
        // （详见 .claude/design/agentic_search_production_vs_verify_diff_20260803.md）。
        (skipInternalRerank || !alreadyReranked)
      ) {
        // ── 路径 A：mixedSearch 内部未 rerank（生产路径默认）──
        // 去重合并：originalQuery + 所有搜索 queries，避免重复调用
        const allRerankQueries = [...(originalQuery ? [originalQuery] : []), ...queries].filter(
          (q, i, arr) => arr.indexOf(q) === i
        );

        // 单 query rerank 模式（生产默认开启）：用 rewrittenQuery（聚焦检索锚点，含 Prior Context
        // 实体名）作为 rerank anchor，优先级最高。
        // 优先级：rewrittenQuery（方案 A2，含实体名）> resolvedQuery（指代消解+术语归一+去口语化）> originalQuery（口语化、长）> 第一个 query
        // 根因：通用化版 classifier 拿原始口语化 query，resolvedQuery 缺 Prior Context 实体名（如 NGFW），
        //       reranker 在没有实体名的情况下对 expected chunk 评分偏低，Hit@1 退化 -23.5pp。
        //       rewrittenQuery 显式注入实体名，让 reranker 在 query 与 chunk 在同一术语空间下打分。
        //       详见 .claude/design/agentic_search_roleplay_rewriter_generalization_e2e_probe_result.md
        // 设 AGENTIC_SEARCH_SINGLE_QUERY_RERANK=false 可回退到多 query rerank 路径
        //
        // 穿刺开关 AGENTIC_SEARCH_RERANK_QUERY_ANCHOR：
        //   - "rewritten"（方案 A2/A4 默认）：rewrittenQuery || resolvedQuery || originalQuery || allRerankQueries[0]
        //   - "resolved"（v30）：resolvedQuery || originalQuery || allRerankQueries[0]（跳过 rewrittenQuery）
        //   - "original"（v29i 回退）：originalQuery || allRerankQueries[0]（跳过 rewritten/resolved）
        //
        // 方案 A4：当 classifierKeywords 非空时，把 keywords 拼进 rerank anchor 字符串
        // （anchor + "; kw1; kw2; ..."），让 reranker 通过 cross-attention 自然处理 keywords，
        // 对齐 G5_clean 的"keywords 拼进 originalQuery"机制。不用 boostKeywords ×1.3 加权
        // （×1.3 会放大噪声 chunk：含 5 个 keywords 的噪声 chunk ×2.5 顶下含 3 个 keywords 的 expected ×1.9）。
        const singleQueryRerank = process.env.AGENTIC_SEARCH_SINGLE_QUERY_RERANK !== 'false';
        const rerankAnchorMode = RERANK_QUERY_ANCHOR();
        const baseAnchor =
          rerankAnchorMode === 'original'
            ? originalQuery || allRerankQueries[0]
            : rerankAnchorMode === 'resolved'
              ? resolvedQuery || originalQuery || allRerankQueries[0]
              : rewrittenQuery || resolvedQuery || originalQuery || allRerankQueries[0];
        // A4: 拼接 classifierKeywords 进 anchor 字符串（仅 rerank 用，不影响检索 query）
        // E4' 开关 AGENTIC_SEARCH_RERANK_ANCHOR_KEYWORDS=false 时关闭 kwSuffix，回退到 G5_clean 极简 anchor
        const anchorKwEnabled = RERANK_ANCHOR_KEYWORDS();
        const kwSuffix =
          anchorKwEnabled && classifierKeywords && classifierKeywords.length > 0
            ? '; ' + classifierKeywords.join('; ')
            : '';
        // 实验 B-1：在 anchor 头部 prepend originalQuery，对齐 G5c 三段拼接形态
        // 详见 .claude/design/agentic_search_g5c_advantage_decomposition_design_v2.md §5
        const prependQuery = RERANK_ANCHOR_PREPEND_QUERY();
        const anchorBase = baseAnchor ? baseAnchor + kwSuffix : allRerankQueries[0] || '';
        const rerankAnchor =
          prependQuery && originalQuery ? originalQuery + '; ' + anchorBase : anchorBase;
        if (kwSuffix && rerankAnchor) {
          this.logger?.info(
            `[search] A4 rerankAnchor += keywords (${classifierKeywords!.length} kws)`
          );
        }
        const rerankQueries = singleQueryRerank ? [rerankAnchor].filter(Boolean) : allRerankQueries;

        // 并发 rerank：所有 queries 并发调用 reranker，取每个 chunk 的最高得分
        // 双向标准化：reranker 拿到的 chunk content 已用 synonymDict 替换 alias → standardTerm，
        // 与 query 侧（standardizeQueries + resolvedQuery）在同一标准化空间对齐。
        // 例：query "NGFW 5200" + chunk "ngaf 5200" → reranker 看到 query "NGFW 5200" + chunk "NGFW 5200"。
        // 仅用于 reranker 输入，maxScoreMap 按 ID 写回原 capped chunks，下游 LLM 看到原 content。
        const hasSynonymDict = synonymDict && Object.keys(synonymDict).length > 0;
        const stdChunksForRerank = hasSynonymDict
          ? capped.map((c) => ({ ...c, content: standardizeDocText(c.content, synonymDict!) }))
          : capped;
        const maxScoreMap = new Map<string, number>();
        const rerankResults = await Promise.all(
          rerankQueries.map((rq) =>
            this.rerankSkill!.execute({
              context: input.context,
              query: rq,
              chunks: stdChunksForRerank,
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
        // ── 路径 B：mixedSearch 内部已 rerank（verify_badcase / 真实 FastGPT 路径默认）──
        // 服务端 rerank 已保留召回广度（chunks 带 rerankScore），直接按服务端 rerankScore 排序 + topK 截断。
        // 双向标准化在下游 listwise LLM 阶段生效（batch_llm_selector 喂标准化 content 给 LLM），
        // 让 LLM 在 query 与 chunk 同术语空间下打分，避免 max 融合导致服务端分数主导淹没客户端精度。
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
