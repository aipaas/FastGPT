// src/agent/tools/done.ts
// @done tool — signal search completion (searchOnly mode).
// Triggers chunk selection via afterToolCall hook.

import { Type } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { RequestSession } from '../session';

export function createDoneTool(session: RequestSession): AgentTool {
  return {
    name: 'done',
    label: 'Complete Search',
    description:
      'Signal that sufficient chunks have been retrieved. ' +
      'Marks search as complete so the external system can use the retrieved chunks.',
    parameters: Type.Object({}),
    execute: async (_toolCallId: string, _params?: any) => {
      // Chunk selection is handled by afterToolCall hook — not duplicated here.
      return {
        content: [{ type: 'text', text: 'Search complete. Proceeding to chunk selection.' }],
        details: { chunkCount: session.allChunks.length },
        terminate: true
      };
    },
    executionMode: 'sequential'
  };
}
