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
import type { RequestSession } from './session';

export interface ClassifierResult {
  playbook: string;
  analysis: string;
  reason: string;
  queries: string[];
  queriesLang: string;
  method: 'llm' | 'rule';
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

// ── Main classify ───────────────────────────────────────

export async function classify(session: RequestSession): Promise<ClassifierResult> {
  const { question, chatHistory, priorContext, providers } = session;
  const llm = providers.llm;
  const lang = detectLang(question);
  // queriesLang should target KB document language for max recall, not user language
  const { trackerConfig } = buildLanguageConfig(session.initialLanguageStats, lang);
  const queriesLang = trackerConfig.defaultLang;

  // Extract chat history summary for classifier
  const historySummary = chatHistory.length > 0 ? extractChatHistoryInfo(chatHistory) : null;
  if (historySummary) {
    session.previousTopics = historySummary.previousTopics ?? [];
    session.previousPlaybooks = historySummary.previousPlaybooks ?? [];
    session.chatEntities = historySummary.entities ?? [];
  }

  try {
    const prompt = buildClassifierPrompt({
      question,
      lang,
      queriesLang,
      summary: historySummary,
      priorContext: priorContext || '',
      playbookDescriptions: getAllPlaybookNames()
        .map((n) => PLAYBOOKS[n]?.description || n)
        .join('\n')
    });

    const response = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.3,
      maxTokens: 1024
    });

    session.logger?.info(
      `[classifier] question="${question.slice(0, 100)}" lang=${lang} queriesLang=${queriesLang} ` +
        `priorContext=${!!priorContext} chatHistory=${chatHistory.length} ` +
        `promptLen=${prompt.length} prompt="${prompt.slice(0, 300).replace(/\n/g, '↵')}" ` +
        `response="${response.content.slice(0, 300)}"`
    );

    const parsed = parseJSON(response.content);
    if (!parsed) throw new Error('Empty classifier response');

    const data = parsed as Record<string, unknown>;
    const validPlaybooks = getAllPlaybookNames();
    if (!data.playbook || !validPlaybooks.includes(data.playbook as string)) {
      throw new Error(`Invalid playbook: ${data.playbook}`);
    }

    const playbook = data.playbook as string;
    const llmQueries = (data.queries as string[]) || [];

    return {
      playbook,
      analysis: (data.analysis as string) || '',
      reason: (data.reason as string) || '',
      // Prepend the original standardized question so the first search
      // round always uses the exact KB terminology (from priorContext alias
      // standardization, e.g. "NGFW" not "firewall"). Without this, the
      // classifier's English queries lose standard terms, causing
      // SEMANTIC_DEVIATION + TERMINOLOGY_GAP on otherwise recallable chunks.
      //
      // BUT: for followup_query, the original question is meaningless as a
      // search query — formatting followups ("整理成 Markdown 表格") need no
      // new search at all, and contextless followups ("还有其它方法吗") rely
      // on the LLM-generated queries. Prepending the literal question would
      // mislead the agent into searching it (wasting a round + embedding +
      // MongoDB budget). Skip prepend for followup_query.
      queries: playbook === 'followup_query' ? llmQueries : [session.question, ...llmQueries],
      queriesLang: (data.queries_lang as string) || queriesLang,
      method: 'llm'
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
      method: 'rule'
    };
  }
}
