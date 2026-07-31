// src/agent/hooks/transform_context.ts
// transformContext hook — inject signals into agent context before each LLM call.
// Merges: buildSystemMessage (search status), buildProgressGuidance (plan + signals),
// LanguageTracker guidance, L1/L2 scoring signals.

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { RequestSession } from '../session';
import { detectLang } from '../../utils/lang';
import { buildLanguageConfig } from '../../utils/lang_directive';
import { NO_TOOL_CALL_GUIDANCE } from '../constants';
import { SIMPLE_QUERY_HIGH_SCORE } from '../constants';
import { buildProgressGuidance } from './progress';
import { computeSignals } from './should_stop';
import { PLAYBOOKS } from '../playbooks/templates';

/** Build the full agent context before each LLM call */
export function createTransformContext(session: RequestSession) {
  return async function transformContext(
    messages: AgentMessage[],
    _signal?: AbortSignal
  ): Promise<AgentMessage[]> {
    // 0. Increment toolResultRound at turn start (per-turn, not per-tool — diting-rag-ts nodes.ts:1239)
    session.toolResultRound++;

    // 0.5. Await pending LLM Reflection so STOP signal is available
    //      before building the system message (avoids race between async
    //      reflection and the next LLM call — reflection steer can't catch
    //      an already-in-flight call).
    if (session.reflectionPromise) {
      try {
        await session.reflectionPromise;
      } catch {
        // reflection is best-effort; failure is non-blocking
      }
    }

    // 1. Compress old tool results
    const compressed = compressOldToolResults(messages, session);

    // 2a. No-tool-call retry: if the last assistant response was plain text (no tool calls),
    // inject guidance to force a tool call (mirrors diting-rag-ts retryWithGuidance)
    const lastMsg = compressed[compressed.length - 1];
    if (
      lastMsg &&
      (lastMsg as any).role === 'assistant' &&
      compressed.filter((m: any) => m.role === 'assistant').length <= 2 // only retry once
    ) {
      const content = (lastMsg as any).content;
      const hasToolCall = Array.isArray(content)
        ? content.some((b: any) => b.type === 'toolCall')
        : false;
      if (!hasToolCall) {
        compressed.push({
          role: 'user',
          content: [{ type: 'text', text: NO_TOOL_CALL_GUIDANCE }],
          id: 'no-tool-call-guidance'
        } as unknown as AgentMessage);
      }
    }

    // 2. Build progress guidance
    const guidance = buildProgressGuidance(session);

    // 3. Build language directive

    // 4. Build system message update (search status)
    const systemUpdate = buildSystemMessageUpdate(session);

    // 5. Inject guidance as a user message (before last assistant message)
    const augmented = [...compressed];

    // Replace system message if we have a search status update
    if (systemUpdate) {
      const sysIdx = augmented.findIndex(
        (m) => (m as unknown as Record<string, unknown>).role === 'system'
      );
      if (sysIdx >= 0) {
        augmented[sysIdx] = {
          role: 'system',
          content: [{ type: 'text', text: systemUpdate }]
        } as unknown as unknown as AgentMessage;
      } else {
        augmented.unshift({
          role: 'system',
          content: [{ type: 'text', text: systemUpdate }]
        } as unknown as AgentMessage);
      }
    }

    // Remove old guidance/reflection messages to avoid accumulation (pi is append-only, no ID-based reducer)
    const guidanceIds = [
      'progress-guidance',
      'language-guidance',
      'reflection-guidance',
      'no-tool-call-guidance'
    ];
    const deduped = augmented.filter((m) => {
      const id = (m as unknown as Record<string, unknown>).id as string | undefined;
      return !id || !guidanceIds.includes(id);
    });

    // Inject guidance at the END — as the most recent message, it has strongest influence
    if (guidance) {
      deduped.push({
        role: 'user',
        content: [{ type: 'text', text: guidance }],
        id: 'progress-guidance'
      } as unknown as AgentMessage);
    }

    // ── DEBUG: log message structure each turn ──
    session.logger?.debug(
      `[transformContext] sc=${session.searchCount} ch=${session.allChunks.length} ` +
        `playbook=${session.playbook} sysUpdate=${!!systemUpdate}(${systemUpdate?.length || 0}c) ` +
        `guidance=${!!guidance}(${guidance?.length || 0}c)`
    );
    if (systemUpdate) {
      session.logger?.debug(
        `[transformContext] sysUpdate preview: "${systemUpdate.substring(0, 400).replace(/\n/g, '↵')}"`
      );
    }
    if (guidance) {
      session.logger?.debug(
        `[transformContext] guidance preview: "${guidance.substring(0, 400).replace(/\n/g, '↵')}"`
      );
    }

    // Inject language guidance if LanguageTracker says so
    const langGuidance = getLanguageGuidance(session);
    if (langGuidance) {
      deduped.push({
        role: 'user',
        content: [{ type: 'text', text: langGuidance }],
        id: 'language-guidance'
      } as unknown as AgentMessage);
    }

    // Inject LLM reflection if available
    if (session.reflectionText) {
      deduped.push({
        role: 'user',
        content: [{ type: 'text', text: `[LLM Reflection]\n${session.reflectionText}` }],
        id: 'reflection-guidance'
      } as unknown as AgentMessage);
    }

    return deduped;
  };
}

