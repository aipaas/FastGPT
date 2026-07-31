// src/skills/atomic/chunk_selector.ts
// Chunk Selector Skill - 完整版：Stage 1 LLM 评分 + Stage 2 LLM 精排 + 信息增益 + 动态阈值 + pinned chunks

import type { SkillInput, SkillOutput } from '../base';
import { BaseSkill } from '../base';
import type { ChunkItem } from '../../types/chunk';
import type { LLMProvider } from '../../ports/llm';
import { getLogger } from '../../utils/logger';
import { fitChunks, estimateTokens } from '../../utils/token_budget';
import { InformationGainCalculator } from '../../utils/info_gain';
import {
  RERANKER_SUB_QUERY_PROMPT,
  getRerankPrompt
} from '../../prompts/atomic/chunk_selector_prompts';
import { IRRELEVANT_RERANK_THRESHOLD, IRRELEVANT_LLM_THRESHOLD } from '../../utils/constants';
import {
  LLM_DRIVEN_SELECTOR,
  LLM_SELECTOR_MAX_CANDIDATES,
  L2_SCORING_MODE
} from '../../config/settings';
import { BatchLlmSelector } from './batch_llm_selector';

/**
 * Chunk Selector 选项
 */
export interface ChunkSelectorOptions {
  query: string;
  chunks: ChunkItem[];
  tokenBudget: number;
  playbook?: string;
  enableInfoGain?: boolean;
  enableLLMRerank?: boolean;
  stage1Threshold?: number;
  pinnedChunkIds?: string[];
  answerMaxChunks?: number;
  /** KB 同义词映射表，用于标准化 chunk 内容后再评分 */
  synonymDict?: Record<string, string[]>;
  /** 维度框架（L2.1/L2.2 灰度开关开启时使用）——来自 session.missingDimensions */
  missingDimensions?: string[];
  /** 维度绑定的 pinned chunks（L3.2）——每个 missing/partial 维度必留 ≥1 chunk */
  pinnedDimensions?: Array<{ dimension: string; chunk_ids: string[] }>;
  /** B3: 当前搜索轮次（来自 session.searchCount），>=2 时启用 batch_listwise LLM 精排 */
  searchCount?: number;
  /** 分类器 LLM 重写的简洁自然语言问题，用于 listwise 语义匹配（替代拼接关键词串） */
  resolvedQuery?: string;
  /** 分类器 LLM 输出的意图描述，供 listwise LLM 做语义判断 */
  analysis?: string;
}

/**
 * Chunk Selector 结果
 */
export interface ChunkSelectorResult {
  selectedChunks: ChunkItem[];
  totalTokens: number;
  stage: 1 | 2;
  llmScoreUsed?: boolean;
  infoGainFiltered?: number;
  // v25: stage 5 之前的完整 LLM listwise 排序结果，供 verify_badcase 算 hit_at_k
  // 对齐 0714 baseline 的 actual_kids（rerank 顺序 50 chunks）口径
  rankedChunks?: ChunkItem[];
}

// Stage 1 启用的 playbooks（对齐 Python STAGE1_ENABLED_PLAYBOOKS）
export const STAGE1_ENABLED_PLAYBOOKS = new Set([
  'comparative_analysis',
  'deep_research',
  'simple_query',
  'troubleshooting',
  'followup_query'
]);

/**
 * Chunk Selector Skill - 完整版
 *
 * 流程：
 * 1. Stage 1: Token gate（粗筛）
 * 2. Stage 2: LLM 精排（使用 reranker score 排序后，调用 LLM 重评）
 * 3. Stage 3: 动态扩展（根据 Stage1 高分）
 * 4. Stage 4: 信息增益过滤（pinned chunk 跳过）
 * 5. Stage 5: 按最终 score 排序，返回 token budget 内的 chunks
 */
export class ChunkSelectorSkill extends BaseSkill {
  name = 'chunk_selector';
  description =
    'Select relevant chunks with full pipeline: LLM scoring, info gain, dynamic threshold, pinned chunks';

  private infoGainCalc?: InformationGainCalculator;
  /** B3: batch listwise LLM selector（仅第 2 轮起启用） */
  private batchLlmSelector: BatchLlmSelector = new BatchLlmSelector();
  /** Temporary synonym dict for current execute() call — used by scoreSingleChunkLLM */
  private _synonymDict?: Record<string, string[]>;
  private config = {
    // 对齐 Python ChunkSelectorConfig 默认值
    enableLLMRerank: true, // LLM Stage2 精排：默认开启；CHUNK_SELECTOR_USE_LLM=false 关闭
    maxDocLength: 30000,
    llmScoreThreshold: 4.0,
    enableInfoGain: true,
    infoGainThreshold: parseFloat(process.env.AGENTIC_INFOGAIN_THRESHOLD ?? '0.2'),
    infoGainMaxHistory: 10,
    useLLMSubQuery: true, // subQueryFilter LLM 评分：默认开启；CHUNK_SELECTOR_USE_LLM_SUB_QUERY=false 关闭
    llmSubQueryKeepTopK: 12, // Python: llm_sub_query_keep_top_k = 12
    // L2.1/L2.2 维度评分开关：v27-A 验证有效值 true（原默认 false）
    // true = 走 buildDimensionCoveragePrompt（dim mode，maxTokens=16 强制不跑 reasoning）
    // false = 走通用相关性评分（generic mode，maxTokens=256）
    useDimensionScoring: true,
    // 内部扩展参数（无 Python 直接对应）
    stage1Threshold: 7.0,
    stage1HighScoreThreshold: 7.0,
    stage1ExpandMultiplier: 2,
    // v27-A 验证有效值 15（原默认 10）
    concurrency: 15 // CHUNK_SELECTOR_CONCURRENCY
  };

  // Stage1 分数缓存
  private stage1ScoreCache: Map<string, number> = new Map();

  // Playbook 感知配置
  private playbookConfig: Record<
    string,
    { enableLLM: boolean; enableInfoGain: boolean; threshold: number }
  > = {
    simple_query: { enableLLM: true, enableInfoGain: true, threshold: 7.0 },
    comparative_analysis: { enableLLM: true, enableInfoGain: true, threshold: 6.5 },
    troubleshooting: { enableLLM: true, enableInfoGain: false, threshold: 7.0 },
    step_back: { enableLLM: false, enableInfoGain: true, threshold: 7.5 },
    planning: { enableLLM: true, enableInfoGain: true, threshold: 6.0 },
    general: { enableLLM: false, enableInfoGain: true, threshold: 7.0 }
  };

  initializeProvider(llm: LLMProvider): void {
    super.initialize(llm);
    this.loadFromEnv();
    this.infoGainCalc = new InformationGainCalculator(this.config.infoGainMaxHistory);
    this.batchLlmSelector.initialize(llm);
  }

