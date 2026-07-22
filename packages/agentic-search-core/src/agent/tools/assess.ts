// src/agent/tools/assess.ts
// @assess tool — pi-agent adapter. Pure domain logic is in skills/expertise/assess.ts.

import { Type } from '@earendil-works/pi-ai';
import type { RequestSession } from '../session';
import { evaluateAssess } from '../../skills/expertise/assess';

export function createAssessTool(session: RequestSession): any {
  return {
    name: 'assess',
    label: 'Assess Progress',
    description:
      'Record findings, gaps, annotate key chunks. For deep_research/troubleshooting/comparative.',
    parameters: Type.Object({
      findings: Type.Optional(Type.Array(Type.String())),
      lacks: Type.Optional(Type.Array(Type.String())),
      sufficient: Type.Optional(Type.Boolean()),
      key_chunks: Type.Optional(
        Type.Array(Type.Object({ chunk_id: Type.String(), key_info: Type.Optional(Type.String()) }))
      ),
      // Dimension coverage structured output — drives L1.3 should_stop dimension-aware early-stop
      // and L3.2 chunk_selector pinnedDimensions binding. Dimensions come from session.missingDimensions
      // (set by @query_rewrite). LLM judges each tracked dimension's coverage status.
      // 4.1 闭环：LLM 为 missing/partial 维度生成 suggested_query（建议查询词），
      // 经 beforeToolCall 注入到 @query_rewrite 的 missingDimensions 参数，
      // 让下一轮改写针对缺失维度精准生成 queries，而非全量改写。
      dimension_coverage: Type.Optional(
        Type.Array(
          Type.Object({
            dimension: Type.String(),
            status: Type.Enum(['covered', 'partial', 'missing'] as const),
            covered_by: Type.Optional(Type.Array(Type.String())),
            suggested_query: Type.Optional(Type.String())
          })
        )
      ),
      // A2: 草稿答案置信度（0-100，prompt 强约束 ≥90 资料充分；<30 差得远；禁 50-70 模糊分）
      // 由 LLM 输出，但早停判断由 should_stop.ts 代码逻辑处理（不调额外 LLM）
      confidence_score: Type.Optional(Type.Integer()),
      // B1: playbook 自适应 GAP 标签（单一字段通用所有 playbook）
      // hard_remaining=true：还有"硬信息"未覆盖（具体配置/参数/数值/对比项/根因/具体事实）
      // hard_remaining=false：剩余 GAP 全是软性上下文/背景/补充说明
      // LLM 自己判断什么是"硬"什么是"软"，不限定标签集，由 playbook 上下文决定
      gap_status: Type.Optional(
        Type.Object({
          hard_remaining: Type.Boolean(),
          description: Type.String()
        })
      )
    }),
    execute: async (_toolCallId: string, params: any) => {
      const p = params || {};
      const findings: string[] = p.findings || [];
      const lacks: string[] = p.lacks || [];
      const sufficient = p.sufficient as boolean | undefined;
      const confidenceScore = p.confidence_score as number | undefined;
      const gapStatus = p.gap_status as
        | { hard_remaining: boolean; description: string }
        | undefined;
      const keyChunks: Array<{ chunk_id: string; key_info?: string | null }> = p.key_chunks || [];
      const dimensionCoverage: Array<{
        dimension: string;
        status: 'covered' | 'partial' | 'missing';
        covered_by?: string[];
        suggested_query?: string;
      }> = p.dimension_coverage || [];

      // Merge findings (dedup)
      for (const x of findings) {
        if (!session.findings.includes(x)) session.findings.push(x);
      }
      // Record key chunk annotations
      for (const a of keyChunks) {
        session.keyChunkAnnotations.set(a.chunk_id, a.key_info ?? null);
      }

      session.lacks = lacks;

      // Sync dimension_coverage to session.dimensionCoverage.
      // Only update dimensions tracked in session.missingDimensions (set by @query_rewrite).
      // Empty dimension_coverage keeps existing state (LLM may omit when unsure).
      if (dimensionCoverage.length > 0) {
        const tracked = new Set(session.missingDimensions);
        for (const dc of dimensionCoverage) {
          if (!tracked.has(dc.dimension)) continue;
          const existing = session.dimensionCoverage.get(dc.dimension);
          const merged: {
            searched?: boolean;
            saturated?: boolean;
            status?: 'covered' | 'partial' | 'missing';
            covered_by?: string[];
            suggested_query?: string;
          } = { ...(existing ?? {}) };
          merged.status = dc.status;
          if (dc.covered_by && dc.covered_by.length > 0) {
            merged.covered_by = dc.covered_by;
          }
          // 4.1 闭环：保留 LLM 生成的 suggested_query（仅 missing/partial 状态下有意义）
          // covered 状态下 LLM 可能不生成 suggested_query，保留已有值或 undefined
          if (
            dc.suggested_query &&
            typeof dc.suggested_query === 'string' &&
            dc.suggested_query.trim()
          ) {
            merged.suggested_query = dc.suggested_query.trim();
          }
          session.dimensionCoverage.set(dc.dimension, merged);
        }
      }

      const {
        forcedSummary,
        triggerRewrite,
        nextLacksKey,
        nextLacksEmbedding,
        nextLacksNorm,
        nextConsecutiveRewriteSteer
      } = await evaluateAssess(
        lacks,
        {
          prevLacksKey: session.prevLacksKey,
          prevLacksEmbedding: session.prevLacksEmbedding,
          prevLacksNorm: session.prevLacksNorm,
          consecutiveRewriteSteer: session.consecutiveRewriteSteer
        },
        session.providers.embed
      );
      session.prevLacksKey = nextLacksKey;
      session.prevLacksEmbedding = nextLacksEmbedding;
      session.prevLacksNorm = nextLacksNorm;
      session.consecutiveRewriteSteer = nextConsecutiveRewriteSteer;

      // B1: 记录 gap_status 到 session（供 should_stop.ts 差异化早停判断）
      if (
        gapStatus &&
        typeof gapStatus.hard_remaining === 'boolean' &&
        typeof gapStatus.description === 'string'
      ) {
        session.lastGapStatus = {
          hard_remaining: gapStatus.hard_remaining,
          description: gapStatus.description
        };
      }

      // A2: 记录 confidence 历史 + 死循环兜底
      // confidence_score 由 LLM 输出（0-100），由 should_stop.ts 代码逻辑判断震荡
      // 这里只写入 history；兜底在 should_stop.ts 用 consecutiveLowConfRewrite 跟踪
      if (typeof confidenceScore === 'number' && confidenceScore >= 0 && confidenceScore <= 100) {
        session.confidenceHistory.push(confidenceScore);
        // 保留最近 10 轮
        if (session.confidenceHistory.length > 10) {
          session.confidenceHistory = session.confidenceHistory.slice(-10);
        }
        // confidence 显著提升（>+10 vs 上轮）→ 清零 rewrite 兜底计数器
        const hist = session.confidenceHistory;
        if (hist.length >= 2 && hist[hist.length - 1] - hist[hist.length - 2] > 10) {
          session.consecutiveLowConfRewrite = 0;
        }
        // 兜底：consecutiveLowConfRewrite >= 2 → 强制 forcedSummary
        if (session.consecutiveLowConfRewrite >= 2) {
          session.forcedSummary = true;
          return {
            content: [
              { type: 'text', text: 'Rewrite failed twice to improve confidence. Call @summary.' }
            ],
            details: {}
          };
        }
        // confidence >= 90 → 立即 forcedSummary
        if (confidenceScore >= 90) {
          session.forcedSummary = true;
          return {
            content: [{ type: 'text', text: 'Confidence >= 90. Call @summary.' }],
            details: {}
          };
        }
      }

      if (forcedSummary) {
        session.forcedSummary = true;
        return {
          content: [{ type: 'text', text: 'Lacks unchanged. Call @summary now.' }],
          details: {}
        };
      }
      if (triggerRewrite) {
        // A1 触发的 rewrite + A2 触发的 rewrite 都计数到 consecutiveRewriteSteer
        // 但 A2 低置信 rewrite 也需要单独计数（consecutiveLowConfRewrite）
        // 简化：A2 触发由 should_stop.ts 在下一轮判断，这里只处理 A1 触发
        return {
          content: [
            {
              type: 'text',
              text: 'Lacks norm rising without progress. Call @query_rewrite to re-decompose from a new angle.'
            }
          ],
          details: {}
        };
      }
      if (sufficient) {
        return { content: [{ type: 'text', text: 'Sufficient. Call @summary.' }], details: {} };
      }
      return {
        content: [
          { type: 'text', text: `Recorded ${findings.length} findings, ${lacks.length} lacks.` }
        ],
        details: {}
      };
    }
  };
}
