// src/skills/expertise/query_rewrite/index.ts
// Query Rewrite Skill - BATCH 架构（对齐 Python 版）
// 单次 LLM 调用完成所有策略改写，返回结构化 rewrites 带 parallel 信息

import type { SkillInput, SkillOutput } from '../../base';
import { BaseSkill } from '../../base';
import type { LLMMessage } from '../../../types/message';
import { detectLang } from '../../../utils/lang';
import { getLogger } from '../../../utils/logger';
import { StrategyRegistry } from './registry';
import type { RewriteStrategySpec } from './types';
// L0.2/L1.2: import BATCH_REWRITE_PROMPT from the canonical prompt module
// to ensure the runtime prompt has the {missing_dimensions_section} placeholder
// and the dimensions JSON schema (compare_objects/explicit_dimensions/implicit_dimensions).
// Without this, hooks_factory's missingDimensions injection is a silent no-op
// and the LLM never outputs dimensions, breaking L0.2 root-cause fix.
import {
  BATCH_REWRITE_PROMPT,
  SELECT_AND_REWRITE_PROMPT,
  getAnglesSection,
  getAllRewriteInstructions
} from '../../../prompts/query_rewrite/index';
import { LLM_DRIVEN_REWRITE } from '../../../config/settings';

export { StrategyRegistry };
export type { RewriteStrategySpec };

// ============================================================
// 公共类型
// ============================================================

export interface QueryRewriteOptions {
  query: string;
  history?: LLMMessage[];
  strategy?: string;
  /** 调用方预先检索到的上下文（如 SQL 结果），以及后续轮次的搜索反馈摘要 */
  priorContext?: string;
  /** 前置问题分析的领域/意图分析结果（来自 playbook classifier） */
  queryAnalysis?: string;
  /** 多语言目标列表。非空时启用 multilingual_expand 策略探测 KB 语言分布 */
  targetLanguages?: string[];
  /** L1.2: 后续轮次传入的 missing/partial 维度列表，约束 LLM 只为这些维度生成 query */
  missingDimensions?: Array<{
    dimension: string;
    status: string;
    suggested_query?: string;
  }>;
  /**
   * KB 语言自适应指令：基于已检索的 chunks 语言比例动态计算的目标语言。
   * 来自 LanguageTracker.getLanguageDirective()，按 KB 语言集中度分档：
   *   - 集中度高（dominantLang 占比 > 70%）：强制翻译到 dominantLang
   *   - 集中度中（50-70%）：软提示，建议生成多语言 queries
   *   - 集中度低（< 50%）：undefined（不注入，让 LLM 自行决定，保留术语精度）
   * 首轮（无搜索结果）回退到 defaultLang（启动探测的 KB 默认语言）。
   */
  languageDirective?: string;
}

/** 单条改写结果（结构化） */
export interface RewriteEntry {
  strategy: string;
  queries: string[];
  parallel?: boolean;
  step?: number;
  depends_on?: number;
  note?: string;
  // C1: 子查询因果必要性评分（0-10），LLM 自评"如果搜到这条 query 的文档，能回答多少原始问题"
  // < EXPECTED_COVERAGE_PRUNE_THRESHOLD（默认 2）的 query 在 tools/rewrite.ts 剪枝，不检索
  expected_coverage?: number;
}

/** QueryRewriteSkill 完整输出 */
export interface QueryRewriteResult {
  rewrites: RewriteEntry[];
  strategies_used: string[];
  selection_reasoning: string;
  /** 兼容旧接口：扁平查询列表 */
  queries: string[];
  /** decompose 策略专用：比较对象列表 */
  compare_objects?: string[];
  /** decompose 策略专用：显式维度（用户明确提到的） */
  explicit_dimensions?: string[];
  /** decompose 策略专用：隐式维度（推断的） */
  implicit_dimensions?: string[];
}

export type RewriteStrategy = 'cce' | 'decompose' | 'gqr' | 'kwr' | 'par' | 'step_back';

// ============================================================
// Prompts（对齐 Python）
// ============================================================

