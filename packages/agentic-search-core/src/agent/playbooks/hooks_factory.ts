// src/agent/playbooks/hooks_factory.ts
// Playbook-specific hooks. All early-stop via beforeToolCall.block + afterToolCall.terminate.

import type { RequestSession } from '../session';
import { createTransformContext } from '../hooks/transform_context';
import { createBeforeToolCall } from '../hooks/before_tool_call';
import { convertToLlm } from '../hooks/convert_to_llm';
import {
  handleSearchResult,
  handleDoneResult,
  handleRewriteResult,
  compositeScore
} from '../hooks/after_tool_call';
import { REWRITE_GUARD_SIMILARITY } from '../constants';
import { isSimilarQuery } from '../../utils/text';
import { buildLLMReflection } from '../hooks/reflection';
import { subQueryFilter, STAGE1_ENABLED_PLAYBOOKS } from '../../skills/atomic/chunk_selector';
import type { ChunkItem } from '../../types/chunk';
import { acquireSemaphore, releaseSemaphore } from '../scoring/semaphore';
import type { SkillBundle } from '../skills';
import type { AgenticSearchProviders } from '../../ports/agentic';
import { FAST_STOP } from '../../utils/constants';
import { LLM_DRIVEN_SELECTOR } from '../../config/settings';

/**
 * Fast-stop check: when N+ high-scoring unique chunks accumulated, emit STOP
 * without calling LLM reflection. Reflection's LLM call gets queued behind the
 * 15-permit scoring semaphore, delaying STOP by 30s+ (see demo.ts.searchonly.log:
 * round-1 reflection returned 33s late). Awaiting scoringPromise first also
 * ensures llm_sub_query_score is populated so bestScore is accurate.
 *
 * Only enabled for simple_query: single-answer scenarios where N high-score
 * chunks reliably indicate the answer is found. For troubleshooting /
 * deep_research / comparative_analysis, high-score count ≠ coverage (e.g. 3
 * high-score chunks may all cover "solution" but miss "symptom"/"cause"), so
 * LLM reflection's analysis-based coverage judgment is still required.
 *
 * Returns STOP text when threshold met, '' otherwise.
 */
