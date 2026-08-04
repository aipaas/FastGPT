// src/agent/runner.ts
// Pi-based Agentic Search Runner.
import type { AgenticSearchProviders, AgenticSearchConfig } from '../ports/agentic';
import { wrapProviderWithDefaults } from '../ports/llm';
import type { LLMMessage } from '../types/message';
import { buildRequiredConfig, createSkills } from './skills';
import { RequestSession } from './session';
import { classify } from './classifier';
import { buildSystemPrompt } from './system_prompt';
import { executePlan } from './plan_executor';
import {
  createSearchTool,
  createRewriteTool,
  createSummaryTool,
  createDoneTool,
  createAssessTool
} from './tools/index';
import { createHooks } from './playbooks/hooks_factory';
import { detectLang } from '../utils/lang';
import { buildLanguageConfig } from '../utils/lang_directive';
import { createStreamFn } from './stream_fn';
import { AGENT_EVENTS } from './stream';
import { ASSESS_PLAYBOOKS } from './constants';
import { STAGE1_ENABLED_PLAYBOOKS } from '../skills/atomic/chunk_selector';
import { convertCitations } from '../utils/citation';
import { LLM_DRIVEN_SELECTOR } from '../config/settings';
import { Agent } from '@earendil-works/pi-agent-core';

export interface CreateAgenticSearchOptions {
  providers: AgenticSearchProviders;
  config?: AgenticSearchConfig;
}
export interface AgenticSearchResult {
  chunks: any[];
  // v25: session.allChunks（retrieve 后去重的所有 chunks，preemptive-stop 前）
  // 供 verify_badcase 算 raw_hit_at_k，对齐 0714 baseline 的 actual_kids 口径
  allChunks?: any[];
  // v25: chunk_selector stage 5 之前的完整 LLM listwise 排序结果
  // 供 verify_badcase 算 hit_at_k，对齐 0714 baseline 的 actual_kids 口径
  rankedChunks?: any[];
  searchQueries: string[];
  searchCount: number;
  toolCallCount: number;
  playbook: string;
  executionPath: string[];
  embeddingTokens?: number;
  rerankInputTokens?: number;
  llmInputTokens?: number;
  llmOutputTokens?: number;
  analysis?: string;
  answer?: string;
  confidence?: number;
  ttftMs?: number;
  citedIds?: string[];
  reflectionLabel?: string;
  reflectionReason?: string;
  refuse?: boolean;
  reasoningText?: string;
  queryLanguage?: string;
}
export { AGENT_EVENTS };

function historyToMsgs(h: Array<{ role: string; content: string }>) {
  const ts = Date.now() - 10000;
  return h.map((m) =>
    m.role === 'user'
      ? { role: 'user', content: [{ type: 'text' as const, text: m.content }], timestamp: ts }
      : ({
          role: 'assistant' as const,
          content: [{ type: 'text' as const, text: m.content }],
          stopReason: 'end_turn' as const,
          timestamp: ts
        } as any)
  );
}

function mkModel(llm: AgenticSearchProviders['llm']) {
  const mi = llm.getModelInfo
    ? llm.getModelInfo()
    : { name: 'custom', contextWindow: 16000, maxOutputTokens: 8192 };
  return {
    id: mi.name,
    name: mi.name,
    api: (llm as any).apiType || 'openai',
    provider: (llm as any).providerName || 'custom',
    baseUrl: (llm as any).endpoint || process.env.LLM_BASE_URL || 'http://localhost:3000/v1',
    contextWindow: mi.contextWindow,
    maxTokens: mi.maxOutputTokens,
    input: [],
    cost: {}
  };
}

