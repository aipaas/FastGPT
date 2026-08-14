// src/utils/prompt_loader.ts
// 提示词加载器 - 从 TS 模块加载（内置于 package 中）

import {
  playbooks,
  routerRules,
  chunkSelectorPrompts,
  type PlaybookDef,
  type RouterRule
} from '../prompts/playbooks/index';
import { rewriteStrategies, rewriteStrategyPrompts } from '../prompts/query_rewrite/index';
import { type ChatHistorySummary } from './compression';
import type { ChunkItem } from '../types/chunk';

/**
 * 加载 playbook 定义
 */
export function loadPlaybook(name: string): PlaybookDef {
  const playbook = playbooks[name];
  if (!playbook) {
    throw new Error(`Playbook not found: ${name}`);
  }
  return playbook;
}

/**
 * 加载全部 playbook
 */
export function loadAllPlaybooks(): PlaybookDef[] {
  return Object.values(playbooks);
}

/**
 * 加载 router 规则
 */
export function loadRouterRules(): RouterRule[] {
  return routerRules;
}

/**
 * 加载 query rewrite 策略定义
 */
export function loadRewriteStrategy(
  name: string
): { name: string; description: string } | undefined {
  return rewriteStrategies[name];
}

/**
 * 加载 query rewrite 策略 prompt
 */
export function loadRewriteStrategyPrompt(name: string): string {
  const prompt = rewriteStrategyPrompts[name];
  if (!prompt) {
    throw new Error(`Rewrite strategy prompt not found: ${name}`);
  }
  return prompt;
}

/**
 * 加载全部 rewrite 策略
 */
export function loadAllRewriteStrategies(): { name: string; description: string }[] {
  return Object.values(rewriteStrategies);
}

/**
 * 加载 chunk selector prompt
 */
export function loadChunkSelectorPrompt(playbook: string, stage: 1 | 2): string {
  const prompts = chunkSelectorPrompts[playbook] || chunkSelectorPrompts.general;
  return stage === 1 ? prompts.stage1 : prompts.stage2;
}

// ============================================================
// Classifier Prompt Builder（canonical 版本，streaming/non-streaming 共用）
// ============================================================

export type BuildClassifierPromptOptions = {
  playbookDescriptions: string;
  priorContext: string;
  summary: ChatHistorySummary | null;
  question: string;
  lang: string;
  queriesLang: string;
  /** KB language distribution hint, injected into Context section.
   *  - confidence: 'authoritative' | 'tentative' | 'fallback' (from buildLanguageConfig)
   *  - breakdown: e.g. "70% en, 20% zh, 10% ja" */
  kbLangStats?: { confidence: string; breakdown: string };
  /** Pre-retrieved top-K raw chunks (no rerank) — KB ground truth for domain
   *  inference. When non-empty, injected as a §Pre-retrieval KB Samples section
   *  so the classifier builds domain/analysis from actual KB content, not
   *  internalized knowledge. See
   *  .claude/design/agentic_search_preretrieve_dynamic_domain_design.md */
  preRetrievalChunks?: ChunkItem[];
  /** Synonym dictionary summary (alias→canonical pairs, ≤ 20 entries).
   *  Injected as a §Synonym Dictionary section so the classifier can use
   *  alias→canonical mappings to REFINE domain inference (e.g. an alias
   *  mapping to its canonical form tells the classifier which specific
   *  domain the alias belongs to, not generic IT). Strictly limited to
   *  domain REFERENCE — must NOT be output verbatim as queries /
   *  resolvedQuery / analysis tokens. */
  synonymDictSummary?: string;
  /** 方向 D：用户在外部注入的领域知识（alias→canonical 术语映射 + 概念映射 + 拼写纠错）。
   *  与 §Synonym Dictionary 区别：那是 KB-derived，仅作 domain REFERENCE；本字段是
   *  EXPLICIT USER INPUT，权威性更高，允许 LLM 在 resolvedQuery/queries 中直接使用 canonical 形式。
   *  详见 .claude/design/agentic_search_user_domain_context_design.md §3.4 */
  userDomainContext?: string;
};

/** R-8: 从 preRetrievalChunks 提取候选产品名 token 作 Product Anchor Hint。
 *  策略：合并 chunks 文本，按 capitalized token / 大写缩写 token 计频，过滤抽象词，
 *  保留高频 token 作为候选产品名 hint。空 chunks 时返回空字符串（hint 段不渲染）。
 *  详见 .claude/design/agentic_search_R7_v2_degradation_root_cause_20260811.md §3.4 */
