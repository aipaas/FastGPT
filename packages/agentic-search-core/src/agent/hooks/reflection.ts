// src/agent/hooks/reflection.ts
// LLM Reflection — evaluates search result quality after each search round.
// Fire-and-forget async call, result injected via transformContext next turn.

import type { ChunkItem } from '../../types/chunk';
import type { LLMProvider } from '../../ports/llm';
import type { Logger } from '../../ports/logger';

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

Output exactly 3 lines:
Useful? [YES/NO/PARTIAL] — best={best_score}, {total_count} total chunks
Worth more? [STOP/CONTINUE/CHANGE] — overlap {overlap}%, {remaining}r left
On track? [OK/ADJUST]`;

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
  logger?: Logger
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

    const prompt = PROMPT.replace('{playbook}', playbook || 'general')
      .replace('{analysis}', analysis?.slice(0, 200) || 'No analysis.')
      .replace('{count}', String(newChunks.length))
      .replace('{total_count}', String(allChunks.length))
      .replace('{best_score}', bestScore)
      .replace('{overlap}', String(Math.round(lastSearchOverlap * 100)))
      .replace('{remaining}', String(remaining))
      .replace('{snippets}', snippets)
      .replace('{question}', question);

    const response = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.0,
      maxTokens: 256
    });
    const insight = response.content.trim();
    if (!insight) return '';
    logger?.debug(`[LLM Reflection] ${insight.replace(/\n/g, ' | ')}`);
    return insight;
  } catch {
    return '';
  }
}
