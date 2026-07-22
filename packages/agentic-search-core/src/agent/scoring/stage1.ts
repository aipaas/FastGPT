// src/agent/scoring/stage1.ts
// Stage 1 sub-query LLM scoring — independent module (design §4.1).
// Wraps subQueryFilter with fire-and-forget async semantics.

import type { ChunkItem } from '../../types/chunk';
import type { LLMProvider } from '../../ports/llm';
import { subQueryFilter } from '../../skills/atomic/chunk_selector';

export interface Stage1ScoringOptions {
  chunks: ChunkItem[];
  userQuery: string;
  subQueries: string[];
  analysis: string;
  llm: LLMProvider;
  keepTopK: number;
  playbook: string;
  maxDocLength: number;
  priorContext: string;
  skipCache: boolean;
  // L2.1 灰度参数
  useDimensionScoring?: boolean;
  missingDimensions?: string[];
}

export async function scoreChunks(options: Stage1ScoringOptions): Promise<ChunkItem[]> {
  const {
    chunks,
    userQuery,
    subQueries,
    analysis,
    llm,
    keepTopK,
    playbook,
    maxDocLength,
    priorContext,
    skipCache,
    useDimensionScoring,
    missingDimensions = []
  } = options;
  const useDim = useDimensionScoring === true && missingDimensions.length > 0;
  const scoreTargets = useDim ? missingDimensions : subQueries;
  const results = await Promise.all(
    scoreTargets.map((q) =>
      subQueryFilter(
        [...chunks],
        userQuery,
        q,
        analysis,
        llm,
        keepTopK,
        playbook,
        maxDocLength,
        priorContext,
        skipCache,
        undefined,
        useDim ? { name: q } : undefined,
        useDim
      )
    )
  );
  const best = new Map<string, number>();
  for (const r of results) {
    for (const c of r) {
      const s = useDim
        ? (c as any).llm_dimension_coverage_score ?? 0
        : (c as any).llm_sub_query_score ?? 0;
      best.set(c.id, Math.max(best.get(c.id) ?? 0, s));
    }
  }
  for (const c of chunks) {
    const s = best.get(c.id);
    if (s !== undefined) {
      if (useDim) (c as any).llm_dimension_coverage_score = s;
      else (c as any).llm_sub_query_score = s;
    }
  }
  const scoreField = useDim ? 'llm_dimension_coverage_score' : 'llm_sub_query_score';
  return chunks
    .filter((c) => best.has(c.id))
    .sort((a: any, b: any) => ((b[scoreField] ?? 0) - (a[scoreField] ?? 0)) as number)
    .slice(0, keepTopK);
}
