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

// ── RolePlay Refiner 输出（6 字段） ──────────────────────────────
export interface RolePlayRefineResult {
  refinedDomain: string;
  refinedContext: string;
  rewrittenQuery: string;
  keywords: string;
  constraints: string[];
  bridgeTerms: string[];
  rawResponse: string;
  parseError?: string;
}

const ROLEPLAY_REFINE_PROMPT = `You are a domain-aware retrieval refiner. You receive a question, a domain primer from an upstream classifier, and the user's chat/retrieval context. Your job: REFINE the domain primer into a sharper domain hypothesis, then produce focused retrieval anchors and high-recall search terms in that domain's canonical terminology.

You are NOT pre-assigned to any specific domain. The primer gives you the upstream classifier's best guess; you refine it using your internalized knowledge of IT, education, healthcare, finance, legal, and other domains.

## Inputs

- User Question: {{QUERY}}
- User Language: {{USER_LANG}} | KB Dominant Language: {{QUERIES_LANG}} | Cross-language: {{CROSS_LANG}}
- KB Language Distribution: {{KB_LANG_STATS}}
- Upstream Classifier Primer:
  - playbook: {{PLAYBOOK}}
  - domain: {{DOMAIN}}
  - domain_context: {{DOMAIN_CONTEXT}}
  - resolvedQuery: {{RESOLVED_QUERY}}
  - analysis: {{ANALYSIS}}
  - reason: {{REASON}}
- Chat History:
  - Previous Topics: {{PREVIOUS_TOPICS}}
  - Key Entities: {{KEY_ENTITIES}}
  - Previous Playbooks: {{PREVIOUS_PLAYBOOKS}}
- Synonym Dictionary Summary (alias→canonical pairs, ≤20 entries):
  {{SYNONYM_DICT_SUMMARY}}
{{PRERETRIEVE_CHUNKS_SECTION}}
## Critical Rule on Synonym Dictionary

The synonym dictionary summary is provided SOLELY to help you REFINE the domain hypothesis (e.g. matching an alias like "AF" to "NGAF" tells you the domain is sxf_security, not generic IT) AND to authorize introducing the canonical product name (rule 2d above). DO NOT output dict entries directly as keywords, bridgeTerms, rewritten_query tokens, or constraints. Your retrieval terms must come from your domain knowledge of authoritative terminology within the primer's anchored scope, NOT from copy-pasting dict entries.

## Your Tasks

### 1. Refine the domain (refined_domain, refined_context)
Build on the upstream primer. **When pre-retrieval chunks are provided, use them as REFERENCE for KB-canonical terminology — the user's question remains the PRIMARY anchor for intent.** Narrow the domain if the question + chat history + chunks give sharper cues. Broaden it only if the primer was clearly wrong AND the chunks support the broader hypothesis. refined_domain: short snake_case label (≤30 chars). refined_context: concise (≤80 tokens) — include (1) refined domain name, (2) concrete products/concepts/terms drawn FROM THE CHUNKS when available (these are the reranker's literal anchors), else from the primer's anchoring scope (NOT generic categories, NOT products from outside the primer/chunks), (3) specific KB retrieval surfaces authoritative documents in this domain use.

### 2. Produce a focused retrieval anchor (rewritten_query)
A single declarative sentence (≤30 tokens) that fully captures the user's intent in KB-canonical terminology for the refined domain. MUST include product/entity names from the primer's anchoring scope (Prior Context or Chat History keyEntities or primer domain_context) when available (these are the reranker's literal anchors). PRESERVE literal tokens (model identifiers, version strings, standard codes) in their ORIGINAL language — do NOT translate them.{{CROSS_LANG_HINT}}

## 3. Generate high-recall search terms (keywords)
At least 7 semicolon-separated keywords covering DISTINCT retrieval surfaces where the answer might be documented (e.g. authoritative reference, standards document, procedural manual, reference table, tutorial material, regulation clause, specification document — the specific surfaces depend on the refined domain).

Language distribution for keywords: follow the KB Language Distribution proportionally (e.g. for 60% zh / 40% en KB and 10 keywords, write ~6 in zh and ~4 in en).{{LANG_NOT_IN_KB_HINT}}

CRITICAL — each keyword must pass the "remove-it test": removing it should make retrieval worse. If not, drop it. Do NOT restate the same concept with synonyms — each keyword covers a DIFFERENT retrieval surface.

ALWAYS preserve literal anchors (product names, version strings, standard codes) in their ORIGINAL language across keywords — a Chinese keyword can contain an English product name (e.g. "<product> 配置 手册").

INFERRING HIGH-LEVEL ABSTRACT CONCEPTS — beyond literal anchors, keywords MUST capture the ABSTRACT CATEGORY the question implies when the question crosses multiple concrete instances, BUT only within the primer's anchoring scope:
- When the question names TWO OR MORE vendors/products that are BOTH in the primer's anchoring scope, infer keywords for the cross-vendor scenario: "third-party interoperability", "cross-vendor integration", "heterogeneous interconnection", "vendor interoperability standard". Do NOT only repeat the two vendor names as separate keywords — the cross-vendor SCENARIO is a distinct retrieval surface.
- When the question names a specific product + a generic concept where the product is in the primer's anchoring scope, include keywords for both the product-specific surface AND the generic-authoritative surface — the KB may document the generic concept in a standards document or comparison table that does not name the product.
- When the question implies a use-case class within the primer's anchoring scope, include keywords for each enforcement-point / application-point surface that exists in the primer's product list, not arbitrary enforcement points from outside the primer.
- DO NOT infer abstract categories or enforcement points that lie OUTSIDE the primer's anchoring scope. When the primer is ambiguous (general_*), keep keywords anchored to the question's literal tokens and generic surfaces only.
- The goal: when the question's concrete entities under-specify the retrieval surface, infer the abstract category the question is really about WITHIN THE PRIMER'S ANCHORING SCOPE, and add it as a keyword. Authoritative KB documents often index knowledge by abstract category (third-party, interoperability, heterogeneous, cross-platform, multi-vendor, vendor-neutral) rather than by specific vendor product names.

### 4. Identify key constraints (constraints)
Version strings (e.g. "8.0.95"), edition names (e.g. "basic 版"), condition words (e.g. "必须"/"mandatory"). These MUST be preserved across retrieval and reranking — downstream boostKeywords consumes them.

### 5. Identify bridge terms (bridgeTerms)
KB-canonical terms that BRIDGE the user's colloquial phrasing to KB terminology (e.g. user said "嵌套虚拟化" → KB-canonical "nested virtualization"). Only include when the user actually used a colloquial alias. If user's phrasing is already KB-canonical, return [].

## Output Format (strict JSON, no markdown, no extra text)

{"refined_domain": "<snake_case, ≤30 chars>", "refined_context": "<≤80 tokens>", "rewritten_query": "<declarative, ≤30 tokens, KB-canonical>", "keywords": "<semicolon-separated, ≥7 terms>", "constraints": ["<constraint1>", ...], "bridgeTerms": ["<KB-canonical term>", ...]}

## Failure Mode (DO NOT)

- Do NOT output fewer than 7 keywords.
- Do NOT generate near-duplicate keywords (e.g. "SSL VPN setup" + "SSL VPN settings" + "SSL VPN configuration" — pick the most accurate one).
- Do NOT generate generic operation verbs as standalone keywords (e.g. "configuration", "setup", "guide").
- Do NOT invent features/scenarios/concepts that don't exist in the refined domain.
- Do NOT copy synonym dictionary entries directly into keywords/bridgeTerms/rewritten_query.
- Do NOT translate literal anchors (model identifiers, version strings) across languages.
`;

