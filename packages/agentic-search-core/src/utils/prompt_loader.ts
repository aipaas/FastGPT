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
};

/**
 * 构建分类器 prompt
 * 合并了 Decision Guidelines（精准指导）+ few-shot examples（分类示例）+ 语言要求
 */
export function buildClassifierPrompt(options: BuildClassifierPromptOptions): string {
  const { playbookDescriptions, priorContext, summary, question, lang, queriesLang } = options;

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
Classification: {"playbook": "comparative_analysis", "analysis": "我需要分别检索方案A和方案B在成本、性能、扩展性、维护需求等维度的信息，然后逐项对比差异。", "queries": ["方案A 价格 授权 成本", "方案B 定价 许可 费用", "方案A 性能 吞吐量 延迟", "方案B 性能 基准测试"], "queries_lang": "zh", "reason": "包含关键词'区别'"}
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
Question: "AF怎么实现主备"
Classification: {"playbook": "deep_research", "resolvedQuery": "AF high availability active-standby configuration", "analysis": "Retrieve AF high availability active-standby deployment steps, configuration parameters, and failover mechanism.", "queries": ["AF HA active-standby deployment", "AF high availability configuration", "AF failover mechanism setup"], "queries_lang": "en", "reason": "Complete configuration procedure with multiple steps"}
→ "AF" preserved as-is (KB-canonical), "怎么实现" → "configuration", "主备" → "active-standby". resolvedQuery is a concise declarative sentence close to KB terminology.

**Example 9** (non-followup, ALREADY canonical — preserve literal tokens, do NOT over-normalize):
Question: "maximal concurrent user of ssl vpn of ngaf 5200?"
Classification: {"playbook": "simple_query", "resolvedQuery": "maximal concurrent user of ssl vpn of ngaf 5200", "analysis": "Retrieve NGAF 5200 SSL VPN maximal concurrent user count from product specifications or configuration guide.", "queries": ["NGAF 5200 SSL VPN max concurrent user", "NGAF 5200 VPN user capacity"], "queries_lang": "en", "reason": "Single factual spec lookup"}
→ Original question is ALREADY a concise technical question. "NGAF 5200", "SSL VPN" are KB-canonical literal tokens — preserved as-is. Only removed the trailing "?", no terminology normalization, no rephrasing. The reranker uses these literal tokens as anchors into KB chunks.

**Example 10** (non-followup, mixed — normalize alias but preserve model/version):
Question: "How to configure virtual SAN on AF 1050 firmware 8.0.107"
Classification: {"playbook": "simple_query", "resolvedQuery": "How to configure virtual SAN on AF 1050 firmware 8.0.107", "analysis": "Retrieve AF 1050 firmware 8.0.107 virtual SAN configuration steps from admin guide.", "queries": ["AF 1050 virtual SAN configuration", "AF 8.0.107 vSAN setup"], "queries_lang": "en", "reason": "Single focused configuration question"}
→ "virtual SAN" is KB-canonical — preserved (do NOT rewrite to "vSAN" unless KB uses that). "AF 1050", "8.0.107" are literal anchors — preserved. Question is already concise — no rephrasing.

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
  const queriesRule = crossLang
    ? `For all other playbooks: 3-5 technical search queries. Write the FIRST 2-3 queries in ${queriesLang} (KB dominant language, max recall). Include AT LEAST 1 query in ${lang} (user language) as a fallback — directly rephrasing the user's intent in ${lang}, covering the same technical concept from a ${lang}-documentation angle. This ${lang} fallback prevents zero recall when ${queriesLang} KB has no matching chunks. CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. Use generic technical terms — do NOT prefix every query with product names from Prior Context.`
    : `For all other playbooks: 2-4 technical search queries written in ${queriesLang}. CRITICAL: each query must target a DISTINCT aspect or method — do NOT rephrase the same concept. Minimize shared keywords between queries. Cover complementary angles, not overlapping ones. Use generic technical terms — do NOT prefix every query with product names from Prior Context.`;
  const queriesLangRule = crossLang
    ? `"queries_lang": "mixed" (when queries contain multiple languages) or the dominant language code.`
    : `"queries_lang": the ISO 639-1 code of the language you wrote queries in (e.g., "en", "zh").`;
  return `You are a question classifier. Analyze the user's intent and select the most appropriate playbook with reason.

## Available Playbooks:
${playbookDescriptions}

## Context (optional hints for Search):
${priorContext || 'No additional context'}

## Chat History Context:
${summaryStr}

${previousPlaybooksSection}

${previousTopicsSection}

${entitiesSection}

## User Question:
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

{"playbook": "...", "resolvedQuery": "...", "analysis": "...", "queries": ["q1", "q2"] or [], "queries_lang": "en or zh", "reason": "..."}

CRITICAL RULES:
- "resolvedQuery": a standard declarative sentence close to KB terminology, derived from the user's question by THREE transformations:
  1. Pronoun resolution: replace pronouns ("它", "this", "那个") with the actual entity from Previous Topics / Key Entities.
  2. Terminology normalization: convert colloquial/product ALIASES to canonical KB terms (e.g. "超融合默认密码" → "HCI default password"; "bcm default user password" → "HCI default user password"; "AF主备" → "AF high availability active-standby"). CRITICAL — only normalize ALIASES; PRESERVE LITERAL TOKENS that already match KB terminology: product model numbers (e.g. "NGAF 5200", "NGAF 1050"), firmware/version strings (e.g. "8.0.107"), protocol names (e.g. "SSL VPN", "iSCSI"), SKU/feature names. Do NOT shorten, expand, or "canonicalize" these — they are the reranker's literal anchors into KB chunks.
  3. Colloquialism removal: rewrite conversational phrasing ("怎么实现" → "implementation"; "如何配置" → "configuration"; "How do I check" → "How to check") into a concise declarative or standard how-to question. CRITICAL — only rewrite CONVERSATIONAL phrasing; if the original question is already a concise technical question (e.g. "maximal concurrent user of ssl vpn of ngaf 5200?", "how to export report for migration jobs in scmt tool"), keep it as-is — do NOT rephrase, do NOT change voice (active/passive), do NOT drop technical tokens.
  For followup_query: apply all three transformations. For non-followup: apply 2 and 3 (no pronouns to resolve unless chat history reveals context that changes meaning).
  Keep it concise (≤ 30 tokens), preserve the user's intent, and prefer KB-canonical terms over user's original phrasing.
  GUARDRAIL: when in doubt whether a token is "alias" vs "already canonical", PRESERVE it as-is. Over-normalization (e.g. dropping model numbers, version strings, or product names) breaks reranker literal matching and degrades Hit@1.
- "analysis": MUST be written in ${lang}. Describe retrieval action. DO NOT introduce vendor names unless in question or Prior Context.
- "queries": For reformatting followup_query: MUST be [] (empty array). ${queriesRule}
- ${queriesLangRule}
`;
}
