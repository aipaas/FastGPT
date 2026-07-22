// src/agent/tools/rewrite.ts
// @query_rewrite tool — query rewriting for better search results.
// Wraps rewriteSkill, decomposes into PlanStep for plan_executor.

import { Type } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { RequestSession, PlanStep } from '../session';
import type { SkillBundle } from '../skills';
import { formatRewriteSummary } from '../../skills/expertise/query_rewrite/index';
import type { QueryRewriteResult } from '../../skills/expertise/query_rewrite/index';
import { detectLang } from '../../utils/lang';
import { classifyQueryType, getMissingDimensions } from '../../utils/query_type';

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
      // L1.2: beforeToolCall 注入 missingDimensions 到 tool args，这里取出并下传
      // 给 rewriteSkill。batchRewrite 会把 missingDimensions 填入 BATCH_REWRITE_PROMPT
      // 的 {missing_dimensions_section} 占位符，约束 LLM 只为 missing 维度生成 query。
      // 没有这一步，注入的 missingDimensions 会在 tool 边界被丢弃，下游 prompt 永远空。
      const missingDimensions =
        ((_params as any)?.missingDimensions as Array<{
          dimension: string;
          status: string;
          suggested_query?: string;
        }>) || undefined;

      // E1 + E4: 第 2 轮精准补搜
      // E4 优先：代码逻辑判断 query 类型 + 必需维度 - 已覆盖维度 = 缺失维度（结构化）
      // E1 兜底：把 gap_status.description 作为 missing dimension 注入（LLM 输出的缺失描述）
      // BATCH_REWRITE_PROMPT 的 missing_dimensions_section 约束 LLM 只针对缺失维度生成 1-2 个精准 query
      let effectiveMissingDims = missingDimensions;
      if (session.searchCount >= 1) {
        // E4: 代码逻辑判断缺失维度
        // 保护：只有当 LLM @assess 已经输出 dimension_coverage 且至少有 1 个 covered 维度时才启用 E4。
        // 否则 coveredDims 永远为空，getMissingDimensions 会返回全部必需维度，
        // 导致 prompt 强制 LLM 只针对这些泛化维度（entity/value/path 等）生成 query，
        // 偏离原问题主题，造成 query 改写方向偏离（72 个劣化 case 的根因之一）。
        const coveredDims = new Set<string>();
        for (const [dim, entry] of session.dimensionCoverage) {
          if (entry.status === 'covered') coveredDims.add(dim);
        }
        const e4Enabled = process.env.AGENTIC_E4_ENABLED !== 'false';
        if (e4Enabled && coveredDims.size > 0) {
          const e4Missing = getMissingDimensions(rewriteQuery, coveredDims);
          if (e4Missing.length > 0) {
            const existingDims = new Set((missingDimensions || []).map((d) => d.dimension));
            const e4DimsToAdd = e4Missing.filter((d) => !existingDims.has(d));
            if (e4DimsToAdd.length > 0) {
              effectiveMissingDims = [
                ...(missingDimensions || []),
                ...e4DimsToAdd.map((dim) => ({
                  dimension: dim,
                  status: 'missing' as const,
                  suggested_query: undefined
                }))
              ];
              session.logger?.info(
                `[rewrite-tool] E4 structured gap补搜: query type=${classifyQueryType(rewriteQuery)}, missing dims=${e4DimsToAdd.join(',')}`
              );
            }
          }
        } else if (
          session.lastGapStatus?.hard_remaining === true &&
          session.lastGapStatus.description &&
          !missingDimensions?.some((d) => d.dimension === session.lastGapStatus!.description)
        ) {
          // E1 兜底：E4 未发现缺失维度，但 LLM 判断仍有硬信息缺失，用 gap_status.description
          effectiveMissingDims = [
            ...(missingDimensions || []),
            {
              dimension: session.lastGapStatus.description,
              status: 'missing',
              suggested_query: undefined
            }
          ];
          session.logger?.info(
            `[rewrite-tool] E1 targeted gap补搜 (fallback): gap_status.description="${session.lastGapStatus.description}"`
          );
        }
      }

      // KB 语言自适应（按集中度分档，避免一刀切翻译丢术语）：
      //   - 集中度高（> 70%）：强制翻译到 dominantLang，但保留版本号/产品名等术语
      //   - 集中度中（50-70%）：软提示，建议双语 queries
      //   - 集中度低（< 50%，多语种 KB）：不注入 directive，让 LLM 自行决定
      // 输入到 agenticSearch 的 query 已被前序 RolePlayRewriter 改写适配 KB，
      // 此 directive 仅作"补充提示"，避免二次翻译丢术语。
      let languageDirective: string | undefined;
      if (session.languageTracker) {
        const queryLang = detectLang(rewriteQuery);
        languageDirective = session.languageTracker.getLanguageDirective(queryLang);
      }

      const result = await skills.rewriteSkill.execute({
        context: null as never,
        query: rewriteQuery,
        history: session.chatHistory,
        priorContext: session.priorContext,
        missingDimensions: effectiveMissingDims,
        languageDirective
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

      // L0.2: pass parsed dimensions to afterToolCall via result.details.
      // Writing to session.missingDimensions is done in hooks_factory afterToolCall
      // (single source of truth — avoids duplicate writes).
      const rawData = data as unknown as Record<string, unknown>;
      const explicitDims = (rawData.explicit_dimensions as string[]) || [];
      const implicitDims = (rawData.implicit_dimensions as string[]) || [];
      const compareObjects = (rawData.compare_objects as string[]) || [];

      return {
        content: [{ type: 'text', text: formatRewriteSummary(data) }],
        details: {
          rewrites: data.rewrites,
          queries: data.queries,
          explicit_dimensions: explicitDims,
          implicit_dimensions: implicitDims,
          compare_objects: compareObjects
        }
      };
    },
    executionMode: 'parallel'
  };
}