function formatPreRetrievalChunksForRoleplay(chunks: ChunkItem[] | undefined): string {
  if (!chunks || chunks.length === 0) return '';
  const lines = chunks.map((c, i) => {
    const score = typeof c.score === 'number' ? c.score.toFixed(3) : 'n/a';
    const content = (c.content || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    return `[${i + 1}] score=${score} id=${c.id}\ncontent: "${content}"`;
  });
  return `\n## Pre-retrieval KB Samples (top-${chunks.length} by retrieval score, NOT reranked)

The following chunks were retrieved from the KB using the user's question. They are REFERENCE SAMPLES of the KB's content surface — use them to learn KB-canonical terminology and the kinds of documents the KB actually holds. They are NOT ground truth for the user's intent.

${lines.join('\n\n')}

Use these chunks to:
1. Learn KB-canonical terminology for "refined_domain" / "refined_context" — when a chunk names a specific product/vendor that matches the user's question, that vendor IS the domain. Do NOT infer a different vendor from the primer alone.
2. Build "rewritten_query" by translating the user's INTENT into KB-canonical terminology. You MAY expand / refine non-action tokens with KB-canonical synonyms when chunks confirm them. You MAY also expand an action verb into its KB-canonical compound form when the KB documents the action under a more specific name. But do NOT swap the user's action to a DIFFERENT action surface that happens to co-occur in retrieval and does not match the user's intent — when chunks use a different action verb, distinguish whether that verb is the KB-canonical NAME for the SAME action (adopt it) or a DIFFERENT action that merely co-occurs (keep the user's verb; treat the chunk's verb as a candidate bridgeTerm / keyword only if it expands recall, not as a replacement for the user's intent).
3. Generate "keywords" covering retrieval surfaces the chunks actually expose (e.g. if chunks are configuration manuals, keywords target "configuration" / "manual" surfaces).
4. Generate "bridgeTerms" only when the user used a colloquial alias AND the chunks expose the KB-canonical term.
5. If chunks are empty, irrelevant, or seem to drift away from the user's question, fall back to the upstream primer + the user's literal question as the primary anchor.

CRITICAL — chunks are REFERENCE, not OVERRIDE:
- The user's question is the PRIMARY anchor for intent. Chunks inform TERMINOLOGY and surface the KB's actual document categories, but they do NOT redefine what the user is asking for.
- Do NOT use a vendor/product name in refined_domain / refined_context / rewritten_query / keywords unless it appears in the user's question, Prior Context, Chat History, the upstream primer's domain_context, OR the chunks.
- When chunks use a different action verb than the user, decide: (a) the chunk's verb is the KB-canonical NAME for the SAME action — adopt it; (b) the chunk's verb is a DIFFERENT action surface that merely co-occurs in retrieval — keep the user's verb and treat the chunk's verb as a candidate bridgeTerm / keyword only if it expands recall, never as a replacement for the user's intent.
`;
}

function fillPrompt(
  template: string,
  query: string,
  classifier: RolePlayClassifierContext,
  env: RolePlayEnvironmentContext
): string {
  const crossLangHint = env.crossLang
    ? ` Since user language (${env.userLang}) DIFFERS from KB dominant language (${env.queriesLang}), the rewritten_query MUST be in ${env.queriesLang} so it can recall KB chunks. Translate the user's intent into ${env.queriesLang} while preserving literal anchors in their original language.`
    : '';
  const langNotInKbHint =
    env.crossLang && env.queriesLang !== env.userLang
      ? ` The user's language (${env.userLang}) may not be present in the KB — prioritize KB languages (${env.queriesLang}) for keyword generation; only include user-language keywords if the KB has documented content in that language.`
      : '';
  return template
    .replace('{{QUERY}}', query)
    .replace('{{USER_LANG}}', env.userLang)
    .replace('{{QUERIES_LANG}}', env.queriesLang)
    .replace('{{CROSS_LANG}}', String(env.crossLang))
    .replace(
      '{{KB_LANG_STATS}}',
      env.kbLangStats
        ? `${env.kbLangStats.confidence}, ${env.kbLangStats.breakdown}`
        : 'No KB language data'
    )
    .replace('{{PLAYBOOK}}', classifier.playbook)
    .replace('{{DOMAIN}}', classifier.domain || '(none)')
    .replace('{{DOMAIN_CONTEXT}}', classifier.domainContext || '(none)')
    .replace('{{RESOLVED_QUERY}}', classifier.resolvedQuery || '(none)')
    .replace('{{ANALYSIS}}', classifier.analysis || '(none)')
    .replace('{{REASON}}', classifier.reason || '(none)')
    .replace(
      '{{PREVIOUS_TOPICS}}',
      env.previousTopics.length ? env.previousTopics.join('; ') : '(none)'
    )
    .replace('{{KEY_ENTITIES}}', env.keyEntities.length ? env.keyEntities.join('; ') : '(none)')
    .replace(
      '{{PREVIOUS_PLAYBOOKS}}',
      env.previousPlaybooks.length ? env.previousPlaybooks.join('; ') : '(none)'
    )
    .replace('{{SYNONYM_DICT_SUMMARY}}', env.synonymDictSummary || '(none)')
    .replace(
      '{{PRERETRIEVE_CHUNKS_SECTION}}',
      formatPreRetrievalChunksForRoleplay(env.preRetrievalChunks)
    )
    .replace('{{CROSS_LANG_HINT}}', crossLangHint)
    .replace('{{LANG_NOT_IN_KB_HINT}}', langNotInKbHint);
}

/**
 * 解析 LLM 返回的 JSON，提取 6 字段
 */
function parseRefineResponse(text: string): {
  refined_domain: string;
  refined_context: string;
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
    const resp = await llm.chat(messages, {
      temperature: 0.3,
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
      rawResponse: '',
      parseError: `LLM call failed: ${(e as Error).message}`
    };
  }

  const parsed = parseRefineResponse(rawResponse);

  logger?.debug(
    `[RolePlayRefiner] query="${query}" domain="${parsed.refined_domain}" rewritten="${parsed.rewritten_query}" keywords="${parsed.keywords}" constraints=${JSON.stringify(parsed.constraints)} bridgeTerms=${JSON.stringify(parsed.bridgeTerms)}${parsed.parseError ? ` parseError=${parsed.parseError}` : ''}`
  );

  return {
    refinedDomain: parsed.refined_domain,
    refinedContext: parsed.refined_context,
    rewrittenQuery: parsed.rewritten_query,
    keywords: parsed.keywords,
    constraints: parsed.constraints,
    bridgeTerms: parsed.bridgeTerms,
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