function checkFastStop(session: RequestSession): string {
  if (session.playbook !== 'simple_query') return '';
  const threshold = FAST_STOP.LLM_THRESHOLD;
  const minCandidates = FAST_STOP.MIN_CANDIDATES;
  // allChunks is already deduplicated; llm_sub_query_score is MAX across queries
  const highScoreChunks = session.allChunks.filter(
    (c) => (c.llm_sub_query_score ?? 0) >= threshold
  );
  if (highScoreChunks.length >= minCandidates) {
    const best = Math.max(...highScoreChunks.map((c) => c.llm_sub_query_score ?? 0));
    return (
      `Useful? [YES] — best=${best.toFixed(1)}, ${session.allChunks.length} total chunks\n` +
      `Worth more? [STOP] — ${highScoreChunks.length} high-score candidates (≥${threshold})\n` +
      `On track? [OK]`
    );
  }
  // v29g-p1 (2026-08-01): Top-1 dual-confirmed fast-stop.
  // 当 top 1 chunk 同时满足 rerankScore ≥ RERANK_THRESHOLD 且 llm_sub_query_score ≥ LLM_THRESHOLD 时
  // 视为 dual-confirmed，直接 STOP。避免 easy case 跑多轮引入排序噪声。
  // 触发条件：AGENTIC_FAST_STOP_DUAL_CONFIRMED=true（默认 true）
  // 阈值：RERANK_THRESHOLD=0.95，LLM_THRESHOLD 复用 FAST_STOP.LLM_THRESHOLD=8
  const dualConfirmedEnabled =
    (process.env.AGENTIC_FAST_STOP_DUAL_CONFIRMED ?? 'true').toLowerCase() === 'true';
  if (dualConfirmedEnabled && session.allChunks.length > 0) {
    const ranked = [...session.allChunks].sort(
      (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
    );
    const top1 = ranked[0];
    const top1Rerank = top1?.rerankScore ?? top1?.score ?? 0;
    const top1Llm = top1?.llm_sub_query_score ?? 0;
    const rerankThreshold =
      parseFloat(process.env.AGENTIC_FAST_STOP_RERANK_THRESHOLD ?? '0.95') || 0.95;
    if (top1Rerank >= rerankThreshold && top1Llm >= threshold) {
      return (
        `Useful? [YES] — top1 rerank=${top1Rerank.toFixed(2)}, llm=${top1Llm.toFixed(1)}\n` +
        `Worth more? [STOP] — top-1 dual-confirmed (rerank≥${rerankThreshold}, llm≥${threshold})\n` +
        `On track? [OK]`
      );
    }
  }
  return '';
}

export interface HooksBundle {
  transformContext: ReturnType<typeof createTransformContext>;
  beforeToolCall: ReturnType<typeof createBeforeToolCall>;
  afterToolCall: (ctx: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>;
  convertToLlm: (messages: Array<Record<string, unknown>>) => Array<Record<string, unknown>>;
  setAgent: (agent: any) => void;
}

export function createHooks(
  session: RequestSession,
  _skills?: SkillBundle,
  _providers?: AgenticSearchProviders
): HooksBundle {
  const baseTransform = createTransformContext(session);
  const baseBeforeTool = createBeforeToolCall(session);

  return {
    transformContext: baseTransform,

    beforeToolCall: baseBeforeTool,

    afterToolCall: async (ctx: Record<string, unknown>) => {
      const toolName = ctx.toolCall
        ? ((ctx.toolCall as Record<string, unknown>).name as string)
        : '';
      const args = (ctx.args || {}) as Record<string, unknown>;

      if (toolName === 'search') {
        const result = ctx.result as Record<string, unknown> | undefined;
        const chunks =
          ((result?.details as Record<string, unknown>)?.chunks as
            | Array<Record<string, unknown>>
            | undefined) || [];
        // Use the STANDARDIZED queries from the tool's details if available
        // (the search tool applies synonym dict normalization). Fall back to
        // args for non-tool-based searches (plan_executor, etc.)
        const queries =
          ((result?.details as Record<string, unknown>)?.queries as string[] | undefined) ||
          (args?.query ? [args.query as string] : (args?.queries as string[]) || []);
        const isError = !!ctx.isError;

        // ── Execution path: record @search call with details ──
        const queryPreview = queries
          .slice(0, 3)
          .map((q: string) => `"${q.length > 40 ? q.slice(0, 40) + '…' : q}"`)
          .join(',');
        const more = queries.length > 3 ? `+${queries.length - 3}` : '';
        session.executionPath.push(`@search(${queryPreview}${more}) → ${chunks.length}c`);

        // ── UI events: push to session for runner to drain (skip blocked/errored calls) ──
        if (!isError) {
          session.pendingUiEvents.push({
            step: 'searching',
            extra: { queries: queries.length > 0 ? queries : [(args?.query as string) || ''] }
          });
          session.pendingUiEvents.push({
            step: 'search_done',
            extra: { chunkCount: chunks.length }
          });
        }

        handleSearchResult(
          session,
          chunks as unknown as Parameters<typeof handleSearchResult>[1],
          queries
        );

        // LanguageTracker: record search (per query, aligned with diting-rag-ts nodes.ts:1341-1345)
        if (session.languageTracker) {
          for (const q of queries) {
            session.languageTracker.recordSearch(
              q,
              chunks as unknown as Parameters<typeof handleSearchResult>[1]
            );
          }
        }

        // Direction effectiveness: per-query score aggregation for progress guidance
        const typedChunks = chunks as unknown as ChunkItem[];
        for (const q of queries) {
          const scores = typedChunks
            .map((c: any) => c.llm_sub_query_score ?? 0)
            .filter((s: number) => s > 0);
          const avg =
            scores.length > 0
              ? scores.reduce((a: number, b: number) => a + b, 0) / scores.length
              : 0;
          const max = scores.length > 0 ? Math.max(...scores) : 0;
          session.queryScores[q] = { avg, max, dead: avg < 2 && max < 5 };
        }

        // ── Fire-and-forget: async LLM scoring ───────────────
        if (
          STAGE1_ENABLED_PLAYBOOKS.has(session.playbook) &&
          chunks.length > 0 &&
          session.providers.llm
        ) {
          const newChunks = chunks as unknown as ChunkItem[];
          const selectorCfg = session.chunkSelectorCfg;
          if (selectorCfg?.getConfig) {
            const cfg = selectorCfg.getConfig();
            if (cfg?.useLLMSubQuery) {
              // 路径 C 改造：LLM_DRIVEN_SELECTOR=true 时跳过 per-chunk scoring，
              // 由 chunk_selector 路径 C 一次性 listwise 排序替代。
              // 收益：单 case LLM 调用从 ~89 次（subQueries × chunks）→ 1 次（listwise），
              // 耗时从 ~100s → ~5s。llm_sub_query_score 不再预填，路径 C 走 listwise_score。
              if (LLM_DRIVEN_SELECTOR()) {
                session.logger?.debug(
                  `[hooks_factory] event=scoring_skipped reason=llm_driven_selector action=listwise_path_c chunks=${newChunks.length}`
                );
              } else {
                // v27-B: 修复 useDimensionScoring=true 但 missingDimensions 空时跳过 LLM 打分的 bug
                // 之前：useDimScoring=true && !hasDims 直接 skip LLM scoring，导致 1630 个 chunk
                // 全部 llm_score=undefined（v26 日志），chunk_selector stage1 高分判断失效
                // 修复：fallback 到 generic 0-10 模式（用 queries 作为 scoreTargets），
                // 让所有 chunk 都获得 llm_sub_query_score，stage1 高分判断和 dynamicExpand 生效
                const useDimScoring = cfg.useDimensionScoring === true;
                const hasDims = session.missingDimensions.length > 0;
                const effectiveUseDim = useDimScoring && hasDims;
                const effectiveScoreTargets = effectiveUseDim
                  ? [...session.missingDimensions]
                  : queries;

                if (useDimScoring && !hasDims) {
                  session.logger?.debug(
                    `[async scoring] useDimensionScoring=true but missingDimensions empty → fallback to generic 0-10 scoring with queries`
                  );
                }

                // Fire-and-forget: score only NEW unscored chunks
                session.scoringPromise = (async () => {
                  try {
                    const typedChunks = newChunks as (ChunkItem & {
                      llm_sub_query_score?: number;
                      llm_dimension_coverage_score?: number;
                    })[];
                    const unscored = typedChunks.filter((c) =>
                      effectiveUseDim
                        ? c.llm_dimension_coverage_score === undefined
                        : c.llm_sub_query_score === undefined
                    );

                    if (unscored.length > 0) {
                      await Promise.all(
                        effectiveScoreTargets.map(async (qOrDim: string) => {
                          await acquireSemaphore();
                          try {
                            await subQueryFilter(
                              [...unscored],
                              session.question,
                              qOrDim,
                              session.analysis,
                              session.providers.llm,
                              (cfg.llmSubQueryKeepTopK as number) || 12,
                              session.playbook,
                              (cfg.maxDocLength as number) || 2000,
                              session.priorContext,
                              false,
                              session.synonymDict,
                              effectiveUseDim ? { name: qOrDim } : undefined,
                              effectiveUseDim
                            );
                          } finally {
                            releaseSemaphore();
                          }
                        })
                      );
                    }
                    // ── LLM as Reranker: keep all chunks, sort by quality ──
                    const before = session.allChunks.length;
                    const anchorIds = session.anchorChunkIds;

                    session.allChunks = session.allChunks.filter(
                      (c: ChunkItem) => anchorIds.has(c.id) || compositeScore(c) > 0.1
                    );
                    session.allChunks.sort((a: ChunkItem, b: ChunkItem) => {
                      const aAnchor = anchorIds.has(a.id) ? 2 : 0;
                      const bAnchor = anchorIds.has(b.id) ? 2 : 0;
                      return bAnchor + compositeScore(b) - (aAnchor + compositeScore(a));
                    });
                    if (session.allChunks.length < before) {
                      session.logger?.debug(
                        `[async scoring] removed ${before - session.allChunks.length} dead chunks, kept ${session.allChunks.length}`
                      );
                    }
                    session.scoringReady = true;
                  } catch (e) {
                    session.logger?.warn(
                      `[async scoring] failed: ${e instanceof Error ? e.message : String(e)}`
                    );
                  }
                })();
              }
            }
          }
        }

        // ── Fire-and-forget: LLM Reflection ────────────────
        session.reflectionPromise = (async () => {
          try {
            // Await scoring first so llm_sub_query_score is populated (accurate
            // bestScore) and the reflection LLM call doesn't queue behind the
            // 15-permit scoring semaphore.
            if (session.scoringPromise) {
              try {
                await session.scoringPromise;
              } catch {}
            }

            // Fast-stop: skip LLM reflection when N+ high-score candidates exist
            const fastStopText = checkFastStop(session);
            let text: string;
            if (fastStopText) {
              text = fastStopText;
              session.logger?.debug(
                `[Reflection] fast-stop: ${FAST_STOP.MIN_CANDIDATES}+ candidates ≥${FAST_STOP.LLM_THRESHOLD} → SKIP LLM reflection`
              );
            } else {
              text = await buildLLMReflection(
                session.providers.llm,
                session.lastSearchChunks,
                session.allChunks,
                session.question,
                session.lastSearchOverlap,
                session.searchCount,
                session.config.maxSearchCalls,
                session.analysis,
                session.playbook,
                session.logger,
                session
              );
            }
            if (text) {
              session.reflectionText = text;
              // Reflection says STOP → 根据 dimensionCoverage 分叉（设计 4.3）：
              //   - missing/partial 维度存在 → 注入 @query_rewrite(missing dimensions)
              //     引导 agent 针对缺失维度补搜，避免直接 @done 导致答案不完整
              //   - 所有维度 covered 或无维度框架 → @done/@summary 正常停止
              // 这避免 LLM 在 missing 维度尚存时仍走 @done，是 4.3 的核心。
              if (text.includes('STOP')) {
                const agent = (session as any)._agent;
                if (agent?.steer) {
                  // 检查 dimensionCoverage 是否有 missing/partial 维度
                  const hasMissingDims =
                    session.missingDimensions.length > 0 &&
                    session.dimensionCoverage.size > 0 &&
                    session.missingDimensions.some((dim) => {
                      const entry = session.dimensionCoverage.get(dim);
                      return entry?.status === 'missing' || entry?.status === 'partial';
                    });

                  if (hasMissingDims) {
                    // 4.3 分叉 A：missing/partial 存在 → 引导 @query_rewrite 针对性补搜
                    const missingList = session.missingDimensions
                      .filter((dim) => {
                        const entry = session.dimensionCoverage.get(dim);
                        return entry?.status === 'missing' || entry?.status === 'partial';
                      })
                      .map((dim) => `- ${dim}`)
                      .join('\n');
                    agent.steer({
                      role: 'user',
                      content: [
                        {
                          type: 'text',
                          text: `[Reflection] ${text.replace(/\n  /g, ' | ')}\n\nSTOP blocked: dimensions still missing/partial:\n${missingList}\n\n→ Call @query_rewrite NOW to generate queries targeting ONLY these missing dimensions. Do NOT repeat queries already searched. Do NOT call @done until these dimensions are covered or determined unreachable.`
                        }
                      ]
                    });
                    session.logger?.debug(
                      `[Reflection] steer: STOP overridden → missing/partial dimensions, steer to @query_rewrite`
                    );
                  } else {
                    // 4.3 分叉 B：所有维度 covered 或无维度框架 → 正常 STOP
                    const doneTool = session.searchOnly ? '@done' : '@summary';
                    agent.steer({
                      role: 'user',
                      content: [
                        {
                          type: 'text',
                          text: `[Reflection] ${text.replace(/\n  /g, ' | ')}\n→ Call ${doneTool} NOW.`
                        }
                      ]
                    });
                    session.logger?.debug(`[Reflection] steer: STOP signal → injected guidance`);
                  }
                }
              }
            }
          } catch {
            /* silent */
          }
        })();

        session.logger?.debug(
          `[afterToolCall] @search done: ${chunks.length} chunks, total=${session.allChunks.length}`
        );
      }

      if (toolName === 'done') {
        await handleDoneResult(session);
        session.executionPath.push(`@done → selectedChunks=${session.selectedChunks.length}`);
      }
      if (toolName === 'query_rewrite') {
        // L0.2 + L1.2: extract dimensions from rewrite tool result and write
        // to session.missingDimensions + session.dimensionCoverage. The
        // rewrite tool parses LLM output and returns dimensions in result.details.
        const rewriteResult = ctx.result as Record<string, unknown> | undefined;
        const rewriteDetails = rewriteResult?.details as Record<string, unknown> | undefined;
        const explicitDims = (rewriteDetails?.explicit_dimensions as string[]) || [];
        const implicitDims = (rewriteDetails?.implicit_dimensions as string[]) || [];
        const compareObjects = (rewriteDetails?.compare_objects as string[]) || [];
        const allDims = Array.from(new Set([...explicitDims, ...implicitDims]));
        if (allDims.length > 0) {
          session.missingDimensions = allDims;
          for (const dim of allDims) {
            const existing = session.dimensionCoverage.get(dim);
            if (!existing) {
              session.dimensionCoverage.set(dim, { status: 'missing' });
            } else if (existing.status === undefined) {
              session.dimensionCoverage.set(dim, { ...existing, status: 'missing' });
            }
          }
          session.logger?.debug(
            `[afterToolCall] @query_rewrite dimensions: explicit=${explicitDims.length}, implicit=${implicitDims.length}, compare_objects=${compareObjects.length}, missingDimensions=${allDims.length}`
          );
        }
        handleRewriteResult(session);
        // Log rewritten queries if available
        const rwQueries = (args?.queries as string[]) || (args?.new_queries as string[]) || [];
        if (rwQueries.length > 0) {
          session.executionPath.push(
            `@query_rewrite → ${rwQueries.length}q: ${rwQueries
              .slice(0, 3)
              .map((q: string) => `"${q.length > 40 ? q.slice(0, 40) + '…' : q}"`)
              .join(', ')}`
          );

          // ── Rewrite Guard: detect if rewritten queries have drifted from original ──
          if (!session.rewriteDriftWarned) {
            let maxSim = 0;
            for (const q of rwQueries) {
              if (typeof q !== 'string') continue;
              const similar = isSimilarQuery(q, [session.question], REWRITE_GUARD_SIMILARITY);
              if (similar) {
                // isSimilarQuery returns the matching query string if similar, null if not
                const origTokens = new Set(
                  session.question
                    .toLowerCase()
                    .split(/\s+/)
                    .filter((w) => w.length > 2)
                );
                const qTokens = new Set(
                  q
                    .toLowerCase()
                    .split(/\s+/)
                    .filter((w) => w.length > 2)
                );
                const intersection = new Set([...origTokens].filter((x) => qTokens.has(x)));
                const union = new Set([...origTokens, ...qTokens]);
                if (union.size > 0) maxSim = Math.max(maxSim, intersection.size / union.size);
              } else {
                // Query is different enough to pass the existing dedup threshold,
                // but we want to check if it's drifted too far
                const origTokens = new Set(
                  session.question
                    .toLowerCase()
                    .split(/\s+/)
                    .filter((w) => w.length > 2)
                );
                const qTokens = new Set(
                  q
                    .toLowerCase()
                    .split(/\s+/)
                    .filter((w) => w.length > 2)
                );
                const intersection = new Set([...origTokens].filter((x) => qTokens.has(x)));
                const union = new Set([...origTokens, ...qTokens]);
                if (union.size > 0) maxSim = Math.max(maxSim, intersection.size / union.size);
              }
            }
            if (maxSim > 0 && maxSim < REWRITE_GUARD_SIMILARITY) {
              session.rewriteDriftCount++;
              session.rewriteDriftWarned = true;
              session.logger?.warn(
                `[rewrite guard] max similarity ${maxSim.toFixed(2)} < ${REWRITE_GUARD_SIMILARITY} — rewrite may have drifted`
              );
              // Inject a guidance event for the UI
              session.pendingUiEvents.push({
                step: 'guidance',
                extra: {
                  message:
                    'Rewrite may have drifted from original intent. Anchor results preserved.'
                }
              });
            }
          }
        } else {
          session.executionPath.push(`@query_rewrite`);
        }
        // UI event
        session.pendingUiEvents.push({ step: 'rewriting' });
        // NOTE: Do NOT auto-execute pending plan here. The agent will search
        // the rewritten queries itself via @search. Pre-executing here causes
        // uncontrollable sc inflation (2→5 in observed case, +30s) because
        // reflection is still at sc=2 and won't stop until the full plan
        // finishes executing.
        if (session.pendingPlan.length > 0) {
          session.pendingPlan = []; // drain to prevent stale re-execution
        }
        session.pendingUiEvents.push({ step: 'rewrite_done' });
      }

      // ── Early-stop: steer for next LLM turn + terminate this batch to exit inner loop ──
      if (!!ctx.isError && session.searchCount >= 1) {
        const agent = (session as any)._agent;
        if (agent?.steer) {
          const doneTool = session.searchOnly ? '@done' : '@summary';
          agent.steer({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[System] ${session.searchCount} rounds, ${session.allChunks.length} chunks. Search phase complete. Call ${doneTool} now. Do NOT call @search, @query_rewrite, or @assess.`
              }
            ]
          });
          session.logger?.info(`[afterToolCall] steer + terminate: blocked ${toolName}`);
        }
        // terminate this tool batch so pi's inner loop exits — steer message will be
        // consumed by the fresh LLM turn that follows.
        return { terminate: true };
      }

      if (toolName === 'summary' || toolName === 'done') {
        if (toolName === 'summary') {
          session.executionPath.push(`@summary → chunks=${session.allChunks.length}`);
          session.pendingUiEvents.push({ step: 'generating' });
        }
        session.pendingUiEvents.push({ step: 'answer_done' });
        session.chunkSelectionDone = true;
        session.done = true;
        return { terminate: true };
      }

      session.iterationCount++;
      const callId = (ctx.toolCall as Record<string, unknown>)?.id as string | undefined;
      if (callId) session.recordToolResult(callId);

      return undefined;
    },

    convertToLlm: (messages: Array<Record<string, unknown>>) =>
      convertToLlm(messages as unknown as Parameters<typeof convertToLlm>[0]) as unknown as Array<
        Record<string, unknown>
      >,

    setAgent: (agent: any) => {
      // Store agent reference for early-stop steering in afterToolCall
      (session as any)._agent = agent;
    }
  };
}
