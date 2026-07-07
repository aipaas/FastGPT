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
          session.logger?.info(`[beforeToolCall] steer: injected guidance`);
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
