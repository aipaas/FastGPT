// src/agent/classifier.ts
// Playbook classifier — pre-processing step.
// Migrated from playbooks/router.ts and nodes.ts routePlaybook.
// Pure functions; no LangGraph dependency.

import { PLAYBOOKS, getAllPlaybookNames } from './playbooks/templates';
import { detectLang } from '../utils/lang';
import { buildClassifierPrompt } from '../utils/prompt_loader';
import { extractChatHistoryInfo } from '../utils/compression';
import { parseJSON } from '../utils/json_parser';
import { buildLanguageConfig } from '../utils/lang_directive';
import { buildSynonymDictSummary } from './roleplay_rewriter';
import type { RequestSession } from './session';

export interface ClassifierResult {
  playbook: string;
  analysis: string;
  reason: string;
  queries: string[];
  queriesLang: string;
  method: 'llm' | 'rule';
  resolvedQuery?: string;
  /** Short snake_case label for the inferred domain (≤ 30 chars).
   *  Examples: "sxf_security", "education_primary", "general_it".
   *  Serves as a primer for the downstream RolePlay refiner. */
  domain?: string;
  /** Concise domain background description (≤ 100 tokens) serving as a primer
   *  for downstream RolePlay refinement. Includes (1) domain name, (2) key
   *  products/concepts/terms inferred from question + prior context + chat
   *  history, (3) typical retrieval surfaces authoritative documents use. */
  domainContext?: string;
}

// ── Rule-based routing (simplified, full version in router.ts) ──

function ruleBasedRoute(question: string): { playbook: string; matched: boolean } {
  const q = question.toLowerCase();
  const rules: Array<{ playbook: string; triggers: string[] }> = [
    {
      playbook: 'comparative_analysis',
      triggers: ['对比', '区别', '差异', 'compare', 'vs', 'versus']
    },
    {
      playbook: 'troubleshooting',
      triggers: ['错误', 'error', 'fail', '失败', 'not working', 'fix']
    },
    { playbook: 'deep_research', triggers: ['有哪些', 'all', 'list', 'every', '全部'] }
  ];
  for (const rule of rules) {
    if (rule.triggers.some((t) => q.includes(t))) {
      return { playbook: rule.playbook, matched: true };
    }
  }
  return { playbook: 'simple_query', matched: false };
}

/**
 * L4.2: Fast path for non-followup short queries — skip LLM classifier when:
 * 1. No chat history (no risk of missing pronoun reference)
 * 2. Question is short (< 15 chars) — likely simple factual lookup
 * 3. Rule-based routing matched a non-simple playbook (preserves existing rule behavior)
 * Otherwise falls back to LLM classifier.
 *
 * Returns null when fast path is NOT applicable (LLM classifier required).
 */
function tryFastPath(session: RequestSession): ClassifierResult | null {
  const { question, chatHistory } = session;
  // Only skip LLM when there is no chat history AND question is short.
  // Followup detection requires LLM analysis of chat history.
  if (chatHistory.length > 0) return null;
  if (question.length >= 15) return null;

  const lang = detectLang(question);
  const { trackerConfig } = buildLanguageConfig(session.initialLanguageStats, lang);
  const queriesLang = trackerConfig.defaultLang;
  const rule = ruleBasedRoute(question);

  session.logger?.info(
    `[classifier] fast-path: short query (${question.length} chars), no chat history → rule-based`
  );

  return {
    playbook: rule.playbook,
    analysis: '',
    reason: 'Fast-path: short non-followup query',
    queries: [question],
    queriesLang,
    method: 'rule',
    resolvedQuery: question,
    domain: '',
    domainContext: ''
  };
}

// ── Main classify ───────────────────────────────────────

