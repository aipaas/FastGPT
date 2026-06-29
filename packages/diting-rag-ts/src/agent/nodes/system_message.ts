// src/agent/nodes/system_message.ts
// buildSystemMessage — 搜索后重建 system message

import type { AgenticRAGStateType } from '../../types/state';
import type { LLMMessage } from '../../types/message';
import { PLAYBOOKS } from '../playbooks/templates';
import { detectLang } from '../../utils/lang';
import { buildLanguageConfig } from '../../utils/lang_directive';

export function buildSystemMessage(
  state: AgenticRAGStateType,
  searchOnly: boolean
): LLMMessage | null {
  // followup_query：检测是否需要搜索（原 system message 是否含 Suggested Queries）
  if (state.playbook === 'followup_query' && (!state.searchCount || state.searchCount === 0)) {
    const hasQueries = (state.rewriteQueries?.length ?? 0) > 0;
    const done = searchOnly ? '@done' : '@summary';

    const suggestedQueries = hasQueries
      ? '\n\n## Suggested Queries\n' +
        (state.rewriteQueries ?? []).map((q) => `- ${q}`).join('\n') +
        '\n\nSearch these queries directly with @search.'
      : '';

    const followupMsg = hasQueries
      ? `Substantive follow-up. Copy the Suggested Queries below EXACTLY into @search({"query": "Q1\\nQ2\\n..."}). Do NOT modify, rewrite, or translate them. Do NOT search the literal question text.`
      : `Reformatting follow-up. The answer is in the conversation history — call ${done} directly. Do NOT search.`;

    // reformatting 无需搜索，不注入 language directive
    let directiveBlock = '';
    if (hasQueries) {
      const userLang = detectLang(state.question);
      const { directive } = buildLanguageConfig(state.initialLanguageStats, userLang);
      directiveBlock = '\n\n[LANGUAGE DIRECTIVE]\n' + directive;
    }

    return {
      role: 'system',
      id: 'system-playbook',
      content: followupMsg + suggestedQueries + directiveBlock
    };
  }
  if (!state.searchCount || state.searchCount === 0) return null;

  // 从 PlaybookDef 取搜索后评估指令模板，填入 ${done}
  const playbook = PLAYBOOKS[state.playbook] || PLAYBOOKS.general;
  const template = searchOnly ? playbook.postSearchSearchOnly : playbook.postSearch;
  const done = searchOnly ? '@done' : '@summary';
  const postSearchInstructions = template.replace(/\$\{done\}/g, done);

  const userLang = detectLang(state.question);
  const { directive: languageDirective } = buildLanguageConfig(
    state.initialLanguageStats,
    userLang
  );

  let searchDetails = `━━━ SEARCHED: ${state.searchCount} round(s), ${state.allChunks.length} chunks ━━━\n`;
  if (state.searchQueries.length > 0) {
    searchDetails += `Queries: ${state.searchQueries
      .slice(-10)
      .map((q) => `"${q}"`)
      .join(', ')}\n`;
  }
  if (state.allChunks.length > 0) {
    const allChunks = [...state.allChunks].sort(
      (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
    );
    // 过滤 false-positive：高 reranker 低 LLM = 关键词误匹配，不展示给 agent
    const relevantChunks = allChunks.filter((c) => {
      const llm = c.llm_sub_query_score;
      return llm === undefined || llm >= 5;
    });
    const topChunks = relevantChunks.slice(0, 5);

    if (topChunks.length > 0) {
      searchDetails += 'These chunks are already retrieved. @done proceeds to answer.\n';
      for (const c of topChunks.slice(0, 3)) {
        const s = (c.rerankScore ?? c.score ?? 0).toFixed(3);
        const llmScore = c.llm_sub_query_score;
        const tag = llmScore !== undefined ? ` [llm:${llmScore}]` : '';
        const p = c.content.replace(/\\n/g, ' ').substring(0, 120);
        searchDetails += `  [${s}]${tag} ${p}...\n`;
      }
    } else {
      searchDetails += `${state.allChunks.length} chunks retrieved but none passed relevance filter. Consider @query_rewrite.\n`;
    }
  }

  const priorCtx = state.priorContext ? `\n\n## Prior Context\n${state.priorContext}` : '';
  // 指令优先——model 先看到结论再看到数据
  const content =
    postSearchInstructions +
    '\n\n## Search Status\n' +
    searchDetails +
    '\n\n' +
    languageDirective +
    priorCtx;

  return { role: 'system', id: 'system-playbook', content };
}
