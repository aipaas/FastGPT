// src/agent/hooks/should_stop.ts
// shouldStopAfterTurn hook — early-stop condition check.
// Migrated from: shouldContinue (nodes.ts:1892-1950) + simpleQuerySearchCappedWithCtx (1970-2041)
// + buildProgressGuidance early-stop signals (nodes.ts:262-465).

import type { RequestSession } from '../session';
import {
  SIMPLE_QUERY_HIGH_SCORE,
  SIMPLE_QUERY_OVERLAP_THRESHOLD,
  MIN_SEARCH_DIRECTIONS
} from '../constants';
import { InformationGainCalculator } from '../../utils/info_gain';

export interface EarlyStopSignals {
  /** Top-3 mean reranker score */
  avgRerank: number;
  /** Top-3 mean LLM score */
  avgLLM: number;
  /** Best single chunk reranker score */
  bestRerank: number;
  /** Best single chunk LLM score */
  bestLLM: number;
  /** Whether any chunk passes dual confirmation (rerank≥0.95 + llm≥8 on same chunk) */
  dualConfirmed: boolean;
  /** Whether any chunk passes LLM-strong (llm≥9 + rerank≥0.7) */
  llmStrong: boolean;
  /** Search space saturation */
  saturated: boolean;
  /** Max info gain from last search */
  maxInfoGain: number;
}