export function createAgenticSearch(options: CreateAgenticSearchOptions) {
  const providers: AgenticSearchProviders = {
    ...options.providers,
    llm: wrapProviderWithDefaults(options.providers.llm)
  };
  const cfg = buildRequiredConfig(options.config);
  const logger: any = providers.logger || {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {}
  };

  const stream = async function* (params: {
    query: string;
    datasetIds: string[];
    history?: Array<{ role: string; content: string }>;
    priorContext?: string;
    /** KB 同义词映射表（标准化词 → 变体列表）。注入到系统提示词以便 agent 用标准术语搜索 */
    synonymDict?: Record<string, string[]>;
    initialLanguageStats?: Record<string, number> | null;
  }) {
    const st = Date.now();
    const {
      query,
      datasetIds,
      history = [],
      priorContext,
      synonymDict,
      initialLanguageStats
    } = params;
    yield { step: AGENT_EVENTS.STARTED, detail: query, timestamp: st };

    const skills = createSkills(providers);
    const session = new RequestSession(providers, cfg, logger);
    session.question = query;
    session.originalQuestion = query;
    session.datasetIds = datasetIds;
    session.chatHistory = history as LLMMessage[];
    session.priorContext = priorContext || '';
    session.synonymDict = synonymDict || {};
    session.startTime = st;
    if (initialLanguageStats != null) session.initialLanguageStats = initialLanguageStats;

    // ── Sequential: classifier first, then decide whether to pre-search ──
    // classifier 的输出（playbook + queries）本身就是预检索决策的依据，且
    // classifier 不依赖预检索结果。所以先跑 classifier，再依据 cls.playbook
    // 决定是否预检索原始 query。
    //
    // 非 followup：预检索原始 query，提供 baseline chunks 给 agent 第一轮
    // followup（无论 reformatting 还是 contextless）：跳过预检索
    //   - reformatting（"整理成 Markdown 表格"）：queries=[]，agent 通过 @summary 用 chatHistory 答复
    //   - contextless（"还有其它方法吗"）：classifier 生成的新 queries 注入 system prompt 作为
    //     Suggested Queries，agent 第一轮自己决定调用 @search
    //
    // 预检索用原始字面 query 跳过近义词标准化，保留版本号、产品型号等字面锚点
    // 详见 doc/agentic_search_vs_baseline_analysis_20260720.md §10 B1
    const cls = await classify(session);

    session.playbook = cls.playbook;
    session.analysis = cls.analysis;
    session.reason = cls.reason;
    session.classificationQueries = cls.queries;
    session.classificationMethod = cls.method;
    // 存分类器 LLM 重写的简洁问题，供 listwise 等 LLM 语义判断使用
    // 详见 .claude/design/agentic_search_listwise_query_semantic_fix.md
    session.resolvedQuery = cls.resolvedQuery || '';
    if (cls.playbook === 'followup_query' || cls.queries.length >= 2) {
      session.rewriteQueries = cls.queries;
    }
    const ul = detectLang(query);
    const { trackerConfig } = buildLanguageConfig(initialLanguageStats ?? null, ul);
    session.initLanguageTracker(trackerConfig);
    session.followupNoSearch = cls.playbook === 'followup_query' && cls.queries.length === 0;
    session.executionPath = [`route_playbook(${cls.playbook}:${cls.method})`];

    const isFollowup = cls.playbook === 'followup_query';
    if (!isFollowup) {
      await executePlan(
        [
          {
            step: 1,
            strategy: 'original_query',
            queries: [query],
            parallel: true,
            executed: false,
            failed: false
          }
        ],
        session,
        skills,
        providers,
        cfg
      );
      session.markAnchorChunks();
      session.executionPath.push(`plan_executor(original_query) → ${session.allChunks.length}c`);
    }

    // Emit events (classifier output + search status)
    yield {
      step: AGENT_EVENTS.PLAYBOOK_SELECTED,
      extra: { analysis: cls.analysis, playbook: cls.playbook, queries: cls.queries },
      timestamp: Date.now()
    };
    if (!isFollowup) {
      yield {
        step: AGENT_EVENTS.SEARCHING,
        extra: { queries: [query] },
        timestamp: Date.now()
      };
      yield {
        step: AGENT_EVENTS.SEARCH_DONE,
        extra: { chunkCount: session.allChunks.length },
        timestamp: Date.now()
      };
    }

    // searchOnly mode + reformatting followup: no search needed, no answer needed → return chunks directly
    // non-searchOnly: let agent run — the followup prompt says "call @summary with chatHistory content"
    if (session.followupNoSearch && session.searchOnly) {
      session.chunkSelectionDone = true;
      session.done = true;
      yield session.buildResult();
      return;
    }

    session.chunkSelectorCfg = skills.chunkSelectorSkill;
    session.skillsRef = skills; // for @done chunk_selector
    const tools: any[] = [createSearchTool(session, skills), createRewriteTool(session, skills)];
    if (ASSESS_PLAYBOOKS.has(session.playbook)) tools.push(createAssessTool(session));
    tools.push(session.searchOnly ? createDoneTool(session) : createSummaryTool(session, skills));

    const hooks = createHooks(session, skills, providers);
    let sp = injectSearchHints(
      buildSystemPrompt(cls.playbook, session.searchOnly),
      session.priorContext
    );
    sp = injectSynonymHints(sp, session.synonymDict);

    const msgs = [
      ...historyToMsgs(history),
      {
        role: 'user',
        content: [{ type: 'text' as const, text: query }],
        timestamp: Date.now()
      } as any
    ];

    const agent = new Agent({
      initialState: {
        systemPrompt: sp,
        model: mkModel(providers.llm) as any,
        thinkingLevel: 'off',
        tools,
        messages: msgs
      },
      convertToLlm: hooks.convertToLlm as any,
      transformContext: hooks.transformContext as any,
      beforeToolCall: hooks.beforeToolCall as any,
      afterToolCall: hooks.afterToolCall as any,
      streamFn: createStreamFn({ llm: providers.llm, logger, session }) as any
    } as any);

    hooks.setAgent(agent);

    let evq: any[] = [],
      done = false,
      err: Error | null = null;
    agent.subscribe((e: any) => {
      if (e.type === 'tool_execution_start') evq.push({ t: 's', n: e.toolName, a: e.args });
      if (e.type === 'tool_execution_end')
        evq.push({ t: 'e', n: e.toolName, r: e.result, isError: !!e.isError });
      // Collect text deltas from message_update (for THINKING/ANSWER_DELTA events)
      if (e.type === 'message_update') {
        const delta = (e as any).textDelta || (e.assistantMessageEvent as any)?.partial;
        if (delta) evq.push({ t: 'delta', text: delta });
      }
    });
    agent
      .prompt(msgs)
      .catch((e: any) => {
        err = e;
      })
      .finally(() => {
        done = true;
      });

    let cnt = 0;
    while (!done && cnt < 600) {
      await new Promise((r) => setTimeout(r, 200));
      cnt++;
      // Drain session-pushed UI events (from afterToolCall, with actual queries/chunks)
      while (session.pendingUiEvents.length) {
        const ev = session.pendingUiEvents.shift()!;
        yield { step: ev.step, detail: ev.detail, extra: ev.extra, timestamp: Date.now() };
      }
      // Drain pi agent start/end events for logging (not UI emission)
      while (evq.length) {
        const x = evq.shift();
        if (x.t === 'delta') {
          yield {
            step: AGENT_EVENTS.THINKING,
            detail: typeof x.text === 'string' ? x.text : '',
            timestamp: Date.now()
          };
        }
      }
    }
    if (err) {
      // If we have chunks from previous searches, don't lose them on LLM failure
      if (session.allChunks.length > 0) {
        session.logger?.warn(
          `[runner] agent error but chunks exist (${session.allChunks.length}), returning with chunks`
        );
        if (!session.chunkSelectionDone) {
          session.selectedChunks = session.allChunks;
          session.chunkSelectionDone = true;
        }
        session.done = true;
        yield session.buildResult();
        return;
      }
      yield { step: AGENT_EVENTS.ERROR, detail: (err as Error).message, timestamp: Date.now() };
      return;
    }

    session.executionPath.push(
      `auto_agent(pi): sc=${session.searchCount}, tc=${session.toolCallCount}, ch=${session.allChunks.length}`
    );

    // ── Early-stop fallback: agent loop ended without calling @summary/@done ──
    // Mirrors diting-rag-ts shouldContinue early-stop → select_chunks → generate_answer

    session.logger?.debug(
      `[FALLBACK_TRACE] check: chunkSelectionDone=${session.chunkSelectionDone} ` +
        `allChunks=${session.allChunks.length} searchOnly=${session.searchOnly} ` +
        `scoringPromise=${!!session.scoringPromise} playbook=${session.playbook}`
    );

    // Await pending async scoring/reflection so chunk_selector has full LLM scores
    if (session.scoringPromise) {
      try {
        await session.scoringPromise;
      } catch {}
    }
    if (session.reflectionPromise) {
      try {
        await session.reflectionPromise;
      } catch {}
    }

    // followup + no chunks + chatHistory → generate answer from chatHistory
    if (
      !session.chunkSelectionDone &&
      session.allChunks.length === 0 &&
      session.playbook === 'followup_query' &&
      session.chatHistory.length > 0 &&
      !session.searchOnly
    ) {
      session.logger?.info(`[runner] early-stop fallback: followup from chatHistory`);
      try {
        const historyText = session.chatHistory
          .map((m) => `${(m as any).role}: ${(m as any).content}`)
          .join('\n\n');
        const resp = await providers.llm.chat(
          [
            {
              role: 'system',
              content: 'Format the conversation history as requested. Use ONLY the history below.'
            },
            {
              role: 'user',
              content: `${session.question}\n\nConversation history:\n${historyText}`
            }
          ] as any,
          { temperature: 0.3, maxTokens: session.config.answerMaxTokens }
        );
        session.answer = resp.content;
        session.confidence = 0.5;
        session.answerGenerated = true;
        session.chunkSelectionDone = true;
      } catch (e) {
        session.logger?.warn(
          `[runner] followup fallback failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }

    if (!session.chunkSelectionDone && session.allChunks.length > 0 && !session.searchOnly) {
      session.logger?.info(`[runner] early-stop fallback: forcing chunk_selector + answerSkill`);
      try {
        // 路径 C 改造 (c)：AGENTIC_LLM_DRIVEN_SELECTOR 默认 true，可通过 env 设 'false' 关闭
        const llmDrivenSelector = LLM_DRIVEN_SELECTOR();
        const skipStage2 =
          !llmDrivenSelector &&
          session.searchCount === 1 &&
          STAGE1_ENABLED_PLAYBOOKS.has(session.playbook);
        const pinnedChunkIds = session.getPinnedChunkIds();
        // Wider budget for retrieval eval; answerSkill truncates internally
        const evalBudget = Math.max(session.config.tokenBudget * 2, 20000);
        const selectResult = await skills.chunkSelectorSkill.execute({
          context: null as never,
          query: session.question,
          chunks: session.allChunks,
          tokenBudget: evalBudget,
          playbook: session.playbook,
          pinnedChunkIds,
          synonymDict: session.synonymDict,
          resolvedQuery: session.resolvedQuery,
          analysis: session.analysis,
          ...(skipStage2 ? { enableLLMRerank: false } : {})
        } as any);
        let finalChunks = session.allChunks;
        if (selectResult.success && selectResult.data) {
          finalChunks = (selectResult.data as any).selectedChunks || session.allChunks;
          // v25: 保存 stage 5 之前的完整 LLM listwise 排序结果到 session
          // 供 verify_badcase 算 hit_at_k，对齐 0714 baseline 的 actual_kids（rerank 顺序 50 chunks）口径
          session.rankedChunks = (selectResult.data as any).rankedChunks || finalChunks;
        }
        session.selectedChunks = finalChunks;
        session.chunkSelectionDone = true;

        const answerResult = await skills.answerSkill.execute({
          context: null as never,
          query: session.question,
          chunks: finalChunks,
          history: session.chatHistory
        } as any);
        if (answerResult.success && answerResult.data) {
          const ans = answerResult.data as any;
          const chunkIdMap = new Map<number, string>();
          finalChunks.forEach((c: any, i: number) => chunkIdMap.set(i + 1, String(c.id || i)));
          session.answer = convertCitations(ans.answer, chunkIdMap) || ans.answer;
          session.citedIds = (ans.citedIds || []).map(String);
          session.confidence = ans.confidence || 0;
          session.answerGenerated = true;
        }
      } catch (e) {
        session.logger?.warn(
          `[runner] early-stop fallback failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
    // searchOnly: just run chunk_selector
    if (!session.chunkSelectionDone && session.allChunks.length > 0 && session.searchOnly) {
      try {
        // 路径 C 改造 (c)：AGENTIC_LLM_DRIVEN_SELECTOR 默认 true，可通过 env 设 'false' 关闭
        const llmDrivenSelector = LLM_DRIVEN_SELECTOR();
        const skipStage2 =
          !llmDrivenSelector &&
          session.searchCount === 1 &&
          STAGE1_ENABLED_PLAYBOOKS.has(session.playbook);
        const pinnedChunkIds = session.getPinnedChunkIds();
        const evalBudget = Math.max(session.config.tokenBudget * 3, 30000);
        // 对齐 after_tool_call.ts:265-276：构造 pinnedDimensions，让缺失维度的 pinned chunk
        // 不被信息增益过滤误删，保留 high-precision chunk 进入 listwise top-1 候选
        const pinnedDimensions: Array<{ dimension: string; chunk_ids: string[] }> = [];
        if (session.missingDimensions.length > 0) {
          for (const dim of session.missingDimensions) {
            const entry = session.dimensionCoverage.get(dim);
            const coveredBy = entry?.covered_by ?? [];
            if (coveredBy.length > 0) {
              pinnedDimensions.push({ dimension: dim, chunk_ids: coveredBy });
            }
          }
        }
        const selectResult = await skills.chunkSelectorSkill.execute({
          context: null as never,
          query: session.question,
          chunks: session.allChunks,
          tokenBudget: evalBudget,
          playbook: session.playbook,
          pinnedChunkIds,
          synonymDict: session.synonymDict,
          missingDimensions: session.missingDimensions,
          pinnedDimensions: pinnedDimensions.length > 0 ? pinnedDimensions : undefined,
          answerMaxChunks: session.config.answerMaxChunks,
          resolvedQuery: session.resolvedQuery,
          analysis: session.analysis,
          ...(skipStage2 ? { enableLLMRerank: false } : {})
        } as any);
        if (selectResult.success && selectResult.data) {
          session.selectedChunks = (selectResult.data as any).selectedChunks || session.allChunks;
          // v25: 保存完整 LLM listwise 排序结果到 session
          session.rankedChunks = (selectResult.data as any).rankedChunks || session.selectedChunks;
        } else {
          session.selectedChunks = session.allChunks;
          session.rankedChunks = session.allChunks;
        }
        session.chunkSelectionDone = true;
      } catch {
        session.selectedChunks = session.allChunks;
        session.chunkSelectionDone = true;
      }
    }

    yield {
      step: AGENT_EVENTS.FINAL,
      extra: { searchCount: session.searchCount },
      timestamp: Date.now()
    };
    yield session.buildResult();
  };

  return {
    stream,
    invoke: async (params: Parameters<typeof stream>[0]) => {
      const gen = stream(params);
      let last: any;
      for await (const x of gen) last = x;
      return last;
    }
  };
}

function injectSearchHints(p: string, prior: string): string {
  return prior
    ? `${p}\n\n## Search Hints\n${prior}\n\nTreat as pre-retrieved facts. Do NOT search for them.`
    : p;
}

function injectSynonymHints(p: string, dict: Record<string, string[]>): string {
  const entries = Object.entries(dict);
  if (entries.length === 0) return p;
  const lines = entries.map(([std, aliases]) => `  "${std}" ← ${aliases.join(', ')}`);
  return `${p}\n\n## KB Synonym Dictionary\nUse these STANDARDIZED terms in @search queries (the KB uses the term on the LEFT):\n${lines.join('\n')}\n`;
}
