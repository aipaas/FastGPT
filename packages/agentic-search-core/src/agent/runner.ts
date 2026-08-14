// src/agent/runner.ts
// Pi-based Agentic Search Runner.
import type { AgenticSearchProviders, AgenticSearchConfig } from '../ports/agentic';
import { wrapProviderWithDefaults } from '../ports/llm';
import type { LLMMessage } from '../types/message';
import { buildRequiredConfig, createSkills } from './skills';
import { RequestSession } from './session';
import { classify, type ClassifierResult } from './classifier';
import { analyzeDomain } from './domain_analyzer';
import {
  roleplayRefine,
  buildSynonymDictSummary,
  type RolePlayClassifierContext,
  type RolePlayEnvironmentContext
} from './roleplay_rewriter';
import { preRetrieve } from './pre_retrieve';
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
import { standardizeQueryWithDictV2 } from '../utils/synonym_standardize';
import { checkQueryIntent, isIntentCheckEnabled } from '../utils/query_intent_check';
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
    /** 调用方预计算的 query 变体，预填 rewriteQueries 作为软提示，让 Agent 优先直接检索而非重新改写。
     *  对齐 diting-rag-ts:314 行为：长度 > 0 时预填，被 classifier 在 followup 或 cls.queries.length >= 2 场景覆盖 */
    initialQueries?: string[];
    priorContext?: string;
    /** KB 同义词映射表（标准化词 → 变体列表）。注入到系统提示词以便 agent 用标准术语搜索 */
    synonymDict?: Record<string, string[]>;
    initialLanguageStats?: Record<string, number> | null;
    /** 方向 D：用户在外部注入的领域知识（alias→canonical 术语映射 + 概念映射）。
     *  由 classifier 阶段读取，注入 §User Domain Knowledge 到 classifier prompt。
     *  框架保持通用化——内容由用户提供，框架不硬编码任何领域知识。
     *  详见 .claude/design/agentic_search_user_domain_context_design.md */
    domainContext?: string;
  }) {
    const st = Date.now();
    const {
      query,
      datasetIds,
      history = [],
      initialQueries,
      priorContext,
      synonymDict,
      initialLanguageStats,
      domainContext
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
    if (domainContext) session.domainContext = domainContext;
    // 软提示：外部预计算的 query 变体预填 rewriteQueries。
    // 对齐 diting-rag-ts:314 设计：Plan 区展示这些查询，引导 Agent 优先直接检索而非重新改写。
    // runner.ts:284 在 classify 后仅当 followup 或 cls.queries.length >= 2 时覆盖；
    // simple_query 单 query 场景保留 initialQueries 作为软提示。
    if (initialQueries && initialQueries.length > 0) {
      session.rewriteQueries = [...initialQueries];
      session.logger?.info(
        `[runner] initialQueries pre-filled: ${initialQueries.length} queries → rewriteQueries (soft hint)`
      );
    }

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
    //
    // ── Pre-classifier synonym standardization ──
    // 通用化版 classifier 取代 RolePlayRewriter 后，classifier 拿到的是原始口语化 query。
    // 在 classify 之前对 session.question 做近义词标准化（字符串替换，非 LLM 调用），
    // 让 classifier 看到的是 KB-canonical 术语。
    //
    // 数据来源：session.synonymDict
    //   - 生产路径：agenticSearch.ts:243-251 从 MongoDB getSynonymMappings 拿 dict，
    //     通过 agent.stream({synonymDict}) 注入 → runner.ts:147 写入 session.synonymDict
    //   - verify 路径：verify_badcase.ts:1212-1225 用 HTTP fetcher 构造 stdDict 后
    //     通过 agent.stream({synonymDict}) 注入（同一条路径）
    //   - 失败/未启用 → session.synonymDict 为空，standardizeQueryWithDict 返回原 query
    // 详见 .claude/design/agentic_search_roleplay_rewriter_generalization_e2e_probe_result.md 根因 1
    if (process.env.AGENTIC_USE_SYNONYM_STANDARDIZE === 'true' && session.question) {
      try {
        const stdResult = standardizeQueryWithDictV2(
          session.question,
          session.synonymDict || {},
          session.logger
        );
        if (stdResult.standardized && stdResult.standardized !== session.question) {
          session.logger?.info(
            `[runner] standardize: "${session.question}" → "${stdResult.standardized}"`
          );
          session.question = stdResult.standardized;
        }
      } catch (e) {
        session.logger?.warn(
          `[runner] standardize failed (skip): ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }

    // X4 已回退：classifier 已含 RolePlay 强约束（prompt_loader.ts L300-312），并发再跑 RolePlay 是重复。
    // 详见 .claude/design/agentic_search_X4_design.md 失败回退章节
    //
    // ── Pre-classifier KB samples ──
    // 串行 preRetrieve（HTTP retrieve, no rerank）拿 top-K raw chunks，
    // 注入 classifier + roleplay prompt 作 GROUND TRUTH：
    //   - classifier: chunks 让 analysis 反映 KB 真实 surface，不会推断错厂商
    //   - roleplay: chunks OVERRIDE primer，让 refined_domain/rewritten_query 用 KB canonical 术语
    // 失败/未启用 → session.preRetrievalChunks 保持 []，classifier fallback 到内化知识。
    // 详见 .claude/design/agentic_search_preretrieve_dynamic_domain_design.md
    if (process.env.AGENTIC_USE_PRERETRIEVE_DOMAIN === 'true') {
      session.preRetrievalChunks = await preRetrieve(session, skills, {
        topK: 5,
        retrieveLimit: 10
      });
    }
    // ── 改写时序优化：domainAnalyzer → roleplayRefine → classifier ──
    // 对标 G5_clean 时序（外部改写前置 + 拼接串进 classifier）：改写发生在 classifier 之前，
    // classifier 消费"已经想清楚的 query"（拼接串，含 keywords 词面），cls.queries 质量对齐
    // G5_clean 量级，且 resolvedQuery 自然含 keywords 词面 → rerank anchor 词面覆盖。
    // 通用化：domainAnalyzer 先行识别 domain，roleplayRefine 以正确 persona 改写。
    // 时延代价：串行段 2 → 3（domainAnalyzer ~700ms，仅 AGENTIC_USE_DOMAIN_ANALYZER=true 时付出）。
    // 详见 .claude/design/agentic_search_rewrite_timing_optimization_design_20260813.md
    const useDomainAnalyzer = process.env.AGENTIC_USE_DOMAIN_ANALYZER === 'true';
    // ③ domainAnalyzer：先识别 domain（通用化场景必须先行，roleplay persona 依赖其产物）
    const domainResult = useDomainAnalyzer
      ? await analyzeDomain(session)
      : { domain: '', domainContext: '', domainAnalysis: '' };
    session.domainAnalyzerDomain = domainResult.domain;
    session.domainAnalyzerDomainContext = domainResult.domainContext;

    // ④ roleplayRefine：消费 domain persona（{{DOMAIN_ANALYZER_DOMAIN}}）+
    //    domainContext（{{DOMAIN_CONTEXT}}），输出改写产物。
    // 前置后不再依赖 classifier 产物（playbook/resolvedQuery 等为空，向后兼容接口）。
    // 失败/未启用时保持空字段，classifier 退化为直接吃原始 question。
    // env: AGENTIC_USE_DOMAIN_AWARE_ROLEPLAY=true 启用（默认禁用）
    session.classifierKeywords = '';
    session.classifierConstraints = [];
    session.classifierRewrittenQuery = '';
    if (process.env.AGENTIC_USE_DOMAIN_AWARE_ROLEPLAY === 'true') {
      try {
        const userLang = detectLang(query);
        // 前置后 classifier 未跑，classifierContext 全空（roleplay 用 query 本身作输入）
        const classifierContext: RolePlayClassifierContext = {
          playbook: '',
          domain: '',
          domainContext: '',
          resolvedQuery: '',
          analysis: '',
          reason: ''
        };
        const envContext: RolePlayEnvironmentContext = {
          previousTopics: session.previousTopics || [],
          keyEntities: session.chatEntities || [],
          previousPlaybooks: session.previousPlaybooks || [],
          // R-时序优化：domainAnalyzer 已先行产出，注入 roleplay persona + KB-canonical 术语
          domainAnalyzerDomain: session.domainAnalyzerDomain,
          domainAnalyzerDomainContext: session.domainAnalyzerDomainContext,
          kbLangStats: (() => {
            const stats = session.initialLanguageStats;
            if (!stats || Object.keys(stats).length === 0) return undefined;
            const total = Object.values(stats).reduce((s, c) => s + c, 0);
            if (total <= 0) return undefined;
            const { trackerConfig: tc } = buildLanguageConfig(stats, userLang);
            return {
              confidence: tc.confidence,
              breakdown: Object.entries(stats)
                .filter(([, c]) => c > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([l, c]) => `${Math.round((c / total) * 100)}% ${l}`)
                .join(', ')
            };
          })(),
          queriesLang: (() => {
            const { trackerConfig: tc } = buildLanguageConfig(
              session.initialLanguageStats ?? null,
              userLang
            );
            return tc.defaultLang;
          })(),
          userLang,
          crossLang: (() => {
            const { trackerConfig: tc } = buildLanguageConfig(
              session.initialLanguageStats ?? null,
              userLang
            );
            return userLang !== tc.defaultLang;
          })(),
          synonymDictSummary: buildSynonymDictSummary(session.synonymDict || {}),
          preRetrievalChunks: session.preRetrievalChunks
        };
        const rpResult = await roleplayRefine(
          session.question,
          classifierContext,
          envContext,
          providers.llm,
          session.logger
        );
        if (!rpResult.parseError) {
          session.classifierKeywords = rpResult.keywords || '';
          session.classifierConstraints = rpResult.constraints || [];
          session.classifierRewrittenQuery = rpResult.rewrittenQuery || '';
          session.classifierBridgeTerms = Array.isArray(rpResult.bridgeTerms)
            ? rpResult.bridgeTerms
                .filter((t) => typeof t === 'string' && t.trim())
                .map((t) => t.trim())
            : [];
          // D3：删除"roleplay rewrittenQuery 覆盖 resolvedQuery"——前置后 classifier 的
          // resolvedQuery 基于拼接串生成（对标 G5_clean 实证：原样复制拼接串 →
          // rerank anchor 自动含 keywords 词面），覆盖反而破坏词面覆盖。
        } else {
          session.logger?.warn(
            `[runner] roleplayRefine parseError=${rpResult.parseError}, fallback to empty keywords/constraints/rewrittenQuery`
          );
        }
      } catch (e) {
        session.logger?.warn(
          `[runner] roleplayRefine failed (skip): ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }

    // ⑤ classifier：输入 = 改写产物拼接串 "question; rewrittenQuery; keywords"
    // 对标 G5_clean verify_badcase.ts L786-792 实证形式。临时覆盖 session.question 跑
    // classify，跑完恢复——后续 LLM 消费点（intent-check / chunk_selector / answerSkill /
    // followup fallback）必须用原始问题，不能用拼接串。
    const questionForClassifier = session.question;
    const classifierInputParts = [
      session.question,
      session.classifierRewrittenQuery,
      session.classifierKeywords
    ]
      .map((s) => s?.trim())
      .filter((s): s is string => !!s && s.length > 0);
    if (classifierInputParts.length > 1) {
      session.question = classifierInputParts.join('; ');
    }
    let cls: ClassifierResult;
    try {
      cls = await classify(session);
    } finally {
      session.question = questionForClassifier; // 恢复原始问题
    }

    session.playbook = cls.playbook;
    session.analysis = cls.analysis;
    session.reason = cls.reason;
    session.classificationQueries = cls.queries;
    session.classificationMethod = cls.method;
    // 存分类器 LLM 重写的简洁问题，供 listwise 等 LLM 语义判断使用
    // 详见 .claude/design/agentic_search_listwise_query_semantic_fix.md
    session.resolvedQuery = cls.resolvedQuery || '';
    // (2) anchor 词面拼接：resolvedQuery + roleplay keywords + bridgeTerms。
    // G5_clean 实证：classifier 原样复制拼接串为 resolvedQuery（9-12 keywords 词面全保留），
    // listwise/rerank anchor 词面覆盖大 → expected chunk 命中任一 keyword 词面即高分。
    // 新时序 classifier 会把拼接串压缩改写（丢词面），故代码层显式拼接 keywords +
    // bridgeTerms 补齐词面。参见
    // .claude/design/agentic_search_timing_experiment_result_20260813.md §4
    {
      const anchorParts = [
        session.resolvedQuery,
        (session.classifierKeywords || '').trim(),
        (session.classifierBridgeTerms || []).join('; ')
      ]
        .map((s) => (s || '').trim())
        .filter((s) => s.length > 0);
      if (anchorParts.length > 1) {
        session.resolvedQuery = anchorParts.join('; ');
      }
    }
    // ── Intent preservation fallback (algorithmic) ──
    // 当 roleplayRefine 后的 session.resolvedQuery 丢失了 user query 的核心内容词时,
    // 说明 chunks 内容词污染了 query 改写 (drift), 回退到 user question 仅保留原意。
    // 校验对象优先 session.classifierRewrittenQuery (第一轮召回用它), 否则 session.resolvedQuery。
    // env: AGENTIC_USE_INTENT_CHECK=true 启用 (默认 disabled)
    // 详见 .claude/design/agentic_search_G32_vs_G5c_root_cause_llm_inference_accuracy.md 方向 V+算法兜底
    if (isIntentCheckEnabled() && session.question) {
      const candidate = session.classifierRewrittenQuery || session.resolvedQuery || '';
      if (candidate && candidate !== session.question) {
        const checkResult = checkQueryIntent(session.question, candidate, {
          logger: session.logger
        });
        if (!checkResult.passed) {
          session.logger?.info(
            `[runner] intent-check FALLBACK: coverage=${checkResult.coverage.toFixed(2)} missing=[${checkResult.missingUserTokens.join(',')}] -> revert to original query`
          );
          // 回退: 第一轮召回与 listwise anchor 都用原 query, 不让 drift 改写进入检索
          session.classifierRewrittenQuery = '';
          session.resolvedQuery = session.question;
        } else {
          session.logger?.debug?.(
            `[runner] intent-check PASS: coverage=${checkResult.coverage.toFixed(2)} matched=[${checkResult.matchedUserTokens.join(',')}]`
          );
        }
      }
    }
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
      // P0: 第一轮召回改用 rewritten_query（roleplayRefine 输出），代替原 query。
      // 优势：rewritten_query 已做术语归一化 + 复述，召回 KB-canonical chunks 概率更高。
      // 兼容性：env 开关 AGENTIC_FIRST_ROUND_USE_REWRITTEN=false 时回退到 'original_query'。
      //        classifierRewrittenQuery 为空（G5_clean verify 路径）时 fallback 到 cls.queries[0] / resolvedQuery / query。
      const useRewritten = process.env.AGENTIC_FIRST_ROUND_USE_REWRITTEN !== 'false';
      const firstRoundQuery =
        session.classifierRewrittenQuery || cls.resolvedQuery || cls.queries[0] || query;
      // R-7: 用 roleplayRefiner constraints 修正 cls.queries 的产品锚
      // 详见 .claude/design/agentic_search_R7_design_20260811.md
      const r7Enabled = process.env.AGENTIC_R7_INJECT_PRODUCT_ANCHOR !== 'false';
      const r7UseV1 = process.env.AGENTIC_R7_V1 === 'true';
      const baseQueries = useRewritten
        ? cls.queries.length > 0
          ? cls.queries
          : [firstRoundQuery]
        : [query];
      const r7Result = r7Enabled
        ? r7UseV1
          ? injectProductAnchor(baseQueries, session.classifierConstraints || [])
          : injectProductAnchorV2(baseQueries, session.domainAnalyzerDomain || '')
        : {
            queries: baseQueries,
            anchoredCount: 0,
            unchangedCount: baseQueries.length,
            anchor: ''
          };
      // r7Result.queries = R-7 产品锚注入后的 cls.queries（anchored classifier queries）
      const anchoredClsQueries = r7Result.queries.length > 0 ? r7Result.queries : [firstRoundQuery];
      const firstRoundStrategy = useRewritten ? 'rewritten_query' : 'original_query';

      // R-8e R3: 4 路召回并行送入 BM25，rerank anchor 统一为 resolvedQuery。
      //   路 A: roleplayRefine.rewritten_query（1 条）
      //   路 B: classifier.queries（多条，保留 R-7 anchor 注入）
      //   路 C: classifier.keywords 用 ; 分隔拼成 1 条
      //   路 D: roleplayRefine.bridgeTerms 拼成 1 条（KB-canonical 术语，召回别名命中失败的 chunks）
      // rerank anchor 改由 RERANK_QUERY_ANCHOR='resolved' 默认（settings.ts）。
      // 不再加 R8e 开关，直接生效。
      const roleplayExtraQueries: string[] = [];
      const rewritten = (session.classifierRewrittenQuery || '').trim();
      if (rewritten) roleplayExtraQueries.push(rewritten);
      const keywordsQuery = (session.classifierKeywords || '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' ');
      if (keywordsQuery) roleplayExtraQueries.push(keywordsQuery);
      const bridgeTermsQuery = (session.classifierBridgeTerms || [])
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' ');
      if (bridgeTermsQuery) roleplayExtraQueries.push(bridgeTermsQuery);
      // 原始 question 路（对齐 G5 拼接串首段）：G5 的检索 query 拼接串以原始 question
      // 开头（"question; rewritten; keywords"），BM25/embedding 对原始字面命中 expected
      // 排第 1（0429-idx-076 实证：原始 question 检索 expected_pos=1，而 rewritten/keywords
      // 各路均 miss）。新时序 preRetrieve 用原始 question 但结果只注入 prompt 不进检索池，
      // first_round 需补回原始 question 路。R-8e R4 曾有原始 question 路，被重构移除。
      // 仅当 rewritten 与 question 不同且 question 非空时补（避免重复检索）。
      const rawQuestion = (session.originalQuestion || '').trim();
      if (
        rawQuestion &&
        rewritten &&
        rawQuestion.toLowerCase() !== rewritten.toLowerCase() &&
        !roleplayExtraQueries.some((q) => q.toLowerCase() === rawQuestion.toLowerCase())
      ) {
        roleplayExtraQueries.unshift(rawQuestion);
      }
      // first_round query 预算编排：cls.queries（anchoredClsQueries）优先放前 —— G5 实证 4 条
      // cls.queries 即可覆盖召回（expected 主要靠原始 question + cls.queries 命中）；
      // roleplay 产物（rewritten/keywords/bridgeTerms/rawQuestion）放后作补充。
      // maxSearchCalls 预算下截断时先丢 roleplay 冗余，保住 cls.queries 质量。
      // （0429-idx-076 实证：8 条 query 被截到 5，R7 拼接串丢失；cls.queries 靠前
      //   避免高质量 query 被截）
      const firstRoundQueries =
        roleplayExtraQueries.length > 0
          ? [...anchoredClsQueries, ...roleplayExtraQueries]
          : anchoredClsQueries;
      session.logger?.info(
        `[runner] first_round strategy=${firstRoundStrategy} queries=${firstRoundQueries.length} ` +
          `rewritten="${session.classifierRewrittenQuery || '(none)'}" ` +
          `resolved="${cls.resolvedQuery || '(none)'}" clsQueries=${cls.queries.length}` +
          ` roleplayExtra=${roleplayExtraQueries.length}` +
          ` bridgeTerms=[${(session.classifierBridgeTerms || []).join(',')}]` +
          (r7Enabled
            ? r7UseV1
              ? ` R7v1=on anchored=${r7Result.anchoredCount} unchanged=${r7Result.unchangedCount} constraints=[${(session.classifierConstraints || []).join(',')}]`
              : ` R7v2=on anchored=${r7Result.anchoredCount} unchanged=${r7Result.unchangedCount} anchor="${(r7Result as { anchor?: string }).anchor || ''}" domain="${session.domainAnalyzerDomain || ''}"`
            : ' R7=off')
      );
      await executePlan(
        [
          {
            step: 1,
            strategy: firstRoundStrategy,
            queries: firstRoundQueries,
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
      session.executionPath.push(
        `plan_executor(${firstRoundStrategy}) → ${session.allChunks.length}c`
      );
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

// R-7 v2: 用 domainAnalyzer.domain（身份句）抽取产品锚修正 cls.queries
// 修复 R-7 v1 退化：v1 用 roleplayRefiner.constraints（语义为版本/edition/条件词，给 rerank boost 用）
// 作锚源，长度排序后选出的 frequently 是操作描述（如 "factory support enabled"）或子模块全名，
// 导致 first_round BM25 被错误锚定。v2 改用 domainAnalyzer.domain 身份句作锚源（经抽象词黑名单
// + 出现性校验 + vendor dedup，语义干净）。
// 详见 .claude/design/agentic_search_R7_degradation_root_cause_20260811.md §3
// env: AGENTIC_R7_INJECT_PRODUCT_ANCHOR=false 时禁用，回退到原 cls.queries（A/B 对比）
// env: AGENTIC_R7_V1=true 时启用 v1 算法（用 classifierConstraints），便于 A/B 对比

function extractProductAnchorFromDomain(domain: string): string {
  if (!domain || domain.trim().length === 0) return '';
  // 身份句格式："<vendor> <product> <sub-domain> {specialist|engineer|专家}" (中英)
  // 例："Sangfor Network Secure (NGAF) Application Control specialist"
  // 例："Sangfor NGFW VPN engineer"
  // 例："深信服 NGAF 防火墙 SSL 解密配置专家"
  // 只去掉尾部 specialist/engineer/专家，保留完整身份句前缀作为锚。
  // 不做抽象词过滤：身份句已通过 domain_analyzer 抽象词黑名单校验，
  // "Network Secure (NGAF)" / "Application Control" 是 product / sub_module 名，不应被分词剔除。
  const cleaned = domain
    .replace(/\s*specialist\s*$/i, '')
    .replace(/\s*engineer\s*$/i, '')
    .replace(/\s*专家\s*$/, '')
    .trim();
  // 防御：若清理后为空（domain 本身仅是 "specialist"/"engineer"，LLM 退化），
  // 返回空，injectProductAnchorV2 会跳过注入，回退到原 cls.queries。
  return cleaned;
}

function injectProductAnchorV2(
  queries: string[],
  domain: string
): {
  queries: string[];
  anchoredCount: number;
  unchangedCount: number;
  anchor: string;
} {
  if (!queries || queries.length === 0) {
    return { queries, anchoredCount: 0, unchangedCount: 0, anchor: '' };
  }
  const anchor = extractProductAnchorFromDomain(domain);
  if (!anchor) {
    return { queries, anchoredCount: 0, unchangedCount: queries.length, anchor: '' };
  }
  // 已含锚判定：query 含完整 anchor，或含 anchor 中任一 ≥3 字符 token（子串匹配，大小写不敏感）
  // ≥3 字符避免 "AF"/"HA" 等过短 token 误触发
  const anchorLower = anchor.toLowerCase();
  const anchorTokens = anchor
    .split(/\s+/)
    .filter((t) => t.length >= 3)
    .map((t) => t.toLowerCase());
  let anchoredCount = 0;
  let unchangedCount = 0;
  const result = queries.map((q) => {
    const qLower = q.toLowerCase();
    const hasAnchor = qLower.includes(anchorLower) || anchorTokens.some((t) => qLower.includes(t));
    if (hasAnchor) {
      unchangedCount++;
      return q;
    }
    anchoredCount++;
    return `${anchor} ${q}`;
  });
  return { queries: result, anchoredCount, unchangedCount, anchor };
}

// R-7 v1: 用 roleplayRefiner constraints（版本/edition/条件词）修正 cls.queries
// 已废弃：constraints 语义非产品锚，长度排序后选错锚。保留供 AGENTIC_R7_V1=true A/B 对比
// 详见 .claude/design/agentic_search_R7_design_20260811.md
function injectProductAnchor(
  queries: string[],
  constraints: string[]
): {
  queries: string[];
  anchoredCount: number;
  unchangedCount: number;
} {
  if (!queries || queries.length === 0) return { queries, anchoredCount: 0, unchangedCount: 0 };
  if (!constraints || constraints.length === 0) {
    return { queries, anchoredCount: 0, unchangedCount: queries.length };
  }
  // 取最长的 constraint 作为产品锚（"Network Secure (NGAF)" 比 "NGAF" 更具体）
  const sortedConstraints = [...constraints]
    .filter((c) => c && c.trim().length > 0)
    .sort((a, b) => b.length - a.length);
  if (sortedConstraints.length === 0) {
    return { queries, anchoredCount: 0, unchangedCount: queries.length };
  }
  let anchoredCount = 0;
  let unchangedCount = 0;
  const result = queries.map((q) => {
    const qLower = q.toLowerCase();
    const hasAnchor = sortedConstraints.some((c) => qLower.includes(c.toLowerCase()));
    if (hasAnchor) {
      unchangedCount++;
      return q;
    }
    anchoredCount++;
    return `${sortedConstraints[0]} ${q}`;
  });
  return { queries: result, anchoredCount, unchangedCount };
}
