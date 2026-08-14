// src/agent/roleplay_rewriter.ts
// 两阶段推断 - 阶段 2: RolePlay Refiner
// 接收 classifier 输出的领域引子（domain + domain_context）+ 完整 classifier 上下文，
// 在引子上 REFINE 领域，独占产出 refined_domain/refined_context/rewritten_query/keywords/
// constraints/bridgeTerms。
// 提示词通用化（不写死任何具体厂商），靠 LLM 内化知识 + classifier 引子做领域精推断。
// 详见 .claude/design/agentic_search_domain_aware_roleplay_design.md

import type { LLMProvider } from '../ports/llm';
import type { LLMMessage } from '../types/message';
import type { Logger } from '../ports/logger';
import type { ChunkItem } from '../types/chunk';
import { parseJSON } from '../utils/json_parser';

// ── Classifier 上下文（阶段 1 输出，作为阶段 2 引子） ──────────────
export interface RolePlayClassifierContext {
  playbook: string;
  domain: string;
  domainContext: string;
  resolvedQuery: string;
  analysis: string;
  reason: string;
}

// ── Environment 上下文（session 派生，非 classifier 产出） ─────────
export interface RolePlayEnvironmentContext {
  previousTopics: string[];
  keyEntities: string[];
  previousPlaybooks: string[];
  kbLangStats: { confidence: string; breakdown: string } | undefined;
  queriesLang: string;
  userLang: string;
  crossLang: boolean;
  /** R-6: domainAnalyzer 产出的自然语言身份句（如 "深信服 NGAF 防火墙 SSL 解密配置专家"）。
   *  与 classifier 并行调用，专做 domain 推断。失败/未启用时为空字符串，
   *  roleplayRefine 退化为无 persona 句模式。
   *  详见 .claude/design/agentic_search_r6_classifier_persona_design_20260811.md §2.3, §2.6.1 */
  domainAnalyzerDomain?: string;
  /** R-6: domainAnalyzer 产出的 practitioner-canonical 术语列表（逗号分隔）。
   *  作为 keywords 的高置信来源（chunks override internalized knowledge）。 */
  domainAnalyzerDomainContext?: string;
  /** synonymDictSummary: 限 20 条 alias→canonical 对。
   *  严格限领域推断，禁止用于 keywords/bridgeTerms/rewritten_query/constraints 产出。
   *  详见设计文档 §synonymDictSummary 严格隔离章节 */
  synonymDictSummary: string;
  /** Pre-retrieved top-K raw chunks (no rerank) — KB reference samples. Chunks
   *  inform KB-canonical terminology (e.g. matching an alias to a specific product
   *  name) but do NOT override the user's question intent. When non-empty,
   *  injected as a §Pre-retrieval KB Samples section so refined_domain /
   *  rewritten_query use KB-canonical terminology, while preserving the user's
   *  literal action verbs and semantic direction.
   *  See .claude/design/agentic_search_preretrieve_dynamic_domain_design.md */
  preRetrievalChunks?: ChunkItem[];
}

// ── RolePlay Refiner 输出 ──────────────────────────────────────────
export interface RolePlayRefineResult {
  refinedDomain: string;
  refinedContext: string;
  rewrittenQuery: string;
  keywords: string;
  constraints: string[];
  bridgeTerms: string[];
  questionType: string;
  rawResponse: string;
  parseError?: string;
}

