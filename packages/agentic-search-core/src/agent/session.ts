// src/agent/session.ts
// RequestSession — per-request state holder.
// Replaces LangGraph StateAnnotation + RequestContext Blackboard.
// Single source of truth for all agentic search state within a request.
// Each instance is isolated (new per request); providers are shared across instances.

import type { ChunkItem } from '../types/chunk';
import type { LLMMessage } from '../types/message';
import type { AgenticSearchConfig, AgenticSearchProviders } from '../ports/agentic';
import type { Logger } from '../ports/logger';
import type { LanguageTracker, LanguageTrackerConfig } from '../utils/lang_directive';
import { LanguageTracker as LangTrackerImpl } from '../utils/lang_directive';
import type { InformationGainCalculator } from '../utils/info_gain';
import { detectLang } from '../utils/lang';
import { TOOL_RESULT_KEEP_ROUNDS } from './constants';

// ── Types ─────────────────────────────────────────────────

export interface PlanStep {
  step: number;
  strategy: string;
  queries: string[];
  parallel?: boolean;
  depends_on?: number | null;
  note?: string;
  executed?: boolean;
  failed?: boolean;
}

export interface AnswerResult {
  answer: string;
  citedIds: string[];
  confidence: number;
  reflectionLabel?: string;
  reflectionReason?: string;
}

/** Dataset pruning: per-round signal */
interface DatasetRoundSignal {
  round: number;
  searchCount: number;
  survivedCount: number;
  totalScore: number;
}

type DatasetStatus = 'active' | 'excluded' | 'probe_pending' | 'low_priority';

/** Dataset pruning: aggregate signal */
interface DatasetAggregateSignal {
  status: DatasetStatus;
  history: DatasetRoundSignal[];
  excludedAtRound?: number;
}

// ── Class ─────────────────────────────────────────────────

export class RequestSession {
  // ── Config ──────────────────────────────────────────────
  config: Required<AgenticSearchConfig>;
  searchOnly: boolean;

  // ── Input ───────────────────────────────────────────────
  question: string = '';
  originalQuestion: string = '';
  datasetIds: string[] = [];
  chatHistory: LLMMessage[] = [];
  priorContext: string = '';
  synonymDict: Record<string, string[]> = {};
  startTime: number = Date.now();
  initialLanguageStats: Record<string, number> | null = null;
  /** 方向 D：用户在外部注入的领域知识（alias→canonical 术语映射 + 概念映射）。
   *  由 runner.stream() 入参写入，classifier 阶段读取后注入 §User Domain Knowledge
   *  到 classifier prompt，让 LLM 产出含用户知识的 domain_context + queries。
   *  详见 .claude/design/agentic_search_user_domain_context_design.md */
  domainContext: string = '';

  // ── Classifier output ──────────────────────────────────
  playbook: string = 'general';
  analysis: string = '';
  reason: string = '';
  classificationMethod: string = '';
  // LLM 重写的简洁自然语言问题（用于 listwise 等 LLM 语义判断场景）
  // 详见 .claude/design/agentic_search_listwise_query_semantic_fix.md
  resolvedQuery: string = '';

  // ── Domain analyzer output (R-6: 与 classifier 并行的 domain 推断) ──
  // R-6：从 classifier 中拆出 domain 推断，由独立的 domainAnalyzer LLM 调用产出。
  // domainAnalyzerDomain 是自然语言身份句（如 "深信服 NGAF 防火墙 SSL 解密配置专家"），
  // domainAnalyzerDomainContext 是 practitioner-canonical 术语列表（逗号分隔）。
  // 两者均注入 roleplayRefine prompt 头部 {{DOMAIN_PERSONA_HEADER}} 占位符。
  // 失败/未启用时为空字符串，roleplayRefine 退化为无 persona 句模式。
  // 详见 .claude/design/agentic_search_r6_classifier_persona_design_20260811.md §2.3, §2.5
  domainAnalyzerDomain: string = '';
  domainAnalyzerDomainContext: string = '';

  // ── Search results ─────────────────────────────────────
  allChunks: ChunkItem[] = [];
  searchQueries: string[] = [];
  searchCount: number = 0;
  lastSearchOverlap: number = 0;
  lastSearchChunks: ChunkItem[] = [];
  lastSearchQueries: string[] = [];
  consecutiveIrrelevantSearches: number = 0;

