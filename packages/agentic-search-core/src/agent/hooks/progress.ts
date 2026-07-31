// src/agent/hooks/progress.ts
// Build progress guidance (Blackboard Brief) — independent pure function.
// Migrated from: diting-rag-ts nodes.ts buildProgressGuidance (lines 262-483)
// and transform_context.ts inline buildProgressGuidance.

import type { RequestSession } from '../session';
import { PROGRESS_CONDENSE_START_ROUND, PROGRESS_MINIMAL_START_ROUND } from '../constants';

export function buildProgressGuidance(session: RequestSession): string | null {
  if (session.searchCount === 0 && session.playbook !== 'followup_query') return null;

  // ── Token budget optimization: progressive condensation ──
  if (session.searchCount >= PROGRESS_MINIMAL_START_ROUND) {
    return buildProgressGuidanceMinimal(session);
  }
  if (session.searchCount >= PROGRESS_CONDENSE_START_ROUND) {
    return buildProgressGuidanceCondensed(session);
  }
  return buildProgressGuidanceFull(session);
}

/** Round 1-2: full brief (current behaviour) */
function buildProgressGuidanceFull(session: RequestSession): string {
  const lines: string[] = ['[Blackboard Brief]', ''];

  // Followup handling (no search done yet)
  if (session.searchCount === 0 && session.playbook === 'followup_query') {
    const hasQueries = session.rewriteQueries.length > 0;
    const doneTool = session.searchOnly ? '@done' : '@summary';
    if (hasQueries) {
      lines.push(
        `Search the Suggested Queries above with @search to find new information. If already answered in chat history, call ${doneTool}.`
      );
    } else {
      lines.push(
        `Call ${doneTool} NOW. The answer is in the conversation history. Do NOT search. Do NOT output text — use the ${doneTool} tool.`
      );
    }
    return lines.join('\n');
  }

  // Goal
  if (session.analysis) {
    lines.push(`Goal: ${session.analysis}`);
  }

  // Ad-hoc queries (searched but not in rewrite plan)
  const adhocQueries = session.searchQueries.filter(
    (q) => !session.rewriteQueries.includes(q) && !session.classificationQueries.includes(q)
  );
  if (adhocQueries.length > 0) {
    lines.push(`Ad-hoc: ${adhocQueries.map((q) => `"${q}"`).join(', ')}`);
  }

  // Plan coverage
  if (session.rewriteQueries.length > 0) {
    const searchedSet = new Set(session.searchQueries);
    lines.push('Plan:');
    for (const q of session.rewriteQueries) {
      lines.push(`  ${searchedSet.has(q) ? '✓' : '○'} ${q}`);
    }
  }

  // Progress
  lines.push(
    `Searches: ${session.searchCount}/${session.config.maxSearchCalls}, chunks: ${session.allChunks.length}`
  );

  // Source distribution
  const sourceCounts = new Map<string, number>();
  for (const c of session.allChunks) {
    const src = c.sourceName || c.datasetId || 'unknown';
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
  }
  if (sourceCounts.size > 0) {
    lines.push(`Sources: ${[...sourceCounts.entries()].map(([k, v]) => `${k}(${v})`).join(', ')}`);
  }

  // Findings (from @assess)
  if (session.findings.length > 0) {
    lines.push('Findings:');
    for (const f of session.findings.slice(0, 5)) {
      lines.push(`  • ${f}`);
    }
  }

  // Lacks (from @assess)
  if (session.lacks.length > 0) {
    lines.push(`Missing: ${session.lacks.join(', ')}`);
  }

  // Forced summary
  if (session.forcedSummary) {
    lines.push('⚠ Lacks unchanged for 2 rounds. Call @summary now.');
  }

  // Best score for conditional signals
  // v29-sort-align: 改用混合分（pathC 已写入 llm_sub_query_score = hybrid*10）
  // 与 chunk_selector 排序口径对齐，避免 rerank 高但 listwise 判否的 case 被错误早停
  // 详见 .claude/design/agentic_search_sort_alignment_v2.md 修复 3
  const bestScore =
    session.allChunks.length > 0
      ? Math.max(
          ...session.allChunks.map((c) => {
            const llmScore = (c as any).llm_sub_query_score;
            if (llmScore !== undefined && llmScore > 0) {
              return llmScore / 10; // hybrid*10 → 0-1 区间，与 rerankScore 阈值 0.7 对齐
            }
            return c.rerankScore ?? c.score ?? 0;
          })
        )
      : 0;

  // Relevance warning
  if (session.allChunks.length > 0 && bestScore < 0.3) {
    lines.push('⚠️ RELEVANCE WARNING: All retrieved chunks have very low relevance.');
  }

  // Search Effectiveness: per-query direction scores
  if (session.queryScores && Object.keys(session.queryScores).length > 0) {
    lines.push('Search Effectiveness:');
    for (const [q, info] of Object.entries(session.queryScores)) {
      const label = info.dead
        ? '✗ DEAD'
        : info.avg >= 7
          ? '✓ HIGH'
          : info.avg >= 4
            ? '~ MED'
            : '✗ LOW';
      lines.push(`  ${label} "${q.slice(0, 60)}" → ${info.avg.toFixed(1)}`);
    }
  }

  // Dimension coverage (for comparative_analysis)
  if (session.playbook === 'comparative_analysis' && session.discoveredDimensions.length > 0) {
    lines.push('Dimensions:');
    for (const dim of session.discoveredDimensions) {
      const cov = session.dimensionCoverage.get(dim);
      const mark = cov?.saturated ? '✓✓' : cov?.searched ? '✓' : '○';
      lines.push(`  ${mark} ${dim}`);
    }
  }

  // ── Conditional decision guidance (aligned with diting-rag-ts nodes.ts:346-446) ──
  lines.push('');

  const SIMPLE_QUERY_HIGH_SCORE = 0.7;
  const SIMPLE_QUERY_OVERLAP_THRESHOLD = 0.7;

  // Signal 1: High-relevance results found → STOP (simple_query only, per original nodes.ts:346-369)
  if (session.playbook === 'simple_query' && bestScore >= SIMPLE_QUERY_HIGH_SCORE) {
    lines.push(`⚡ STOP SEARCHING. High-relevance results found (best: ${bestScore.toFixed(3)}).`);
    if (session.searchOnly) {
      lines.push('→ Search complete. Make no more tool calls. Call @done.');
    } else {
      lines.push('→ You MUST call @summary NOW. Do NOT search again.');
    }
    return lines.join('\n');
  }

  // Signal 2: Search space saturated → STOP
  if (session.lastSearchOverlap >= SIMPLE_QUERY_OVERLAP_THRESHOLD) {
    const pct = Math.round(session.lastSearchOverlap * 100);
    lines.push(`⚡ STOP SEARCHING. Search space saturated (${pct}% overlap).`);
    if (session.searchOnly) {
      lines.push('→ Search complete. Make no more tool calls. Call @done.');
    } else {
      lines.push('→ You MUST call @summary NOW with what you have.');
    }
    return lines.join('\n');
  }

  // Signal 3: Comparative analysis — dimension coverage
  if (session.playbook === 'comparative_analysis' && session.discoveredDimensions.length > 0) {
    const untouchedDims = session.discoveredDimensions.filter(
      (d) => !session.dimensionCoverage.get(d)?.searched
    );
    const shallowDims = session.discoveredDimensions.filter((d) => {
      const cov = session.dimensionCoverage.get(d);
      return cov?.searched && !cov?.saturated;
    });
    const allSaturated = session.discoveredDimensions.every(
      (d) => session.dimensionCoverage.get(d)?.saturated
    );

    if (untouchedDims.length > 0) {
      lines.push(
        `→ Next: Search ${untouchedDims.length} untouched dimension(s): ${untouchedDims.join(', ')}.`
      );
    } else if (shallowDims.length > 0) {
      lines.push(
        `→ All dimensions touched, but ${shallowDims.length} lack depth. Use @query_rewrite.`
      );
    } else if (allSaturated) {
      lines.push('All dimensions saturated. → Call @summary/@done.');
    }
    return lines.join('\n');
  }

  // ── Rewrite guard + diversity guidance ──
  if (session.rewriteDriftWarned && !session.searchQueries.includes(session.question)) {
    lines.push(
      '⚠️ Rewrite may have drifted. Consider searching original query for broader recall.'
    );
  }
  if (session.consecutiveSameDirection >= 1 && session.searchCount >= 2) {
    lines.push(
      '⚠️ Same search direction as last round. Try a DIFFERENT ANGLE (synonyms, opposite perspective, different language).'
    );
  }

  // Default: no strong stop signal — give balanced decision guidance
  lines.push('Compare the Goal/Plan against collected chunks. Identify gaps.');
  lines.push('All aspects covered → call @summary/@done.');
  lines.push(
    'Gaps remain → @search with adjusted queries, or @query_rewrite if direction is wrong.'
  );

  return lines.join('\n');
}

