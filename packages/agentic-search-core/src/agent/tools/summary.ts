// src/agent/tools/summary.ts
// @summary tool — pi-agent adapter. Delegates to AnswerSkill + shared selectChunks.

import { Type } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { RequestSession } from '../session';
import type { SkillBundle } from '../skills';
import { convertCitations } from '../../utils/citation';
import { formatAnswerSummary } from '../../skills/expertise/answer';
import { selectChunks } from '../hooks/after_tool_call';

export function createSummaryTool(session: RequestSession, skills: SkillBundle): AgentTool {
  return {
    name: 'summary',
    label: 'Generate Answer',
    description:
      'Generate final answer from retrieved chunks. Call after gathering sufficient information.',
    parameters: Type.Object({
      reasoning: Type.Optional(Type.String())
    }),
    execute: async (_tcId: string, _params: unknown) => {
      const chunks = session.allChunks;

      // Followup with no chunks: answer from chat history
      if (
        chunks.length === 0 &&
        session.playbook === 'followup_query' &&
        session.chatHistory.length > 0
      ) {
        const t0 = Date.now();
        const historyText = session.chatHistory.map((m) => `${m.role}: ${m.content}`).join('\n\n');
        const resp = await session.providers.llm.chat(
          [
            {
              role: 'system',
              content: 'Format the conversation history as requested. Use ONLY the history below.'
            },
            {
              role: 'user',
              content: `${session.question}\n\nConversation history:\n${historyText}`
            }
          ],
          { temperature: 0.3, maxTokens: session.config.answerMaxTokens }
        );
        session.ttftMs = Date.now() - t0;
        session.answer = resp.content;
        session.confidence = 0.5;
        session.answerGenerated = true;
        return {
          content: [
            {
              type: 'text',
              text: formatAnswerSummary({ answer: resp.content, citedIds: [], confidence: 0.5 })
            }
          ],
          details: { answer: resp.content, citedIds: [], confidence: 0.5 },
          terminate: true
        };
      }

      // No chunks at all → refuse
      if (chunks.length === 0) {
        session.refuse = true;
        session.reflectionLabel = 'irrelevant';
        session.reflectionReason = 'No relevant chunks after relevance filtering';
        return {
          content: [{ type: 'text', text: 'No relevant information found in the knowledge base.' }],
          details: { answer: 'No relevant information found.', citedIds: [], confidence: 0 },
          terminate: true
        };
      }

      // Select chunks via shared pipeline (no duplicate of handleDoneResult logic)
      const finalChunks = await selectChunks(session, skills);
      session.selectedChunks = finalChunks;
      session.chunkSelectionDone = true;

      // Generate answer
      const answerResult = await skills.answerSkill.execute({
        context: null as never,
        query: session.question,
        chunks: finalChunks,
        history: session.chatHistory
      });

      if (answerResult.success && answerResult.data) {
        const ans = answerResult.data as {
          answer: string;
          citedIds: string[];
          confidence: number;
          reflectionLabel?: string;
          reflectionReason?: string;
          refuse?: boolean;
          ttftMs?: number;
          usage?: { inputTokens?: number; outputTokens?: number };
        };
        if (ans.usage) {
          session.llmInputTokens += ans.usage.inputTokens || 0;
          session.llmOutputTokens += ans.usage.outputTokens || 0;
        }
        const chunkIdMap = new Map<number, string>();
        finalChunks.forEach((c, i) => chunkIdMap.set(i + 1, String(c.id || i)));
        session.answer = convertCitations(ans.answer, chunkIdMap) || ans.answer;
        session.citedIds = ans.citedIds.map(String);
        session.confidence = ans.confidence;
        session.reflectionLabel = ans.reflectionLabel || '';
        session.reflectionReason = ans.reflectionReason || '';
        session.refuse = ans.refuse || false;
        session.answerGenerated = true;
        if (ans.ttftMs != null) session.ttftMs = ans.ttftMs;

        return {
          content: [
            {
              type: 'text',
              text: formatAnswerSummary({
                answer: ans.answer,
                citedIds: ans.citedIds.map(String),
                confidence: ans.confidence,
                reflectionLabel: ans.reflectionLabel,
                reflectionReason: ans.reflectionReason
              })
            }
          ],
          details: { answer: ans.answer, citedIds: ans.citedIds, confidence: ans.confidence },
          terminate: true
        };
      }

      return {
        content: [{ type: 'text', text: 'Answer generation failed.' }],
        details: {},
        terminate: true
      };
    },
    executionMode: 'sequential'
  };
}
