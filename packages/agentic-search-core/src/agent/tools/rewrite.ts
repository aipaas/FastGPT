// src/agent/tools/rewrite.ts
// @query_rewrite tool — query rewriting for better search results.
// Wraps rewriteSkill, decomposes into PlanStep for plan_executor.

import { Type } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { RequestSession, PlanStep } from '../session';
import type { SkillBundle } from '../skills';
import { formatRewriteSummary } from '../../skills/expertise/query_rewrite/index';
import type { QueryRewriteResult } from '../../skills/expertise/query_rewrite/index';

export function createRewriteTool(session: RequestSession, skills: SkillBundle): AgentTool {
  return {
    name: 'query_rewrite',
    label: 'Rewrite Query',
    description:
      'Rewrite or decompose query for better search results. ' +
      'Use when initial search returns poor results, or for complex multi-step queries.',
    parameters: Type.Object({
      query: Type.Optional(Type.String()),
      strategy: Type.Optional(Type.String())
    }),
    execute: async (_tcId: string, _params: any) => {
      const rewriteQuery = ((_params as any)?.query as string) || session.question;

      const result = await skills.rewriteSkill.execute({
        context: null as never,
        query: rewriteQuery,
        history: session.chatHistory,
        priorContext: session.priorContext
      });

      if (!result.success || !result.data) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ error: result.error || 'Query rewrite failed' })
            }
          ],
          details: {}
        };
      }

      const data = result.data as QueryRewriteResult;

      // Build PlanStep from rewrites
      if (data.rewrites && data.rewrites.length > 0) {
        session.pendingPlan = data.rewrites.map(
          (item): PlanStep => ({
            step: item.step ?? 1,
            strategy: item.strategy ?? '',
            queries: item.queries ?? [],
            parallel: item.parallel ?? true,
            depends_on: item.depends_on ?? null,
            note: item.note ?? '',
            executed: false,
            failed: false
          })
        );
      }

      // Extract compare objects
      if (session.playbook === 'comparative_analysis') {
        const rawData = data as unknown as Record<string, unknown>;
        const compareObjs = (rawData.compare_objects as string[]) ?? [];
        if (compareObjs.length > 0) session.compareObjects = compareObjs;
      }

      // Probe excluded datasets
      session.probeDatasetSignals();

      return {
        content: [{ type: 'text', text: formatRewriteSummary(data) }],
        details: { rewrites: data.rewrites, queries: data.queries }
      };
    },
    executionMode: 'parallel'
  };
}