/** Round 3-4: condensed brief — remove Sources, truncate Plan to 5, collapse Findings/Lacks */
function buildProgressGuidanceCondensed(session: RequestSession): string {
  const lines: string[] = ['[Blackboard Brief]', ''];

  if (session.analysis) {
    lines.push(`Goal: ${session.analysis}`);
  }

  // Plan coverage (truncated)
  if (session.rewriteQueries.length > 0) {
    const searchedSet = new Set(session.searchQueries);
    const pending = session.rewriteQueries.filter((q) => !searchedSet.has(q));
    lines.push(
      `Plan: ${session.rewriteQueries.filter((q) => searchedSet.has(q)).length}/${session.rewriteQueries.length} searched`
    );
    if (pending.length > 0) {
      lines.push(
        `  Pending: ${pending.slice(0, 5).join(', ')}${pending.length > 5 ? ` +${pending.length - 5}` : ''}`
      );
    }
  }

  lines.push(
    `Searches: ${session.searchCount}/${session.config.maxSearchCalls}, chunks: ${session.allChunks.length}`
  );

  // Best scores summary
  // v29-sort-align: 改用混合分（llm_sub_query_score / 10），与 chunk_selector 排序口径对齐
  const bestScore =
    session.allChunks.length > 0
      ? Math.max(
          ...session.allChunks.map((c) => {
            const llmScore = (c as any).llm_sub_query_score;
            if (llmScore !== undefined && llmScore > 0) return llmScore / 10;
            return c.rerankScore ?? c.score ?? 0;
          })
        )
      : 0;
  if (bestScore >= 0.7) {
    lines.push(`Best score: ${bestScore.toFixed(3)} ⚡`);
  } else if (bestScore < 0.3 && session.allChunks.length > 0) {
    lines.push(`⚠️ Best score: ${bestScore.toFixed(3)} — very low relevance`);
  }

  // Findings/Lacks summary
  if (session.findings.length > 0 || session.lacks.length > 0) {
    lines.push(
      `Findings: ${session.findings.length}, Lacks: ${session.lacks.length}${session.forcedSummary ? ' ⚠ forced' : ''}`
    );
  }

  // Stop signals (condensed)
  const SIMPLE_QUERY_HIGH_SCORE = 0.7;
  const SIMPLE_QUERY_OVERLAP_THRESHOLD = 0.7;
  if (session.playbook === 'simple_query' && bestScore >= SIMPLE_QUERY_HIGH_SCORE) {
    lines.push('⚡ STOP — high relevance found. Call @summary/@done.');
    return lines.join('\n');
  }
  if (session.lastSearchOverlap >= SIMPLE_QUERY_OVERLAP_THRESHOLD) {
    lines.push(
      `⚡ STOP — ${Math.round(session.lastSearchOverlap * 100)}% overlap. Call @summary/@done.`
    );
    return lines.join('\n');
  }

  lines.push('');
  lines.push('Covered? → @summary/@done. Gaps? → @search or @query_rewrite.');
  return lines.join('\n');
}