const STRATEGY_SELECTION_PROMPT = `You are a query analysis expert. Select the most appropriate rewrite strategies based on the pre-analysis and query.

## Pre-Analysis (from upstream query classifier)
{query_analysis}

## User Query
{query}

## Strategy Pool
{strategy_descriptions}

## Rules
- Use the pre-analysis to understand the domain and intent — do NOT redo domain analysis
- Select 1-{max_strategies} most appropriate strategies
- For simple factual queries (clear terms, direct answer): 1 strategy or skip
- For complex queries (comparisons, multi-aspect, troubleshooting): 2-3 strategies
- For queries with colloquial/informal language: prioritize gqr or par
- For queries spanning multiple distinct topics: prioritize decompose

Return as JSON:
{"strategies": ["strategy_name_1"], "reasoning": "why these strategies fit the pre-analysis"}`;

// BATCH_REWRITE_PROMPT is now imported from ../../../prompts/query_rewrite/index
// to ensure runtime uses the canonical prompt with {missing_dimensions_section}
// placeholder and dimensions JSON schema. The local copy was removed because
// it lacked these fields, making hooks_factory's missingDimensions injection
// a silent no-op and causing the LLM to never output dimensions (L0.2 root cause).

// ============================================================
// 解析工具函数
// ============================================================