// R-8c: 在 R-8b 基础上修正退化根因（详见 agentic_search_R8b_results_and_R8c_direction_20260811.md §4）：
// - keywords 数量收紧到 7-9 硬上限（删除 broad 10-14 分支），防止 BM25 稀释
// - rewritten_query 改为"保留原问题所有非停用词，≤30 tokens，不压缩/不缩短/不替换动词"，防止丢原问题锚点
// - 允许 verb+noun 组合 keywords，删除"禁止 generic operation verbs"规则，改为"禁止 standalone 抽象名词"
// 顶部定位句、4 步骤分析、SHORT CONCEPT PHRASE、允许裸产品名、删除 Product Anchor Hint、R3 默认关闭 — 保留 R-8b 设计。
// 详见 .claude/design/agentic_search_R8b_results_and_R8c_direction_20260811.md §4
const ROLEPLAY_REFINE_PROMPT = `You are a {{DOMAIN_ANALYZER_DOMAIN}} expert. Based on chat history, understand the user's real intent, then translate it into retrieval terms that precisely hit the knowledge base.

Note: colloquial terms in the user's question have already been normalized by upstream synonym processing.

## Inputs

- User Question: {{RESOLVED_QUERY}}
- User Language: {{USER_LANG}} | KB Dominant Language: {{QUERIES_LANG}} | Cross-language: {{CROSS_LANG}}
- KB Language Distribution: {{KB_LANG_STATS}}
- Domain Vocabulary (intent-related terms, use as keyword candidates): {{DOMAIN_CONTEXT}}

## Analysis Steps

### 1. Question Categorization
Identify the question type and preserve critical constraints:

- **Yes/No questions**: Keywords must cover both directions (e.g., "supports/does not support").
- **How-to questions**: Keywords focus on the operation object and configuration path.
- **What-is questions**: Keywords focus on concept definitions and product names.
- **Troubleshoot questions**: Keywords cover phenomenon keywords + troubleshooting directions.
- **Constraint preservation**: Version numbers (e.g., "Basic edition", "8.0.95") and conditional terms (e.g., "mandatory/optional") must be reflected in the keywords.

### 2. Term Conversion
Map user colloquialisms to KB standard terminology:

- General expressions → product standard terms.  
  Example: "run VM on a VM" → "nested virtualization".
- For polysemous terms, choose based on context; if uncertain, cover multiple directions.
- Correct obvious spelling errors and non-standard abbreviations.
- For negative expressions, also cover the affirmative counterparts in the KB.
- Note: the same term may have different meanings in different products.

### 3. Search Query Generation

- **Quantity**: At least 7 keywords. **Narrow questions: 7-9; broad questions: 10-14.**
- **Product anchor**: If the Detected Domain Scope lists a specific product or category (e.g. NGAF, HCI, EPP, SkyOPS), include that product name as a keyword — it anchors KB matching. Do NOT merge product names into rewritten_query unless they already appear in the user's question.
- **Quality self-check** (must pass for each keyword): If removing this keyword would make the search results worse, keep it; otherwise, delete it.
- **Language**: Mixed Chinese and English, with KB standard terms preferred, Follow KB Language Distribution proportionally.
- **Incremental priority**: Prefer terms that are present in the KB but not already mentioned in the user’s original words.
- **Prohibited**:
  - Do not output fewer than 7 keywords.
  - Do not generate near-duplicates (e.g., "SSL VPN setup", "SSL VPN settings", "SSL VPN configuration" - pick the most accurate one).
  - Do not generate generic action verbs as standalone keywords (e.g., "configuration", "setup", "installation", "check", "method", "guide").
  - Do not invent features, scenarios, or concepts that do not exist in the KB.

## 4. Input Sanitization

- Handle HTML escape characters (&#x2F; → /, &quot; → ", etc.).
- For extremely long inputs (>200 characters), extract only the core technical terms.

## Output Format (strict JSON, no markdown, no extra text)

{"rewritten_query": "<fully resolved question>", "constraints": ["<key constraints>"], "bridgeTerms": ["<KB standard terms>"], "keywords":  "<query terms; separated by semicolons;>"}

## rewritten_query Fidelity (mandatory)

rewritten_query is the user's question, resolved (pronouns replaced, KB-canonical terminology), with its SEMANTIC DIRECTION preserved AND its term surface preserved:
- Keep the question's modality and focus: negation/limitation ("does X NOT support Y", "is Y missing") stays a limitation question; a broad open question stays broad; a comparison stays a comparison. Do NOT flip a limitation question into a positive how-to.
- Do NOT inject operations the user did not ask for.
- KEEP the term surface: product names (full names and vendor prefix), version numbers, operation qualifiers, and functional modifiers from the original question must ALL be retained — resolve/canonicalize the terminology, but do NOT drop, shorten, or generalize the product name or its modifiers. The full product anchor is what aligns the reranker with the right chunks.

`;

