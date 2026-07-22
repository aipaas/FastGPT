// src/skills/expertise/assess.ts
// Assess Skill — pure domain logic for evaluating search progress.
// Per-request state (prevLacksKey, findings, lacks) stays on RequestSession;
// this skill is stateless and reusable across requests.
//
// A1 (2026-07-23): lacks 比对从字符串全等升级为 embedding 余弦相似度 + L2 模长跟踪。
// - 余弦 > 0.95 → forcedSummary（语义陷入局部最优，硬停）
// - 模长连续 2 轮不降反升 → 触发 query_rewrite（搜偏了）
// - consecutiveRewriteSteer >= 2 → forcedSummary（rewrite 死循环兜底）
// 旧的 sorted-join 全等比对作为 embedding 不可用时的 fallback 保留。

import type { EmbeddingProvider } from '../../ports/embedding';
import { cosineSim, l2Norm } from '../../utils/text';

export interface AssessResult {
  /** Whether the agent should stop searching and call @summary now. */
  forcedSummary: boolean;
  /** Whether the agent should call @query_rewrite (搜偏了，要改写不要继续搜). */
  triggerRewrite: boolean;
  /** Updated lacks-key for session.prevLacksKey (legacy fallback path). */
  nextLacksKey: string;
  /** Updated lacks embedding (null when embed provider unavailable or lacks empty). */
  nextLacksEmbedding: number[] | null;
  /** Updated lacks L2 norm (null when embed provider unavailable or lacks empty). */
  nextLacksNorm: number | null;
  /** Updated consecutiveRewriteSteer counter. */
  nextConsecutiveRewriteSteer: number;
}

/** 语义相似度阈值：>0.95 视为 lacks 语义陷入局部最优，硬停。 */
export const LACKS_SEMANTIC_SIMILARITY_THRESHOLD = 0.95;
/** rewrite 死循环兜底阈值：连续 2 次 rewrite 后 lacks 仍不收敛则硬停。 */
export const REWRITE_STEER_MAX = 2;
/** lacks 模长显著下降比例：本轮 < 上轮 * 0.9 视为有进展，清零 rewrite 计数器。 */
const LACKS_NORM_PROGRESS_RATIO = 0.9;

/**
 * A1: lacks 语义哈希去重 + 模长跟踪 + rewrite 死循环兜底.
 *
 * 当 embedProvider 可用时，走 embedding 余弦 + 模长逻辑；
 * 不可用时回退到旧的 sorted-join 全等比对（兼容现有部署）。
 *
 * forcedSummary 触发条件（任一）：
 *   1. 余弦相似度 > 0.95（语义陷入局部最优）
 *   2. consecutiveRewriteSteer >= 2（rewrite 死循环兜底）
 *
 * triggerRewrite 触发条件（且不 forcedSummary）：
 *   - 连续 2 轮 lacks 模长不降反升（搜偏了）
 *
 * 进展清零：本轮 lacks 模长 < 上轮 * 0.9（显著下降）→ consecutiveRewriteSteer = 0
 */
export async function evaluateAssess(
  lacks: string[],
  session: {
    prevLacksKey: string;
    prevLacksEmbedding?: number[] | null;
    prevLacksNorm?: number | null;
    consecutiveRewriteSteer?: number;
  },
  embedProvider?: EmbeddingProvider
): Promise<AssessResult> {
  const nextKey = [...lacks].sort().join('||');

  // 无 lacks：直接清零，不触发任何动作
  if (lacks.length === 0) {
    return {
      forcedSummary: false,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: null,
      nextLacksNorm: null,
      nextConsecutiveRewriteSteer: 0
    };
  }

  // 无 embedProvider：回退旧路径（字符串全等 → forcedSummary）
  if (!embedProvider) {
    const forcedSummary = !!session.prevLacksKey && session.prevLacksKey === nextKey;
    return {
      forcedSummary,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: null,
      nextLacksNorm: null,
      nextConsecutiveRewriteSteer: session.consecutiveRewriteSteer ?? 0
    };
  }

  // 走 embedding 路径：本轮 lacks 拼成一个文本（每条一行）求 embedding
  const lacksText = lacks.join('\n');
  let embedding: number[] | null = null;
  try {
    const result = await embedProvider.embed([lacksText]);
    if (result.vectors && result.vectors.length > 0) {
      embedding = result.vectors[0];
    }
  } catch {
    // embedding 调用失败：回退旧路径
    const forcedSummary = !!session.prevLacksKey && session.prevLacksKey === nextKey;
    return {
      forcedSummary,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: null,
      nextLacksNorm: null,
      nextConsecutiveRewriteSteer: session.consecutiveRewriteSteer ?? 0
    };
  }

  if (!embedding) {
    const forcedSummary = !!session.prevLacksKey && session.prevLacksKey === nextKey;
    return {
      forcedSummary,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: null,
      nextLacksNorm: null,
      nextConsecutiveRewriteSteer: session.consecutiveRewriteSteer ?? 0
    };
  }

  const norm = l2Norm(embedding);
  const prevEmbedding = session.prevLacksEmbedding ?? null;
  const prevNorm = session.prevLacksNorm ?? null;
  const prevSteer = session.consecutiveRewriteSteer ?? 0;

  // 首轮：无 prevEmbedding，只记录当前状态，不触发任何动作
  if (!prevEmbedding || prevNorm == null) {
    return {
      forcedSummary: false,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: embedding,
      nextLacksNorm: norm,
      nextConsecutiveRewriteSteer: 0
    };
  }

  // 计算与上轮的余弦相似度
  const sim = cosineSim(embedding, prevEmbedding);

  // 进展判断：本轮模长 < 上轮 * 0.9 视为有进展，清零 rewrite 计数器
  const hasProgress = norm < prevNorm * LACKS_NORM_PROGRESS_RATIO;
  const nextSteer = hasProgress ? 0 : prevSteer;

  // 死循环兜底：rewrite 2 次仍不收敛 → forcedSummary
  if (nextSteer >= REWRITE_STEER_MAX) {
    return {
      forcedSummary: true,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: embedding,
      nextLacksNorm: norm,
      nextConsecutiveRewriteSteer: nextSteer
    };
  }

  // 余弦 > 0.95 → 语义陷入局部最优，硬停
  if (sim > LACKS_SEMANTIC_SIMILARITY_THRESHOLD) {
    return {
      forcedSummary: true,
      triggerRewrite: false,
      nextLacksKey: nextKey,
      nextLacksEmbedding: embedding,
      nextLacksNorm: norm,
      nextConsecutiveRewriteSteer: nextSteer
    };
  }

  // 模长连续 2 轮不降反升 → 触发 query_rewrite
  // 即：本轮模长 >= 上轮 且 上轮模长也 >= 上上轮（prevNorm >= prevPrevNorm）。
  // 当前只能感知"本轮 >= 上轮"，"上轮 >= 上上轮"需调用方在 session 里维护。
  // 简化：本轮 >= 上轮 且 无进展 → 触发 rewrite，nextSteer++
  const normRising = norm >= prevNorm;
  let triggerRewrite = false;
  let finalSteer = nextSteer;
  if (normRising && !hasProgress) {
    triggerRewrite = true;
    finalSteer = nextSteer + 1;
  }

  return {
    forcedSummary: false,
    triggerRewrite,
    nextLacksKey: nextKey,
    nextLacksEmbedding: embedding,
    nextLacksNorm: norm,
    nextConsecutiveRewriteSteer: finalSteer
  };
}
