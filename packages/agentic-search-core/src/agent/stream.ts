// src/agent/stream.ts
// Pi event → diting event types.
// 12 event types, all emitted through the agent lifecycle.

export const AGENT_EVENTS = {
  STARTED: 'started',
  PLAYBOOK_SELECTED: 'playbook_selected',
  THINKING: 'thinking',
  SEARCHING: 'searching',
  SEARCH_DONE: 'search_done',
  REWRITING: 'rewriting',
  REWRITE_DONE: 'rewrite_done',
  GENERATING: 'generating',
  ANSWER_DELTA: 'answer_delta',
  ANSWER_DONE: 'answer_done',
  FINAL: 'final',
  ERROR: 'error'
} as const;