/** Compress tool results: current round full, N-1 truncated to 150 chars, older compressed.
 *  Token budget optimization — reclaims context window for document chunks in later rounds. */
function compressOldToolResults(messages: AgentMessage[], session: RequestSession): AgentMessage[] {
  if (session.toolResultRound <= 1) return messages;
  const currentRound = session.toolResultRound;
  return messages.map((m) => {
    if (m.role !== 'toolResult') return m;
    const callId = (m as unknown as Record<string, unknown>).toolCallId as string | undefined;
    if (!callId) return m;

    // Find which round this tool result belongs to
    let msgRound = -1;
    for (const [round, ids] of session.toolResultCallIds.entries()) {
      if (ids.includes(callId)) {
        msgRound = round;
        break;
      }
    }
    if (msgRound < 0) return m;

    if (msgRound === currentRound) return m; // Current: keep full
    if (msgRound === currentRound - 1) {
      // N-1: truncate to first 150 chars
      const text = Array.isArray(m.content)
        ? m.content.map((c: any) => c.text || '').join(' ')
        : String(m.content || '');
      const truncated = text.length > 150 ? text.slice(0, 150) + ' [...truncated]' : text;
      return { ...m, content: [{ type: 'text' as const, text: truncated }] };
    }
    // N-2 and older: full compression
    return {
      ...m,
      content: [{ type: 'text' as const, text: '[Compressed] Earlier tool result.' }]
    };
  });
}

/** Build language directive for the current context */
/** Build replacement system message when searchCount > 0 OR followup reformatting.
 *  Mirrors diting-rag-ts buildSystemMessage (nodes/system_message.ts):
 *  completely replaces the original system prompt with post-search instructions. */
