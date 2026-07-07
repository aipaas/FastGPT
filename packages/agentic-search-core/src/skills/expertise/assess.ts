// src/skills/expertise/assess.ts
// Assess Skill — pure domain logic for evaluating search progress.
// Per-request state (prevLacksKey, findings, lacks) stays on RequestSession;
// this skill is stateless and reusable across requests.

export interface AssessResult {
  /** Whether the lacks list hasn't changed since the previous @assess call. */
  forcedSummary: boolean;
  /** Updated lacks-key for session.prevLacksKey. */
  nextLacksKey: string;
}

/**
 * Check whether the current lacks list is identical (same sorted items) to the
 * previous call. If so, further searching is unlikely to fill the gaps → trigger
 * forcedSummary to exit the search loop.
 */
export function evaluateAssess(lacks: string[], prevLacksKey: string): AssessResult {
  const nextKey = [...lacks].sort().join('||');
  const forcedSummary = !!prevLacksKey && prevLacksKey === nextKey;
  return { forcedSummary, nextLacksKey: nextKey };
}
