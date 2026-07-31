// src/agent/hooks/before_tool_call.ts
// beforeToolCall hook — intercept tool calls before execution.
// Can block @search when early-stop conditions are met (L2 scoring, saturation).
// Migrated from: post-filter in auto_agent + retryWithGuidance noSearch logic.

import type { BeforeToolCallContext, BeforeToolCallResult } from '@earendil-works/pi-agent-core';
import type { RequestSession } from '../session';
import { computeSignals, shouldStopAfterTurn } from './should_stop';

/** Create beforeToolCall hook bound to a session */
export function createBeforeToolCall(session: RequestSession) {
  return async function beforeToolCall(
    ctx: BeforeToolCallContext,
    _signal?: AbortSignal
  ): Promise<BeforeToolCallResult | undefined> {
    const toolName = ctx.toolCall.name;

    // Reformmating followup: block @search and @query_rewrite
    if (session.followupNoSearch) {
      if (toolName === 'search' || toolName === 'query_rewrite') {
        session.logger?.info(`[beforeToolCall] blocking ${toolName}: reformatting followup`);
        session.executionPath.push(`blocked @${toolName}: reformatting_followup`);
        return {
          block: true,
          reason: 'This is a reformatting request. The answer is in the conversation history.'
        };
      }
    }

    // @search: check early-stop before executing
    if (toolName === 'search') {
      // L3.1 首轮 fan-out：sc=0 且 classifier 输出多个 queries 时，强制扩展 args.queries 为全集
      // 让首轮并行检索所有 classificationQueries，而非 LLM 自选子集 → 减少后续迭代轮数
      const toolArgs = (ctx.toolCall.arguments ?? {}) as Record<string, unknown>;
      if (
        session.searchCount === 0 &&
        session.classificationQueries.length > 1 &&
        Array.isArray(toolArgs.queries)
      ) {
        const current = toolArgs.queries as string[];
        const fullSet = session.classificationQueries;
        const merged = Array.from(new Set([...current, ...fullSet]));
        if (merged.length > current.length) {
          session.logger?.info(
            `[beforeToolCall] L3.1 fan-out: expanding queries ${current.length} → ${merged.length} (classificationQueries)`
          );
          ctx.toolCall.arguments = { ...toolArgs, queries: merged };
        }
      } else if (
        session.searchCount === 0 &&
        session.classificationQueries.length > 1 &&
        typeof toolArgs.query === 'string'
      ) {
        // LLM 用单 query 调 @search 但 classifier 有多 queries → 升级为多 query
        session.logger?.info(
          `[beforeToolCall] L3.1 fan-out: single query → multi (${session.classificationQueries.length} classificationQueries)`
        );
        const { query: _q, ...rest } = toolArgs;
        ctx.toolCall.arguments = { ...rest, queries: session.classificationQueries };
      }

      const signals = computeSignals(session);
      const shouldStop = shouldStopAfterTurn(session, signals);

      if (shouldStop && session.searchCount >= 1) {
        session.logger?.info(`[beforeToolCall] blocking @search: early-stop conditions met`);
        session.executionPath.push(
          `blocked @search: early_stop(sc=${session.searchCount},ch=${session.allChunks.length})`
        );
        // Steer immediately so the LLM sees guidance and pivots to @done/@summary
        // even before all tool results in this batch finish.
        const agent = (session as any)._agent;
        if (agent?.steer) {
          const doneTool = session.searchOnly ? '@done' : '@summary';
          agent.steer({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[System] Sufficient search completed (${session.searchCount} rounds, ${session.allChunks.length} chunks). Call ${doneTool} now. Do not call @search, @query_rewrite, or @assess.`
              }
            ]
          });
          session.logger?.debug(`[beforeToolCall] steer: injected guidance`);
        }
        return {
          block: true,
          reason: 'Sufficient information has been collected. Call @done or @summary instead.'
        };
      }

      // Check search budget
      if (session.searchCount >= session.config.maxSearchCalls) {
        session.executionPath.push(`blocked @search: budget_exhausted(sc=${session.searchCount})`);
        return {
          block: true,
          reason: `Search budget exhausted (${session.searchCount}/${session.config.maxSearchCalls}). Call @done or @summary.`
        };
      }
    }

    // @query_rewrite: block when early-stop or budget exhausted (prevents @search→blocked→@rewrite→search→@search loop)
    if (toolName === 'query_rewrite') {
      const signals = computeSignals(session);
      const shouldStop = shouldStopAfterTurn(session, signals);

      // L1.2: inject missing/partial dimensions into @query_rewrite tool args
      // so the rewrite LLM only generates queries for missing dimensions (no
      // repeat covered dimensions). Built from session.dimensionCoverage status.
      // Skipped for the first rewrite (searchCount === 0) — initial rewrite
      // should freely decompose the query without dimension constraints.
      if (session.searchCount >= 1 && session.dimensionCoverage.size > 0) {
        type MissingDim = {
          dimension: string;
          status: 'partial' | 'missing';
          suggested_query?: string;
        };
        const missingDims: MissingDim[] = [];
        for (const dim of session.missingDimensions) {
          const entry = session.dimensionCoverage.get(dim);
          const status = entry?.status;
          if (status === 'covered') continue;
          const finalStatus: 'partial' | 'missing' = status === 'partial' ? 'partial' : 'missing';
          missingDims.push({
            dimension: dim,
            status: finalStatus,
            // 4.1 闭环：用 @assess LLM 生成的 suggested_query（建议查询词），
            // 而非 covered_by[0]（chunk ID）。这让 @query_rewrite 能针对缺失维度
            // 生成精准 queries，而非全量改写。
            suggested_query: entry?.suggested_query
          });
        }
        if (missingDims.length > 0) {
          const toolArgs = (ctx.toolCall.arguments ?? {}) as Record<string, unknown>;
          ctx.toolCall.arguments = { ...toolArgs, missingDimensions: missingDims };
          session.logger?.info(
            `[beforeToolCall] L1.2: inject ${missingDims.length} missing/partial dimensions into @query_rewrite`
          );
        }
      }

      if (
        (shouldStop || session.searchCount >= session.config.maxSearchCalls) &&
        session.searchCount >= 1
      ) {
        session.logger?.info(
          `[beforeToolCall] blocking @query_rewrite: early-stop or budget exhausted`
        );
        session.executionPath.push(
          `blocked @query_rewrite: stop_or_budget(sc=${session.searchCount})`
        );
        const agent = (session as any)._agent;
        if (agent?.steer) {
          const doneTool = session.searchOnly ? '@done' : '@summary';
          agent.steer({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[System] ${session.searchCount} rounds, ${session.allChunks.length} chunks. Search phase complete. Call ${doneTool} now. Do NOT rewrite queries.`
              }
            ]
          });
        }
        return {
          block: true,
          reason: 'Search phase is complete. Call @done or @summary instead of rewriting queries.'
        };
      }
    }

    // @assess: block when early-stop (prevents agent from calling @assess indefinitely instead of @done/@summary)
    if (toolName === 'assess') {
      const signals = computeSignals(session);
      const shouldStop = shouldStopAfterTurn(session, signals);
      if (shouldStop && session.searchCount >= 1) {
        session.logger?.info(`[beforeToolCall] blocking @assess: early-stop conditions met`);
        session.executionPath.push(`blocked @assess: early_stop(sc=${session.searchCount})`);
        const agent = (session as any)._agent;
        if (agent?.steer) {
          const doneTool = session.searchOnly ? '@done' : '@summary';
          agent.steer({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[System] Assessment complete. Call ${doneTool} now. Do NOT call @search, @query_rewrite, or @assess again.`
              }
            ]
          });
        }
        return { block: true, reason: 'Sufficient information collected. Call @done or @summary.' };
      }
    }

    // Tool call budget
    if (session.toolCallCount >= session.config.maxToolCalls) {
      session.executionPath.push(
        `blocked @${toolName}: tool_budget_exhausted(tc=${session.toolCallCount})`
      );
      return { block: true, reason: 'Tool call budget exhausted.' };
    }

    // Count all allowed tool calls (centralized, not per-tool)
    session.toolCallCount++;

    return undefined; // Allow
  };
}