  // ── Pre-retrieval KB samples (top-K raw chunks, no rerank) ──
  // Fetched by preRetrieve() before classifier. Injected into classifier +
  // roleplay prompts as GROUND TRUTH for domain inference. Avoids classifier
  // hallucinating vendors in analysis that the KB does not actually contain.
  // See .claude/design/agentic_search_preretrieve_dynamic_domain_design.md
  preRetrievalChunks: ChunkItem[] = [];

  // ── Soft filter: core (high-quality) vs fallback (marginal but not trash) ──
  coreChunks: ChunkItem[] = [];
  fallbackChunks: ChunkItem[] = [];
  // Anchor chunks: IDs that must never be filtered out (original query results)
  anchorChunkIds: Set<string> = new Set();
  anchorQuerySearched: boolean = false;
  // Rewrite drift history: tracks how many rewrites drifted from original intent
  rewriteDriftCount: number = 0;
  rewriteDriftWarned: boolean = false;

  // ── Search diversity tracking ──────────────────────────
  lastSearchDirection: string = '';
  consecutiveSameDirection: number = 0;
  searchedDirections: Set<string> = new Set();
  // B2: 上一轮 search_query 的 embedding，用于漂移余弦判断（与 A1 lacks embedding 合并批次）
  prevSearchQueryEmbedding: number[] | null = null;

  // ── Chunk selection ────────────────────────────────────
  selectedChunks: ChunkItem[] = [];
  // v25: chunk_selector stage 5 之前的完整 LLM listwise 排序结果
  // 用于 verify_badcase 算 hit_at_k，对齐 0714 baseline 的 actual_kids（rerank 顺序 50 chunks）口径
  rankedChunks: ChunkItem[] = [];
  chunkSelectionDone: boolean = false;

  // ── Answer ─────────────────────────────────────────────
  lastAnswer: AnswerResult | null = null;
  answerGenerated: boolean = false;
  answer: string = '';
  citedIds: string[] = [];
  confidence: number = 0;
  reflectionLabel: string = '';
  reflectionReason: string = '';
  refuse: boolean = false;

  // ── Findings + Lacks ───────────────────────────────────
  findings: string[] = [];
  lacks: string[] = [];
  keyChunkAnnotations: Map<string, string | null> = new Map();
  prevLacksKey: string = '';
  // A1: lacks embedding + L2 norm 跟踪 + rewrite 死循环兜底计数器
  prevLacksEmbedding: number[] | null = null;
  prevLacksNorm: number | null = null;
  consecutiveRewriteSteer: number = 0;
  // A2: confidence 震荡跟踪 + 低置信 rewrite 死循环兜底计数器
  confidenceHistory: number[] = [];
  consecutiveLowConfRewrite: number = 0;
  // B1: playbook 自适应 GAP 标签（hard_remaining=true 还有硬信息未覆盖；false 全是软性上下文）
  lastGapStatus?: { hard_remaining: boolean; description: string };
  forcedSummary: boolean = false;

  // ── Plan ───────────────────────────────────────────────
  pendingPlan: PlanStep[] = [];
  rewriteQueries: string[] = [];

  // ── Comparative analysis ───────────────────────────────
  compareObjects: string[] = [];
  discoveredDimensions: string[] = [];
  // dimensionCoverage value type extended for all-playbook dimension coverage tracking.
  // Old fields (searched/saturated) kept optional for comparative_analysis backward compat.
  // New fields (status/covered_by) drive dimension-aware early-stop + chunk_selector coverage guard.
  // 4.1 闭环：suggested_query 由 @assess LLM 为 missing/partial 维度生成，
  // 经 beforeToolCall 注入到 @query_rewrite 的 missingDimensions 参数，
  // 让下一轮改写针对缺失维度精准生成 queries。
  dimensionCoverage: Map<
    string,
    {
      searched?: boolean;
      saturated?: boolean;
      status?: 'covered' | 'partial' | 'missing';
      covered_by?: string[];
      suggested_query?: string;
    }
  > = new Map();
  // Dimensions emitted by @query_rewrite (explicit + implicit), consumed by @assess + should_stop.
  missingDimensions: string[] = [];
  comparePhase: 'discovery' | 'enrichment' | 'done' = 'discovery';
  consecutiveLowGainCount: number = 0;
  // Direction effectiveness tracking (per-query LLM score aggregation)
  queryScores: Record<string, { avg: number; max: number; dead: boolean }> = {};

  // ── Followup ───────────────────────────────────────────
  followupNoSearch: boolean = false;

  // ── Chat history extraction ─────────────────────────────
  previousTopics: string[] = [];
  previousPlaybooks: string[] = [];
  chatEntities: string[] = [];