function parseJsonSafe(text: string): Record<string, unknown> | null {
  // 提取第一个 {...} 块（可能被 markdown 代码块包裹）
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

// ============================================================
// QueryRewriteSkill
// ============================================================

export class QueryRewriteSkill extends BaseSkill {
  name = 'query_rewrite';
  description = 'Adaptive strategy-based query rewriting (batch architecture)';

  private registry: StrategyRegistry;
  private maxStrategies = 3;

  constructor() {
    super();
    this.registry = StrategyRegistry.default();
  }

  async loadStrategies(): Promise<void> {
    // 策略已在构造函数中加载
  }

  loadFromDirectory(directory: string): void {
    this.registry = StrategyRegistry.fromDirectory(directory);
  }

  configure(options: { maxStrategies?: number }): void {
    if (options.maxStrategies) this.maxStrategies = options.maxStrategies;
  }

  registerStrategy(spec: RewriteStrategySpec): void {
    this.registry.register(spec);
  }

  async execute(input: SkillInput): Promise<SkillOutput> {
    const {
      query,
      strategy: specifiedStrategy,
      priorContext,
      queryAnalysis,
      targetLanguages,
      missingDimensions,
      languageDirective
    } = input as unknown as QueryRewriteOptions;

    if (!this.llm) return this.fail('LLMProvider not initialized');

    // 路径 C 改造 (a)：LLM 一次调用同时选策略 + 执行改写（决策-执行压缩成 1 步）
    // 启用条件：AGENTIC_LLM_DRIVEN_REWRITE 默认 true（可通过 env 设 'false' 关闭）且未显式指定单策略
    // 关闭时回退到 2 步流程（selectStrategies + batchRewrite），保持 0725b 行为
    const llmDrivenRewrite = LLM_DRIVEN_REWRITE();
    const useOneStepPath =
      llmDrivenRewrite && !specifiedStrategy && !(targetLanguages && targetLanguages.length > 0);

    try {
      if (useOneStepPath) {
        // 路径 C：1 步流程——所有策略都提供，LLM 一次调用选 + 改写
        return await this.executeOneStep(
          query,
          priorContext,
          queryAnalysis,
          missingDimensions,
          languageDirective
        );
      }

      // 路径 C 之前的 2 步流程（0725b 行为）
      // Step 1: 策略选择
      let selected: string[];
      let reasoning: string;

      if (specifiedStrategy && this.registry.has(specifiedStrategy)) {
        selected = [specifiedStrategy];
        reasoning = `User-specified strategy: ${specifiedStrategy}`;
      } else {
        try {
          const result = await this.selectStrategies(query, queryAnalysis);
          selected = result.strategies;
          reasoning = result.reasoning;
        } catch {
          // selectStrategies LLM 失败 → 默认 gqr
          selected = ['gqr'];
          reasoning = 'Strategy selection failed; using default';
        }
      }

      // 多语言探测：targetLanguages 非空时，注入 multilingual_expand 策略
      if (targetLanguages && targetLanguages.length > 0) {
        selected = ['multilingual_expand'];
        reasoning = 'Multilingual KB — probing document languages';
      }

      if (selected.length === 0) {
        return this.success({
          rewrites: [],
          strategies_used: [],
          selection_reasoning: 'No rewrite needed',
          queries: []
        });
      }

      // Step 1.5: 互斥组约束
      selected = this.registry.enforceExclusiveGroups(selected);

      // Step 2: 批量改写，失败时 fallback 到原始 query
      let rewrites: RewriteEntry[] = [];
      let strategiesUsed = selected;
      let selectionReasoning = reasoning;
      let compareObjects: string[] | undefined;
      let explicitDimensions: string[] | undefined;
      let implicitDimensions: string[] | undefined;

      try {
        const rewriteResult = await this.batchRewrite(
          query,
          selected,
          priorContext,
          targetLanguages,
          queryAnalysis,
          missingDimensions,
          languageDirective
        );
        rewrites = rewriteResult.rewrites || [];
        compareObjects = rewriteResult.compare_objects;
        explicitDimensions = rewriteResult.explicit_dimensions;
        implicitDimensions = rewriteResult.implicit_dimensions;
      } catch {
        // batchRewrite LLM 调用失败 → fallback 到原始 query
        strategiesUsed = ['fallback'];
        selectionReasoning = 'Batch rewrite LLM call failed; using original query as fallback';
      }

      // 扁平化 queries（兼容旧接口）
      const queries = rewrites.flatMap((r) => r.queries);

      // 如果改写结果为空（无 queries 或无 rewrites），fallback 到原始 query
      if (queries.length === 0 && rewrites.length === 0) {
        return this.success({
          rewrites: [{ strategy: 'fallback', queries: [query] }],
          strategies_used: ['fallback'],
          selection_reasoning:
            'Batch rewrite produced no results; using original query as fallback',
          queries: [query]
        });
      }

      return this.success({
        rewrites,
        strategies_used: strategiesUsed,
        selection_reasoning: selectionReasoning,
        queries,
        ...(compareObjects ? { compare_objects: compareObjects } : {}),
        ...(explicitDimensions ? { explicit_dimensions: explicitDimensions } : {}),
        ...(implicitDimensions ? { implicit_dimensions: implicitDimensions } : {})
      });
    } catch (error) {
      // 整体异常：fallback 到原始 query，而非直接 fail
      return this.success({
        rewrites: [{ strategy: 'fallback', queries: [query] }],
        strategies_used: ['fallback'],
        selection_reasoning: `Query rewrite failed unexpectedly; using original query as fallback`,
        queries: [query]
      });
    }
  }

  // ============================================================
  // 路径 C 改造 (a)：1 步流程——LLM 一次调用选策略 + 执行改写
  // ============================================================

  private async executeOneStep(
    query: string,
    priorContext?: string,
    queryAnalysis?: string,
    missingDimensions?: Array<{ dimension: string; status: string; suggested_query?: string }>,
    languageDirective?: string
  ): Promise<SkillOutput> {
    try {
      const rewriteResult = await this.selectAndRewrite(
        query,
        priorContext,
        queryAnalysis,
        missingDimensions,
        languageDirective
      );

      const rewrites = rewriteResult.rewrites || [];
      const strategiesUsed = rewriteResult.selected_strategies || [];
      const selectionReasoning = rewriteResult.selection_reasoning || '';
      const compareObjects = rewriteResult.compare_objects;
      const explicitDimensions = rewriteResult.explicit_dimensions;
      const implicitDimensions = rewriteResult.implicit_dimensions;

      // 扁平化 queries（兼容旧接口）
      const queries = rewrites.flatMap((r) => r.queries);

      // 如果改写结果为空，fallback 到原始 query
      if (queries.length === 0 && rewrites.length === 0) {
        return this.success({
          rewrites: [{ strategy: 'fallback', queries: [query] }],
          strategies_used: ['fallback'],
          selection_reasoning:
            'One-step rewrite produced no results; using original query as fallback',
          queries: [query]
        });
      }

      return this.success({
        rewrites,
        strategies_used: strategiesUsed,
        selection_reasoning: selectionReasoning,
        queries,
        ...(compareObjects ? { compare_objects: compareObjects } : {}),
        ...(explicitDimensions ? { explicit_dimensions: explicitDimensions } : {}),
        ...(implicitDimensions ? { implicit_dimensions: implicitDimensions } : {})
      });
    } catch (error) {
      // LLM 调用失败 → fallback 到原始 query
      return this.success({
        rewrites: [{ strategy: 'fallback', queries: [query] }],
        strategies_used: ['fallback'],
        selection_reasoning: `One-step rewrite failed; using original query as fallback`,
        queries: [query]
      });
    }
  }

  private async selectAndRewrite(
    query: string,
    priorContext?: string,
    queryAnalysis?: string,
    missingDimensions?: Array<{ dimension: string; status: string; suggested_query?: string }>,
    languageDirective?: string
  ): Promise<{
    rewrites: RewriteEntry[];
    selected_strategies: string[];
    selection_reasoning: string;
    compare_objects?: string[];
    explicit_dimensions?: string[];
    implicit_dimensions?: string[];
  }> {
    const maxStrategies = this.maxStrategies;
    const priorContextSection = priorContext
      ? `## Prior Context & Search History (external hints + previous search feedback)\n${priorContext}\n\n`
      : '';
    const missingDimsSection =
      missingDimensions && missingDimensions.length > 0
        ? `## Missing Dimensions to Target\nOnly generate queries for these dimensions (do not repeat already-covered dimensions):\n${missingDimensions
            .map(
              (d) =>
                `- ${d.dimension} (status: ${d.status})${d.suggested_query ? ` — suggested: ${d.suggested_query}` : ''}`
            )
            .join('\n')}\n\n`
        : '';
    const languageDirectiveSection = languageDirective
      ? `## Language Directive\n${languageDirective}\n\n`
      : '';
    const allStrategyInstructions = getAllRewriteInstructions(query);

    const prompt = SELECT_AND_REWRITE_PROMPT.replace(
      '{query_analysis}',
      queryAnalysis || 'No pre-analysis available.'
    )
      .replace('{query}', query)
      .replace('{prior_context_section}', priorContextSection)
      .replace('{language_directive_section}', languageDirectiveSection)
      .replace('{missing_dimensions_section}', missingDimsSection)
      .replace('{angles_section}', getAnglesSection())
      .replace('{max_strategies}', String(maxStrategies))
      .replace('{all_strategy_instructions}', allStrategyInstructions);

    const _t0 = Date.now();
    const response = await this.llm!.chat(
      [
        { role: 'system', content: 'You are a query rewriting expert. Respond in JSON format.' },
        { role: 'user', content: prompt }
      ],
      { temperature: 0.7, maxTokens: 2048 }
    );
    const _elapsed = Date.now() - _t0;
    getLogger()?.info(
      `[query_rewrite] event=llm_done tag=selectAndRewrite elapsed=${_elapsed}ms promptLen=${prompt.length}`
    );

    const data = parseJsonSafe(response.content);
    if (!data) {
      return {
        rewrites: [],
        selected_strategies: [],
        selection_reasoning: 'JSON parse failed',
        compare_objects: undefined,
        explicit_dimensions: undefined,
        implicit_dimensions: undefined
      };
    }

    // 提取 LLM 选的策略 + reasoning
    const selectedStrategies = ((data.selected_strategies as string[]) || []).filter((s) =>
      this.registry.has(s)
    );
    const selectionReasoning = (data.selection_reasoning as string) || '';

    // 复用 parseRewrites 解析 rewrites
    const parsed = parseRewrites(data, query, selectedStrategies, this.registry);

    return {
      rewrites: parsed.rewrites,
      selected_strategies: selectedStrategies,
      selection_reasoning: selectionReasoning,
      compare_objects: parsed.compare_objects,
      explicit_dimensions: parsed.explicit_dimensions,
      implicit_dimensions: parsed.implicit_dimensions
    };
  }

  // ============================================================
  // 私有方法
  // ============================================================

  private async selectStrategies(
    query: string,
    queryAnalysis?: string
  ): Promise<{ strategies: string[]; reasoning: string }> {
    const enabled = this.registry.listEnabled();
    if (enabled.length === 0) return { strategies: ['gqr'], reasoning: 'Default fallback' };

    const prompt = STRATEGY_SELECTION_PROMPT.replace(
      '{query_analysis}',
      queryAnalysis ||
        'No pre-analysis available. The query classifier did not provide domain/intent analysis.'
    )
      .replace('{strategy_descriptions}', this.registry.formatForSelection())
      .replace('{max_strategies}', String(this.maxStrategies))
      .replace('{query}', query);

    const _t0 = Date.now();
    const response = await this.llm!.chat(
      [
        { role: 'system', content: 'You are a query analysis expert. Respond in JSON format.' },
        { role: 'user', content: prompt }
      ],
      { temperature: 0.3, maxTokens: 1024 }
    );
    const _elapsed = Date.now() - _t0;
    getLogger()?.info(
      `[query_rewrite] event=llm_done tag=selectStrategies elapsed=${_elapsed}ms promptLen=${prompt.length}`
    );

    const data = parseJsonSafe(response.content);
    if (!data) return { strategies: ['gqr'], reasoning: 'JSON parse failed, using default' };

    const enabledSet = new Set(enabled);
    const strategies = ((data.strategies as string[]) || [])
      .filter((s) => enabledSet.has(s))
      .slice(0, this.maxStrategies);

    return {
      strategies: strategies.length > 0 ? strategies : ['gqr'],
      reasoning: (data.reasoning as string) || ''
    };
  }

  private async batchRewrite(
    query: string,
    strategies: string[],
    priorContext?: string,
    targetLanguages?: string[],
    queryAnalysis?: string,
    missingDimensions?: Array<{ dimension: string; status: string; suggested_query?: string }>,
    languageDirective?: string
  ): Promise<{
    rewrites: RewriteEntry[];
    compare_objects?: string[];
    explicit_dimensions?: string[];
    implicit_dimensions?: string[];
  }> {
    const instructions = this.registry
      .getRewriteInstructions(strategies, query)
      .replace('{sourceLang}', detectLang(query))
      .replace('{targetLanguages}', (targetLanguages ?? ['en']).join(', '));
    const priorContextSection = priorContext
      ? `## Prior Context & Search History (external hints + previous search feedback)\n${priorContext}\n\n`
      : '';
    // L1.2: missing dimensions section — when downstream coverage analysis
    // has identified missing/partial dimensions, instruct the LLM to target
    // ONLY those dimensions in the new queries (no repeat covered dimensions).
    const missingDimsSection =
      missingDimensions && missingDimensions.length > 0
        ? `## Missing Dimensions to Target\nOnly generate queries for these dimensions (do not repeat already-covered dimensions):\n${missingDimensions
            .map(
              (d) =>
                `- ${d.dimension} (status: ${d.status})${d.suggested_query ? ` — suggested: ${d.suggested_query}` : ''}`
            )
            .join('\n')}\n\n`
        : '';
    // KB 语言自适应指令：基于已检索 chunks 的语言比例动态计算的目标语言。
    // 首轮（无搜索结果）languageDirective 为 undefined，prompt 中 section 为空，
    // LLM 按用户 query 语言生成。后续轮次 LanguageTracker.getCurrentKbDominantLang()
    // 返回 KB 实际主导语言（如 KB 英文 → "en"），指导 LLM 用该语言生成检索词以最大化召回。
    const languageDirectiveSection = languageDirective
      ? `## Language Directive\n${languageDirective}\n\n`
      : '';
    const prompt = BATCH_REWRITE_PROMPT.replace(
      '{query_analysis}',
      queryAnalysis || 'No pre-analysis available.'
    )
      .replace('{query}', query)
      .replace('{prior_context_section}', priorContextSection)
      .replace('{language_directive_section}', languageDirectiveSection)
      .replace('{missing_dimensions_section}', missingDimsSection)
      .replace('{angles_section}', getAnglesSection())
      .replace('{strategy_instructions}', instructions);

    const _t0 = Date.now();
    const response = await this.llm!.chat(
      [
        { role: 'system', content: 'You are a query rewriting expert. Respond in JSON format.' },
        { role: 'user', content: prompt }
      ],
      { temperature: 0.7, maxTokens: 2048 }
    );
    const _elapsed = Date.now() - _t0;
    getLogger()?.info(
      `[query_rewrite] event=llm_done tag=batchRewrite elapsed=${_elapsed}ms promptLen=${prompt.length}`
    );

    const data = parseJsonSafe(response.content);
    if (!data) return { rewrites: [] };

    return parseRewrites(data, query, strategies, this.registry);
  }
}

// ============================================================
// 解析改写结果（对齐 Python _parse_rewrites）
// ============================================================

function parseRewrites(
  data: Record<string, unknown>,
  query: string,
  _strategies: string[],
  registry: StrategyRegistry
): {
  rewrites: RewriteEntry[];
  compare_objects?: string[];
  explicit_dimensions?: string[];
  implicit_dimensions?: string[];
} {
  const rawRewrites = (data.rewrites as Array<Record<string, unknown>>) || [];
  const result: RewriteEntry[] = [];

  // L0.2: extract dimensions from ROOT level (per prompt schema in
  // prompts/query_rewrite/index.ts L88-102 examples — LLM is instructed to
  // put compare_objects/explicit_dimensions/implicit_dimensions at the root
  // level, parallel to "rewrites"). Per-entry extraction (inside the loop
  // below) is kept as fallback for legacy LLM outputs that put dimensions
  // inside each rewrite entry.
  const rootCompareObj = data.compare_objects;
  const rootExplicitDim = data.explicit_dimensions;
  const rootImplicitDim = data.implicit_dimensions;
  let compareObjects: string[] | undefined;
  let explicitDimensions: string[] | undefined;
  let implicitDimensions: string[] | undefined;
  if (Array.isArray(rootCompareObj)) {
    compareObjects = rootCompareObj.filter((c): c is string => typeof c === 'string');
  }
  if (Array.isArray(rootExplicitDim)) {
    explicitDimensions = rootExplicitDim.filter((d): d is string => typeof d === 'string');
  }
  if (Array.isArray(rootImplicitDim)) {
    implicitDimensions = rootImplicitDim.filter((d): d is string => typeof d === 'string');
  }

  for (const item of rawRewrites) {
    const strategy = (item.strategy as string) || '';
    let queries = normalizeQueries(item.queries);

    // 过滤掉与原始查询相同的
    queries = queries.filter((q) => q !== query);

    // par 策略特殊处理：提取 search_keywords（对齐 Python）
    if (strategy === 'par') {
      const parsed: string[] = [];
      for (const q of queries) {
        try {
          const obj = JSON.parse(q);
          if (typeof obj === 'object' && obj !== null) {
            const kw = (obj as Record<string, unknown>).search_keywords;
            if (typeof kw === 'string') {
              parsed.push(kw);
            } else if (Array.isArray(kw)) {
              parsed.push(...kw.filter((k): k is string => typeof k === 'string'));
            }
            continue;
          }
        } catch {
          // 非 JSON，保留原始
        }
        parsed.push(q);
      }
      queries = parsed;
    }

    // decompose 策略特殊处理：提取比较维度信息（对齐 Python）
    // L0.2: per-entry extraction is now FALLBACK — root-level fields above
    // take precedence (per prompt schema). Only fill from per-entry if root
    // level wasn't populated (legacy LLM output format).
    if (strategy === 'decompose') {
      if (!compareObjects) {
        const compareObj = item.compare_objects;
        if (Array.isArray(compareObj)) {
          compareObjects = compareObj.filter((c): c is string => typeof c === 'string');
        }
      }
      if (!explicitDimensions) {
        const explicitDim = item.explicit_dimensions;
        if (Array.isArray(explicitDim)) {
          explicitDimensions = explicitDim.filter((d): d is string => typeof d === 'string');
        }
      }
      if (!implicitDimensions) {
        const implicitDim = item.implicit_dimensions;
        if (Array.isArray(implicitDim)) {
          implicitDimensions = implicitDim.filter((d): d is string => typeof d === 'string');
        }
      }
    }

    const entry: RewriteEntry = { strategy, queries };

    // 复制结构字段
    for (const field of ['parallel', 'depends_on', 'step', 'note'] as const) {
      if (field in item) (entry as unknown as Record<string, unknown>)[field] = item[field];
    }

    // C1: 解析 expected_coverage（0-10），LLM 自评每个 entry 的检索必要性
    const ec = item.expected_coverage;
    if (typeof ec === 'number' && ec >= 0 && ec <= 10) {
      entry.expected_coverage = ec;
    } else if (typeof ec === 'string') {
      const parsed = parseFloat(ec);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 10) {
        entry.expected_coverage = parsed;
      }
    }

    // 默认 parallel 取策略定义
    if (!('parallel' in entry) && queries.length > 1) {
      const spec = registry.get(strategy);
      entry.parallel = spec
        ? (spec as RewriteStrategySpec & { parallel_search?: boolean }).parallel_search !== false
        : true;
    }

    if (queries.length > 0 || strategy === 'decompose') {
      result.push(entry);
    }
  }

  // C1: 子查询因果必要性剪枝
  // LLM 自评 expected_coverage（0-10），< 阈值的 entry 不检索
  // 阈值默认 2（保守，只剪明显无价值的 entry），未输出 expected_coverage 的 entry 保留
  const EXPECTED_COVERAGE_PRUNE_THRESHOLD = Number(
    process.env.AGENTIC_EXPECTED_COVERAGE_PRUNE_THRESHOLD ?? 2
  );
  const prunedResult: RewriteEntry[] = [];
  let prunedCount = 0;
  for (const entry of result) {
    const ec = entry.expected_coverage;
    if (ec === undefined) {
      // 未评分：保留（向后兼容）
      prunedResult.push(entry);
    } else if (ec < EXPECTED_COVERAGE_PRUNE_THRESHOLD) {
      // 低价值：剪枝（decompose 策略除外，因为 decompose 即使低分也提供 compare_objects/dimensions）
      if (entry.strategy === 'decompose') {
        prunedResult.push(entry);
      } else {
        prunedCount++;
      }
    } else {
      prunedResult.push(entry);
    }
  }
  if (prunedCount > 0) {
    // 静默剪枝（无 logger 引用，靠调用方日志）
  }

  return {
    rewrites: prunedResult,
    ...(compareObjects && { compare_objects: compareObjects }),
    ...(explicitDimensions && { explicit_dimensions: explicitDimensions }),
    ...(implicitDimensions && { implicit_dimensions: implicitDimensions })
  };
}

