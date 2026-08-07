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
   *  alias→canonical mappings to REFINE domain inference (e.g. alias "AF" →
   *  canonical "NGAF" tells the classifier the domain is sxf_security, not
   *  generic IT). Strictly limited to domain REFERENCE — must NOT be
   *  output verbatim as queries / resolvedQuery / analysis tokens. */
  synonymDictSummary?: string;
};

/** Format preRetrievalChunks into a prompt section. Empty when no chunks. */
function formatPreRetrievalChunks(chunks: ChunkItem[] | undefined): string {
  if (!chunks || chunks.length === 0) return '';
  const lines = chunks.map((c, i) => {
    const score = typeof c.score === 'number' ? c.score.toFixed(3) : 'n/a';
    const content = (c.content || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    return `[${i + 1}] score=${score} id=${c.id}\ncontent: "${content}"`;
  });
  return `\n## Pre-retrieval KB Samples (top-${chunks.length} by retrieval score, NOT reranked)

The following chunks were retrieved from the KB using the user's question. They represent the KB's actual content surface for this query — use them as GROUND TRUTH for domain inference.

${lines.join('\n\n')}

Before using these chunks, reason internally about whether they actually answer the user's question:

1. Extract the user's core action and object from the question (e.g. "how to reset the firewall using usb stick" → action=reset, object=firewall, tool=USB stick).

2. For each chunk, ask: does this chunk actually answer the user's question? Distinguish two cases:
   - RELEVANT: the chunk's core action and object match the user's. These chunks are answer-direction signals. Use their KB-canonical terminology to standardize the query.
   - SEMANTICALLY ADJACENT NOISE: the chunk shares surface terms with the question (e.g. same tool, same verb) but its core object differs. Such chunks reflect the KB's content distribution in this semantic neighborhood, NOT the answer to THIS specific question. They got retrieved because embedding put them near the question, not because they answer it.

3. Build "resolvedQuery" accordingly:
   - If chunks are RELEVANT: use their KB-canonical terminology to standardize the query (e.g. colloquial "usb stick" → KB-canonical "USB stick").
   - If chunks are SEMANTICALLY ADJACENT NOISE: PRESERVE the user's original intent. Only standardize colloquial terms (e.g. "usb stick" → "USB stick"). DO NOT import the chunks' content words into resolvedQuery (e.g. if chunks talk about "admin password" but the user asked about "firewall reset", do NOT add "admin password" to resolvedQuery).

Use these chunks to:
1. Infer "domain" / build "domain_context" from the chunks' ACTUAL content (chunks OVERRIDE your internalized knowledge when they conflict).
2. Build "resolvedQuery" using KB-canonical terminology drawn from the chunks — but only when chunks are RELEVANT to the question. When chunks are SEMANTICALLY ADJACENT NOISE, preserve the user's original intent and only standardize colloquial terms.
3. Generate "analysis" that reflects the KB's actual surface — do NOT infer products/vendors that the chunks do not support. When a chunk names a specific product, describe retrieval action for THAT product, not a different vendor the LLM guessed.
4. If the chunks are empty or irrelevant, fall back to your internalized knowledge as before.

CRITICAL: chunks OVERRIDE your internalized knowledge. Do NOT use a vendor/product name in "analysis" or "domain_context" unless it appears in the chunks, Prior Context, or Chat History.

`;
}

/** Format synonymDictSummary into a prompt section. Empty when no synonyms. */
function formatSynonymDictSummary(summary: string | undefined): string {
  if (!summary || summary.trim().length === 0) return '';
  return `\n## Synonym Dictionary (alias → canonical, for domain REFERENCE only)

The following alias→canonical mappings were retrieved from the KB's synonym dictionary for this query. Use them SOLELY to REFINE your domain inference — when a user question contains an alias (e.g. "AF"), look up its canonical form (e.g. "NGAF") to infer the domain is "sxf_security", not generic IT. The canonical form also tells you which KB-canonical term should appear in resolvedQuery / queries to maximize recall.

${summary}

CRITICAL:
1. Use this dictionary ONLY to (a) REFINE the inferred domain, (b) identify KB-canonical terms that resolvedQuery/queries should contain.
2. DO NOT output dict entries verbatim as queries, resolvedQuery, or analysis tokens. Write canonical terms only when they genuinely match the user's intent.
3. When the user question contains an alias, prefer its canonical form in resolvedQuery/queries so retrieval can match KB chunks.
4. When no alias matches, ignore this dictionary — fall back to your internalized knowledge.

`;
}

/**
 * 构建分类器 prompt
 * 合并了 Decision Guidelines（精准指导）+ few-shot examples（分类示例）+ 语言要求
 */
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
    synonymDictSummary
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
  const queriesRule = crossLang
    ? `For all other playbooks: 3-5 technical search queries. Distribute queries across KB languages PROPORTIONALLY to the KB Language Distribution shown in Context (use the breakdown percentages as the allocation ratio — e.g. for 5 queries with 60% zh / 40% en, write ~3 in zh and ~2 in en).${langNotInKb ? ` The user's language (${lang}) is NOT present in the KB — DO NOT write any query in ${lang} (it would recall 0). Only use the KB languages: ${kbLangList}.` : ` Only use the KB languages: ${kbLangList}.`} CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. Use generic technical terms — do NOT prefix every query with product names from Prior Context.`
    : `For all other playbooks: 2-4 technical search queries written in ${queriesLang}. CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. Cover complementary angles, not overlapping ones. Use generic technical terms — do NOT prefix every query with product names from Prior Context.`;
  const queriesLangRule = crossLang
    ? `"queries_lang": "mixed" (when queries contain multiple languages) or the dominant language code.`
    : `"queries_lang": the ISO 639-1 code of the language you wrote queries in (e.g., "en", "zh").`;
  const kbLangSection = kbLangStats
    ? `## KB Language Distribution:
${queriesLang} (${kbLangStats.confidence}, ${kbLangStats.breakdown})`
    : `## KB Language Distribution:
No KB language data (fallback to user language)`;
  return `You are a question classifier. Analyze the user's intent and select the most appropriate playbook with reason.

## Domain Inference
You are a question classifier operating across diverse domains (IT, education, healthcare, utilities, finance, legal, etc.). You are NOT pre-assigned to any specific domain. Infer the domain from the User Question, Prior Context, and Chat History, then apply domain-appropriate terminology and retrieval conventions:
- Infer the domain from explicit domain cues (product names, technical terms, regulatory references, pedagogical terms) and from Prior Context.
- Use the inferred domain's canonical terminology (the terms authoritative documents in that domain use).
- Generate retrieval surfaces appropriate to the inferred domain (e.g. authoritative references, standards documents, procedural manuals, reference tables, tutorials — the specific surface types depend on the domain).
Do NOT hardcode any single domain's terminology. Adapt based on the inferred domain. When the domain is ambiguous, use "general_<broad_category>" as the domain label and list multiple plausible retrieval surfaces in domain_context (the downstream refiner will narrow it).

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

${formatPreRetrievalChunks(preRetrievalChunks)}${formatSynonymDictSummary(synonymDictSummary)}## User Question:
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

{"playbook": "...", "domain": "...", "domain_context": "...", "resolvedQuery": "...", "queries": ["q1", "q2"] or [], "queries_lang": "en or zh", "analysis": "...", "reason": "..."}

CRITICAL RULES:
- "domain": a short snake_case label for the inferred domain (≤ 30 chars). Infer it freely from explicit domain cues (product names, technical terms, regulatory references, pedagogical terms) in User Question, Prior Context, and Chat History. You are NOT limited to any preset domain label list — generate the snake_case label that best describes the inferred domain. When no specific domain is identifiable, use "general_<broad_category>" and let downstream refinement narrow it.
- "domain_context": a concise domain background description (≤ 100 tokens) serving as a primer for downstream refinement. Must include: (1) the inferred domain name, (2) key products/concepts/terms in this domain inferred from the question + prior context + chat history (list concrete names, not generic categories), (3) typical retrieval surfaces authoritative documents in this domain use. This is a PRIMER, not a final answer — the downstream refiner will build on it. Do NOT enumerate concrete surface names by domain category — describe the surfaces appropriate to the domain you inferred.
- "resolvedQuery": a standard declarative sentence close to KB terminology, derived from the user's question by ${crossLang ? 'FOUR' : 'THREE'} transformations:
  1. Pronoun resolution: replace pronouns ("它", "this", "那个") with the actual entity from Previous Topics / Key Entities.
  2. Terminology normalization: convert colloquial/product ALIASES to canonical KB terms. The transformation is domain-agnostic — normalize ALIASES (non-standard phrasings) to KB-canonical terms based on the inferred domain. CRITICAL — only normalize ALIASES; PRESERVE LITERAL TOKENS that already match KB terminology: product/model identifiers, version strings, protocol names, standard codes, grade levels. Do NOT shorten, expand, or "canonicalize" these — they are the reranker's literal anchors into KB chunks.
  3. Colloquialism removal: rewrite conversational phrasing into a concise declarative or standard how-to question. CRITICAL — only rewrite CONVERSATIONAL phrasing; if the original question is already a concise technical question, keep it as-is — do NOT rephrase, do NOT change voice, do NOT drop technical tokens.${
    crossLang
      ? `
  4. Cross-language normalization: the user's language (lang=${lang}) DIFFERS from the KB dominant language (queriesLang=${queriesLang}). TRANSLATE the resolvedQuery into ${queriesLang} so it can recall KB chunks in the dominant language. ALWAYS preserve literal anchors (product names, version strings, standard codes) in their ORIGINAL language — do NOT translate them. Example: a Turkish question "clusterdaki nodelar arasında otomatik vm taşıma" with queriesLang=zh should resolve to a Chinese query like "集群节点之间自动迁移虚拟机操作" (preserving any product name like "NGAF" as-is if present).`
      : ''
  }
  For followup_query: apply all ${crossLang ? 'four' : 'three'} transformations. For non-followup: apply 2 and 3${crossLang ? ' and 4' : ''} (no pronouns to resolve unless chat history reveals context that changes meaning).
  Keep it concise (≤ 30 tokens), preserve the user's intent, and prefer KB-canonical terms over user's original phrasing.
  GUARDRAIL: when in doubt whether a token is "alias" vs "already canonical", PRESERVE it as-is. Over-normalization (e.g. dropping model numbers, version strings, or product names) breaks reranker literal matching and degrades Hit@1.
- "analysis": MUST be written in ${lang}. Describe retrieval action. DO NOT introduce vendor names unless in question or Prior Context.
- "queries": For reformatting followup_query: MUST be [] (empty array). ${queriesRule}
- ${queriesLangRule}
`;
}