  // ── Language tracking ──────────────────────────────────
  languageTracker?: LanguageTracker;
  languageTrackerConfig?: LanguageTrackerConfig;
  suppressEarlyStop: boolean = false;

  // ── Dataset pruning ────────────────────────────────────
  signalRound: number = 0;
  datasetSignalMap: Map<string, DatasetAggregateSignal> = new Map();
  datasetPruningEnabled: boolean = false;

  // ── Async scoring ──────────────────────────────────────
  scoringPromise: Promise<void> | null = null;
  scoringReady: boolean = false;
  // ── Async reflection ───────────────────────────────────
  reflectionPromise: Promise<void> | null = null;
  reflectionText: string = '';

  // ── Chunk selector config (for async scoring access) ────
  chunkSelectorCfg: { getConfig: () => Record<string, unknown> } | null = null;
  // ── Skills reference (for @done chunk_selector, etc.) ──────
  skillsRef: any = null;

  // ── Classifier output (separate from rewrite) ───────────
  classificationQueries: string[] = [];
  /** Semicolon-separated HIGH-RECALL keywords from classifier LLM.
   *  Consumed by @search as boostKeywords. */
  classifierKeywords: string = '';
  /** Key constraints (version strings, condition words) from classifier LLM.
   *  Consumed by @search as boostKeywords. */
  classifierConstraints: string[] = [];
  /** Focused retrieval anchor from classifier LLM — primary input to the reranker.
   *  More focused than resolvedQuery; injects product/entity names from
   *  Prior Context. Reranker anchor priority:
   *  classifierRewrittenQuery || resolvedQuery || originalQuery. */
  classifierRewrittenQuery: string = '';
  /** KB-canonical bridge terms from roleplayRefine LLM (e.g. "NGFW" for "firewall").
   *  Used as independent BM25 queries to recall KB-canonical chunks that
   *  alias-laden user queries may miss. */
  classifierBridgeTerms: string[] = [];

  // ── Execution tracking ─────────────────────────────────
  executionPath: string[] = [];
  toolCallCount: number = 0;
  iterationCount: number = 0;
  toolResultRound: number = 0;
  toolResultCallIds: Map<number, string[]> = new Map();
  // Pending UI events (pushed by afterToolCall, drained by runner event loop)
  pendingUiEvents: Array<{ step: string; detail?: string; extra?: Record<string, unknown> }> = [];
  done: boolean = false;
  error: string = '';
  ttftMs?: number;
  embeddingTokens: number = 0;
  rerankInputTokens: number = 0;
  llmInputTokens: number = 0;
  llmOutputTokens: number = 0;

  // ── Info gain ──────────────────────────────────────────
  infoGainCalc?: InformationGainCalculator;

  // ── Providers + Logger ─────────────────────────────────
  providers: AgenticSearchProviders;
  logger: Logger;

  // ── Thresholds ─────────────────────────────────────────
  private static readonly ACTIVE_THRESHOLD = 4.0;
  private static readonly EXCLUDE_THRESHOLD = 3.0;

  constructor(
    providers: AgenticSearchProviders,
    config: Required<AgenticSearchConfig>,
    logger: Logger
  ) {
    this.providers = providers;
    this.config = config;
    this.logger = logger;
    this.searchOnly = config.searchOnly;
    this.datasetPruningEnabled =
      (process.env.AGENTIC_ENABLE_DATASET_PRUNING ?? 'false').toLowerCase() === 'true';
  }

  // ── Chunk management ───────────────────────────────────

  /** Mark all current allChunks as anchor — they must never be filtered out.
   *  Called after the pre-execute (classifier) search and when original query is
   *  searched. Anchor chunks survive composite filters and soft-filter tiering,
   *  providing a stable recall baseline against rewrite drift. */
  markAnchorChunks(): void {
    for (const c of this.allChunks) {
      this.anchorChunkIds.add(c.id);
      (c as any).isOriginalQueryAnchor = true;
    }
  }

  addChunks(newChunks: ChunkItem[]): number {
    const existing = new Set(this.allChunks.map((c) => c.id));
    let added = 0;
    for (const chunk of newChunks) {
      // Preserve anchor status on re-add
      if ((chunk as any).isOriginalQueryAnchor && !this.anchorChunkIds.has(chunk.id)) {
        this.anchorChunkIds.add(chunk.id);
      }
      if (!existing.has(chunk.id)) {
        this.allChunks.push(chunk);
        existing.add(chunk.id);
        added++;
      }
    }
    return added;
  }