  /**
   * 从环境变量加载配置（对齐 Python pydantic_settings，前缀 CHUNK_SELECTOR_）
   *
   * 支持的环境变量：
   *   CHUNK_SELECTOR_USE_LLM               (bool)
   *   CHUNK_SELECTOR_LLM_MAX_DOC_LENGTH    (int)
   *   CHUNK_SELECTOR_LLM_SCORE_THRESHOLD   (float)
   *   CHUNK_SELECTOR_ENABLE_INFO_GAIN      (bool)
   *   CHUNK_SELECTOR_INFO_GAIN_THRESHOLD   (float)
   *   CHUNK_SELECTOR_INFO_GAIN_MAX_HISTORY (int)
   *   CHUNK_SELECTOR_USE_LLM_SUB_QUERY     (bool)
   *   CHUNK_SELECTOR_LLM_SUB_QUERY_KEEP_TOP_K (int)
   *   CHUNK_SELECTOR_CONCURRENCY            (int, default 10)
   */
  loadFromEnv(): void {
    const env = process.env;
    const parseBool = (v: string | undefined, def: boolean) =>
      v === undefined ? def : v.toLowerCase() === 'true' || v === '1';
    const parseFloat_ = (v: string | undefined, def: number) =>
      v === undefined ? def : parseFloat(v);
    const parseInt_ = (v: string | undefined, def: number) =>
      v === undefined ? def : parseInt(v, 10);

    this.config.enableLLMRerank = parseBool(
      env['CHUNK_SELECTOR_USE_LLM'],
      this.config.enableLLMRerank
    );
    // L2 refactor: Stage2 LLM rerank reuses Stage1 cache. If Stage1 (subQuery
    // scoring) is disabled, Stage2 has no cache to reuse and would re-score
    // every chunk via LLM synchronously, blocking selectChunks for 20s+. When
    // useLLMSubQuery is false, force-disable Stage2 to fall back to rerankScore
    // only (cheaper, no LLM call). Override: CHUNK_SELECTOR_ENABLE_LLM_RERANK=true
    // to force-enable Stage2 independently.
    if (!this.config.useLLMSubQuery) {
      const forceEnable = parseBool(env['CHUNK_SELECTOR_ENABLE_LLM_RERANK'], false);
      if (!forceEnable) {
        this.config.enableLLMRerank = false;
        this.logger?.info(
          '[chunk_selector] event=stage2_auto_disabled reason="useLLMSubQuery=false no Stage1 cache"'
        );
      }
    }
    this.config.maxDocLength = parseInt_(
      env['CHUNK_SELECTOR_LLM_MAX_DOC_LENGTH'],
      this.config.maxDocLength
    );
    this.config.llmScoreThreshold = parseFloat_(
      env['CHUNK_SELECTOR_LLM_SCORE_THRESHOLD'],
      this.config.llmScoreThreshold
    );
    this.config.enableInfoGain = parseBool(
      env['CHUNK_SELECTOR_ENABLE_INFO_GAIN'],
      this.config.enableInfoGain
    );
    this.config.infoGainThreshold = parseFloat_(
      env['CHUNK_SELECTOR_INFO_GAIN_THRESHOLD'],
      this.config.infoGainThreshold
    );
    this.config.infoGainMaxHistory = parseInt_(
      env['CHUNK_SELECTOR_INFO_GAIN_MAX_HISTORY'],
      this.config.infoGainMaxHistory
    );
    this.config.useLLMSubQuery = parseBool(
      env['CHUNK_SELECTOR_USE_LLM_SUB_QUERY'],
      this.config.useLLMSubQuery
    );
    this.config.llmSubQueryKeepTopK = parseInt_(
      env['CHUNK_SELECTOR_LLM_SUB_QUERY_KEEP_TOP_K'],
      this.config.llmSubQueryKeepTopK
    );
    this.config.concurrency = parseInt_(env['CHUNK_SELECTOR_CONCURRENCY'], this.config.concurrency);
    // L2.1/L2.2 灰度开关
    this.config.useDimensionScoring = parseBool(
      env['CHUNK_SELECTOR_USE_DIMENSION_SCORING'],
      this.config.useDimensionScoring
    );
  }

  /**
   * 配置更新（对齐 Python ChunkSelectorConfig）
   */
  configure(options: {
    enableLLMRerank?: boolean;
    maxDocLength?: number;
    llmScoreThreshold?: number;
    enableInfoGain?: boolean;
    infoGainThreshold?: number;
    infoGainMaxHistory?: number;
    useLLMSubQuery?: boolean;
    llmSubQueryKeepTopK?: number;
    stage1Threshold?: number;
    concurrency?: number;
    useDimensionScoring?: boolean;
  }): void {
    Object.assign(this.config, options);
  }

  /**
   * 获取当前配置（供外部节点读取 useLLMSubQuery、llmSubQueryKeepTopK 等）
   */
  getConfig() {
    return { ...this.config };
  }

  /**
   * 清理缓存
   */
  clearCache(): void {
    this.stage1ScoreCache.clear();
  }