const ABSTRACT_PRODUCT_TOKENS = new Set([
  'configuration',
  'management',
  'monitoring',
  'operations',
  'network',
  'security',
  'infrastructure',
  'cloud',
  'gateway',
  'firewall',
  'system',
  'product',
  'solution',
  'service',
  'platform',
  'application',
  'integration',
  'deployment',
  'administration',
  'feature',
  'guide',
  'how',
  'what',
  'when',
  'why',
  'does',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'your',
  'are',
  'was',
  'were',
  'have',
  'has',
  'can',
  'will',
  'all',
  'any',
  'new',
  'use',
  'using',
  'used',
  'set',
  'setting',
  'settings',
  'enable',
  'enabled',
  'disable',
  'disabled',
  'default',
  'user',
  'users',
  'password',
  'login',
  'log',
  'in',
  'out',
  'on',
  'off',
  'up',
  'down',
  'via',
  'by',
  'of',
  'to',
  'is',
  'it',
  'as',
  'at',
  'or',
  'be',
  'do',
  'if',
  'so',
  'no',
  'yes',
  'not',
  'but',
  'you',
  'we',
  'they',
  'he',
  'she'
]);

function extractProductAnchorHint(chunks: ChunkItem[] | undefined): string {
  if (!chunks || chunks.length === 0) return '';
  // 合并 chunks content + sourceName（sourceName 通常含产品名）
  const text = chunks
    .map((c) => `${c.sourceName || ''} ${c.content || ''}`)
    .join(' ')
    .toLowerCase();
  if (text.trim().length === 0) return '';
  // token 化：保留含字母的 token，长度 ≥ 3
  const tokens = text.match(/[a-z][a-z0-9\-_]{2,}/g) || [];
  if (tokens.length === 0) return '';
  // 计频，过滤抽象词
  const freq = new Map<string, number>();
  for (const t of tokens) {
    if (ABSTRACT_PRODUCT_TOKENS.has(t)) continue;
    freq.set(t, (freq.get(t) || 0) + 1);
  }
  // 排序：频次降序，取前 8 个频次 ≥ 2 的 token
  const sorted = [...freq.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);
  if (sorted.length === 0) return '';
  return sorted.join(', ');
}

/** R-8: Format product anchor hint into a prompt section. Empty when no hint. */
function formatProductAnchorHint(chunks: ChunkItem[] | undefined): string {
  const hint = extractProductAnchorHint(chunks);
  if (!hint) return '';
  return `\n## Product Anchor Hint (high-frequency product tokens from Pre-retrieval KB Samples)

The following tokens appear with high frequency in the Pre-retrieval KB Samples. They are CANDIDATE product/vendor names extracted from the KB's actual content surface — use them to anchor each query (see queries rule above).

Hint tokens: ${hint}

CRITICAL:
1. These tokens are CANDIDATES, not authoritative. Pick the ones that genuinely match the user's intent and the question's domain.
2. If none of them match the question's domain (e.g., all are noise from semantically-adjacent chunks), fall back to your internalized knowledge of the product name from Prior Context or Chat History.
3. Use the chosen product token as the anchor at the START of each query, integrated into a coherent phrase with the functional aspect.

`;
}