  addChunksSmart(newChunks: ChunkItem[]): number {
    let added = 0;
    const existing: Map<string, number> = new Map();
    for (let i = 0; i < this.allChunks.length; i++) {
      existing.set(this.allChunks[i].id, i);
    }
    for (const chunk of newChunks) {
      const idx = existing.get(chunk.id);
      if (idx !== undefined) {
        // v29-sort-align: 同步更新 rerankScore / llm_sub_query_score / listwise_score
        // 原逻辑仅更新 score，第 2 轮 search 召回的同一 chunk 即使带回更高 rerankScore
        // 也被丢弃，导致 progress bestScore 和 pathC hybrid 公式用旧值
        // 详见 .claude/design/agentic_search_sort_alignment_v2.md 修复 4
        const existingChunk = this.allChunks[idx];
        const newScore = chunk.score ?? 0;
        const oldScore = existingChunk.score ?? 0;
        const newRerank = chunk.rerankScore ?? 0;
        const oldRerank = existingChunk.rerankScore ?? 0;
        const newLlm = (chunk as any).llm_sub_query_score ?? 0;
        const oldLlm = (existingChunk as any).llm_sub_query_score ?? 0;

        if (newScore > oldScore || newRerank > oldRerank || newLlm > oldLlm) {
          this.allChunks[idx] = {
            ...existingChunk,
            ...(newScore > oldScore ? { score: chunk.score } : {}),
            ...(newRerank > oldRerank ? { rerankScore: chunk.rerankScore } : {}),
            ...(newLlm > oldLlm ? { llm_sub_query_score: (chunk as any).llm_sub_query_score } : {}),
            // listwise_score 由 batch_llm_selector 每轮重新写入，直接覆盖
            ...((chunk as any).listwise_score !== undefined
              ? { listwise_score: (chunk as any).listwise_score }
              : {})
          } as ChunkItem;
        }
      } else {
        this.allChunks.push(chunk);
        existing.set(chunk.id, this.allChunks.length - 1);
        added++;
      }
    }
    return added;
  }

  // ── Dataset pruning ────────────────────────────────────

  recordDatasetSearch(chunks: ChunkItem[]): void {
    if (!this.datasetPruningEnabled) return;
    // Record chunk count per dataset in this search round
    for (const c of chunks) {
      const dsId = c.datasetId;
      if (!dsId) continue;
      const sig = this.datasetSignalMap.get(dsId);
      if (!sig) {
        this.datasetSignalMap.set(dsId, {
          status: 'active',
          history: []
        });
      }
    }
  }

  recordDatasetSurvival(survivedChunks: ChunkItem[]): void {
    if (!this.datasetPruningEnabled) return;
    // Record survived chunk count + avg score per dataset after subQueryFilter
    const byDs = new Map<string, { count: number; totalScore: number }>();
    for (const c of survivedChunks) {
      const dsId = c.datasetId;
      if (!dsId) continue;
      const entry = byDs.get(dsId) || { count: 0, totalScore: 0 };
      entry.count++;
      entry.totalScore += c.llm_sub_query_score ?? c.rerankScore ?? c.score ?? 0;
      byDs.set(dsId, entry);
    }
    for (const [dsId, entry] of byDs) {
      const sig = this.datasetSignalMap.get(dsId);
      if (sig) {
        sig.history.push({
          round: this.signalRound,
          searchCount: this.searchCount,
          survivedCount: entry.count,
          totalScore: entry.totalScore
        });
      }
    }
  }

  consolidateSignals(searchQueries: string[]): void {
    if (!this.datasetPruningEnabled) return;
    this.signalRound++;
    this.lastSearchQueries = searchQueries;

    for (const [, sig] of this.datasetSignalMap) {
      if (sig.history.length < 2) continue;
      const [, last] = [sig.history[0], sig.history[1]];
      const lastAvg = last.survivedCount > 0 ? last.totalScore / last.survivedCount : 0;

      if (sig.status === 'active' && lastAvg < RequestSession.EXCLUDE_THRESHOLD) {
        sig.status = 'excluded';
        sig.excludedAtRound = this.signalRound;
      } else if (sig.status === 'excluded' && lastAvg >= RequestSession.ACTIVE_THRESHOLD) {
        sig.status = 'active';
      }
    }
  }