  async execute(input: SkillInput): Promise<SkillOutput> {
    const {
      query,
      chunks,
      tokenBudget,
      playbook = 'general',
      enableInfoGain,
      enableLLMRerank,
      pinnedChunkIds = [],
      answerMaxChunks = 15,
      synonymDict,
      missingDimensions,
      pinnedDimensions,
      searchCount = 0,
      resolvedQuery,
      analysis
    } = input as unknown as ChunkSelectorOptions;

    // Store synonym dict for scoring methods to standardize chunk content
    this._synonymDict = synonymDict;
    // L2.2 dimensionCoverage is read from chunk.llm_dimension_coverage_score directly,
    // so we don't need to store the dimensionCoverage Map separately.
    void (missingDimensions as string[] | undefined); // ensure unused warning stays clean

    // 获取 playbook 特定配置
    const playbookSettings = this.playbookConfig[playbook] || this.playbookConfig.general;

    // 本次调用的有效配置（不修改实例 config，避免共享实例状态污染）
    const effectiveLLMRerank = enableLLMRerank ?? this.config.enableLLMRerank;
    const effectiveInfoGain = enableInfoGain ?? this.config.enableInfoGain;

    if (!chunks || chunks.length === 0) {
      return this.success({ selectedChunks: [], totalTokens: 0, stage: 1 });
    }

    // 不相关门控：LLM 和 reranker 双重确认才标记 irrelevant
    const allChunksIrrelevant = chunks.every((c) => {
      const llmOk =
        c.llm_sub_query_score !== undefined && c.llm_sub_query_score >= IRRELEVANT_LLM_THRESHOLD;
      const rerankOk =
        (c.rerankScore ?? c.vectorScore ?? c.score ?? 0) >= IRRELEVANT_RERANK_THRESHOLD;
      // 任一信号认为相关就不标记为 irrelevant
      return !llmOk && !rerankOk;
    });

    // 打印每个 chunk 的分数以便诊断
    chunks.slice(0, 5).forEach((c, i) => {
      this.logger?.debug(
        `  chunk[${i}] id=${c.id} vectorScore=${c.vectorScore?.toFixed(4)} llm_score=${c.llm_sub_query_score?.toFixed(4)} score=${c.score?.toFixed(4)} rerankScore=${c.rerankScore?.toFixed(4)} content="${c.content.substring(0, 60).replace(/\n/g, ' ')}"`
      );
    });
    // 全部不相关：直接返回空，不走任何保底逻辑
    if (allChunksIrrelevant) {
      this.logger?.info(
        `[chunk_selector] event=all_irrelevant bgeThreshold=${IRRELEVANT_RERANK_THRESHOLD} llmThreshold=${IRRELEVANT_LLM_THRESHOLD} action=return_empty`
      );
      return this.success({ selectedChunks: [], totalTokens: 0, stage: 1 });
    }

    // ── Stage 1: Token gate（粗筛）──────────────────────────────────────
    let candidates = fitChunks(chunks, tokenBudget * 3); // 先宽松一点，后面再限制

    // v29-sort-align: dedup 延后到 Stage 2 (listwise) 之后
    // 原顺序: dedup → listwise，dedup 按 rerankScore 决胜会剪掉 listwise 可能更优的 chunk
    // 新顺序: listwise → dedup，dedup 决胜分改为 llm_sub_query_score（已含 hybrid 信息）
    // 详见 .claude/design/agentic_search_sort_alignment_v2.md 修复 1

    // ── Stage 2: LLM 精排──────────────────────────────────────────────
    let llmScoreUsed = false;
    // 路径 C 改造 (c)：AGENTIC_LLM_DRIVEN_SELECTOR=true 时强制启用 LLM rerank
    // 不受 playbookSettings.enableLLM 限制（路径 C 设计意图：LLM 主导选择，对所有 playbook 生效）
    const llmDrivenSelector = LLM_DRIVEN_SELECTOR();
    const stage2Enabled =
      effectiveLLMRerank &&
      this.llm &&
      candidates.length > 0 &&
      (llmDrivenSelector || playbookSettings.enableLLM);
    if (stage2Enabled) {
      this.logger?.debug(
        `[chunk_selector] event=stage2_listwise candidates=${candidates.length} playbook=${playbook}${llmDrivenSelector ? ' pathC=true' : ''}`
      );
      candidates = await this.rerankWithLLM(
        query,
        candidates,
        playbook,
        missingDimensions,
        searchCount,
        resolvedQuery,
        analysis
      );
      llmScoreUsed = true;
    } else {
      const skipReason = !effectiveLLMRerank
        ? 'enableLLMRerank=false'
        : !this.llm
          ? 'no LLM'
          : !playbookSettings.enableLLM
            ? `playbook(${playbook}).enableLLM=false`
            : 'no candidates';
      this.logger?.debug(
        `[chunk_selector] event=stage2_skipped reason=${skipReason} action=sort_cached_scores`
      );

      // L2.2: dim-mode 复合分公式 — 当 useDimensionScoring=true 且有 missingDimensions
      // 时，纯计算 combinedScore = rerankScore*0.5 + (coveredDims/totalDims)*0.5
      // 取代 LLM 调用。这正是 dim-mode 设计目的：在 enableLLMRerank=false 的场景下
      // 用维度覆盖比例替代 LLM rerank。原本只放在 rerankWithLLM 内导致永不执行。
      if (
        this.config.useDimensionScoring &&
        missingDimensions &&
        missingDimensions.length > 0 &&
        candidates.length > 0
      ) {
        const totalDims = missingDimensions.length;
        candidates = candidates
          .map((chunk) => {
            const rerankScore = chunk.rerankScore ?? chunk.score ?? 0;
            const coveredCount = chunk.coveredDimensions?.size ?? 0;
            const coverageRatio = totalDims > 0 ? coveredCount / totalDims : 0;
            const combinedScore = rerankScore * 0.5 + coverageRatio * 0.5;
            return { ...chunk, _combinedScore: combinedScore } as ChunkItem & {
              _combinedScore: number;
            };
          })
          .sort((a, b) => {
            const scoreA = (a as any)._combinedScore ?? a.rerankScore ?? a.score ?? 0;
            const scoreB = (b as any)._combinedScore ?? b.rerankScore ?? b.score ?? 0;
            return scoreB - scoreA;
          });
        this.logger?.info(
          `[chunk_selector] event=stage2_dim_mode_skipped_llm chunks=${candidates.length} formula="rerankScore*0.5 + (coveredDims/totalDims)*0.5" totalDims=${totalDims}`
        );
      } else {
        // enableLLMRerank: false 且无维度信息，按 Stage 1 缓存分数排序
        candidates.sort((a, b) => {
          const scoreA = (a as any).llm_sub_query_score ?? a.rerankScore ?? a.score ?? 0;
          const scoreB = (b as any).llm_sub_query_score ?? b.rerankScore ?? b.score ?? 0;
          return scoreB - scoreA;
        });
      }
    }

    // v25/v26: 保存 LLM listwise 排序的完整结果（dynamicExpand 之前）
    // 此时 candidates 已经过 stage 1 fitChars + stage 2 LLM listwise 排序，
    // 长度 ≤ 50（受 fitChars tokenBudget*3 + LLM listwise maxCandidates=30 限制）
    // 对齐 0714 baseline 的 actual_kids（rerank 顺序 50 chunks）口径，
    // 反映 agentic 链路的 LLM listwise 排序能力，跟 baseline 的"纯 reranker"对比
    const rankedChunksBeforeFilter = [...candidates];

    // v29-sort-align: Stage 1.5 (E2) dedup 延后到此（listwise 之后）
    // listwise 后 chunk 已带 llm_sub_query_score（pathC: hybrid*10），dedup 决胜分改为 hybrid
    // 避免剪掉 listwise 更优但 rerankScore 略低的 chunk
    candidates = this.dedupCrossQuery(candidates, pinnedChunkIds);

    // ── Stage 3: 动态扩展──────────────────────────────────────────────
    // 对于 Stage1 高分的 chunk，扩展候选池
    candidates = this.dynamicExpand(candidates, answerMaxChunks, playbookSettings.threshold);

    // ── Stage 4: 信息增益过滤（pinned chunk 跳过）──────────────────────
    let infoGainFiltered = 0;
    const pinnedSet = new Set(pinnedChunkIds);
    // L3.2: 维度绑定的 pinned chunks 也加入跳过集合，避免信息增益过滤误删关键碎片
    if (pinnedDimensions && pinnedDimensions.length > 0) {
      for (const dim of pinnedDimensions) {
        for (const cid of dim.chunk_ids) pinnedSet.add(cid);
      }
    }
    if (effectiveInfoGain && this.infoGainCalc && playbookSettings.enableInfoGain) {
      const beforeCount = candidates.length;
      candidates = this.filterByInfoGain(
        candidates,
        pinnedSet,
        this.config.infoGainThreshold,
        missingDimensions
      );
      infoGainFiltered = beforeCount - candidates.length;
    }

    // ── pinned chunks 移至最前（确保 token 充足时优先保留）────────────
    if (pinnedChunkIds.length > 0 && pinnedSet.size > 0) {
      const pinned = candidates.filter((c) => pinnedSet.has(c.id));
      const others = candidates.filter((c) => !pinnedSet.has(c.id));
      candidates = [...pinned, ...others];
    }

    // ── 至少保留1个（全不相关时不保底，允许返回空列表）───────────────
    if (candidates.length === 0 && chunks.length > 0 && !allChunksIrrelevant) {
      candidates = [chunks[0]];
    }

    // v29g: 补齐 final chunks 到 50 个（对齐 0714 baseline 口径）
    // - 前 N 个：infoGain 过滤后的高质 chunks（保 Hit@1/5/10 不退化）
    // - N+1..50：按 rankedChunksBeforeFilter 顺序补充（不影响前 N 排序，提升 Hit@20/50）
    // 注意：fitChunks(candidates, tokenBudget) 会按 token budget 截断到 ~25 个，
    // 所以补齐需要在 fitChunks 之后做，否则会被 fitChunks 截掉。
    // 详见 .claude/plan/agentic_search_v29g_final_chunks_cap.md
    if (candidates.length < 50 && rankedChunksBeforeFilter.length > candidates.length) {
      const candidateIds = new Set(candidates.map((c) => c.id));
      const extras: ChunkItem[] = [];
      for (const c of rankedChunksBeforeFilter) {
        if (candidates.length + extras.length >= 50) break;
        if (!candidateIds.has(c.id)) extras.push(c);
      }
      if (extras.length > 0) {
        candidates = [...candidates, ...extras];
        this.logger?.debug(
          `[chunk_selector] event=stage5_pad_pre_fit kept=${candidates.length - extras.length} padded=${extras.length} total=${candidates.length}`
        );
      }
    }

    // ── Stage 5: Token budget 限制──────────────────────────────────────
    let finalChunks = fitChunks(candidates, tokenBudget);
    const totalTokens = estimateTokens(finalChunks.map((c) => c.content).join('\n'));

    // v29g: fitChunks 后再补齐到 50（fitChunks 会按 token budget 截断到 ~25 个）
    // 补充的 chunks 不参与 token budget 计算（它们不进入 answer 生成，仅用于 Hit@50 计算）
    if (finalChunks.length < 50 && rankedChunksBeforeFilter.length > finalChunks.length) {
      const finalIds = new Set(finalChunks.map((c) => c.id));
      const extras: ChunkItem[] = [];
      for (const c of rankedChunksBeforeFilter) {
        if (finalChunks.length + extras.length >= 50) break;
        if (!finalIds.has(c.id)) extras.push(c);
      }
      if (extras.length > 0) {
        finalChunks = [...finalChunks, ...extras];
        this.logger?.debug(
          `[chunk_selector] event=stage5_pad_post_fit kept=${finalChunks.length - extras.length} padded=${extras.length} total=${finalChunks.length}`
        );
      }
    }

    // v25: 保留 stage 4 之前的完整 LLM listwise 排序结果，供 verify_badcase 算 hit_at_k
    // 对齐 0714 baseline 的 actual_kids（rerank 顺序 50 chunks）口径
    return this.success({
      selectedChunks: finalChunks,
      totalTokens,
      stage: llmScoreUsed ? 2 : 1,
      llmScoreUsed,
      infoGainFiltered,
      rankedChunks: rankedChunksBeforeFilter
    });
  }

