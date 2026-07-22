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
import { LLM_DRIVEN_STOP } from '../../config/settings';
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

  // 路径 C 改造 (b)：LLM 决策补搜替代 A2/B1/L1.3 代码逻辑早停
  // 启用条件：AGENTIC_LLM_DRIVEN_STOP=true
  // 启用时：跳过 A2/B1/L1.3 代码逻辑早停，让 LLM 在 reflection 中决策
  //        "Worth more? [STOP/CONTINUE/CHANGE]"，主 LLM 自主决定调 @done 结束
  // 关闭时：保持 0725b 行为（A2 confidence 震荡 / B1 playbook gap / L1.3 维度覆盖早停）
  // AGENTIC_LLM_DRIVEN_STOP 默认 true，可通过 env 设 'false' 关闭
  const llmDrivenStop = LLM_DRIVEN_STOP();

  if (!llmDrivenStop) {
    // A2: confidence 震荡早停判断（代码逻辑，不调 LLM）
    // 由 @assess LLM 输出 0-100 confidence_score 写入 session.confidenceHistory
    // 这里做震荡检测：
    //   - 连续 2 轮 |Δconfidence| < 5 且 confidence >= 70 → 硬停（信息充足，模型稳定）
    //   - 连续 2 轮 |Δconfidence| < 5 且 confidence < 70 → 触发 query_rewrite（搜偏了）
    //   - consecutiveLowConfRewrite >= 2 → 强制 forcedSummary（兜底，由 assess.ts 处理）
    const confHist = session.confidenceHistory;
    if (confHist.length >= 3) {
      const last = confHist[confHist.length - 1];
      const prev = confHist[confHist.length - 2];
      const prevPrev = confHist[confHist.length - 3];
      const delta1 = Math.abs(last - prev);
      const delta2 = Math.abs(prev - prevPrev);
      if (delta1 < 5 && delta2 < 5) {
        if (last >= 70) {
          session.logger?.info(`[shouldStop] A2 confidence stable at ${last} (>=70), early stop`);
          return true;
        }
        // confidence < 70 且震荡 → 触发 rewrite（搜偏了）
        // 由调用方在 rewrite 后清零或累加 consecutiveLowConfRewrite（assess.ts 已处理）
        session.consecutiveLowConfRewrite += 1;
        session.logger?.info(
          `[shouldStop] A2 confidence stale at ${last} (<70), consecutiveLowConfRewrite=${session.consecutiveLowConfRewrite}`
        );
      }
    }

    // Marginal gain collapse: last search found mostly duplicates
    if (session.consecutiveLowGainCount >= 1) return true;

    // B1: playbook 自适应 GAP 标签差异化早停
    // hard_remaining=false 且 confidence>=70 → 硬停（软信息可以由 summary 阶段补足）
    // hard_remaining=true → 必须继续搜（硬信息不能跳过，返回 false 不停）
    // hard_remaining=true 且 consecutiveRewriteSteer>=2 → forcedSummary（A1 兜底已 set forcedSummary，
    //   上面 `if (session.forcedSummary) return true` 已经处理，这里不重复）
    if (session.lastGapStatus) {
      const lastConf = session.confidenceHistory[session.confidenceHistory.length - 1];
      if (!session.lastGapStatus.hard_remaining && lastConf !== undefined && lastConf >= 70) {
        session.logger?.info(
          `[shouldStop] B1 gap soft + confidence ${lastConf}>=70, early stop (soft gap handled by summary)`
        );
        return true;
      }
      if (session.lastGapStatus.hard_remaining) {
        session.logger?.info(
          `[shouldStop] B1 gap hard remaining, continue search (description: ${session.lastGapStatus.description})`
        );
        return false;
      }
    }
  } else {
    // 路径 C：LLM 主导补搜决策，保留基础早停信号
    // consecutiveLowGainCount 仍是基础信号（连续 N 个 chunk 不相关），保留
    if (session.consecutiveLowGainCount >= 1) return true;

    session.logger?.info(
      `[shouldStop] LLM-driven stop mode: skip A2/B1/L1.3, let LLM decide via reflection`
    );
  }

  // Language anomaly suppression — only suppresses the 5-level signals below,
  // NOT hard limits or irrelevant/forcedSummary (aligned with diting-rag-ts nodes.ts:1970-1978)
  if (session.suppressEarlyStop) return false;

  // 路径 C：L1.3 维度覆盖早停也受 llmDrivenStop 控制
  if (!llmDrivenStop) {
    // ── Dimension coverage early-stop / veto (all playbooks, L1.3) ──────────
    // When @query_rewrite has emitted missingDimensions + @assess has judged coverage:
    //   - all covered → STOP (true early-stop, beats fuzzy lacks=0)
    //   - any missing/partial → VETO playbook "info complete" signals below
    //     (lacks=0 / findings>0 / saturated / dualConfirmed / lowInfoGain),
    //     letting only hard limits (maxSearchCalls, consecutiveIrrelevant, forcedSummary)
    //     trigger stop. This prevents premature stop when lacks=0 but dimensions
    //     not actually covered.
    const hasDimensionFramework =
      session.missingDimensions.length > 0 && session.dimensionCoverage.size > 0;
    if (hasDimensionFramework) {
      const tracked = session.missingDimensions;
      const allCovered = tracked.every((dim) => {
        const entry = session.dimensionCoverage.get(dim);
        return entry?.status === 'covered';
      });
      if (allCovered) {
        session.logger?.info(
          `[shouldStop] dimension-aware: all ${tracked.length} dimensions covered`
        );
        return true;
      }
      // Has missing/partial — veto playbook "info complete" signals below.
      // Hard limits above (maxSearchCalls, consecutiveIrrelevant, forcedSummary) already passed.
      session.logger?.info(
        `[shouldStop] dimension-aware: deferring — dimensions not fully covered, veto playbook info-complete signals`
      );
      return false;
    }
  }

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