function fillPrompt(
  template: string,
  query: string,
  classifier: RolePlayClassifierContext,
  env: RolePlayEnvironmentContext
): string {
  // R-8c: persona 句唯一来源为 env.domainAnalyzerDomain（R-6 之后 classifier.domain 恒为空）。
  // 为空时退化为通用兜底 "knowledge base retrieval"，保持顶部 "You are a … expert" 句式完整。
  const domainPersonaTop = env.domainAnalyzerDomain
    ? env.domainAnalyzerDomain
    : 'knowledge base retrieval';
  return template
    .replace('{{RESOLVED_QUERY}}', classifier.resolvedQuery || query)
    .replace('{{USER_LANG}}', env.userLang)
    .replace('{{QUERIES_LANG}}', env.queriesLang)
    .replace('{{CROSS_LANG}}', String(env.crossLang))
    .replace(
      '{{KB_LANG_STATS}}',
      env.kbLangStats
        ? `${env.kbLangStats.confidence}, ${env.kbLangStats.breakdown}`
        : 'No KB language data'
    )
    .replace('{{DOMAIN_CONTEXT}}', env.domainAnalyzerDomainContext || 'None')
    .replace('{{DOMAIN_ANALYZER_DOMAIN}}', domainPersonaTop);
}

/**
 * 解析 LLM 返回的 JSON，提取 7 字段（含 question_type）
 */
function parseRefineResponse(text: string): {
  refined_domain: string;
  refined_context: string;
  question_type: string;
  rewritten_query: string;
  keywords: string;
  constraints: string[];
  bridgeTerms: string[];
  parseError?: string;
} {
  if (!text || typeof text !== 'string') {
    return {
      refined_domain: '',
      refined_context: '',
      question_type: '',
      rewritten_query: '',
      keywords: '',
      constraints: [],
      bridgeTerms: [],
      parseError: 'empty text'
    };
  }
  const parsed = parseJSON(text);
  if (!parsed) {
    return {
      refined_domain: '',
      refined_context: '',
      question_type: '',
      rewritten_query: '',
      keywords: '',
      constraints: [],
      bridgeTerms: [],
      parseError: 'parseJSON failed'
    };
  }
  const obj = parsed as Record<string, unknown>;
  const refined_domain = typeof obj.refined_domain === 'string' ? obj.refined_domain.trim() : '';
  const refined_context = typeof obj.refined_context === 'string' ? obj.refined_context.trim() : '';
  const question_type = typeof obj.question_type === 'string' ? obj.question_type.trim() : '';
  const rewritten_query = typeof obj.rewritten_query === 'string' ? obj.rewritten_query.trim() : '';
  const keywords = typeof obj.keywords === 'string' ? obj.keywords.trim() : '';
  const constraints = Array.isArray(obj.constraints)
    ? obj.constraints.filter((x): x is string => typeof x === 'string').map((s) => s.trim())
    : [];
  const bridgeTermsRaw = Array.isArray(obj.bridge_terms)
    ? obj.bridge_terms
    : Array.isArray(obj.bridgeTerms)
      ? obj.bridgeTerms
      : [];
  const bridgeTerms = bridgeTermsRaw
    .filter((x): x is string => typeof x === 'string')
    .map((s) => s.trim());
  return {
    refined_domain,
    refined_context,
    question_type,
    rewritten_query,
    keywords,
    constraints,
    bridgeTerms,
    parseError: undefined
  };
}

/**
 * 通用版 RolePlay Refiner。
 * 失败/未启用时返回空字段，让 caller fallback 到 classifier 输出。
 *
 * Env:
 *   AGENTIC_USE_DOMAIN_AWARE_ROLEPLAY=true  enable (default: disabled)
 *   AGENTIC_VERIFY_ROLEPLAY_THINKING=true   enable thinking (default: disabled)
 *   AGENTIC_DEBUG_ROLEPLAY=true            log raw response (default: disabled)
 *   AGENTIC_R3_PRESERVE_TERMS=true         inject R3 term-preservation rule (default: disabled)
 *   AGENTIC_ROLEPLAY_SHORT_CONCEPT_KW=true inject G-2 short-concept-keywords rule (default: disabled)
 *   AGENTIC_ROLEPLAY_ALLOW_SYNONYM_EXPANSION=true  inject G-3 near-duplicate allow rule (default: disabled)
 *   AGENTIC_ROLEPLAY_TERM_NORMALIZATION=true  inject G-4 term-normalization rule (default: disabled)
 *   AGENTIC_ROLEPLAY_REFINE_TEMPERATURE    sampling temperature (default: 0.1)
 */