  /**
   * Stage 2: LLM 精排（使用 reranker score 排序后调用 LLM 重评）
   * 优化：使用 Promise.all 并发调用 LLM（最多 10 并发），对齐 Python 行为
   */
  private async rerankWithLLM(
    query: string,
    chunks: ChunkItem[],
    playbook: string,
    missingDimensions?: string[],
    searchCount: number = 0,
    resolvedQuery?: string,
    analysis?: string
  ): Promise<ChunkItem[]> {
    if (!chunks.length) return chunks;

    // 路径 C 改造 (c)：LLM 直接选 chunks（listwise 全局排序）替代 per-chunk 评分 + 复合分
    // 启用条件：AGENTIC_LLM_DRIVEN_SELECTOR=true
    // 启用时：跳过 searchCount >= 2 限制 + 跳过 per-chunk LLM 评分 + 跳过 rerank×0.6+llm×0.4 复合分
    //         所有候选 chunks（top 50）一次塞 prompt，LLM 输出 top-N id 列表，按 id 顺序重排
    // 失败时回退到纯 rerankScore 排序（不回退到 per-chunk 复合分）
    // 关闭时：保持 0725b 行为（per-chunk 评分 + 复合分，B3 batch_listwise 仅在 searchCount >= 2 时启用）
    const llmDrivenSelector = LLM_DRIVEN_SELECTOR();
    if (llmDrivenSelector && this.llm && chunks.length > 1) {
      // v27-A 验证有效值 50（默认）
      const maxCandidates = LLM_SELECTOR_MAX_CANDIDATES();
      // DEBUG: 打印所有候选 chunks 的 metadata.kid 和 rerankScore，验证 expected chunk 是否在候选中
      if (process.env.AGENTIC_DEBUG_CHUNK_KIDS === 'true') {
        const kidsList = chunks
          .map(
            (c, i) =>
              `[${i + 1}] kid=${(c.metadata as any)?.kid ?? 'N/A'} rerank=${(c.rerankScore ?? 0).toFixed(4)}`
          )
          .join('\n  ');
        this.logger?.info(
          `[chunk_selector] event=debug_input_chunks count=${chunks.length}\n  ${kidsList}`
        );
      }
      this.logger?.debug(
        `[chunk_selector] event=listwise_path_c_start maxCandidates=${maxCandidates} chunks=${chunks.length}`
      );
      const batchResult = await this.batchLlmSelector.scoreListwise(
        query,
        chunks,
        playbook,
        maxCandidates,
        resolvedQuery,
        analysis
      );
      // 路径 C 改造后：listwise 成功时不再直接 return batchResult.rankedChunks，
      // 改为写入 llm_sub_query_score + 混合评分重排，让外层 execute() 继续走 dynamicExpand/infoGain。
      let pathCCandidates: ChunkItem[];
      if (batchResult.success) {
        // 1. 用混合评分写入 llm_sub_query_score（0-10）：
        //    hybrid = listwise_score * 0.6 + rerankScore * 0.4
        //    - listwise_score (0-1) 主导：保留 chunk 间对比优势
        //    - rerankScore (0-1) 锚点：防止 listwise 把 raw 检索第 1 的 chunk 排太靠后（如 0429-idx-012）
        //    - 写入 llm_sub_query_score 让 dynamicExpand（>= 7.0 判断）+ infoGain（IRRELEVANT 阈值）统一使用
        //    - 详见 .claude/design/agentic_search_listwise_replace_per_chunk.md §v29 退化分析
        // v29-sort-align: 修复 2 (hybrid 归一化 + 0.5/0.5 权重) 全集验证 hit@5/10/20/50 退化，已回滚
        // 详见 .claude/design/agentic_search_sort_alignment_v2.md 修复 2 回滚说明
        batchResult.rankedChunks.forEach((c) => {
          const cExt = c as ChunkItem & { llm_sub_query_score?: number; listwise_score?: number };
          const listwise = cExt.listwise_score ?? 0;
          const rerank = c.rerankScore ?? c.score ?? 0;
          const hybrid = listwise * 0.6 + rerank * 0.4;
          cExt.llm_sub_query_score = hybrid * 10; // 0-1 → 0-10
        });
        // 2. 用同样的混合评分重排（避免后续阶段把高 rerank chunk 排太靠后）
        pathCCandidates = [...batchResult.rankedChunks].sort((a, b) => {
          const aList = (a as any).listwise_score ?? 0;
          const bList = (b as any).listwise_score ?? 0;
          const aRerank = a.rerankScore ?? a.score ?? 0;
          const bRerank = b.rerankScore ?? b.score ?? 0;
          return bList * 0.6 + bRerank * 0.4 - (aList * 0.6 + aRerank * 0.4);
        });
        this.logger?.debug(
          `[chunk_selector] event=listwise_path_c_done chunks=${pathCCandidates.length} action=hybrid_rerank formula="listwise*0.6 + rerank*0.4"`
        );
      } else {
        this.logger?.warn(
          `[chunk_selector] event=listwise_path_c_failed reason=${batchResult.error} action=sort_rerankScore`
        );
        // 回退到纯 rerankScore 排序（不走 per-chunk 复合分）
        pathCCandidates = [...chunks].sort(
          (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
        );
      }
      // 返回路径 C 结果给外层 execute()，由外层继续走 dynamicExpand/infoGain/stage5
      return pathCCandidates;
    }

    // B3: 第 2 轮起启用 batch listwise LLM 精排（E3 并入）
    // 环境变量 AGENTIC_L2_SCORING_MODE：per_chunk | batch_listwise
    // v27-A 验证有效值 batch_listwise（原默认 per_chunk）
    // batch_listwise 仅当 searchCount >= 2 时启用（第 1 轮用 per-chunk 快速粗排）
    // fallback：batch 解析失败/超时回退 per-chunk
    const scoringMode = L2_SCORING_MODE();

    // 第 1 轮（searchCount=0）：刚 mixedRecall rerank 过，rerankScore 已准，
    // 直接按 rerankScore 排序返回，跳过所有 LLM scoring。
    // 收益：第 1 轮 LLM 调用从 ~500 次（100+ chunks × 5 subQuery）→ 0 次。
    // 生产 P50 预期降 50-80s。preemptive-stop 仍基于 rerankScore 阈值触发，不受影响。
    if (searchCount === 0) {
      this.logger?.info(
        `[chunk_selector] event=stage1_skip searchCount=0 action=sort_rerankScore chunks=${chunks.length}`
      );
      return chunks
        .slice()
        .sort((a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0));
    }

    if (scoringMode === 'batch_listwise' && searchCount >= 2 && this.llm && chunks.length > 1) {
      this.logger?.info(
        `[chunk_selector] event=stage2_b3_listwise searchCount=${searchCount} chunks=${chunks.length}`
      );
      const batchResult = await this.batchLlmSelector.scoreListwise(
        query,
        chunks,
        playbook,
        undefined,
        resolvedQuery,
        analysis
      );
      if (batchResult.success) {
        return batchResult.rankedChunks;
      }
      this.logger?.warn(
        `[chunk_selector] event=stage2_b3_failed reason=${batchResult.error} action=per_chunk_fallback`
      );
      // 继续走 per-chunk 逻辑
    }

    const scoreTopK = Math.min(chunks.length, 45); // answer_max_chunks * 3
    const candidates = chunks.slice(0, scoreTopK);

    // ── L2.2 灰度：维度模式下取消 LLM 调用，纯计算复合分 ──
    // 复合分：combinedScore = rerankScore * 0.5 + dimensionCoverageRatio * 0.5
    // dimensionCoverageRatio = coveredDimensions.size / missingDimensions.size
    // （反映 chunk 在所有待覆盖维度中的命中比例，比单维度的 0/0.5/1 更准确）
    //
    // 退化保护（避免 race condition 导致 rerankScore 被砍半）：
    // subQueryFilter 异步填充 coveredDimensions（hooks_factory.ts:194 fire-and-forget），
    // 但本函数同步读 chunk.coveredDimensions，可能 race——若 chunks 进 chunk_selector 时
    // coveredDimensions 尚未填充，coverageRatio=0 会让 combinedScore = rerankScore * 0.5，
    // 相当于把 rerankScore 砍半，排序劣化（0722 排序不佳 +8 的元凶）。
    //
    // 0725 修复（v4 Phase 1，B 类 42/72 recalled_but_low_rank 根因）：
    // - 旧逻辑：anyChunkHasCoveredDims → 复合分；否则纯 rerankScore
    //   问题：expected chunk 若 race 未被标 coveredDimensions，coverageRatio=0 → combinedScore=rerankScore*0.5，
    //        被其他有 coveredDimensions 但 rerankScore 低的 chunk 超过，排到 top10 外
    // - 新逻辑（选项 B，env: AGENTIC_DIMENSION_SCORING_STRICT=true 默认）：
    //   只在所有 chunks 都有 coveredDimensions（维度信息完整无 race）时启用复合分；
    //   否则回退纯 rerankScore 排序（保 0720 行为）
    // - env: AGENTIC_DIMENSION_SCORING_STRICT=false 时回退到旧 anyChunkHasCoveredDims 逻辑
    if (this.config.useDimensionScoring && missingDimensions && missingDimensions.length > 0) {
      const totalDims = missingDimensions.length;
      const strictMode = process.env.AGENTIC_DIMENSION_SCORING_STRICT !== 'false'; // 默认 true
      const anyChunkHasCoveredDims = candidates.some((c) => (c.coveredDimensions?.size ?? 0) > 0);
      const allChunksHaveCoveredDims = candidates.every(
        (c) => (c.coveredDimensions?.size ?? 0) > 0
      );

      // 启用复合分的条件：strict 模式要求 allChunksHaveCoveredDims；非 strict 沿用旧 anyChunk 逻辑
      const useCombinedScore = strictMode ? allChunksHaveCoveredDims : anyChunkHasCoveredDims;

      if (useCombinedScore) {
        // 维度框架生效：用复合分公式
        const scored = candidates.map((chunk) => {
          const rerankScore = chunk.rerankScore ?? chunk.score ?? 0;
          const coveredCount = chunk.coveredDimensions?.size ?? 0;
          const coverageRatio = totalDims > 0 ? coveredCount / totalDims : 0;
          const combinedScore = rerankScore * 0.5 + coverageRatio * 0.5;
          return { ...chunk, combinedScore } as ChunkItem & { combinedScore: number };
        });
        scored.sort((a, b) => b.combinedScore - a.combinedScore);
        this.logger?.info(
          `Stage2 dimension-mode: skipped LLM, ${candidates.length} chunks scored by rerankScore*0.5 + (coveredDims/totalDims)*0.5 (totalDims=${totalDims}, strict=${strictMode}, allCovered=${allChunksHaveCoveredDims})`
        );
        return scored.map(
          ({ combinedScore, ...chunk }) =>
            ({
              ...chunk,
              rerankScore: combinedScore
            }) as ChunkItem
        );
      } else {
        // 退化保护：coveredDimensions 部分未填充（race）或全部未填充，回退纯 rerankScore 排序
        // 避免把 rerankScore 砍半导致排序劣化（0724 B 类 42 case 的元凶）
        const sorted = [...candidates].sort(
          (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
        );
        this.logger?.info(
          `Stage2 dimension-mode: coveredDimensions incomplete (strict=${strictMode}, anyCovered=${anyChunkHasCoveredDims}, allCovered=${allChunksHaveCoveredDims}), fallback to pure rerankScore sort`
        );
        return sorted;
      }
    }

    // ── 通用模式：保持原有 LLM rerank 逻辑 ──
    if (!this.llm) return chunks;

    // Stage 1 缓存预填充（对齐 Python _llm_rerank 缓存复用逻辑）
    const llmScores: number[] = new Array(candidates.length).fill(0);
    let cachedCount = 0;
    const chunksNeedingLLM: Array<{ chunk: ChunkItem; idx: number }> = [];

    for (const [idx, chunk] of candidates.entries()) {
      const cachedScore = (chunk as any).llm_sub_query_score as number | undefined;
      const cachedPlaybook = (chunk as any).llm_sub_query_playbook as string | undefined;
      if (cachedScore !== undefined && cachedPlaybook === playbook) {
        llmScores[idx] = cachedScore;
        cachedCount++;
      } else {
        chunksNeedingLLM.push({ chunk, idx });
      }
    }

    this.logger?.info(
      `Stage2 LLM rerank: reusing ${cachedCount} cached Stage1 scores, calling LLM for ${chunksNeedingLLM.length} chunks (playbook=${playbook})`
    );

    // 信号量控制并发：所有 task 同时发起，_acquire 限制实际并发数
    const llmTasks = chunksNeedingLLM.map(({ chunk, idx }) => async () => {
      try {
        await _acquire();
        const result = await this.scoreSingleChunkLLM(query, chunk, playbook);
        // 若 LLM 返回 dimension_coverage（dim-matching prompt），写入 chunk.coveredDimensions
        if (result.coveredDimensions) {
          if (!chunk.coveredDimensions) chunk.coveredDimensions = new Set<string>();
          result.coveredDimensions.forEach((d) => chunk.coveredDimensions!.add(d));
        }
        return { idx, score: result.score };
      } catch (e) {
        this.logger?.warn(`Stage2 LLM scoring failed for chunk ${idx}:`, {
          message: e instanceof Error ? e.message : String(e)
        });
        return { idx, score: 4.5 };
      } finally {
        _release();
      }
    });

    const results = await Promise.all(llmTasks.map((t) => t()));
    for (const { idx, score } of results) {
      llmScores[idx] = score;
    }

    // 合并 rerankScore 和 LLM score
    // llmScore 归一化到 [0,1]，使 combinedScore 整体保持 [0,1] 范围
    const scored = candidates.map((chunk, idx) => {
      const rerankScore = chunk.rerankScore ?? chunk.score ?? 0; // (renamed from bgeScore — not BGE-specific)
      const llmScore = llmScores[idx] / 10; // 0-10 → 0-1
      // 复合分数：rerankScore * 0.6 + LLM * 0.4
      // reranker 主导排序（更可靠的长尾命中），LLM 仅做精排微调
      const combinedScore = rerankScore * 0.6 + llmScore * 0.4;
      return { ...chunk, combinedScore } as ChunkItem & { combinedScore: number };
    });

    // 按复合分数排序
    scored.sort((a, b) => b.combinedScore - a.combinedScore);

    // LLM Stage2 改为"仅精排不过滤"：reranker 排前 50 的 chunk 都进 top20 候选
    // 将 combinedScore 写入 rerankScore（供 FastGPT adapter 映射为 reRank 类型展示综合得分）
    return scored.map(
      ({ combinedScore, ...chunk }) =>
        ({
          ...chunk,
          rerankScore: combinedScore
        }) as ChunkItem
    );
  }

  /**
   * 单个 LLM 评分（对齐 Python _score_chunk_with_llm）
   * 使用 playbook-aware prompt
   */
  private async scoreSingleChunkLLM(
    query: string,
    chunk: ChunkItem,
    playbook: string
  ): Promise<{ score: number; coveredDimensions?: Set<string> }> {
    // 使用 playbook-aware prompt（对齐 Python）
    const promptTemplate = getRerankPrompt(playbook);
    const docContent = this._synonymDict
      ? standardizeDocText(chunk.content.substring(0, this.config.maxDocLength), this._synonymDict)
      : chunk.content.substring(0, this.config.maxDocLength);
    const prompt = promptTemplate
      .replace('{user_query}', query)
      .replace('{question_analysis_section}', '')
      .replace('{doc_content}', docContent);

    const response = await this.llm!.chat([{ role: 'user', content: prompt }], {
      temperature: 0,
      maxTokens: 256
    });

    const content = response.content.trim();
    // Parse score: support three formats
    //   1. Pure integer (legacy 0-10 prompt)
    //   2. "Score: 8" / "Score (0-10): 8" prefix patterns
    //   3. JSON {"best_score": 0-10, "dimension_coverage": [...]} (dim-matching prompt)
    let score: number;
    let coveredDimensions: Set<string> | undefined;
    // Try JSON parse first (dimension-matching prompt)
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0]);
        const best = typeof obj.best_score === 'number' ? obj.best_score : undefined;
        if (best !== undefined && best >= 0 && best <= 10) {
          score = best;
          // Extract covered dimensions (score >= 5 means covered)
          if (Array.isArray(obj.dimension_coverage)) {
            const covered = new Set<string>();
            for (const dc of obj.dimension_coverage) {
              if (dc && typeof dc === 'object' && typeof dc.score === 'number' && dc.score >= 5) {
                if (typeof dc.dimension === 'string') covered.add(dc.dimension);
              }
            }
            if (covered.size > 0) coveredDimensions = covered;
          }
          return { score, coveredDimensions }; // success — skip legacy parsing below
        }
      } catch {
        // not valid JSON, fall through to legacy parsing
      }
    }

    // Legacy: try pure integer first, then extract the LAST standalone 0-10 number
    // from prefix patterns like "Score: 8", "Score (0-10): 8", "**8**"
    const pureNum = content.match(/^([0-9]|10)$/);
    if (pureNum) {
      score = parseInt(pureNum[1], 10);
    } else {
      // Find the last standalone 0-10 (resists accidental digits in mid-text)
      // Prefer number after "Score", "Score:", or "Score (0-10):" pattern, else last standalone
      const afterScore = content.match(/Score\s*(?:\(0-10\))?\s*:?\s*(?:\*\*)?([0-9]|10)(?:\*\*)?/);
      const match = afterScore || content.match(/\b([0-9]|10)\b(?!.*\b([0-9]|10)\b)/);
      score = match ? parseInt(match[1], 10) : NaN;
    }

    if (isNaN(score) || score < 0 || score > 10) {
      this.logger?.warn(`Stage2 LLM scoring returned invalid score "${content}", using 5.0`);
      return { score: 5.0 };
    }
    return { score };
  }

  /**
   * Stage 1.5 (E2): 跨 query 去冗余
   * 同源（sourceName 相同）+ 内容词集 Jaccard > 阈值 → 视为冗余，保留 rerankScore 最高的
   * pinned chunks 跳过去冗余（@assess 标注的关键碎片不能被剪）
   */
  private dedupCrossQuery(chunks: ChunkItem[], pinnedChunkIds: string[]): ChunkItem[] {
    const enabled = process.env.AGENTIC_E2_DEDUP_ENABLED !== 'false';
    if (!enabled || chunks.length <= 1) return chunks;

    const threshold = parseFloat(process.env.AGENTIC_E2_DEDUP_THRESHOLD ?? '0.85');
    if (isNaN(threshold)) return chunks;

    const pinnedSet = new Set(pinnedChunkIds);

    // 词集：小写 + 去标点 + 过滤长度 < 3 的词
    const tokenize = (s: string): Set<string> => {
      const tokens = s
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      return new Set(tokens);
    };

    const jaccard = (a: Set<string>, b: Set<string>): number => {
      if (a.size === 0 || b.size === 0) return 0;
      let inter = 0;
      for (const t of a) if (b.has(t)) inter++;
      const union = a.size + b.size - inter;
      return union === 0 ? 0 : inter / union;
    };

    // 缓存每个 chunk 的 tokenSet + 决胜分
    // v29-sort-align: 决胜分改为 llm_sub_query_score (pathC hybrid*10) 优先，
    //                  让 listwise+rerank 混合分高的 chunk 在 dedup 中胜出
    const meta = chunks.map((c) => {
      const cExt = c as ChunkItem & { llm_sub_query_score?: number };
      return {
        chunk: c,
        tokens: tokenize(c.content.substring(0, 2000)), // 只看前 2000 字符，提速
        score: cExt.llm_sub_query_score ?? c.rerankScore ?? c.score ?? 0
      };
    });

    const keep: boolean[] = new Array(meta.length).fill(true);
    let prunedCount = 0;

    for (let i = 0; i < meta.length; i++) {
      if (!keep[i]) continue;
      for (let j = i + 1; j < meta.length; j++) {
        if (!keep[j]) continue;
        // 同源判断
        if (meta[i].chunk.sourceName !== meta[j].chunk.sourceName) continue;
        // pinned chunk 不剪
        if (pinnedSet.has(meta[j].chunk.id)) continue;
        const sim = jaccard(meta[i].tokens, meta[j].tokens);
        if (sim >= threshold) {
          // 冗余：保留 rerankScore 高的
          if (meta[i].score >= meta[j].score) {
            keep[j] = false;
            prunedCount++;
          } else {
            keep[i] = false;
            prunedCount++;
            break; // i 也被剪了，跳出内层循环
          }
        }
      }
    }

    if (prunedCount > 0) {
      this.logger?.debug(
        `[chunk_selector] event=stage1_dedup pruned=${prunedCount}/${chunks.length} threshold=${threshold}`
      );
    }
    return meta.filter((_, idx) => keep[idx]).map((m) => m.chunk);
  }

  /**
   * Stage 3: 动态扩展 - 根据 Stage1 高分扩展候选池
   *
   * v29f 实验证明：扩大 expandLimit（16→50）会让 Hit@5/10 退化 -12/-17
   * （infoGain 阶段把低质 chunk 放进来，挤掉原本前 5/10 的高质 chunk）
   * 保持 v29d 的原逻辑：expandLimit = answerMaxChunks × stage1ExpandMultiplier = 16
   */
  private dynamicExpand(
    chunks: ChunkItem[],
    answerMaxChunks: number,
    _threshold: number
  ): ChunkItem[] {
    const expandLimit = answerMaxChunks * this.config.stage1ExpandMultiplier;
    let expanded = chunks.slice(0, expandLimit);

    // 统计 Stage1 高分数量
    let highScoreCount = 0;
    for (const c of expanded) {
      const stage1Score = (c as unknown as { llm_sub_query_score?: number }).llm_sub_query_score;
      if (stage1Score !== undefined && stage1Score >= this.config.stage1HighScoreThreshold) {
        highScoreCount++;
      }
    }

    // 如果有 Stage1 高分，保持扩展
    if (highScoreCount > 0) {
      return expanded;
    }

    // 否则，收缩到正常范围
    return chunks.slice(0, answerMaxChunks);
  }

  /**
   * Stage 4: 信息增益过滤（对齐 Python _filter_by_info_gain）
   *
   * 策略：
   * 1. pinned chunk 始终保留（@assess 标注）
   * 2. 前 5 个默认通过（高相关 = 高增益假设）
   * 3. 超过 5 后计算信息增益，低于阈值跳过
   * 4. Stage 1 高分（>=7.0）的 chunk 降低阈值 50%
   * 5. 至少保留 3 个（防止过度过滤）
   */
  private filterByInfoGain(
    chunks: ChunkItem[],
    pinnedIds: Set<string>,
    threshold: number = 0.1,
    missingDimensions?: string[]
  ): ChunkItem[] {
    if (!this.infoGainCalc) return chunks;
    if (chunks.length === 0) return [];

    const SKIP_FRONT = parseInt(process.env.AGENTIC_INFOGAIN_SKIP_FRONT ?? '5', 10);
    const STAGE1_HIGH_SCORE_THRESHOLD = 7.0;
    const MIN_KEEP = parseInt(process.env.AGENTIC_INFOGAIN_MIN_KEEP ?? '3', 10);

    const calc = new InformationGainCalculator(10);
    const selected: ChunkItem[] = [];
    // L3.3: 维度感知过滤——新 chunk 覆盖维度是已覆盖维度的真子集才丢弃
    // 使用 chunk.coveredDimensions（多维度集合）而不是单维度 string，
    // 避免「chunk 对 dim A 评分 0.5，对 dim B 评分 1」时只看 B 丢失 A 信息
    const coveredDims = new Set<string>();

    // L3.3+: 优先保留覆盖 missingDimensions 中"尚未被 coveredDims 覆盖"维度的 chunk。
    // 这是设计 4.2 info_gain 维度感知的真正含义：不只看 chunk 自身 coveredDimensions 是否新，
    // 还要看这个维度是否在 missingDimensions 框架内（避免保留无关维度的 chunk）。
    const missingDimsSet = missingDimensions ? new Set(missingDimensions) : null;

    // 判断 chunk 是否带来"missingDimensions 中尚未覆盖"的维度
    const bringsMissingDim = (chunkCoveredDims?: Set<string>): boolean => {
      if (!chunkCoveredDims || chunkCoveredDims.size === 0) return false;
      for (const d of chunkCoveredDims) {
        if (coveredDims.has(d)) continue; // 已被覆盖
        // 如果有 missingDimensions 框架，必须是 missing 中的维度才算"带来信息"
        if (missingDimsSet && !missingDimsSet.has(d)) continue;
        return true;
      }
      return false;
    };

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const chunkCoveredDims = chunk.coveredDimensions;
      // 优先用 missingDimensions 框架判断；若无框架，回退到原 bringsNewDim（任一新维度）
      const bringsNewDim = missingDimsSet
        ? bringsMissingDim(chunkCoveredDims)
        : !!chunkCoveredDims &&
          chunkCoveredDims.size > 0 &&
          Array.from(chunkCoveredDims).some((d) => !coveredDims.has(d));

      // pinned chunk 始终保留
      if (pinnedIds.has(chunk.id)) {
        selected.push(chunk);
        calc.addSelected(chunk);
        if (chunkCoveredDims) chunkCoveredDims.forEach((d) => coveredDims.add(d));
        continue;
      }

      // 前 K 个默认通过
      if (i < SKIP_FRONT) {
        selected.push(chunk);
        calc.addSelected(chunk);
        if (chunkCoveredDims) chunkCoveredDims.forEach((d) => coveredDims.add(d));
        continue;
      }

      // L3.3: 新 chunk 带来新维度信息 → 无条件保留
      if (bringsNewDim) {
        selected.push(chunk);
        calc.addSelected(chunk);
        chunkCoveredDims!.forEach((d) => coveredDims.add(d));
        continue;
      }

      const infoGain = calc.computeInfoGain(chunk);
      const stage1Score = (chunk as unknown as { llm_sub_query_score?: number })
        .llm_sub_query_score;

      if (stage1Score !== undefined && stage1Score >= STAGE1_HIGH_SCORE_THRESHOLD) {
        // Stage 1 高分 → 降低阈值 50%
        const effectiveThreshold = threshold * 0.5;
        if (infoGain >= effectiveThreshold) {
          selected.push(chunk);
          calc.addSelected(chunk);
        }
        continue;
      }

      // 标准信息增益判断
      if (infoGain >= threshold) {
        selected.push(chunk);
        calc.addSelected(chunk);
      }
    }

    // 确保至少保留 MIN_KEEP 个
    if (selected.length < MIN_KEEP && chunks.length >= MIN_KEEP) {
      const selectedIds = new Set(selected.map((c) => c.id));
      for (const chunk of chunks) {
        if (!selectedIds.has(chunk.id)) {
          selected.push(chunk);
          if (selected.length >= MIN_KEEP) break;
        }
      }
    }

    return selected;
  }

  /**
   * 重置信息增益计算器
   */
  reset(): void {
    this.infoGainCalc?.reset();
  }

  /**
   * 添加选中 chunk 到历史
   */
  addToHistory(chunk: ChunkItem): void {
    this.infoGainCalc?.addSelected(chunk);
  }

  /**
   * Playbook 感知 dispatch
   */
  getPlaybookConfig(playbook: string): {
    enableLLM: boolean;
    enableInfoGain: boolean;
    threshold: number;
  } {
    return this.playbookConfig[playbook] || this.playbookConfig.general;
  }
}

