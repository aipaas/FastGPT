// src/agent/constants.ts
// Agent-level constants, extracted from nodes.ts private scope.
// Used by hooks/should_stop.ts, hooks/progress.ts, and chunk_selector.

// Early-stop threshold: reranker score considered "high enough"
export const SIMPLE_QUERY_HIGH_SCORE = 0.7;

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
