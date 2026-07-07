// src/agent/hooks/after_tool_call.ts
// afterToolCall hook — processes tool results, collects signals.
// Migrated from: tools node post-switch logic (LanguageTracker, irrelevant detection,
// chunk collection), select_chunks @done handling, plan_executor trigger.

import type { ChunkItem } from '../../types/chunk';
import type { RequestSession } from '../session';
import type { SkillBundle } from '../skills';
import { IRRELEVANT_BGE_THRESHOLD, IRRELEVANT_LLM_THRESHOLD } from '../../utils/constants';
import { ANCHOR_BONUS, COMPOSITE_HARD_THRESHOLD } from '../constants';
import { STAGE1_ENABLED_PLAYBOOKS } from '../../skills/atomic/chunk_selector';

/**
 * Composite quality threshold (0..10 scale). Chunks with composite below this
 * are discarded as noise after all three signals (rerank + LLM + vector) are
 * available. Aligned with IRRELEVANT_RERANK_THRESHOLD (0.2) × 10 = 2.0.
 *
 * A chunk at exactly this boundary: llm=0, rerank=3, emb=3 → composite=2.0.
 * Above: mixed signals (at least one source says useful). Below: all signals
 * agree it's noise (e.g. llm=0, rerank=0.5, emb=0 → composite=0.17).
 *
 * Env override: AGENTIC_COMPOSITE_QUALITY_THRESHOLD (0..10 scale, default 2.0)
 *
 * **searchOnly** mode uses a separate, much lower threshold (default 0.5) to
 * maximise recall — the output goes directly to the user's workflow node and the
 * downstream LLM can judge relevance. Override: AGENTIC_COMPOSITE_SEARCHONLY_THRESHOLD
 */
export const COMPOSITE_QUALITY_THRESHOLD =
  parseFloat(process.env['AGENTIC_COMPOSITE_QUALITY_THRESHOLD'] ?? '2.0') || 2.0;
export const COMPOSITE_QUALITY_THRESHOLD_SEARCH_ONLY =
  parseFloat(process.env['AGENTIC_COMPOSITE_SEARCHONLY_THRESHOLD'] ?? '0.5') || 0.5;

/** Get the effective composite threshold for the current session mode. */
export function effectiveCompositeThreshold(session: RequestSession): number {
  return session.searchOnly ? COMPOSITE_QUALITY_THRESHOLD_SEARCH_ONLY : COMPOSITE_QUALITY_THRESHOLD;
}

/**
 * Compute the composite quality score for a chunk (0..10 scale).
 * Averages three normalized signals: BGE rerank, LLM sub-query score, vector score.
 * - rerankScore (0..1) → ×10
 * - llm_sub_query_score (0..10) → as-is
 * - vectorScore (0..1) → ×10
 *
 * Anchor chunks (from original query search) receive a bonus so they are
 * less likely to be filtered out — addressing the recall gap between Agentic
 * Search and Baseline where rewritten queries drift from original intent.
 *
 * NOTE: When called before async LLM scoring completes, llm_sub_query_score is
 * undefined → treated as 0, so the composite only reflects rerank + vector.
 * Callers needing the full three-signal composite MUST await scoringPromise first.
 */
export function compositeScore(c: ChunkItem): number {
  const rerank = (c.rerankScore ?? 0) * 10;
  const llm = c.llm_sub_query_score ?? 0;
  const emb = (c.vectorScore ?? 0) * 10;
  const base = (rerank + llm + emb) / 3;
  // Anchor bonus: give original-query results a boost so they survive the filter
  const bonus = (c as any).isOriginalQueryAnchor ? ANCHOR_BONUS : 0;
  return base + bonus;
}

/** Quality tier for soft filtering */
export type ChunkQuality = 'high' | 'marginal' | 'low';

export function compositeQuality(c: ChunkItem): ChunkQuality {
  const s = compositeScore(c);
  if (s >= COMPOSITE_QUALITY_THRESHOLD) return 'high';
  if (s >= COMPOSITE_HARD_THRESHOLD) return 'marginal';
  return 'low';
}

/**
 * Handle @search result: collect chunks, record signals, detect irrelevant results.
 */