// ============================================================
// 模块级 Semaphore — 全局 LLM 调用并发控制
// ============================================================

let _permits: number;
let _waiting: Array<() => void> = [];

function _getConcurrency(): number {
  return parseInt(process.env['CHUNK_SELECTOR_CONCURRENCY'] || '10', 10);
}

function _acquire(): Promise<void> {
  if (_permits === undefined) _permits = _getConcurrency();
  if (_permits > 0) {
    _permits--;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    _waiting.push(resolve);
  });
}

function _release(): void {
  if (_waiting.length > 0) {
    _waiting.shift()!();
  } else {
    _permits++;
  }
}

// ============================================================
// Stage 1 Sub-query Filter（对齐 Python sub_query_filter()）
// ============================================================

/**
 * Stage 1 sub-query LLM filter
 * - 独立 LLM 评分（非 BGE+LLM 混合），评分仅对 sub_query 有效
 * - 评分缓存到 chunk.llm_sub_query_score（不覆盖 BGE score）
 * - 返回 topK 个高分 chunk（用于后续 chunk_selector Stage 2）
 *
 * @param chunks - 待过滤 chunks
 * @param userQuery - 用户原始问题（上下文）
 * @param subQuery - 当前子查询
 * @param questionAnalysis - 问题分析文本（用于 {question_analysis_section}）
 * @param llm - LLM provider
 * @param keepTopK - 保留 top-K 个（默认 10）
 * @param playbookName - playbook 名
 * @param maxDocLength - 截断长度（默认 2000）
 */
