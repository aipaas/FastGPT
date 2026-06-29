// src/agent/nodes/reflection.ts
// LLM Reflection — 独立 LLM 评价"值不值继续搜"

import type { ChunkItem } from '../../types/chunk';
import type { LLMMessage, LLMResponse, LLMCallOptions } from '../../types/message';
import type { Logger } from '../../ports/logger';

export const LLM_REFLECTION_PROMPT = `You analyze search results. HARD RULES:
- If overlap > 50%: MUST say STOP. Diminishing returns.
- simple_query with best >= 8 AND >= 3 chunks: MUST say YES/STOP.
- deep_research / comparative_analysis: PARTIAL is normal. Stop only if overlap > 50%.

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
  llm: { chat: (messages: LLMMessage[], options?: LLMCallOptions) => Promise<LLMResponse> },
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
      .map((c) => {
        const llm = c.llm_sub_query_score ?? 0;
        const bge = (c.rerankScore ?? c.score ?? 0) * 10;
        return Math.max(llm, bge);
      })
      .filter((s) => s > 0);
    const bestScore = scores.length > 0 ? Math.max(...scores).toFixed(1) : 'N/A';
    const remaining = maxSearchCalls - searchCount;

    const prompt = LLM_REFLECTION_PROMPT.replace('{playbook}', playbook || 'general')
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

// ============================================================
// Blackboard Brief（对齐 Python _build_progress_guidance）
// ============================================================

/**
 * 判断本次搜索结果是否全部不相关
 *
 * 信号优先级：
 * 1. 优先用 llm_sub_query_score（语义评分，规避短问句/长chunk BGE稀释问题）
 * 2. LLM score 不可用时（STAGE1 未启用的 playbook）回退到 BGE score
 *
 * @param chunks - 搜索返回的 chunks（Stage1 过滤后）
 */