export function handleSearchResult(
  session: RequestSession,
  chunks: ChunkItem[],
  queries: string[]
): void {
  // Track overlap for early stop — MUST be calculated BEFORE addChunks,
  // otherwise new chunks self-overlap is always 1.0 (diting-rag-ts nodes.ts:1797-1806)
  const existingIds = new Set(session.allChunks.map((c) => c.id));
  const overlapCount = chunks.filter((c) => existingIds.has(c.id)).length;
  session.lastSearchOverlap = chunks.length > 0 ? overlapCount / chunks.length : 0;

  // Pre-filter: discard chunks where ALL signals are zero (obvious noise),
  // but NEVER discard anchor chunks (original query results).
  // The full three-signal composite filter runs AFTER async LLM scoring completes
  // (see hooks_factory.ts scoringPromise), because llm_sub_query_score is not yet
  // available here. This pre-filter only catches the clear-zero case to avoid
  // polluting allChunks with completely irrelevant chunks before scoring finishes.
  const qualityChunks = chunks.filter(
    (c) => (c as any).isOriginalQueryAnchor || compositeScore(c) > 0
  );
  const discardedCount = chunks.length - qualityChunks.length;
  if (discardedCount > 0) {
    session.logger?.info(
      `[afterToolCall] filtered ${discardedCount}/${chunks.length} zero-signal chunks (pre-LLM-scoring)`
    );
  }
  session.lastSearchChunks = qualityChunks;

  // Add chunks
  const addedCount = session.addChunks(qualityChunks);
  session.searchQueries = [...new Set([...session.searchQueries, ...queries])];

  // Dataset pruning
  session.recordDatasetSearch(qualityChunks);

  // Irrelevant detection (aligned with diting-rag-ts isSearchIrrelevant: nodes.ts:241-257)
  let irrelevant: boolean;
  if (qualityChunks.length === 0) {
    irrelevant = true;
  } else {
    const llmScores = qualityChunks
      .map((c) => c.llm_sub_query_score)
      .filter((s): s is number => s !== undefined);
    if (llmScores.length > 0) {
      irrelevant = Math.max(...llmScores) < IRRELEVANT_LLM_THRESHOLD;
    } else {
      irrelevant =
        Math.max(...qualityChunks.map((c) => c.rerankScore ?? c.score ?? 0)) <
        IRRELEVANT_BGE_THRESHOLD;
    }
  }

  session.consecutiveIrrelevantSearches = irrelevant
    ? session.consecutiveIrrelevantSearches + 1
    : 0;

  // Marginal gain: ratio of new-to-total chunks this round.
  // Note: chunks = original (pre-filter), addedCount = qualityChunks added.
  // If all chunks were filtered out as noise, marginalGain=0 → diminishing.
  const marginalGain = chunks.length > 0 ? addedCount / chunks.length : 1;
  session.consecutiveLowGainCount = marginalGain < 0.3 ? session.consecutiveLowGainCount + 1 : 0;

  // ── Search diversity tracking ──
  // Compute a lightweight "direction key" from query tokens to detect when
  // consecutive searches explore the same semantic neighborhood.
  if (queries.length > 0) {
    const searchTokens = new Set(
      queries
        .join(' ')
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
    const directionKey = [...searchTokens].sort().slice(0, 5).join('|');
    if (directionKey === session.lastSearchDirection) {
      session.consecutiveSameDirection++;
    } else {
      session.consecutiveSameDirection = 0;
      session.lastSearchDirection = directionKey;
      if (directionKey) session.searchedDirections.add(directionKey);
    }
  }

  session.logger?.info(
    `[afterToolCall] @search: ${chunks.length} chunks, added=${addedCount}, irrelevant=${irrelevant}, consecutiveIrrelevant=${session.consecutiveIrrelevantSearches}`
  );
}

/**
 * Shared chunk-selection pipeline. Used by both handleDoneResult (searchOnly
 * @done) and the @summary tool (full mode). Extracted to eliminate duplicate
 * scoring await + chunk_selector.execute + empty-result fallback logic.
 */
export async function selectChunks(
  session: RequestSession,
  skills: SkillBundle
): Promise<ChunkItem[]> {
  // Wait for async scoring to complete so chunk_selector has full LLM scores
  if (session.scoringPromise) {
    try {
      await session.scoringPromise;
    } catch {}
  }
  const skipStage2 = session.searchCount === 1 && STAGE1_ENABLED_PLAYBOOKS.has(session.playbook);
  const pinnedChunkIds = session.getPinnedChunkIds();

  // Token budget for chunk selection:
  // - searchOnly: relax budget 3× (chunks go directly to caller, no LLM answer gen)
  // - full mode: use 2× budget for wider recall. The answerSkill applies its own
  //   budget limit internally, so wider selectedChunks improves Hit@K eval
  //   without overflowing the answer LLM's context window.
  const effectiveBudget = session.searchOnly
    ? Math.max(session.config.tokenBudget * 3, 30000)
    : Math.max(session.config.tokenBudget * 2, 20000);

  const result: any = await skills.chunkSelectorSkill.execute({
    context: null as never,
    query: session.question,
    chunks: session.allChunks,
    tokenBudget: effectiveBudget,
    playbook: session.playbook,
    pinnedChunkIds,
    synonymDict: session.synonymDict,
    ...(skipStage2 ? { enableLLMRerank: false } : {})
  } as any);

  session.logger?.info(
    `[selectChunks] input=${session.allChunks.length} ` +
      `skipStage2=${skipStage2} pinnedChunks=${pinnedChunkIds.length} ` +
      `tokenBudget=${session.config.tokenBudget} ` +
      `success=${!!result.success} selected=${result.data?.selectedChunks?.length || 0}`
  );

  if (result.success && result.data) {
    const selected = result.data.selectedChunks as ChunkItem[];
    // chunk_selector returned empty → fallback to top-10 by rerankScore
    if (selected.length === 0 && session.allChunks.length > 0) {
      const fallback = [...session.allChunks]
        .sort((a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0))
        .slice(0, session.searchOnly ? 20 : 10);
      session.logger?.info(
        `[selectChunks] chunk_selector returned 0, fallback to top-${fallback.length} by rerankScore`
      );
      return fallback;
    }
    return selected;
  }
  // chunk_selector crashed → fallback to all
  return session.allChunks;
}

/**
 * Handle @done: run chunk selector, set completion flags.
 */
export async function handleDoneResult(session: RequestSession): Promise<void> {
  if (session.skillsRef && session.allChunks.length > 0) {
    const skills = session.skillsRef;
    try {
      session.selectedChunks = await selectChunks(session, skills);
    } catch {
      // selectChunks failed, use allChunks as fallback
      session.selectedChunks = session.allChunks;
    }
  }
  session.chunkSelectionDone = true;
  session.done = true;
}

/**
 * Handle @query_rewrite: probe dataset signals, record plan.
 */
export function handleRewriteResult(session: RequestSession): void {
  session.probeDatasetSignals();
}
