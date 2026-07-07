// src/utils/logger.ts
// Global Logger singleton — used by skills/utils without parameter passing.

import type { Logger } from '../ports/logger';

let _global: Logger | undefined;

export function setGlobalLogger(logger: Logger): void {
  _global = logger;
}

/** Get the global logger. Falls back to console if never set — traces are never silently dropped. */
export function getLogger(): Logger {
  if (!_global) {
    _global = {
      debug: (m: string) => console.debug(m),
      info: (m: string) => console.info(m),
      warn: (m: string) => console.warn(m),
      error: (m: string) => console.error(m),
      isLevelEnabled: () => true,
      child: () => getLogger()
    };
  }
  return _global;
}
