// src/agent/plan_executor.ts
// Structured search plan executor.
// Migrated from nodes.ts createPlanExecutorNode (lines 2291-2499).
// Preserves all PlanStep capabilities: dependency chains, parallel/sequential,
// executed/failed tracking, dedup, search budget.
// Called from: afterToolCall(@query_rewrite) and runner pre-execute phase.

import type { ChunkItem } from '../types/chunk';
import type { AgenticSearchConfig, AgenticSearchProviders } from '../ports/agentic';
import type { SkillBundle } from './skills';
import type { RequestSession, PlanStep } from './session';
import { subQueryFilter, STAGE1_ENABLED_PLAYBOOKS } from '../skills/atomic/chunk_selector';
import { acquireSemaphore, releaseSemaphore } from './scoring/semaphore';
import { compositeScore } from './hooks/after_tool_call';

export async function executePlan(
  plan: PlanStep[],
  session: RequestSession,
  skills: SkillBundle,
  providers: AgenticSearchProviders,
  config: Required<AgenticSearchConfig>
): Promise<void> {
  if (plan.length === 0) return;

  const steps = [...plan].sort((a, b) => a.step - b.step);
  const executed = new Set<number>();
  const failed = new Set<number>();

  for (const step of steps) {
    if (step.executed) {
      executed.add(step.step);
      if (step.failed) failed.add(step.step);
      continue;
    }

    // Dependency check
    if (step.depends_on != null && failed.has(step.depends_on)) {
      step.executed = true;
      step.failed = true;
      failed.add(step.step);
      continue;
    }

    // Search budget check
    const remaining = config.maxSearchCalls - session.searchCount;
    if (remaining <= 0) break;

    // Exact match dedup
    const existingQSet = new Set([...session.searchQueries]);
    const newQueries = (step.queries || []).filter((q) => !existingQSet.has(q)).slice(0, remaining);
    if (newQueries.length === 0) {
      step.executed = true;
      executed.add(step.step);
      continue;
    }

    // Execute search
    try {
      const searchResult = await skills.searchSkill.execute({
        context: null as never,
        queries: newQueries,
        datasetIds: session.getActiveDatasetIds(session.datasetIds),
        tokenBudget: config.tokenBudget,
        enableRerank: !!providers.reranker,
        topK: config.rerankTopK,
        retrieveLimit: config.retrieveLimit,
        originalQuery: session.question
      });

      let newChunks: ChunkItem[] = [];
      if (searchResult.success && searchResult.data) {
        const data = searchResult.data as {
          chunks: ChunkItem[];
          embeddingTokens?: number;
          rerankInputTokens?: number;
        };
        newChunks = data.chunks || [];
        session.embeddingTokens += data.embeddingTokens || 0;
        session.rerankInputTokens += data.rerankInputTokens || 0;
        session.recordDatasetSearch(newChunks);
      }

      // ── Phase 1: sync store chunks (search done, results available immediately) ──
      session.addChunks(newChunks);
      for (const q of newQueries) {
        if (!session.searchQueries.includes(q)) {
          session.searchQueries.push(q);
        }
      }
      session.searchCount++;
      step.executed = true;
      executed.add(step.step);

      // ── Phase 2: fire-and-forget async scoring (design §4.3 "sync search + async scoring") ──
      if (STAGE1_ENABLED_PLAYBOOKS.has(session.playbook) && newChunks.length > 0 && providers.llm) {
        const selectorCfg = skills.chunkSelectorSkill.getConfig();
        if (selectorCfg.useLLMSubQuery) {
          const chunksToScore = [...newChunks];
          const queriesToScore = [...newQueries];
          session.scoringPromise = (async () => {
            try {
              const unscored = chunksToScore.filter(
                (c: any) => c.llm_sub_query_score === undefined
              );
              if (unscored.length === 0) return;
              // subQueryFilter writes llm_sub_query_score directly to chunk objects (same ref),
              // taking MAX across queries. Just await completion.
              await Promise.all(
                queriesToScore.map(async (q) => {
                  await acquireSemaphore();
                  try {
                    await subQueryFilter(
                      [...unscored],
                      session.question,
                      q,
                      session.analysis,
                      providers.llm,
                      selectorCfg.llmSubQueryKeepTopK,
                      session.playbook,
                      selectorCfg.maxDocLength,
                      session.priorContext,
                      false,
                      session.synonymDict
                    );
                  } finally {
                    releaseSemaphore();
                  }
                })
              );
              // ── LLM as Reranker: keep all, sort by quality ──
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
                providers.logger?.info(
                  `[plan_executor async] removed ${before - session.allChunks.length} dead chunks, kept ${session.allChunks.length}`
                );
              }
              session.scoringReady = true;
            } catch (e) {
              providers.logger?.warn(
                `[plan_executor async scoring] ${e instanceof Error ? e.message : String(e)}`
              );
            }
          })();
        }
      }
    } catch (e) {
      providers.logger?.warn(
        `[plan_executor] Step ${step.step} failed: ${e instanceof Error ? e.message : String(e)}`
      );
      step.executed = true;
      step.failed = true;
      failed.add(step.step);
    }
  }
}