/** Format preRetrievalChunks into a prompt section. Empty when no chunks. */
function formatPreRetrievalChunks(chunks: ChunkItem[] | undefined): string {
  if (!chunks || chunks.length === 0) return '';
  const lines = chunks.map((c, i) => {
    const score = typeof c.score === 'number' ? c.score.toFixed(3) : 'n/a';
    const content = (c.content || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    // 利用 sourceName（KB 文档标题，常含产品名/厂商名，是产品识别的关键线索）。
    // 不注入完整 metadata 字典——自由字段可能含噪声，sourceName 足够且更稳定。
    const sourceStr =
      c.sourceName && c.sourceName.trim().length > 0
        ? ` source="${c.sourceName.trim().slice(0, 80)}"`
        : '';
    return `[${i + 1}] score=${score} id=${c.id}${sourceStr}\ncontent: "${content}"`;
  });
  return `\n## Pre-retrieval KB Samples (top-${chunks.length} by retrieval score, NOT reranked)

The following chunks were retrieved from the KB using the user's question. They are REFERENCE SAMPLES of the KB's content surface for this query — they may or may not answer the user's question, and their content is NOT authoritative over the user's intent. Use them as context for domain/product identification: the \`source\` field (KB document title) often names the product/vendor.

${lines.join('\n\n')}

Before using these chunks, reason internally about whether they actually answer the user's question:

1. Extract the user's core action and object from the question (e.g. "how to reset the firewall using usb stick" → action=reset, object=firewall, tool=USB stick).

2. For each chunk, ask: does this chunk actually answer the user's question? Distinguish two cases:
   - RELEVANT: the chunk's core action and object match the user's. These chunks are answer-direction signals. Use their KB-canonical terminology to standardize the query.
   - SEMANTICALLY ADJACENT NOISE: the chunk shares surface terms with the question (e.g. same tool, same verb) but its core object differs. Such chunks reflect the KB's content distribution in this semantic neighborhood, NOT the answer to THIS specific question. They got retrieved because embedding put them near the question, not because they answer it.

3. Build "resolvedQuery" accordingly:
   - If chunks are RELEVANT: use their KB-canonical terminology to standardize the query (e.g. colloquial "usb stick" → KB-canonical "USB stick").
   - If chunks are SEMANTICALLY ADJACENT NOISE: PRESERVE the user's original intent. Only standardize colloquial terms (e.g. "usb stick" → "USB stick"). DO NOT import the chunks' content words into resolvedQuery (e.g. if chunks talk about "admin password" but the user asked about "firewall reset", do NOT add "admin password" to resolvedQuery).

IMPORTANT — domain identification is INDEPENDENT of chunk relevance:
- \`product\` / \`vendor\` / \`sub_module\` identification uses the chunks as a DOMAIN SIGNAL, not as an answer match. Even when chunks are semantically adjacent noise (they share the domain's product surface but do not answer THIS specific question), product/vendor tokens that APPEAR in the chunks are STILL VALID Layer 1 evidence for the product field — the chunks tell you WHICH product family this KB covers, regardless of whether the specific feature matches.
- Only the \`resolvedQuery\` and \`analysis\` must guard against adjacent-noise content. Do NOT let "chunks are adjacent noise" push \`product\`/\`vendor\` to empty when the product tokens literally appear in the chunks.

Use these chunks to:
1. Build "resolvedQuery" using KB-canonical terminology drawn from the chunks — but only when chunks are RELEVANT to the question. When chunks are SEMANTICALLY ADJACENT NOISE, preserve the user's original intent and only standardize colloquial terms.
2. Generate "analysis" that reflects the KB's actual surface — do NOT infer products/vendors that the chunks do not support. When a chunk names a specific product, describe retrieval action for THAT product, not a different vendor the LLM guessed.
3. If the chunks are empty or irrelevant, fall back to your internalized knowledge as before.

CRITICAL: chunks OVERRIDE your internalized knowledge. Do NOT use a vendor/product name in "analysis" unless it appears in the chunks, Prior Context, or Chat History.

`;
}

/** Format synonymDictSummary into a prompt section. Empty when no synonyms. */
function formatSynonymDictSummary(summary: string | undefined): string {
  if (!summary || summary.trim().length === 0) return '';
  return `\n## Synonym Dictionary (alias → canonical, for terminology standardization)

The following alias→canonical mappings were retrieved from the KB's synonym dictionary for this query. Use them SOLELY to standardize terminology in resolvedQuery / queries — when a user question contains an alias, look up its canonical form and use it in resolvedQuery / queries so retrieval can match KB chunks.

${summary}

CRITICAL:
1. Use this dictionary ONLY to identify KB-canonical terms that resolvedQuery/queries should contain.
2. DO NOT output dict entries verbatim as queries, resolvedQuery, or analysis tokens. Write canonical terms only when they genuinely match the user's intent.
3. When the user question contains an alias, prefer its canonical form in resolvedQuery/queries so retrieval can match KB chunks.
4. When no alias matches, ignore this dictionary — fall back to your internalized knowledge.

`;
}

/** 方向 D：Format userDomainContext into a prompt section. Empty when no user knowledge.
 *  与 §Synonym Dictionary 的关键区别：本节是 EXPLICIT USER INPUT，权威性更高，
 *  允许 LLM 在 resolvedQuery/queries 中直接使用 canonical 形式（dict 则禁止）。
 *  详见 .claude/design/agentic_search_user_domain_context_design.md §3.4 */
function formatUserDomainContext(userDomainContext: string | undefined): string {
  if (!userDomainContext || userDomainContext.trim().length === 0) return '';
  return `\n## User Domain Knowledge (alias → canonical mappings provided by caller)

The following alias→canonical mappings are PROVIDED BY THE CALLER as authoritative
domain knowledge for this query. Unlike the Synonym Dictionary (which is KB-derived
and must ONLY refine domain inference), these mappings are EXPLICIT USER INPUT —
treat them as authoritative terminology normalization rules:

${userDomainContext}

Rules:
1. When the user's question contains an alias listed in the mappings above, use
   its canonical form (as specified in the mappings) in resolvedQuery and queries
   — this maximizes KB recall.
2. When the question contains a misspelling listed in the mappings, normalize it
   to the correct form (as specified in the mappings) before retrieval.
3. When the question mentions a concept that maps to a KB-canonical term in the
   mappings, use the KB-canonical term in queries.
4. These mappings OVERRIDE your internalized knowledge. Do NOT second-guess them.
5. Unlike synonymDictSummary, you MAY output canonical forms from this section
   verbatim in resolvedQuery and queries when they match the user's intent.

`;
}

// ============================================================
// Domain Analyzer Prompt Builder（R-6：与 classifier 并行的 domain 推断）
// ============================================================

export type BuildDomainAnalyzerPromptOptions = {
  priorContext: string;
  summary: ChatHistorySummary | null;
  question: string;
  lang: string;
  queriesLang: string;
  kbLangStats?: { confidence: string; breakdown: string };
  preRetrievalChunks?: ChunkItem[];
  synonymDictSummary?: string;
  userDomainContext?: string;
};

/**
 * 构建 domainAnalyzer prompt（R-6b 极致化版 + 零领域枚举通用化）。
 * 输出 7 结构化字段（vendor/product/sub_module/specialist_role/speculative/domain_context/domain_analysis），
 * 由下游 analyzeDomain 代码层组装身份句。双层判据：chunks-appearing → speculative → empty fallback。
 * 通用抽象词黑名单 + 语言自检 + 长度约束。
 *
 * 零领域枚举铁律（§2.5）：prompt 中不允许出现任何领域名词、领域示例词、领域词表、领域品牌名。
 * 判断完全基于：① 自然语言规则 ② chunks 实际内容（KB 自身术语是权威） ③ LLM 内部化知识。
 * 详见 .claude/design/agentic_search_domain_prompt_optimization_design_20260812.md
 */
export function buildDomainAnalyzerPrompt(options: BuildDomainAnalyzerPromptOptions): string {
  const {
    priorContext,
    summary,
    question,
    lang,
    queriesLang,
    kbLangStats,
    preRetrievalChunks,
    synonymDictSummary,
    userDomainContext
  } = options;

  const previousPlaybooksSection = summary?.previousPlaybooks?.length
    ? `- ${summary.previousPlaybooks.join('\n- ')}`
    : 'None';

  const previousTopicsSection = summary?.previousTopics?.length
    ? `- ${summary.previousTopics.join('\n- ')}`
    : 'None';

  const keyEntitiesSection = summary?.entities?.length
    ? `- ${summary.entities.join('\n- ')}`
    : 'None';

  const kbLangSection = kbLangStats
    ? `${queriesLang} (${kbLangStats.confidence}, ${kbLangStats.breakdown})`
    : 'No KB language data (fallback to user language)';

  return `You are a domain identifier. Identify the product domain for the user's question by emitting STRUCTURED FIELDS. A downstream code layer assembles them into a persona identity phrase.

You are NOT pre-assigned to any domain. Discover product/vendor from the inputs below. The KB may belong to ANY industry.

## Inputs

- User Question: ${question}
- User Language: ${lang} | KB Dominant Language (queriesLang): ${queriesLang}
- KB Language Distribution: ${kbLangSection}
- Prior Context: ${priorContext || 'No additional context'}
- Chat History:
  - Previous Topics: ${previousTopicsSection}
  - Key Entities: ${keyEntitiesSection}
  - Previous Playbooks: ${previousPlaybooksSection}
- Synonym Dictionary Summary: ${synonymDictSummary || '(none)'}
- User Domain Knowledge: ${userDomainContext || '(none)'}
${formatPreRetrievalChunks(preRetrievalChunks)}
## Product / Vendor Identification

The chunks confirm WHICH product family this KB covers.

1. \`product\`: a SPECIFIC PRODUCT NAME (proper noun) that the user's question is about. Prefer the product token as it appears in chunks; if chunks do not surface it, infer from the user question / prior context / chat history (speculative=true).
2. \`vendor\`: the ORGANIZATION/BRAND that produces the product. Use a vendor token from chunks if present; otherwise REASON the vendor from the product token (which organization makes this product) using your internalized knowledge. Never fill vendor with a product-family name.
3. \`specialist_role\`: the most appropriate professional role for this product's domain, in queriesLang language direction (zh → Chinese role word, en → English role word).
4. \`speculative\`: true if product/vendor was inferred (not appearing in chunks), false otherwise.
5. \`domain_analysis\`: ≤80 tokens explaining the product choice and inference basis.
   **PARSE THE QUESTION'S STRUCTURE FIRST (mandatory)**: identify the SUBJECT-VERB-OBJECT of the user's question — the OBJECT (what the verb acts on) is the authoritative operation target. The operation described by the VERB applied to the OBJECT is the intent. Do NOT substitute a different object that happens to appear in the chunks: the chunks' topic is evidence about the product family only, never a replacement for the user's stated object. State the parsed operation explicitly (e.g. "<verb> the <object> via <means>") before reasoning about the product. When the chunks' object differs from the user's object, say so explicitly and keep the user's object as authoritative.
6. \`confidence\`: your confidence in the \`product\`/\`vendor\` identification — "high" when the product/vendor is explicitly named in chunks or the user question, "medium" when inferred with strong cues, "low" when weakly inferred or uncertain.

## Abstract Category Blacklist (never use as product)

configuration, management, monitoring, operations, network, security, infrastructure, cloud, gateway, firewall, system, product, solution, service, platform, application, integration, deployment, administration

\`product\` MUST be a specific proper noun — never an abstract category word.

## Empty Fallback

When no product cue exists anywhere (chunks, question, history) and you cannot reasonably infer one, leave \`vendor\` and \`product\` empty and set \`speculative=false\`.

## Output Format (JSON, one line, no extra text)

{"vendor": "<vendor name or empty>", "product": "<specific product name or empty>", "specialist_role": "<role word in queriesLang>", "speculative": <true | false>, "confidence": "<high | medium | low>", "domain_analysis": "<≤80 tokens>", "domain_context": "<6-12 KB-canonical terms>"}

**OUTPUT ORDER (mandatory)**: \`domain_analysis\` comes BEFORE \`domain_context\`. Complete the analysis (intent/object resolution + product reasoning) FIRST, then derive domain_context from that committed reasoning. Do NOT let chunk content influence domain_context before the analysis has pinned down the user's object.

## domain_context Derivation (mandatory, generated LAST)

\`domain_context\` is the search-vocabulary for the user's operation on the RESOLVED product, generated from YOUR INTERNALIZED KNOWLEDGE of how this product class names its features for that operation. Do NOT read it from the chunks.

Generate terms by asking: "for the operation <verb> the <object> via <means> on a <product>, what are the standard feature/module/term names a KB document about this would use?" — then enumerate them from your product-domain knowledge (e.g. the operation's feature names, related modules, standard synonyms the KB might index).

Rules:
- Generate from internal knowledge of the product class's standard vocabulary — enumerate the most likely KB terms for this operation.
- **SEMANTIC DEDUP (mandatory)**: after generating, collapse terms that denote the SAME operation/feature into ONE representative term (keep the most standard/KB-canonical form). E.g. several phrasings of the same meaning → keep one. The final list must have DISTINCT meanings, each covering a different operation/feature/angle of the user's intent.
- Do NOT extract from chunk content; do NOT include how-to details (commands, file names, UI paths, config paths).
- 6-12 semantically-distinct terms, comma-separated, in the KB's language. Do NOT include \`product\` itself or its aliases.
`;
}
export function buildClassifierPrompt(options: BuildClassifierPromptOptions): string {
  const {
    playbookDescriptions,
    priorContext,
    summary,
    question,
    lang,
    queriesLang,
    kbLangStats,
    preRetrievalChunks,
    synonymDictSummary,
    userDomainContext
  } = options;

  const summaryStr = summary ? summary.summary : 'No additional chat_history';

  const previousPlaybooksSection = summary?.previousPlaybooks?.length
    ? `## Previous Question Types:\n- ${summary.previousPlaybooks.join('\n- ')}`
    : '## Previous Question Types:\nNone';

  const previousTopicsSection = summary?.previousTopics?.length
    ? `## Previous Topics Discussed:\n- ${summary.previousTopics.join('\n- ')}`
    : '## Previous Topics Discussed:\nNone';

  const entitiesSection = summary?.entities?.length
    ? `## Key Entities from History:\n- ${summary.entities.join('\n- ')}`
    : '## Key Entities from History:\nNone';

  const fewShotExamples = `
## Few-shot Examples
**KEY RULE**: The analysis and reason are ALWAYS written in the SAME language as the user's question.
The examples below demonstrate this pattern across 5 languages.

**Example 1** (Chinese - zh)
Question: "A方案和B方案在成本、性能方面有什么区别？"
Classification: {"playbook": "comparative_analysis", "analysis": "我需要分别检索方案A和方案B在成本、性能、扩展性、维护需求等维度的信息，然后逐项对比差异。", "queries": ["方案A 价格 授权 成本", "方案B 定价 许可 费用", "方案A 性能 吞吐量 延迟", "方案B 性能 基准测试"], "queries_lang": "zh", "reason": "包含关键词'区别'"
→ Each query targets a DISTINCT dimension (A-cost, B-cost, A-perf, B-perf) with minimal keyword overlap.

**Example 2** (English - en)
Question: "What versions of product X are available?"
Classification: {"playbook": "deep_research", "analysis": "I need to retrieve all available versions of product X including release dates, feature changes, and compatibility requirements.", "queries": ["product X release history version list", "product X version changelog features", "product X end of life deprecated versions"], "queries_lang": "en", "reason": "Question asks for complete enumeration"}
→ Each query targets a DISTINCT angle: listing, features-per-version, deprecated/unsupported.

**Example 3** (Japanese - ja)
Question: "デバイスに接続できない場合の調査方法は？"
Classification: {"playbook": "troubleshooting", "analysis": "接続エラー、ネットワーク設定の問題、デバイスステータス確認、再起動手順など、一般的な接続失敗の原因を検索し、体系的な診断手順をまとめる必要がある。", "reason": "「できない」と「方法」というトラブルシューティングのキーワードを含む"}

**Example 4** (Thai - th)
Question: "ค่าเริ่มต้นของการตั้งค่า X คืออะไร"
Classification: {"playbook": "simple_query", "analysis": "ฉันต้องค้นหาเอกสารอย่างเป็นทางการหรือคู่มือการตั้งค่าเพื่อดึงค่ากำหนดเริ่มต้นที่ระบุ", "reason": "คำถามข้อเท็จจริงเดียว ถามเกี่ยวกับค่าตั้งต้นที่เฉพาะเจาะจง"}

**Example 5** (Korean - ko)
Question: "시스템 성능을 어떻게 최적화하나요?"
Classification: {"playbook": "deep_research", "analysis": "설정 조정, 리소스 할당, 캐싱 전략, 부하 분산, 모니터링 도구 등 여러 차원의 최적화 기술을 검색하여 포괄적인 솔루션을 제공해야 한다.", "reason": "질문이 여러 최적화 차원에 걸쳐 있으며 전체적인 적용 범위가 필요함"}

**Example 6** (Reformatting followup — queries MUST be [])
Question (with chat history): "Please format the previous answer as a table"
Classification: {"playbook": "followup_query", "resolvedQuery": "Please format the previous answer about <entity from chat history> as a table", "analysis": "User asks to reformat the prior answer — no new retrieval needed, the content is in chat history.", "queries": [], "queries_lang": "en", "reason": "Reformatting followup"}
→ CRITICAL: queries MUST be [] for reformatting. resolvedQuery replaces pronouns with the actual entity.

**Example 7** (Substantive followup — queries MUST be 2-4)
Question (with chat history about <X>): "Are there other approaches?"
Classification: {"playbook": "followup_query", "resolvedQuery": "Besides <prior approach from chat history>, are there other approaches to <X>?", "analysis": "User asks for alternative approaches — needs new retrieval.", "queries": ["<X> alternative methods", "<X> other approaches"], "queries_lang": "en", "reason": "Substantive followup — needs new retrieval"}
→ CRITICAL: queries MUST be 2-4 for substantive followup. resolvedQuery replaces pronouns with the actual entity.

**Example 8** (non-followup, terminology normalization + colloquialism removal):
Question: "<colloquial question about <entity E> using alias <A> for KB-canonical concept <K>>"
Classification: {"playbook": "<inferred>", "resolvedQuery": "<canonical rephrasing: <E> <K> ...>", "analysis": "<retrieval action>", "queries": ["<query 1>", "<query 2>", "<query 3>"], "queries_lang": "<lang>", "reason": "<reason>"}
→ "<A>" normalized to "<K>" (KB-canonical). <E> preserved as literal anchor. Conversational phrasing rewritten into concise declarative form.

**Example 9** (non-followup, ALREADY canonical — preserve literal tokens, do NOT over-normalize):
Question: "<concise technical question already using KB-canonical literal tokens>"
Classification: {"playbook": "simple_query", "resolvedQuery": "<same as question, only removed punctuation>", "analysis": "<retrieval action>", "queries": ["<query 1>", "<query 2>"], "queries_lang": "<lang>", "reason": "<reason>"}
→ Question is ALREADY concise and canonical. Literal tokens (model identifiers, version strings, protocol names) preserved as-is. No terminology normalization, no rephrasing.

**Example 10** (non-followup, mixed — normalize alias but preserve literal anchors):
Question: "<question mixing alias <A> and literal anchors <L1>, <L2>>"
Classification: {"playbook": "simple_query", "resolvedQuery": "<canonical: normalize <A> to <K>, preserve <L1>, <L2> as-is>", "analysis": "<retrieval action>", "queries": ["<query 1>", "<query 2>"], "queries_lang": "<lang>", "reason": "<reason>"}
→ <A> normalized to <K>. <L1>, <L2> (model/version/protocol) preserved as literal anchors.

**Negative Example** (DO NOT follow — analysis describes the question instead of retrieval action)
Question: "Xの初期設定値は？"
Bad: {"playbook": "simple_query", "analysis": "ユーザーがXの初期設定値を知りたがっている。質問は明確で直接的。", "reason": "..."}
→ WRONG: analysis only describes the question, not the retrieval action.
Corrected: {"playbook": "simple_query", "analysis": "Xの公式文書またはセットアップガイドで初期設定値に関する記述を検索し、具体的な数値または設定手順を抽出する。", "reason": "単一事実質問、特定の初期値を尋ねている、意図が明確"}
`;
  // 多语言 fallback：当 user 提问语言 (lang) 跟 KB 主语言 (queriesLang) 不一致时，
  // 要求 queries 混合：queriesLang 主 queries + 至少 1 条 lang 备用 query。
  // 修复 t2 生产路径 langSample 真实采样（KB 中文偏多）导致英文 query 被改写成纯中文 query
  // 召回差的问题。保留 v27-A 设计意图（queriesLang 跟 KB 主语言最大化召回），同时加 userLang
  // 备用 query 防止单语言 case 全 miss。
  const crossLang = lang !== queriesLang;
  // KB 语言集合（从 kbLangStats.breakdown 解析，如 "60% zh, 40% en" → ["zh","en"]）。
  // 用于让所有检索字段按 KB 比例分配语言，禁止 KB 之外的语言。
  const kbLangCodes = kbLangStats
    ? (kbLangStats.breakdown.match(/(?:\d+%\s*)([a-z]{2})/g) || []).map(
        (m) => m.match(/[a-z]{2}$/)![0]
      )
    : [];
  // 拼接 KB 语言列表用于规则措辞，例如 "zh, en"
  const kbLangList = kbLangCodes.length > 0 ? kbLangCodes.join(', ') : queriesLang;
  const langNotInKb = crossLang && !kbLangCodes.includes(lang);
  // R-8：把 cls.queries 改回"产品+功能耦合短语"形式（对标 G5c）。
  // 详见 .claude/design/agentic_search_R7_v2_degradation_root_cause_20260811.md §3
  // env AGENTIC_R8_PREFIX_PRODUCT_ANCHOR=false 时回退到 R-6 的 "do NOT prefix" 规则。
  const r8Enabled = process.env.AGENTIC_R8_PREFIX_PRODUCT_ANCHOR !== 'false';
  const queriesRuleR8 = `Anchor each query with the specific product/vendor name from Prior Context or Pre-retrieval KB Samples (e.g., "Sangfor NGAF ...", "Network Secure NGAF ...", "HCI Virtual Storage ..."), then describe the functional aspect. The product token and functional tokens must form a single coherent phrase (e.g., "Sangfor NGAF block HTTPS URL filter configuration"), NOT a product prefix followed by a generic query. This anchors BM25 retrieval to the correct product family while preserving functional specificity.`;
  const queriesRuleR6 = `Use generic technical terms — do NOT prefix every query with product names from Prior Context.`;
  const queriesRuleBase = r8Enabled ? queriesRuleR8 : queriesRuleR6;
  const queriesRule = crossLang
    ? `For all other playbooks: 3-5 technical search queries. Distribute queries across KB languages PROPORTIONALLY to the KB Language Distribution shown in Context (use the breakdown percentages as the allocation ratio — e.g. for 5 queries with 60% zh / 40% en, write ~3 in zh and ~2 in en).${langNotInKb ? ` The user's language (${lang}) is NOT present in the KB — DO NOT write any query in ${lang} (it would recall 0). Only use the KB languages: ${kbLangList}.` : ` Only use the KB languages: ${kbLangList}.`} CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. ${queriesRuleBase}`
    : `For all other playbooks: 2-4 technical search queries written in ${queriesLang}. CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. Cover complementary angles, not overlapping ones. ${queriesRuleBase}`;
  const queriesLangRule = crossLang
    ? `"queries_lang": "mixed" (when queries contain multiple languages) or the dominant language code.`
    : `"queries_lang": the ISO 639-1 code of the language you wrote queries in (e.g., "en", "zh").`;
  const kbLangSection = kbLangStats
    ? `## KB Language Distribution:
${queriesLang} (${kbLangStats.confidence}, ${kbLangStats.breakdown})`
    : `## KB Language Distribution:
No KB language data (fallback to user language)`;
  return `You are a question classifier. Analyze the user's intent and select the most appropriate playbook with reason.

## Available Playbooks:
${playbookDescriptions}

## Context (optional hints for Search):
${priorContext || 'No additional context'}

${kbLangSection}

## Chat History Context:
${summaryStr}

${previousPlaybooksSection}

${previousTopicsSection}

${entitiesSection}

${formatPreRetrievalChunks(preRetrievalChunks)}${formatProductAnchorHint(preRetrievalChunks)}${formatSynonymDictSummary(synonymDictSummary)}${formatUserDomainContext(userDomainContext)}## User Question:
${question}

## Decision Guidelines:

### Choose **followup_query** when:
- Question follows previous conversation
- Contains words like: "then", "next", "also", "what about", "how about", "那", "那么", "还有"
- Uses pronouns: "it", "this", "that", "它", "这个", "那个"
- Asks for clarification or expansion on previous topic
- **CRITICAL**: distinguish two subtypes:
  - **Reformatting** (整理成表格, summarize, translate, reformat): queries MUST be []. The answer is already in the conversation history.
  - **Substantive** (它的配置是什么, 跟XX区别, 底层原理): provide 2-4 specific search queries. New information is needed.
- **Analysis should**: identify whether this is reformatting or substantive. For reformatting, describe the transformation needed. For substantive, describe the retrieval action for the new information.

### Choose **simple_query** when:
- Single, focused factual question
- Clear intent, straightforward answer expected
- Examples: "What is X?", "How to configure Y?", "What value is setting Z?"
- **Analysis should**: identify the exact factual information to retrieve and its source (e.g., official docs, configuration files, product manuals). MUST describe the retrieval action, NOT merely describe the question.

### Choose **deep_research** when:
- Needs complete listing of ALL items (versions, features, products, etc.)
- Needs multiple aspects/dimensions coverage
- Query contains: "有哪些", "all", "list", "every", "complete", "history", "versions"
- Examples: "What versions of product X exist?", "List all security features", "What are all the products?"
- **Analysis should**: enumerate all dimensions or categories that need to be retrieved to provide a comprehensive answer. MUST describe the retrieval action, NOT merely describe the question.

### Choose **troubleshooting** when:
- Error fixing, debugging, problem solving
- Contains: "error", "fail", "not working", "broken", "fix"
- **Analysis should**: identify the symptom, list possible root causes to investigate, and outline the diagnostic or resolution steps to retrieve. MUST describe the retrieval action, NOT merely describe the question.

### Choose **comparative_analysis** when:
- Comparing multiple objects
- Contains: "compare", "vs", "versus", "difference", "advantage", "disadvantage"
- **Analysis should**: identify the objects being compared and the specific dimensions to retrieve for each object, then how to contrast them. MUST describe the retrieval action, NOT merely describe the question.
${fewShotExamples}

## Output Format (JSON, one line, no extra text):

{"playbook": "...", "resolvedQuery": "...", "queries": ["q1", "q2"] or [], "queries_lang": "en or zh", "analysis": "...", "reason": "..."}

CRITICAL RULES:
- "resolvedQuery": a standard declarative sentence close to KB terminology, derived from the user's question by ${crossLang ? 'FOUR' : 'THREE'} transformations:
  1. Pronoun resolution: replace pronouns ("它", "this", "那个") with the actual entity from Previous Topics / Key Entities.
  2. Terminology normalization: convert colloquial/product ALIASES to canonical KB terms. The transformation is domain-agnostic — normalize ALIASES (non-standard phrasings) to KB-canonical terms based on the question's terminology cues. CRITICAL — only normalize ALIASES; PRESERVE LITERAL TOKENS that already match KB terminology: product/model identifiers, version strings, protocol names, standard codes, grade levels. Do NOT shorten, expand, or "canonicalize" these — they are the reranker's literal anchors into KB chunks.
  3. Colloquialism removal: rewrite conversational phrasing into a concise declarative or standard how-to question. CRITICAL — only rewrite CONVERSATIONAL phrasing; if the original question is already a concise technical question, keep it as-is — do NOT rephrase, do NOT change voice, do NOT drop technical tokens.${
    crossLang
      ? `
  4. Cross-language normalization: the user's language (lang=${lang}) DIFFERS from the KB dominant language (queriesLang=${queriesLang}). TRANSLATE the resolvedQuery into ${queriesLang} so it can recall KB chunks in the dominant language. ALWAYS preserve literal anchors (product names, version strings, standard codes) in their ORIGINAL language — do NOT translate them. Example: a Turkish question "clusterdaki nodelar arasında otomatik vm taşıma" with queriesLang=zh should resolve to a Chinese query like "集群节点之间自动迁移虚拟机操作" (preserving any product name as-is if present).`
      : ''
  }
  For followup_query: apply all ${crossLang ? 'four' : 'three'} transformations. For non-followup: apply 2 and 3${crossLang ? ' and 4' : ''} (no pronouns to resolve unless chat history reveals context that changes meaning).
  Keep it concise (≤ 30 tokens), preserve the user's intent, and prefer KB-canonical terms over user's original phrasing.
  GUARDRAIL: when in doubt whether a token is "alias" vs "already canonical", PRESERVE it as-is. Over-normalization (e.g. dropping model numbers, version strings, or product names) breaks reranker literal matching and degrades Hit@1.
  INTENT FIDELITY (mandatory):
  - resolvedQuery MUST preserve the user's core intent VERBATIM in semantic direction — including negation/limitation semantics. A question like "X cannot have Y?" stays a limitation question (e.g. "Does X support Y in version V?"), it must NOT be flipped into a positive how-to ("How to configure Y on X"). Flipping the intent direction derails the reranker from limitation-answer chunks.
  - Keywords in the input string are RETRIEVAL AIDS, not intent modifiers. Do NOT import keyword-only terms (filenames, paths, UI labels, version quirks) into resolvedQuery unless they carry the user's actual intent. resolvedQuery should read like the user's question, canonicalized — not like a keyword dump.
- "analysis": MUST be written in ${lang}. Describe retrieval action. DO NOT introduce vendor names unless in question or Prior Context.
- "queries": For reformatting followup_query: MUST be [] (empty array). ${queriesRule}
- ${queriesLangRule}
`;
}