export async function classify(session: RequestSession): Promise<ClassifierResult> {
  // L4.2: fast-path for short non-followup queries without chat history
  const fast = tryFastPath(session);
  if (fast) return fast;

  const { question, chatHistory, priorContext, providers } = session;
  const llm = providers.llm;
  const lang = detectLang(question);
  // queriesLang should target KB document language for max recall, not user language
  const { trackerConfig } = buildLanguageConfig(session.initialLanguageStats, lang);
  const queriesLang = trackerConfig.defaultLang;
  // crossLang: user question language differs from KB dominant language.
  // In this case resolvedQuery is expected to be translated to queriesLang by the
  // classifier (see prompt rule "Cross-language normalization"), and should be
  // used as the retrieval anchor instead of the original-language session.question,
  // otherwise the first retrieval query stays in user language and recalls 0
  // from the dominant-language KB.
  const crossLang = lang !== queriesLang;

  // Extract chat history summary for classifier
  const historySummary = chatHistory.length > 0 ? extractChatHistoryInfo(chatHistory) : null;
  if (historySummary) {
    session.previousTopics = historySummary.previousTopics ?? [];
    session.previousPlaybooks = historySummary.previousPlaybooks ?? [];
    session.chatEntities = historySummary.entities ?? [];
  }

  try {
    // Build KB language stats for prompt (only when initialLanguageStats has data)
    const stats = session.initialLanguageStats;
    let kbLangStats: { confidence: string; breakdown: string } | undefined;
    if (stats && Object.keys(stats).length > 0) {
      const total = Object.values(stats).reduce((s, c) => s + c, 0);
      if (total > 0) {
        kbLangStats = {
          confidence: trackerConfig.confidence,
          breakdown: Object.entries(stats)
            .filter(([, c]) => c > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([l, c]) => `${Math.round((c / total) * 100)}% ${l}`)
            .join(', ')
        };
      }
    }

    const prompt = buildClassifierPrompt({
      question,
      lang,
      queriesLang,
      summary: historySummary,
      priorContext: priorContext || '',
      kbLangStats,
      preRetrievalChunks: session.preRetrievalChunks,
      synonymDictSummary: buildSynonymDictSummary(session.synonymDict || {}),
      playbookDescriptions: getAllPlaybookNames()
        .map((n) => PLAYBOOKS[n]?.description || n)
        .join('\n')
    });

    const _t0 = Date.now();
    const response = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.3,
      maxTokens: 1024
    });
    const _elapsed = Date.now() - _t0;
    session.logger?.info(
      `[classifier] event=llm_done elapsed=${_elapsed}ms ` +
        `question="${question}" lang=${lang} queriesLang=${queriesLang} ` +
        `priorContext=${!!priorContext} chatHistory=${chatHistory.length} ` +
        `promptLen=${prompt.length} responseLen=${response.content.length}`
    );
    session.logger?.debug(`[classifier] event=response_full\n${response.content}`);

    const parsed = parseJSON(response.content);
    if (!parsed) throw new Error('Empty classifier response');

    const data = parsed as Record<string, unknown>;
    const validPlaybooks = getAllPlaybookNames();
    if (!data.playbook || !validPlaybooks.includes(data.playbook as string)) {
      throw new Error(`Invalid playbook: ${data.playbook}`);
    }

    const playbook = data.playbook as string;
    const llmQueries = (data.queries as string[]) || [];
    const resolvedQuery = (data.resolvedQuery as string) || question;
    const domain = (data.domain as string) || '';
    const domainContext = (data.domain_context as string) || (data.domainContext as string) || '';

    // L4.2: For followup_query, only prepend resolvedQuery when the LLM
    // actually resolved pronouns (resolvedQuery differs from the original
    // question) AND the LLM provided substantive queries (llmQueries.length > 0).
    //
    // If llmQueries is [], the LLM has explicitly decided no retrieval is
    // needed (e.g. reformatting followup "整理成 Markdown 表格"). Prepending
    // resolvedQuery would inject a long descriptive sentence as a search
    // query, triggering a wasteful retrieval that the LLM did not intend.
    // The reformatting flow should bypass @search entirely (runner.ts:157
    // followupNoSearch = playbook === 'followup_query' && queries.length === 0).
    //
    // For non-followup playbooks, keep the original session.question as
    // the anchor (preserves terminology standardization from priorContext).
    //
    // EXCEPTION: when crossLang (user language differs from KB dominant
    // language), the prompt instructs the LLM to translate resolvedQuery
    // into queriesLang (see prompt rule "Cross-language normalization").
    // In that case, use resolvedQuery as the retrieval anchor so the first
    // query is in the KB dominant language and can actually recall KB chunks.
    // Falling back to session.question would leave the first query in user
    // language and recall 0 from the dominant-language KB.
    const isFollowupResolved =
      playbook === 'followup_query' && resolvedQuery !== question && llmQueries.length > 0;
    const useResolvedAsAnchor =
      crossLang && !isFollowupResolved && resolvedQuery && resolvedQuery !== question;
    const anchorQuestion = useResolvedAsAnchor
      ? resolvedQuery
      : isFollowupResolved
        ? resolvedQuery
        : session.question;
    const shouldPrepend = !playbook || playbook !== 'followup_query' || isFollowupResolved;

    return {
      playbook,
      analysis: (data.analysis as string) || '',
      reason: (data.reason as string) || '',
      queries: shouldPrepend ? [anchorQuestion, ...llmQueries] : llmQueries,
      queriesLang: (data.queries_lang as string) || queriesLang,
      method: 'llm',
      resolvedQuery,
      domain,
      domainContext
    };
  } catch (e) {
    session.logger?.warn(`[classifier] LLM failed: ${e instanceof Error ? e.message : String(e)}`);
    const rule = ruleBasedRoute(question);
    return {
      playbook: rule.playbook,
      analysis: '',
      reason: 'Rule-based fallback',
      queries: [session.question],
      queriesLang,
      method: 'rule',
      domain: '',
      domainContext: ''
    };
  }
}