  getActiveDatasetIds(allDatasetIds: string[]): string[] {
    if (!this.datasetPruningEnabled) return allDatasetIds;
    if (this.signalRound === 0 || this._isGlobalLowSignal()) return allDatasetIds;
    return allDatasetIds.filter((dsId) => {
      const sig = this.datasetSignalMap.get(dsId);
      if (!sig) return true;
      return sig.status !== 'excluded';
    });
  }

  probeDatasetSignals(): void {
    if (!this.datasetPruningEnabled) return;
    for (const [, sig] of this.datasetSignalMap) {
      if (sig.status === 'excluded') sig.status = 'probe_pending';
    }
  }

  private _getAvgScore(dsId: string): number {
    const sig = this.datasetSignalMap.get(dsId);
    if (!sig || sig.history.length === 0) return 0;
    const last = sig.history[sig.history.length - 1];
    return last.survivedCount > 0 ? last.totalScore / last.survivedCount : 0;
  }

  private _isGlobalLowSignal(): boolean {
    let count = 0;
    let totalScore = 0;
    for (const dsId of this.datasetSignalMap.keys()) {
      const avg = this._getAvgScore(dsId);
      if (avg > 0) {
        count++;
        totalScore += avg;
      }
    }
    return count === 0 || totalScore / count < RequestSession.ACTIVE_THRESHOLD;
  }

  // ── Tool result tracking ───────────────────────────────

  recordToolResult(toolCallId: string): void {
    const ids = this.toolResultCallIds.get(this.toolResultRound) ?? [];
    ids.push(toolCallId);
    this.toolResultCallIds.set(this.toolResultRound, ids);
  }

  isOldToolResult(toolCallId: string): boolean {
    const compressRound = this.toolResultRound - TOOL_RESULT_KEEP_ROUNDS;
    if (compressRound <= 0) return false;
    for (let r = 0; r <= compressRound; r++) {
      const ids = this.toolResultCallIds.get(r);
      if (ids?.includes(toolCallId)) return true;
    }
    return false;
  }

  // ── Language tracker ───────────────────────────────────

  initLanguageTracker(config: LanguageTrackerConfig): void {
    this.languageTracker = new LangTrackerImpl(config, this.logger);
    this.languageTrackerConfig = config;
  }

  // ── Pinned chunks ──────────────────────────────────────

  getPinnedChunkIds(): string[] {
    const existingIds = new Set(this.allChunks.map((c) => c.id));
    return Array.from(this.keyChunkAnnotations.keys()).filter((id) => existingIds.has(id));
  }

  // ── Stage 2 skip ───────────────────────────────────────

  shouldSkipStage2(): boolean {
    return this.searchCount === 1;
  }

  // ── Result builder ─────────────────────────────────────

  buildResult() {
    return {
      chunks: this.chunkSelectionDone ? this.selectedChunks : this.allChunks,
      // v25: session.allChunks（retrieve 后去重的所有 chunks，preemptive-stop 前）
      // 供 verify_badcase 算 raw_hit_at_k，对齐 0714 baseline 的 actual_kids 口径
      allChunks: this.allChunks,
      // v25: chunk_selector stage 5 之前的完整 LLM listwise 排序结果
      // 供 verify_badcase 算 hit_at_k，对齐 0714 baseline 的 actual_kids 口径
      rankedChunks:
        this.rankedChunks.length > 0
          ? this.rankedChunks
          : this.chunkSelectionDone
            ? this.selectedChunks
            : this.allChunks,
      searchQueries: this.searchQueries,
      searchCount: this.searchCount,
      toolCallCount: this.toolCallCount,
      playbook: this.playbook,
      executionPath: this.executionPath,
      embeddingTokens: this.embeddingTokens,
      rerankInputTokens: this.rerankInputTokens,
      llmInputTokens: this.llmInputTokens,
      llmOutputTokens: this.llmOutputTokens,
      analysis: this.analysis || undefined,
      answer: this.answer || undefined,
      confidence: this.confidence || undefined,
      ttftMs: this.ttftMs,
      queryLanguage: this.question ? detectLang(this.question) : undefined,
      citedIds: this.citedIds,
      reflectionLabel: this.reflectionLabel || undefined,
      reflectionReason: this.reflectionReason || undefined,
      refuse: this.refuse,
      reasoningText: '',
      nodeHist: [],
      // ── Expose classifier outputs for verify path diagnostics ──
      // mode2 (internal roleplayRefine) writes these; verify_badcase.ts reads
      // them to fill result.rewritten_query / result.keywords in jsonl output.
      classifierRewrittenQuery: this.classifierRewrittenQuery || undefined,
      classifierKeywords: this.classifierKeywords || undefined
    };
  }
}