function normalizeQueries(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    return raw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (!Array.isArray(raw)) return [];

  const result: string[] = [];
  for (const q of raw) {
    if (typeof q === 'string') {
      result.push(q);
    } else if (q && typeof q === 'object') {
      const obj = q as Record<string, unknown>;
      const text = obj.query || obj.text || obj.content || '';
      if (typeof text === 'string' && text) result.push(text);
    }
  }
  return result;
}

// ============================================================
// formatRewriteSummary（对齐 Python format_rewrite_summary）
// ============================================================

/**
 * 将 QueryRewriteSkill 结果格式化为 Agent 可读的 tool observation。
 * 对 parallel=true 的多 query，输出 JSON 数组提示，让 Agent 用并发搜索。
 */
export function formatRewriteSummary(result: QueryRewriteResult): string {
  const {
    rewrites,
    strategies_used: strategies,
    selection_reasoning: reasoning,
    compare_objects,
    explicit_dimensions,
    implicit_dimensions
  } = result;

  if (!rewrites || rewrites.length === 0) {
    return 'Query rewrite complete. No rewrite needed.';
  }

  const lines: string[] = [`Query rewrite complete. Strategies used: ${strategies.join(', ')}`];
  if (reasoning) lines.push(`Selection reasoning: ${reasoning}`);

  // decompose 策略的比较维度信息
  if (compare_objects || explicit_dimensions || implicit_dimensions) {
    lines.push('Comparison dimensions:');
    if (compare_objects) lines.push(`  compare_objects: ${JSON.stringify(compare_objects)}`);
    if (explicit_dimensions)
      lines.push(`  explicit_dimensions: ${JSON.stringify(explicit_dimensions)}`);
    if (implicit_dimensions)
      lines.push(`  implicit_dimensions: ${JSON.stringify(implicit_dimensions)}`);
  }

  lines.push('Rewrite results:');

  for (const item of rewrites) {
    const { strategy, queries, parallel, step, depends_on, note } = item;

    let prefix = `  [${strategy}]`;
    if (step !== undefined) {
      prefix += ` (step ${step}`;
      if (parallel !== undefined) prefix += `, parallel=${parallel}`;
      if (depends_on !== undefined) prefix += `, depends_on=${depends_on}`;
      prefix += ')';
    }
    if (note) prefix += ` ${note}`;

    if (!queries || queries.length === 0) {
      lines.push(`${prefix} [queries to be determined from previous step]`);
    } else if (parallel && queries.length > 1) {
      // 提示 Agent 使用 JSON 数组并发搜索
      const arr = JSON.stringify(queries);
      lines.push(`${prefix} → @search({"queries": ${arr}})`);
    } else {
      for (const q of queries) {
        lines.push(`${prefix} ${q}`);
      }
    }
  }

  return lines.join('\n');
}