/** Round 5+: minimal brief — just progress + decision */
function buildProgressGuidanceMinimal(session: RequestSession): string {
  const lines: string[] = ['[Blackboard Brief]', ''];

  lines.push(
    `Sc: ${session.searchCount}/${session.config.maxSearchCalls}, Ch: ${session.allChunks.length}`
  );

  const bestScore =
    session.allChunks.length > 0
      ? Math.max(
          ...session.allChunks.map((c) => {
            const llmScore = (c as any).llm_sub_query_score;
            if (llmScore !== undefined && llmScore > 0) return llmScore / 10;
            return c.rerankScore ?? c.score ?? 0;
          })
        )
      : 0;
  if (bestScore >= 0.7 && session.playbook === 'simple_query') {
    lines.push(`⚡ Best: ${bestScore.toFixed(2)} → STOP. Call @summary/@done NOW.`);
    return lines.join('\n');
  }
  if (session.lastSearchOverlap >= 0.7) {
    lines.push('⚡ Saturated → STOP. Call @summary/@done.');
    return lines.join('\n');
  }
  if (session.forcedSummary) {
    lines.push('⚠ Forced summary → Call @summary/@done.');
    return lines.join('\n');
  }

  if (session.lacks.length > 0) {
    lines.push(`Lacks: ${session.lacks.slice(0, 3).join(', ')}`);
  }
  lines.push('Sufficient? → @summary/@done. Need more? → @search.');
  return lines.join('\n');
}