function buildSystemMessageUpdate(session: RequestSession): string | null {
  const isReformatting =
    session.playbook === 'followup_query' && session.rewriteQueries.length === 0;

  // ── Followup reformatting: no search needed ──
  if (isReformatting && session.searchCount === 0) {
    const done = session.searchOnly ? '@done' : '@summary';
    return `Reformatting follow-up. The answer is in the conversation history — call ${done} directly. Do NOT search. Do NOT output text — use the ${done} tool.`;
  }

  // ── Followup with queries but no search yet: inject suggested queries ──
  if (session.playbook === 'followup_query' && session.searchCount === 0) {
    const done = session.searchOnly ? '@done' : '@summary';
    const hasQueries = session.rewriteQueries.length > 0;
    if (hasQueries) {
      const suggested = session.rewriteQueries.map((q) => `- ${q}`).join('\n');
      const userLang = detectLang(session.question);
      const { directive } = buildLanguageConfig(session.initialLanguageStats, userLang);
      return `Substantive follow-up. Copy the Suggested Queries below EXACTLY into @search({"query": "Q1\\nQ2\\n..."}). Do NOT modify, rewrite, or translate them. Do NOT search the literal question text.\n\n## Suggested Queries\n${suggested}\n\nSearch these queries directly with @search. Your response MUST be a tool call — never output plain text.\n\n[LANGUAGE DIRECTIVE]\n${directive}`;
    }
    return `Follow-up question. Check if the chat history answers this. If not, use @search to find new information. Call ${done} when ready.`;
  }

  // ── No search yet → keep original system prompt ──
  if (session.searchCount === 0) return null;

  // ── Post-search: completely replace system prompt with playbook's postSearch template ──
  const done = session.searchOnly ? '@done' : '@summary';
  const playbookDef = PLAYBOOKS[session.playbook] || PLAYBOOKS.general;
  const template = session.searchOnly ? playbookDef.postSearchSearchOnly : playbookDef.postSearch;
  const postSearchInstructions = template.replace(/\$\{done\}/g, done);

  // Build the replacement system message
  const userLang = detectLang(session.question);
  const { directive } = buildLanguageConfig(session.initialLanguageStats, userLang);

  let prompt = postSearchInstructions;

  // Search status
  prompt += `\n\n## Search Status\n━━━ SEARCHED: ${session.searchCount} round(s), ${session.allChunks.length} chunks ━━━\n`;
  if (session.searchQueries.length > 0) {
    prompt += `Queries: ${session.searchQueries
      .slice(-5)
      .map((q) => `"${q}"`)
      .join(', ')}\n`;
  }

  // L4.2: Re-inject chat history context (previousTopics / chatEntities) into
  // the replacement system message. The original system prompt (with chat
  // history sections from prompt_loader) is overwritten when searchCount > 0,
  // causing the agent to lose conversational context for follow-up queries
  // after the first search round. Mirror prompt_loader's sections here so the
  // LLM can still resolve pronouns / references to prior turns.
  const topics = session.previousTopics ?? [];
  const entities = session.chatEntities ?? [];
  if (topics.length > 0 || entities.length > 0) {
    prompt += `\n\n## Conversation Context (for reference only)\n`;
    if (topics.length > 0) {
      prompt += `Previous Topics Discussed:\n${topics.map((t) => `- ${t}`).join('\n')}\n`;
    }
    if (entities.length > 0) {
      prompt += `Entities Mentioned:\n${entities.map((e) => `- ${e}`).join('\n')}\n`;
    }
    prompt += `Use these to resolve references in the current question. Do NOT treat prior turns as knowledge source — call @search for new info.\n`;
  }

  // L1.1: inject tracked dimensions so LLM knows what to fill in @assess
  // dimension_coverage field and what to target in @query_rewrite. Only
  // when session.missingDimensions is non-empty (set by @query_rewrite).
  if (session.missingDimensions.length > 0) {
    prompt += `\n## Tracked Dimensions\n`;
    prompt += session.missingDimensions
      .map((dim) => {
        const entry = session.dimensionCoverage.get(dim);
        const status = entry?.status ?? 'missing';
        return `- ${dim}: ${status}`;
      })
      .join('\n');
    prompt += `\n\nWhen calling @assess, you MUST fill 'dimension_coverage' field for each dimension above (status: 'covered'|'partial'|'missing', covered_by: [chunkIds]). When calling @query_rewrite, target ONLY dimensions with status 'missing' or 'partial'.\n`;
  }

  // Full chunk content — the agent needs to READ what was retrieved to
  // decide whether more searches are needed. Snippets cause false decisions.
  if (session.allChunks.length > 0) {
    const ranked = [...session.allChunks].sort(
      (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
    );
    prompt += `\n\n## Retrieved Chunks (${ranked.length} total)\n`;
    for (let i = 0; i < ranked.length; i++) {
      const c = ranked[i];
      const s = (c.rerankScore ?? c.score ?? 0).toFixed(3);
      const llm = c.llm_sub_query_score;
      prompt += `\n[${i + 1}] ${c.id} | score=${s}${llm !== undefined ? ` llm=${llm}` : ''}\n${c.content}\n`;
    }
  }

  // ── Pre-emptive stop: pre-execute results are clearly sufficient ──
  // The agent tends to over-search even when chunks already contain the
  // answer. When the first search round produces high-quality results,
  // bypass the agent's decision loop and force @summary.
  if (session.searchCount === 1 && session.playbook === 'simple_query') {
    const signals = computeSignals(session);
    session.logger?.info(
      `[preemptive-stop] sc=1 simple_query: bestRerank=${signals.bestRerank.toFixed(3)} threshold=${SIMPLE_QUERY_HIGH_SCORE} chunks=${session.allChunks.length}`
    );
    if (signals.bestRerank >= SIMPLE_QUERY_HIGH_SCORE) {
      session.logger?.info(`[preemptive-stop] TRIGGERED → forcing @summary`);
      // v27-A: 直接 set session.done = true，让 stream_fn STOP bypass 跳过 7s LLM_DECISION
      // 之前只改 system prompt 让 LLM 自己决定调 @summary，仍要花 7s LLM 调用
      // preemptive-stop 已决定走 @summary，LLM 决策是冗余的
      (session as any).done = true;
      prompt += `\n\n⚡ FIRST-SEARCH SUCCESS. Best score ${signals.bestRerank.toFixed(3)} ≥ ${SIMPLE_QUERY_HIGH_SCORE}.`;
      prompt += `\nYou have retrieved relevant results. Call ${done} NOW — do NOT search again.`;
      prompt += '\n\n[LANGUAGE DIRECTIVE]\n' + directive;
      prompt += `\n\nYour ONLY valid response: call ${done}.`;
      return prompt;
    }
  }

  // Language directive
  prompt += `\n[LANGUAGE DIRECTIVE]\n${directive}`;

  // Inject classifier-suggested queries — the agent can use these as
  // starting points for @search if the original query's results are
  // insufficient. THe suggestiions are hints, not commands.
  if (
    session.classificationQueries.length > 0 &&
    !session.classificationQueries.every((q) => session.searchQueries.includes(q))
  ) {
    const pending = session.classificationQueries.filter((q) => !session.searchQueries.includes(q));
    if (pending.length > 0) {
      prompt += '\n\n## Suggested Alternative Queries (not yet searched)\n';
      for (const q of pending.slice(0, 10)) {
        prompt += `  - ${q}\n`;
      }
      prompt += '\nIf the current results are insufficient, @search one or more of these.';
    }
  }

  // Hard requirement: response MUST be a tool call, never plain text
  prompt += `\n\nCRITICAL: Your response MUST be a tool call (${done} or @search or @query_rewrite). Never output plain text.`;

  // Reflection STOP signal: when LLM Reflection says STOP, amplify it in the system message
  if (session.reflectionText && session.reflectionText.includes('STOP')) {
    prompt += '\n\n⚠️ REFLECTION SAYS STOP. Call @done NOW. Do NOT continue searching.';
  }

  // Re-inject synonym dictionary into post-search system prompt — the original
  // system prompt (with synonym hints from injectSynonymHints) is replaced when
  // searchCount > 0, so the agent loses KB terminology after the first round.
  if (session.synonymDict && Object.keys(session.synonymDict).length > 0) {
    const entries = Object.entries(session.synonymDict);
    prompt +=
      '\n\n## KB Synonym Dictionary\nUse these STANDARDIZED terms in @search queries (the KB uses the term on the LEFT):\n';
    for (const [std, aliases] of entries) {
      prompt += `  "${std}" ← ${aliases.join(', ')}\n`;
    }
  }

  return prompt;
}

/** Get language guidance from LanguageTracker */
function getLanguageGuidance(session: RequestSession): string | null {
  if (!session.languageTracker) return null;
  const filtered =
    session.selectedChunks.length > 0
      ? session.selectedChunks
      : session.lastSearchChunks.filter((c) => (c.rerankScore ?? c.score ?? 0) > 0.3);
  const result = session.languageTracker.buildGuidance(filtered);
  // Propagate suppressEarlyStop
  if (result) {
    session.suppressEarlyStop = result.suppressEarlyStop;
    return result.guidance;
  }
  return null;
}
