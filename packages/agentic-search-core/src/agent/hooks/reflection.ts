// src/agent/hooks/reflection.ts
// LLM Reflection — evaluates search result quality after each search round.
// Fire-and-forget async call, result injected via transformContext next turn.

import type { ChunkItem } from '../../types/chunk';
import type { LLMProvider } from '../../ports/llm';
import type { Logger } from '../../ports/logger';
import type { RequestSession } from '../session';

const PROMPT = `You analyze search results. HARD RULES (apply in order):
	- If overlap > 50%: MUST say STOP. Diminishing returns. (all playbooks)
	- If total_chunks > 10 AND best_score >= 8: MUST say YES/STOP even if overlap is low. (information saturation, all playbooks)
	- simple_query with best >= 8 AND >= 3 chunks: MUST say YES/STOP.
	- deep_research / comparative_analysis: PARTIAL is normal when overlap ≤ 50% AND total_chunks ≤ 10. But once saturation triggers (total_chunks > 10 with best ≥ 8), STOP like any other playbook.

Playbook: {playbook}
Goal: {analysis}

Results ({count} new, {total_count} total, best {best_score}, overlap {overlap}%, {remaining}r left):
{snippets}

Question: {question}

Tracked dimensions: {dimensions}

Output exactly 4 lines:
Useful? [YES/NO/PARTIAL] — best={best_score}, {total_count} total chunks
Worth more? [STOP/CONTINUE/CHANGE] — overlap {overlap}%, {remaining}r left
On track? [OK/ADJUST]
Missing dimensions? [none|comma-separated list of tracked dimensions still not covered]`;

export async function buildLLMReflection(
  llm: LLMProvider,
  newChunks: ChunkItem[],
  allChunks: ChunkItem[],
  question: string,
  lastSearchOverlap: number,
  searchCount: number,
  maxSearchCalls: number,
  analysis: string,
  playbook: string,
  logger?: Logger,
  session?: RequestSession
): Promise<string> {
  if (newChunks.length === 0 && allChunks.length === 0) return '';
  try {
    const snippets =
      newChunks.length > 0
        ? newChunks
            .slice(0, 3)
            .map((c, i) => `[new-${i + 1}] ${(c.content || '').slice(0, 120).replace(/\n/g, ' ')}`)
            .join('\n')
        : '(No new chunks survived this round)';

    const scores = allChunks
      .map((c) => Math.max(c.llm_sub_query_score ?? 0, (c.rerankScore ?? c.score ?? 0) * 10))
      .filter((s) => s > 0);
    const bestScore = scores.length > 0 ? Math.max(...scores).toFixed(1) : 'N/A';
    const remaining = maxSearchCalls - searchCount;

    const trackedDims = session?.missingDimensions ?? [];
    const dimensionsLine = trackedDims.length > 0 ? trackedDims.join(', ') : '(none tracked)';

    const prompt = PROMPT.replace('{playbook}', playbook || 'general')
      .replace('{analysis}', analysis?.slice(0, 200) || 'No analysis.')
      .replace('{count}', String(newChunks.length))
      .replace('{total_count}', String(allChunks.length))
      .replace('{best_score}', bestScore)
      .replace('{overlap}', String(Math.round(lastSearchOverlap * 100)))
      .replace('{remaining}', String(remaining))
      .replace('{snippets}', snippets)
      .replace('{question}', question)
      .replace('{dimensions}', dimensionsLine);

    const _t0 = Date.now();
    const response = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.0,
      maxTokens: 256
    });
    const _elapsed = Date.now() - _t0;
    logger?.debug(
      `[Reflection] event=llm_done elapsed=${_elapsed}ms new=${newChunks.length} total=${allChunks.length} best=${bestScore} overlap=${Math.round(lastSearchOverlap * 100)}`
    );
    const insight = response.content.trim();
    if (!insight) return '';

    // L4.1: parse "Missing dimensions? [none|list]" line and write to session.dimensionCoverage
    if (session && trackedDims.length > 0) {
      const missingLine = insight
        .split('\n')
        .find((l) => l.toLowerCase().startsWith('missing dimensions?'));
      if (missingLine) {
        // Strip the "[...]" or "?" prefix to get the raw list content.
        // Use `||` (not `??`) so empty-string from split(']')[1] falls back to
        // split('?')[1] — otherwise "Missing dimensions? [a, b]" yields "" and
        // the dimensions are silently dropped.
        const afterBracket = (missingLine.split(']')[1] || missingLine.split('?')[1] || '').trim();
        const raw = afterBracket.toLowerCase();
        if (raw && raw !== 'none' && raw !== '[none]') {
          // Normalize: strip surrounding brackets, split on comma/Chinese comma.
          const cleaned = raw.replace(/[[\]]/g, '');
          const candidates = cleaned
            .split(/[,\uFF0C]/)
            .map((d) => d.trim())
            .filter((d) => d.length > 0);
          // Fuzzy match against trackedDims: tolerate singular/plural and
          // case differences (LLM often outputs "deployment modes" when
          // tracked has "deployment mode"). Use lowercase + strip trailing 's'.
          const normalize = (s: string) => s.toLowerCase().replace(/s$/, '').trim();
          const trackedNormalized = new Map(trackedDims.map((d) => [normalize(d), d]));
          const missingDims: string[] = [];
          for (const cand of candidates) {
            const norm = normalize(cand);
            const match = trackedNormalized.get(norm);
            if (match) missingDims.push(match);
          }
          for (const dim of missingDims) {
            const existing = session.dimensionCoverage.get(dim);
            if (existing?.status !== 'covered') {
              session.dimensionCoverage.set(dim, {
                ...(existing ?? {}),
                status: 'missing'
              });
            }
          }
          if (missingDims.length > 0) {
            logger?.debug(
              `[reflection] missing dimensions: ${missingDims.join(', ')} → marked missing`
            );
          }
        }
      }
    }

    logger?.debug(`[LLM Reflection] ${insight.replace(/\n/g, ' | ')}`);
    return insight;
  } catch {
    return '';
  }
}