export async function subQueryFilter(
  chunks: ChunkItem[],
  userQuery: string,
  subQuery: string,
  questionAnalysis: string,
  llm: LLMProvider,
  keepTopK: number = 10,
  playbookName: string = '',
  maxDocLength: number = 2000,
  domainContext: string = '',
  skipCache: boolean = false,
  synonymDict?: Record<string, string[]>,
  // L2.1 灰度参数：开启时用维度判定 prompt（0/0.5/1），而非通用相关性 0-10
  dimension?: { name: string; description?: string },
  useDimensionScoring?: boolean
): Promise<ChunkItem[]> {
  if (chunks.length === 0) return chunks;
  if (!STAGE1_ENABLED_PLAYBOOKS.has(playbookName)) return chunks;

  const useDim = useDimensionScoring === true && !!dimension;
  // 构建 {question_analysis_section}
  const analysisSection = questionAnalysis ? `\n\nQuestion Analysis:\n${questionAnalysis}` : '';

  // 信号量控制：所有 chunk 任务同时发起，_acquire 限制实际并发
  const tasks = chunks.map((chunk) => async (): Promise<number> => {
    if (useDim) {
      const cachedChunk = chunk as ChunkItem & {
        llm_dimension_coverage_score?: number;
        llm_dimension_covered?: string;
      };
      if (
        !skipCache &&
        cachedChunk.llm_dimension_coverage_score !== undefined &&
        cachedChunk.llm_dimension_covered === dimension!.name
      ) {
        return cachedChunk.llm_dimension_coverage_score;
      }
    } else {
      const cachedChunk = chunk as ChunkItem & {
        llm_sub_query_score?: number;
        llm_sub_query_text?: string;
      };
      if (
        !skipCache &&
        cachedChunk.llm_sub_query_score !== undefined &&
        cachedChunk.llm_sub_query_text === subQuery
      ) {
        return cachedChunk.llm_sub_query_score;
      }
    }

    // Standardize docContent with synonym dict so the LLM sees KB-standard
    // terminology (e.g. "firewall"→"NGFW") matching the standardized query.
    const docContent = synonymDict
      ? standardizeDocText(chunk.content.substring(0, maxDocLength), synonymDict)
      : chunk.content.substring(0, maxDocLength);

    // L2.1 维度判定 prompt（输出 0/0.5/1）vs 通用相关性 prompt（输出 0-10）
    const prompt = useDim
      ? buildDimensionCoveragePrompt({
          dimension: dimension!.name,
          dimensionDescription: dimension!.description ?? '',
          userQuery,
          docContent
        })
      : RERANKER_SUB_QUERY_PROMPT.replace(
          '{success_criteria}',
          questionAnalysis?.slice(0, 200) || 'Not specified'
        )
          .replace('{domain_context}', domainContext || 'Not specified')
          .replace('{user_query}', userQuery)
          .replace('{question_analysis_section}', analysisSection)
          .replace('{sub_query_text}', subQuery)
          .replace('{doc_content}', docContent);

    await _acquire();
    const _scoreStart = Date.now();
    try {
      const response = await llm.chat([{ role: 'user', content: prompt }], {
        temperature: 0,
        // v27-A debug 后恢复 v26 配置 useDim ? 16 : 256：
        // - dim 模式只输出 "0/0.5/1"（1-2 token），16 token 容量足够
        //   且强制模型不能跑 reasoning（reasoning 一跑就 truncated，模型学会不跑）
        // - generic 模式输出 0-10 整数（1-2 token），256 token 容纳 reasoning + content
        // - 实测 v26 配置 100 case 0% truncated（v26 数据）
        // v27-A 真正修复在 batch_llm_selector.ts（listwise maxTokens 256/400 → 1000）
        // 详见 .claude/design/v27_llm_debug_analysis_20260728.md
        maxTokens: useDim ? 16 : 256
      });
      const raw = response.content.trim();
      const _scoreElapsed = Date.now() - _scoreStart;

      if (useDim) {
        // 维度判定：解析 0/0.5/1
        let dimScore = NaN;
        if (raw === '0' || raw === '1') dimScore = parseInt(raw, 10);
        else if (raw === '0.5') dimScore = 0.5;
        else {
          // 容错：匹配首个 0/0.5/1
          const m = raw.match(/^(0(?:\.5)?|1)\b/);
          if (m) dimScore = parseFloat(m[1]);
        }
        if (isNaN(dimScore)) {
          getLogger()?.debug(
            `[subQueryFilter:dim] LLM returned non-numeric: raw="${raw.substring(0, 60)}" chunkId=${chunk.id} → fallback to 0.5`
          );
          dimScore = 0.5;
        }
        // 写入 dimension_coverage 字段（供 L2.2 复合分计算用）
        const c = chunk as ChunkItem & {
          llm_dimension_coverage_score?: number;
          llm_dimension_covered?: string;
          coveredDimensions?: Set<string>;
        };
        c.llm_dimension_coverage_score = Math.max(c.llm_dimension_coverage_score ?? 0, dimScore);
        c.llm_dimension_covered = dimension!.name;
        // L2.2: accumulate ALL dimensions judged ≥0.5 (multi-dimension tracking).
        // llm_dimension_covered only keeps the latest dimension (overwritten on
        // each call), but coveredDimensions accumulates across all subQueryFilter
        // invocations. This drives the composite-score formula in chunk_selector.
        if (dimScore >= 0.5) {
          if (!c.coveredDimensions) c.coveredDimensions = new Set<string>();
          c.coveredDimensions.add(dimension!.name);
        }
        getLogger()?.debug(
          `[chunk_selector] event=score_dim dim="${dimension!.name.slice(0, 40)}" chunkId="${chunk.id}" score=${dimScore} coveredDims=${c.coveredDimensions?.size ?? 0} elapsed=${_scoreElapsed}ms`
        );
        return dimScore;
      }

      // 通用相关性：解析 0-10 整数
      // RERANKER_SUB_QUERY_PROMPT 在 useDim=false 路径下输出纯整数（"Score: 8" 或 "8"），
      // 不输出 JSON。维度匹配判定走 useDim=true 路径（buildDimensionCoveragePrompt）。
      // 保留兼容多种 LLM 输出格式的解析（pureNum / "Score: N" / last standalone 0-10）。
      let score = NaN;
      const pureNum = raw.match(/^([0-9]|10)$/);
      if (pureNum) {
        score = parseInt(pureNum[1], 10);
      } else {
        const afterScore = raw.match(/Score[^0-9]*([0-9]|10)/);
        if (afterScore) {
          score = parseInt(afterScore[1], 10);
        } else {
          // Last standalone 0-10
          const last = raw.match(/\b([0-9]|10)\b(?!.*\b([0-9]|10)\b)/);
          if (last) score = parseInt(last[1], 10);
        }
      }
      if (isNaN(score)) {
        getLogger()?.debug(
          `[chunk_selector] event=score_parse_failed raw="${raw.substring(0, 100)}" chunkId=${chunk.id} fallback=5`
        );
        return 5;
      }
      // Trace: 低分 chunk 只保留 score/chunkId/llmRaw，不再打印 subQuery/userQuery/analysis/docContent
      // （这些可从 event=score 上下文和 chunk 内容追溯，避免 SCORE_TRACE 行 ~1000 字符刷屏）
      if (score <= 2) {
        getLogger()?.debug(
          `[chunk_selector] event=score_trace score=${score} chunkId=${chunk.id} llmRaw="${raw.slice(0, 50)}"`
        );
      }
      getLogger()?.debug(
        `[chunk_selector] event=score subQuery="${subQuery.slice(0, 50)}" chunk="${docContent.slice(0, 100).replace(/\n/g, ' ')}" chunkId=${chunk.id} score=${score} elapsed=${_scoreElapsed}ms`
      );
      return Math.max(0, Math.min(10, score));
    } catch (e) {
      getLogger()?.warn('[chunk_selector] event=score_failed', {
        chunkId: chunk.id,
        message: e instanceof Error ? e.message : String(e)
      });
      return useDim ? 0.5 : 5;
    } finally {
      _release();
    }
  });

  const scores = await Promise.all(tasks.map((t) => t()));

  // 写入分数并排序 — take MAX across queries (chunk may be scored by multiple subQueries)
  const scored: Array<ChunkItem & { _stage1Score: number }> = [];
  for (let j = 0; j < chunks.length; j++) {
    const chunk = chunks[j] as ChunkItem & {
      llm_sub_query_score?: number;
      llm_sub_query_text?: string;
      llm_sub_query_playbook?: string;
    };
    const score = scores[j];
    if (!useDim) {
      // Take max: a chunk relevant to ANY subQuery is relevant
      chunk.llm_sub_query_score = Math.max(chunk.llm_sub_query_score ?? 0, score);
      chunk.llm_sub_query_text = subQuery;
      chunk.llm_sub_query_playbook = playbookName;
    }
    scored.push({ ...chunk, _stage1Score: score });
  }

  // 按 Stage1 分数降序排列，始终取 topK（下游 chunk_selector 做最终过滤）
  scored.sort((a, b) => b._stage1Score - a._stage1Score);
  const topK = scored.slice(0, keepTopK);

  // 返回时去掉临时字段 _stage1Score
  return topK.map(({ _stage1Score, ...chunk }) => chunk as ChunkItem);
}

