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
              // Fire-and-forget: score only NEW unscored chunks
              session.scoringPromise = (async () => {
                try {
                  const typedChunks = newChunks as (ChunkItem & { llm_sub_query_score?: number })[];
                  const unscored = typedChunks.filter((c) => c.llm_sub_query_score === undefined);

                  if (unscored.length > 0) {
                    // subQueryFilter writes llm_sub_query_score directly to chunk objects (same ref),
                    // taking MAX across queries. Just await completion.
                    await Promise.all(
                      queries.map(async (q: string) => {
                        await acquireSemaphore();
                        try {
                          await subQueryFilter(
                            [...unscored],
                            session.question,
                            q,
                            session.analysis,
                            session.providers.llm,
                            (cfg.llmSubQueryKeepTopK as number) || 12,
                            session.playbook,
                            (cfg.maxDocLength as number) || 2000,
                            session.priorContext,
                            false,
                            session.synonymDict
                          );
                        } finally {
                          releaseSemaphore();
                        }
                      })
                    );
                  }
                  // ── LLM as Reranker: keep all chunks, sort by quality ──
                  // No hard filter — only completely dead chunks (all signals zero)
                  // are removed. LLM scores + reranker scores + anchor status
                  // determine sort order. Chunk_selector later uses the sorted
                  // list to pick top candidates; low-signal chunks sink to bottom
                  // but are never discarded, preserving recall.
                  const before = session.allChunks.length;
                  const anchorIds = session.anchorChunkIds;

                  // Only remove truly dead chunks (all signals zero and not anchor)
                  session.allChunks = session.allChunks.filter(
                    (c: ChunkItem) => anchorIds.has(c.id) || compositeScore(c) > 0.1
                  );
                  // Sort: high → marginal → low, with anchor boost
                  session.allChunks.sort((a: ChunkItem, b: ChunkItem) => {
                    const aAnchor = anchorIds.has(a.id) ? 2 : 0;
                    const bAnchor = anchorIds.has(b.id) ? 2 : 0;
                    return bAnchor + compositeScore(b) - (aAnchor + compositeScore(a));
                  });
                  if (session.allChunks.length < before) {
                    session.logger?.info(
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
              session.logger?.info(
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
                session.logger
              );
            }
            if (text) {
              session.reflectionText = text;
              // Reflection says STOP → steer the agent to stop immediately
              if (text.includes('STOP')) {
                const agent = (session as any)._agent;
                if (agent?.steer) {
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
                  session.logger?.info(`[Reflection] steer: STOP signal → injected guidance`);
                }
              }
            }
          } catch {
            /* silent */
          }
        })();

        session.logger?.info(
          `[afterToolCall] @search done: ${chunks.length} chunks, total=${session.allChunks.length}`
        );
      }

      if (toolName === 'done') {
        await handleDoneResult(session);
        session.executionPath.push(`@done → selectedChunks=${session.selectedChunks.length}`);
      }
      if (toolName === 'query_rewrite') {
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
