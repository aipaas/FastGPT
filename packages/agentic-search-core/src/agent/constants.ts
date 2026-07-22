// src/agent/constants.ts
// Agent-level constants, extracted from nodes.ts private scope.
// Used by hooks/should_stop.ts, hooks/progress.ts, and chunk_selector.

// Early-stop threshold: reranker score considered "high enough"
// 可通过环境变量 SIMPLE_QUERY_HIGH_SCORE 覆盖（如设为 0.85 让 simple_query 多检索几轮）
// v27-A 后从 0.7 降到 0.65：fastgpt 生产 bestRerank 0.65-0.7 的 case 也能第 1 轮 stop，
// 避免多走一轮 chunk_selector（per_chunk LLM 调用 ~500 次）。
// 风险：阈值降低可能让质量不够的 case 提前 stop，Hit@K 可能退化，需 verify_badcase 回归。
export const SIMPLE_QUERY_HIGH_SCORE = Number(process.env.SIMPLE_QUERY_HIGH_SCORE ?? 0.65);

// Early-stop threshold: search overlap considered "saturated"
export const SIMPLE_QUERY_OVERLAP_THRESHOLD = 0.7;

// @assess tool supported playbooks
export const ASSESS_PLAYBOOKS = new Set([
  'deep_research',
  'troubleshooting',
  'comparative_analysis'
]);

// Tool result compression: keep last N rounds fully, compress older ones
export const TOOL_RESULT_KEEP_ROUNDS = 3;

// Agent LLM retry count
export const AGENT_LLM_MAX_RETRIES = 1;

// No-tool-call guidance message (used in guided retry path)
export const NO_TOOL_CALL_GUIDANCE =
  'You MUST call a tool to proceed. Use @search to look up information, ' +
  'or @query_rewrite to improve your query. Do NOT output free text or a direct answer.';

// ── Token budget optimization: progressive condensation ──
/** Round after which Blackboard Brief is condensed */
export const PROGRESS_CONDENSE_START_ROUND = parseInt(
  process.env['AGENTIC_PROGRESS_CONDENSE_ROUND'] ?? '3',
  10
);
/** Round after which Blackboard Brief is minimal */
export const PROGRESS_MINIMAL_START_ROUND = parseInt(
  process.env['AGENTIC_PROGRESS_MINIMAL_ROUND'] ?? '5',
  10
);
// ── Anchor query ──
/** Composite score bonus for original-query anchor chunks */
export const ANCHOR_BONUS = parseFloat(process.env['AGENTIC_ANCHOR_BONUS'] ?? '2.0') || 2.0;
/** Min distinct search directions before early stop can fire */
export const MIN_SEARCH_DIRECTIONS = parseInt(
  process.env['AGENTIC_MIN_SEARCH_DIRECTIONS'] ?? '2',
  10
);

// ── Soft filter ──
/** Enable two-tier soft filtering (keep marginal chunks) */
export const SOFT_FILTER_ENABLED =
  (process.env['AGENTIC_SOFT_FILTER_ENABLED'] ?? 'true').toLowerCase() === 'true';
/** Below this composite score: hard-delete regardless */
export const COMPOSITE_HARD_THRESHOLD =
  parseFloat(process.env['AGENTIC_COMPOSITE_HARD_THRESHOLD'] ?? '0.5') || 0.5;

// ── Rewrite guard ──
/** Jaccard similarity threshold for rewrite drift detection */
export const REWRITE_GUARD_SIMILARITY =
  parseFloat(process.env['AGENTIC_REWRITE_SIMILARITY_GUARD'] ?? '0.25') || 0.25;