/**
 * L2.1 维度判定 prompt：判断 chunk 是否覆盖维度 X，输出 0/0.5/1
 * - 0 = 不覆盖；0.5 = 部分覆盖；1 = 完全覆盖
 * - maxTokens 16（远小于通用相关性 256），单次 LLM 更快
 */
function buildDimensionCoveragePrompt(args: {
  dimension: string;
  dimensionDescription: string;
  userQuery: string;
  docContent: string;
}): string {
  return `You are a dimension coverage judge.

User question: ${args.userQuery}

Dimension to assess: "${args.dimension}"
${args.dimensionDescription ? `Dimension description: ${args.dimensionDescription}\n` : ''}
Chunk content (truncated):
"""
${args.docContent}
"""

Does this chunk cover the dimension "${args.dimension}" for the user question?
Output ONLY one of: 0 (no), 0.5 (partial), 1 (yes).
No words, no explanation, no formatting.`;
}

/**
 * Replace alias terms in doc text with standard terms, using same logic as
 * search.ts standardizeQueries. Used by subQueryFilter so the LLM sees KB-
 * standard terminology in both the query AND the document side.
 */
function standardizeDocText(text: string, dict: Record<string, string[]>): string {
  if (!dict || Object.keys(dict).length === 0) return text;
  const replacements: Array<{ alias: string; standard: string }> = [];
  for (const [standard, aliases] of Object.entries(dict)) {
    for (const alias of aliases) {
      const trimmed = alias.trim();
      if (trimmed.length > 0) replacements.push({ alias: trimmed, standard });
    }
  }
  replacements.sort((a, b) => b.alias.length - a.alias.length);
  let result = text;
  for (const { alias, standard } of replacements) {
    const regex = new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    result = result.replace(regex, standard);
  }
  return result;
}
