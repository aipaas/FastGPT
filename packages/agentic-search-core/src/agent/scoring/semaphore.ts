// src/agent/scoring/semaphore.ts
// Module-level concurrency control for LLM scoring calls.
// Used by subQueryFilter and rerankWithLLM in chunk_selector.ts.
// Concurrency limit controlled by CHUNK_SELECTOR_CONCURRENCY env (default 10).

import { getLogger } from '../../utils/logger';

let _permits: number | undefined;
let _totalPermits: number | undefined;
const _waiting: Array<() => void> = [];

function _getConcurrency(): number {
  return parseInt(process.env['CHUNK_SELECTOR_CONCURRENCY'] || '10', 10);
}

export function acquireSemaphore(): Promise<void> {
  if (_permits === undefined) {
    _permits = _getConcurrency();
    _totalPermits = _permits;
    getLogger().info(`[Semaphore] init: permits=${_totalPermits}`);
  }
  if (_permits > 0) {
    _permits--;
    getLogger().debug(`[Semaphore] acquired, remaining=${_permits}/${_totalPermits}`);
    return Promise.resolve();
  }
  getLogger().info(
    `[Semaphore] ALL ${_totalPermits} permits busy, queuing (${_waiting.length} ahead)`
  );
  return new Promise<void>((resolve) => {
    _waiting.push(resolve);
  });
}

export function releaseSemaphore(): void {
  if (_waiting.length > 0) {
    const next = _waiting.shift()!;
    getLogger().info(`[Semaphore] releasing queued caller (${_waiting.length} still waiting)`);
    next();
  } else {
    _permits = (_permits ?? _getConcurrency()) + 1;
    getLogger().debug(`[Semaphore] released, now=${_permits}/${_totalPermits}`);
  }
}