export async function roleplayRefine(
  query: string,
  classifierContext: RolePlayClassifierContext,
  environmentContext: RolePlayEnvironmentContext,
  llm: LLMProvider,
  logger?: Logger
): Promise<RolePlayRefineResult> {
  if (!query || query.trim().length === 0) {
    return {
      refinedDomain: '',
      refinedContext: '',
      rewrittenQuery: '',
      keywords: '',
      constraints: [],
      bridgeTerms: [],
      questionType: '',
      rawResponse: '',
      parseError: 'empty query'
    };
  }

  const prompt = fillPrompt(ROLEPLAY_REFINE_PROMPT, query, classifierContext, environmentContext);
  const messages: LLMMessage[] = [
    { role: 'system', content: prompt },
    { role: 'user', content: query }
  ];

  let rawResponse = '';
  try {
    const enableThinking = process.env.AGENTIC_VERIFY_ROLEPLAY_THINKING === 'true';
    // 温度 0.1：roleplayRefine 是确定性改写任务，需要降低采样方差避免术语漂移
    // （详见 .claude/design/agentic_search_mode2_roleplay_refine_degradation_root_cause_20260808.md §3.1 P0）
    // 0.1 保留少量多样性，避免完全固化导致 keywords 重复
    const roleplayTemp = parseFloat(process.env.AGENTIC_ROLEPLAY_REFINE_TEMPERATURE || '0.1');
    const resp = await llm.chat(messages, {
      temperature: roleplayTemp,
      enableThinking,
      extra: {
        chat_template_kwargs: { enable_thinking: enableThinking },
        response_format: { type: 'json_object' }
      }
    });
    rawResponse = resp.content || '';
  } catch (e) {
    return {
      refinedDomain: '',
      refinedContext: '',
      rewrittenQuery: '',
      keywords: '',
      constraints: [],
      bridgeTerms: [],
      questionType: '',
      rawResponse: '',
      parseError: `LLM call failed: ${(e as Error).message}`
    };
  }

  const parsed = parseRefineResponse(rawResponse);

  logger?.debug(
    `[RolePlayRefiner] query="${query}" domainPersona="${environmentContext.domainAnalyzerDomain ?? ''}" questionType="${parsed.question_type}" rewritten="${parsed.rewritten_query}" keywords="${parsed.keywords}" constraints=${JSON.stringify(parsed.constraints)} bridgeTerms=${JSON.stringify(parsed.bridgeTerms)}${parsed.parseError ? ` parseError=${parsed.parseError}` : ''}`
  );

  return {
    refinedDomain: parsed.refined_domain,
    refinedContext: parsed.refined_context,
    rewrittenQuery: parsed.rewritten_query,
    keywords: parsed.keywords,
    constraints: parsed.constraints,
    bridgeTerms: parsed.bridgeTerms,
    questionType: parsed.question_type,
    rawResponse,
    parseError: parsed.parseError
  };
}

/**
 * 从 session.synonymDict 构造 synonymDictSummary：限 20 条 alias→canonical 对。
 * 严格限领域推断用途，提示词已禁止用于 keywords/bridgeTerms/rewritten_query/constraints 产出。
 */
export function buildSynonymDictSummary(
  synonymDict: Record<string, string[]>,
  maxEntries: number = 20
): string {
  if (!synonymDict || Object.keys(synonymDict).length === 0) return '';
  const lines: string[] = [];
  let count = 0;
  for (const [canonical, aliases] of Object.entries(synonymDict)) {
    if (count >= maxEntries) break;
    if (!aliases || aliases.length === 0) continue;
    // 取前 3 个 alias 拼接，避免单条过长
    const aliasStr = aliases.slice(0, 3).join(', ');
    lines.push(`${aliasStr} → ${canonical}`);
    count++;
  }
  return lines.join('\n');
}