export function computeSignals(session: RequestSession): EarlyStopSignals {
  const chunks = session.allChunks;
  if (chunks.length === 0) {
    return {
      avgRerank: 0,
      avgLLM: 0,
      bestRerank: 0,
      bestLLM: 0,
      dualConfirmed: false,
      llmStrong: false,
      saturated: false,
      maxInfoGain: 0
    };
  }

  // Sort by reranker score
  const ranked = [...chunks].sort(
    (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
  );
  const top3 = ranked.slice(0, 3);
  const avgRerank = top3.reduce((s, c) => s + (c.rerankScore ?? c.score ?? 0), 0) / top3.length;
  const avgLLM = top3.reduce((s, c) => s + (c.llm_sub_query_score ?? 0), 0) / top3.length;
  const bestRerank = ranked[0]?.rerankScore ?? ranked[0]?.score ?? 0;
  const bestLLM = Math.max(...chunks.map((c) => c.llm_sub_query_score ?? 0));

  // Signal 1a: Dual confirmation on same chunk
  const dualConfirmed = top3.some(
    (c) => (c.rerankScore ?? c.score ?? 0) >= 0.95 && (c.llm_sub_query_score ?? 0) >= 8
  );

  // Signal 1b: LLM-strong
  const llmStrong = top3.some(
    (c) =>
      (c.llm_sub_query_score ?? 0) >= 9 &&
      (c.rerankScore ?? c.score ?? 0) >= SIMPLE_QUERY_HIGH_SCORE
  );

  // Signal 2: Search saturation
  const saturated = session.lastSearchOverlap >= SIMPLE_QUERY_OVERLAP_THRESHOLD;

  // Signal 3: Info gain — compute how much NEW info last search added vs prior rounds.
  // Use prior chunks (before this round) as the history baseline, not top-10 of allChunks.
  // This way gain reflects: "did this round find anything the previous rounds didn't?"
  let maxInfoGain = 1.0;
  if (session.config.enableInfoGain && session.lastSearchChunks.length > 0) {
    const lastIds = new Set(session.lastSearchChunks.map((c) => c.id));
    const priorChunks = session.allChunks.filter((c) => !lastIds.has(c.id));
    if (priorChunks.length > 0) {
      const gainCalc = new InformationGainCalculator(session.config.infoGainMaxHistory ?? 10);
      // Fill history with diverse prior chunks (not just top-10 by score)
      const historySize = Math.min(priorChunks.length, session.config.infoGainMaxHistory ?? 10);
      for (let i = 0; i < historySize; i++) {
        gainCalc.addSelected(priorChunks[i]);
      }
      const gains = session.lastSearchChunks.map((c) => gainCalc.computeInfoGain(c));
      maxInfoGain = Math.max(...gains, 0);
    }
  }

  return {
    avgRerank,
    avgLLM,
    bestRerank,
    bestLLM,
    dualConfirmed,
    llmStrong,
    saturated,
    maxInfoGain
  };
}

/** Determine if agent should stop after current turn */
export function shouldStopAfterTurn(session: RequestSession, signals: EarlyStopSignals): boolean {
  // Hard limits
  if (session.toolCallCount >= session.config.maxToolCalls) return true;
  if (session.searchCount >= session.config.maxSearchCalls) return true;
  if (session.iterationCount >= session.config.maxIterations) return true;

  // User-requested stop
  if (session.done || session.chunkSelectionDone) return true;

  // Re-query rewrite loop detection: if last 2 actions were both query_rewrite + search → cap
  if (session.consecutiveIrrelevantSearches >= 2) return true;
  if (session.forcedSummary) return true;

  // Marginal gain collapse: last search found mostly duplicates
  if (session.consecutiveLowGainCount >= 1) return true;

  // Language anomaly suppression — only suppresses the 5-level signals below,
  // NOT hard limits or irrelevant/forcedSummary (aligned with diting-rag-ts nodes.ts:1970-1978)
  if (session.suppressEarlyStop) return false;

  // 5-level early stop signals (simple_query only, aligned with diting-rag-ts simpleQuerySearchCappedWithCtx)
  if (session.playbook === 'simple_query' && session.searchCount >= 1) {
    // ── Search diversity check: require at least N distinct directions before early stop ──
    if (session.searchedDirections.size < MIN_SEARCH_DIRECTIONS) {
      session.logger?.info(
        `[shouldStop] defer: only ${session.searchedDirections.size}/${MIN_SEARCH_DIRECTIONS} directions explored`
      );
      return false;
    }
    if (signals.dualConfirmed) {
      session.logger?.info(`[shouldStop] early: dual confirmation`);
      return true;
    }
    if (signals.llmStrong) {
      session.logger?.info(`[shouldStop] early: LLM strong (llm≥9 + rerank≥0.7)`);
      return true;
    }
    if (
      session.searchCount >= 2 &&
      signals.saturated &&
      signals.avgRerank >= SIMPLE_QUERY_HIGH_SCORE &&
      signals.avgLLM >= 5
    ) {
      session.logger?.info(`[shouldStop] early: moderate consensus + diminishing returns`);
      return true;
    }
    if (signals.saturated) {
      session.logger?.info(`[shouldStop] early: search space saturated`);
      return true;
    }
    if (
      session.config.enableInfoGain &&
      signals.maxInfoGain < (session.config.infoGainThreshold ?? 0.1)
    ) {
      session.logger?.info(
        `[shouldStop] early: low info gain (max=${signals.maxInfoGain.toFixed(3)})`
      );
      return true;
    }
  }

  // ── Playbook SOP signals ──────────────────────────────────────────────
  // Each playbook defines its own "search mission accomplished" condition.
  // rewriteQueries is updated on every @query_rewrite — stop when the LATEST
  // rewrite batch is fully searched, not just the initial classifier queries.

  // simple_query: handled by 5-level signals above. ✅

  // troubleshooting: stop when:
  //   - @assess confirms all aspects covered, OR
  //   - forcedSummary (lacks unchanged 2+ rounds), OR
  //   - latest rewrite batch fully searched + diminishing, OR
  //   - 3+ rounds with irrelevant/duplicate results
  if (
    session.playbook === 'troubleshooting' &&
    session.searchCount >= 1 &&
    session.allChunks.length > 0
  ) {
    if (session.forcedSummary) {
      session.logger?.info(`[shouldStop] troubleshooting: forced summary (lacks stable)`);
      return true;
    }
    if (session.findings.length > 0 && session.lacks.length === 0 && session.searchCount >= 2) {
      session.logger?.info(
        `[shouldStop] troubleshooting: all aspects covered (${session.findings.length} findings, 0 lacks)`
      );
      return true;
    }
    // Latest rewrite batch fully searched (covers multi-rewrite SOP)
    if (session.rewriteQueries.length > 0 && session.searchCount >= 2) {
      const allSearched = session.rewriteQueries.every((q) => session.searchQueries.includes(q));
      if (allSearched && session.consecutiveLowGainCount >= 1) {
        session.logger?.info(
          `[shouldStop] troubleshooting: latest rewrite fully searched + diminishing returns`
        );
        return true;
      }
    }
    // 3+ rounds actively searching, no new direction → stop regardless
    if (session.searchCount >= 3 && session.consecutiveLowGainCount >= 1) {
      session.logger?.info(`[shouldStop] troubleshooting: 3+ rounds with diminishing returns`);
      return true;
    }
  }

  // followup_query: stop when latest suggested queries are fully searched,
  // OR forcedSummary, OR 2+ consecutive low-gain searches.
  if (session.playbook === 'followup_query' && session.searchCount >= 1) {
    if (session.forcedSummary) {
      session.logger?.info(`[shouldStop] followup: forced summary`);
      return true;
    }
    if (session.rewriteQueries.length > 0) {
      const allSearched = session.rewriteQueries.every((q) => session.searchQueries.includes(q));
      if (allSearched && (session.searchCount >= 2 || session.consecutiveLowGainCount >= 1)) {
        session.logger?.info(
          `[shouldStop] followup: suggested queries searched + diminishing returns`
        );
        return true;
      }
    }
  }

  // deep_research: stop when latest sub-questions fully searched + diminishing returns,
  // OR saturated.
  if (session.playbook === 'deep_research' && session.searchCount >= 1) {
    if (session.rewriteQueries.length > 0) {
      const allSearched = session.rewriteQueries.every((q) => session.searchQueries.includes(q));
      if (allSearched && session.consecutiveLowGainCount >= 1) {
        session.logger?.info(
          `[shouldStop] deep_research: sub-questions searched + diminishing returns`
        );
        return true;
      }
    }
    if (session.searchCount >= 2 && signals.saturated) {
      session.logger?.info(`[shouldStop] deep_research: search saturated`);
      return true;
    }
  }

  // comparative_analysis: stop when all dimensions saturated, OR all dimensions
  // searched + enrichment phase, OR saturated.
  if (session.playbook === 'comparative_analysis' && session.searchCount >= 1) {
    if (session.discoveredDimensions.length > 0) {
      const allSaturated = session.discoveredDimensions.every(
        (d) => session.dimensionCoverage.get(d)?.saturated
      );
      if (allSaturated) {
        session.logger?.info(
          `[shouldStop] comparative_analysis: all ${session.discoveredDimensions.length} dimensions saturated`
        );
        return true;
      }
      const allSearched = session.discoveredDimensions.every(
        (d) => session.dimensionCoverage.get(d)?.searched
      );
      if (allSearched && session.comparePhase !== 'discovery' && session.searchCount >= 2) {
        session.logger?.info(
          `[shouldStop] comparative_analysis: all dimensions searched, phase=${session.comparePhase}`
        );
        return true;
      }
    }
    if (session.searchCount >= 2 && signals.saturated) {
      session.logger?.info(`[shouldStop] comparative_analysis: search saturated`);
      return true;
    }
  }

  return false;
}
