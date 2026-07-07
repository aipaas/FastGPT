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
      )
    }),
    execute: async (_toolCallId: string, params: any) => {
      const p = params || {};
      const findings: string[] = p.findings || [];
      const lacks: string[] = p.lacks || [];
      const sufficient = p.sufficient as boolean | undefined;
      const keyChunks: Array<{ chunk_id: string; key_info?: string | null }> = p.key_chunks || [];

      // Merge findings (dedup)
      for (const x of findings) {
        if (!session.findings.includes(x)) session.findings.push(x);
      }
      // Record key chunk annotations
      for (const a of keyChunks) {
        session.keyChunkAnnotations.set(a.chunk_id, a.key_info ?? null);
      }

      session.lacks = lacks;

      const { forcedSummary, nextLacksKey } = evaluateAssess(lacks, session.prevLacksKey);
      session.prevLacksKey = nextLacksKey;

      if (forcedSummary) {
        session.forcedSummary = true;
        return {
          content: [{ type: 'text', text: 'Lacks unchanged. Call @summary now.' }],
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
