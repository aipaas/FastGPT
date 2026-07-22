// src/prompts/query_rewrite/index.ts
// Query Rewrite 策略定义（对齐 Python 版）

export interface RewriteStrategySpec {
  name: string;
  display_name: string;
  description: string;
  prompt_template: string;
  applicable_when: string;
  examples: Array<{ input: string; output: string }>;
  priority: number;
  exclusive_group: string;
  enabled: boolean;
  parallel_search: boolean;
}

/**
 * 旧版兼容类型（用于 prompt_loader.ts）
 */
export interface RewriteStrategyDef {
  name: string;
  description: string;
}

/**
 * 默认策略规范（6种，对齐 Python 版）
 */
export const DEFAULT_STRATEGIES: RewriteStrategySpec[] = [
  {
    name: 'cce',
    display_name: 'Core Content Extraction',
    description:
      'Extract the core question from a query that contains excessive background information',
    applicable_when:
      'Query is too long, with the core question buried under extensive background description',
    prompt_template:
      'Extract the core question from the following verbose query, removing unnecessary background description:\nQuery: {query}',
    examples: [
      {
        input:
          'Our company recently started evaluating system upgrades. We need to know whether the load balancer supports session persistence so that users logging into the application are not redirected to different backend servers',
        output: 'load balancer session persistence configuration'
      }
    ],
    priority: 10,
    exclusive_group: 'extraction',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'decompose',
    display_name: 'Query Decomposition',
    description:
      'Decompose a compound query into multiple sub-queries with dependency analysis. Supports parallel/sequential execution marking and comparison dimension discovery.',
    applicable_when:
      'Query involves multiple aspects, requires comparing multiple objects, or has chain dependencies',
    prompt_template: `You are a senior technical analyst. Use your domain knowledge to decompose the following query into well-structured sub-queries.

Query: {query}

Step 1 — Domain Analysis:
- What technical domain(s) does this query span?
- What are the key technical concepts, components, and relationships involved?
- Based on your knowledge of this domain, what dimensions would a thorough investigation need to cover?

Step 2 — Decomposition:
- Identify independent sub-queries that can be searched in parallel
- Identify dependent sub-queries where one depends on results from another
- Group sub-queries into steps; assign parallel=true for independent groups
- Use depends_on to indicate which step a group depends on
- Add a note explaining each step's purpose

**IMPORTANT for comparison queries**:
- If the query asks for comparison (e.g., "A和B的区别", "A vs B"), use your domain knowledge to identify:
  - compare_objects: list of objects being compared (e.g., ["product A", "product B"])
  - explicit_dimensions: dimensions explicitly mentioned by user (e.g., ["features", "architecture"])
  - implicit_dimensions: dimensions you know are important in this domain (e.g., performance, scalability, security, cost, compatibility, deployment complexity)
- When no explicit dimensions given, first round should focus on discovering what each object IS:
  - Round 1 queries: basic "What is X" / "X overview" for each object

**IMPORTANT for multi-aspect queries** (non-comparison):
- Use your domain knowledge to identify sub-topics that should be covered
- Each sub-topic becomes a search query group
- MUST also output explicit_dimensions and implicit_dimensions:
  - explicit_dimensions: dimensions explicitly mentioned by user (may be empty)
  - implicit_dimensions: dimensions you know are important in this domain (may be empty)

**REQUIRED OUTPUT FIELDS** (always include, even if empty array):
- "rewrites": always required, list of {strategy, queries, parallel, step, note}
- "compare_objects": always required, [] if not a comparison query
- "explicit_dimensions": always required, [] if no explicit dimension mentioned
- "implicit_dimensions": always required, [] if no implicit dimension inferred

Return as JSON:
{{
  "rewrites": [
    {{"strategy": "decompose", "queries": ["sub-query 1", "sub-query 2"], "parallel": true, "step": 1, "note": "purpose of this step"}},
    {{"strategy": "decompose", "queries": ["follow-up query"], "parallel": false, "depends_on": 1, "step": 2, "note": "purpose"}}
  ],
  "compare_objects": ["A", "B"],
  "explicit_dimensions": ["features"],
  "implicit_dimensions": ["definition", "use cases", "architecture"]
}}`,
    examples: [
      {
        input:
          'What are the differences between Product A and Product B in terms of security features?',
        output: `{"rewrites": [{"strategy": "decompose", "queries": ["Product A security features", "Product B security features"], "parallel": true, "step": 1, "note": "Gather security feature info for each product"}], "compare_objects": ["Product A", "Product B"], "explicit_dimensions": ["security features"], "implicit_dimensions": ["deployment options", "pricing", "performance"]}`
      },
      {
        input: 'What are the differences between product X, product Y, and product Z?',
        output: `{"rewrites": [{"strategy": "decompose", "queries": ["What is product X", "What is product Y", "What is product Z"], "parallel": true, "step": 1, "note": "Discover basic info and comparison dimensions for each product"}, {"strategy": "decompose", "queries": [], "parallel": true, "depends_on": 1, "step": 2, "note": "Search each dimension for all products in parallel"}], "compare_objects": ["product X", "product Y", "product Z"], "explicit_dimensions": [], "implicit_dimensions": ["definition", "features", "use cases", "architecture"]}`
      },
      {
        input: 'What are the features of each product in the platform?',
        output: `{"rewrites": [{"strategy": "decompose", "queries": ["product list"], "parallel": false, "step": 1, "note": "Get product list first"}, {"strategy": "decompose", "queries": [], "parallel": true, "depends_on": 1, "step": 2, "note": "Search features for each product in parallel"}], "compare_objects": [], "explicit_dimensions": ["features"], "implicit_dimensions": ["<dim-1>", "<dim-2>", "<dim-3>"]}`
      }
    ],
    priority: 20,
    exclusive_group: 'decomposition',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'gqr',
    display_name: 'General Query Refinement',
    description:
      'Remove noise, resolve ambiguity, complete omitted information to produce a clearer query',
    applicable_when: 'Query contains colloquial expressions, noise, or ambiguous intent',
    prompt_template:
      'Refine the following query using the angles from Step 1. Apply these domain techniques:\n1. Map each angle to precise technical terminology used in documentation\n2. Replace vague/colloquial words with standard domain terms\n3. Infer and complete omitted context (product, scenario, system)\n4. Generate 3-5 queries — each query targets one specific angle\n\nOriginal: {query}',
    examples: [
      {
        input: 'that port forwarding thing',
        output: 'What is the port forwarding configuration method?'
      },
      {
        input: "where's the backup setting on the management page?",
        output: 'system management console backup configuration location'
      }
    ],
    priority: 15,
    exclusive_group: 'generation',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'kwr',
    display_name: 'Keyword Extraction',
    description: 'Extract core keyword combinations suitable for search engine retrieval',
    applicable_when:
      'Query is a natural language sentence that needs to be converted to keywords for retrieval matching',
    prompt_template:
      'Extract keyword combinations from the angles in Step 1. For each angle:\n1. Map informal terms to standard technical equivalents (e.g., "find IP" → "ARP scan", "device discovery")\n2. Generate keyword sets at different specificity levels (broad category → narrow detail)\n3. Include technical abbreviations and variant phrasings\n4. Output 3-5 keyword combinations, each from a different angle\n\nQuery: {query}',
    examples: [
      {
        input: 'how to allow specific application traffic through the security gateway',
        output: 'security gateway application traffic policy allow'
      },
      {
        input:
          'how to configure automatic snapshots for virtual machines on the virtualization platform',
        output: 'virtualization platform VM automated snapshot backup'
      }
    ],
    priority: 5,
    exclusive_group: 'extraction',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'par',
    display_name: 'Pseudo-Answer Retrieval',
    description:
      'Generate a hypothetical answer as a query (HyDE approach) to bridge the semantic gap between query and documents',
    applicable_when:
      'Semantic gap exists between the query and knowledge base documents, e.g., user asks informally but documents use technical terminology',
    prompt_template: `HyDE technique — use the angles from Step 1:

Step A — Hypothetical Answer:
Write a brief technical answer using the angles above as if from a knowledge base article. Use proper domain terminology. Be specific — include plausible details from each angle.

Step B — Extract Queries:
From your answer, extract keyword combinations targeting each angle (product names, technical terms, config keywords, error codes).

Step C — Role-Play Search:
As a support engineer, generate 4-6 search queries. Each query targets one specific angle from Step 1. Mix keyword searches and full-sentence queries. Different angles, different phrasings.

Query: {query}

Return as JSON: {{"rewrites": [{{"strategy": "par", "queries": ["kw query", "sentence query"]}}]}}`,
    examples: [
      {
        input: '系统默认管理员密码是什么',
        output: '{{"rewrites": [{{"strategy": "par", "queries": ["系统 默认密码 admin 管理员"]}}]}}'
      },
      {
        input: 'what is the default admin password for the management system',
        output:
          '{{"rewrites": [{{"strategy": "par", "queries": ["management system default password admin"]}}]}}'
      }
    ],
    priority: 8,
    exclusive_group: 'generation',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'step_back',
    display_name: 'Step-Back Abstraction',
    description: "Elevate the query's abstraction level to find broader background knowledge",
    applicable_when: 'A specific question requires more general background knowledge to answer',
    prompt_template:
      'For each angle from Step 1, elevate to a broader abstraction:\n1. Identify the technology category or concept class (e.g., "console login" → "out-of-band management", "ARP scan" → "network discovery protocols")\n2. Determine what foundational knowledge a reader would need\n3. Generate 2-4 abstracted queries based on the angles — each targets a broader concept behind one angle\n\nQuery: {query}',
    examples: [
      {
        input: '产品X v2.1 如何配置远程访问隧道',
        output: '产品X 远程访问隧道 配置方法'
      },
      {
        input: 'Product Y v3.5 IPSec tunnel configuration steps',
        output: 'Product Y IPSec tunnel architecture and configuration methods'
      },
      {
        input: 'Agent Client v2.0 installation failure on Linux',
        output: 'Agent Client installation methods and common issues'
      }
    ],
    priority: 12,
    exclusive_group: 'abstraction',
    enabled: true,
    parallel_search: true
  },
  {
    name: 'translate_to',
    display_name: 'Cross-Language Query Translation',
    description:
      "Translate the search intent from the user's language into the KB document language. Produces natural queries in the target language.",
    applicable_when:
      'KB document language differs from user question language (e.g., user asks in Arabic, KB is Chinese)',
    prompt_template:
      'The user asked in {sourceLang}. The KB documents are in {targetLang}.\nTranslate the SEARCH INTENT into natural {targetLang} queries that match how documents are written.\nDo NOT word-for-word translate — rephrase as a native {targetLang} speaker would search.\n\nOriginal ({sourceLang}): {query}\n\nReturn as JSON:\n{{"rewrites": [{{"strategy": "translate_to", "queries": ["{targetLang} query 1", "{targetLang} query 2"], "parallel": true}}]}}',
    examples: [
      {
        input: 'ผู้เขียนหนังสือสามก๊ก',
        output:
          '{"rewrites": [{"strategy": "translate_to", "queries": ["三国演义 作者", "三国演义 谁写的"], "parallel": true}]}'
      }
    ],
    priority: 20,
    exclusive_group: 'translate',
    enabled: true,
    parallel_search: true
  }
];

/**
 * 旧版兼容导出（用于 prompt_loader.ts）
 */
export const rewriteStrategies: Record<string, RewriteStrategyDef> = {
  cce: { name: 'cce', description: 'Core Content Extraction' },
  decompose: { name: 'decompose', description: 'Query Decomposition' },
  gqr: { name: 'gqr', description: 'General Query Refinement' },
  kwr: { name: 'kwr', description: 'Keyword Extraction' },
  par: { name: 'par', description: 'Pseudo-Answer Retrieval' },
  step_back: { name: 'step_back', description: 'Step-Back Abstraction' },
  translate_to: { name: 'translate_to', description: 'Cross-Language Query Translation' }
};

/**
 * 旧版兼容 prompt（用于 prompt_loader.ts）
 * 使用 DEFAULT_STRATEGIES 中的 prompt_template
 */
export const rewriteStrategyPrompts: Record<string, string> = DEFAULT_STRATEGIES.reduce(
  (acc, spec) => {
    acc[spec.name] = spec.prompt_template;
    return acc;
  },
  {} as Record<string, string>
);

/**
 * 策略选择 Prompt（对齐 Python STRATEGY_SELECTION_PROMPT）
 */
export const STRATEGY_SELECTION_PROMPT = `You are a query analysis expert. Based on the characteristics of the user's query, \\
select the most appropriate rewrite strategies from the pool below.

## Strategy Pool
{strategy_descriptions}

## Rules
- Select 1-{max_strategies} most appropriate strategies
- Not all strategies need to be used — selecting the right ones matters more than selecting many
- For simple, clear queries, one strategy or even no rewrite may suffice
- Return strategy names and reasoning

## User Query
{query}

Return as JSON:
{"strategies": ["strategy_name_1", "strategy_name_2"], "reasoning": "selection reasoning"}`;

/**
 * 批量改写 Prompt（对齐 Python BATCH_REWRITE_PROMPT）
 */
export const BATCH_REWRITE_PROMPT = `You are a senior technical knowledge base search expert. Rewrite a user query into precise, high-recall search queries.

## Pre-Analysis (from upstream classifier)
{query_analysis}
{prior_context_section}
{language_directive_section}
## Step 1 — Knowledge Activation
Based on the pre-analysis above and the prior context (if any), activate your domain knowledge:
- What technical domain and concepts are involved?
- What are the standard technical terms, synonyms, abbreviations, and documentation conventions?
- If prior context exists: what terminology patterns appear in the retrieved documents? Adopt those patterns.
- If no prior context (first rewrite): use your training knowledge of this domain's terminology.

**Use this domain knowledge to guide rewrites. Do NOT invent facts — only use your knowledge of terminology and concepts.**

{angles_section}

## Step 2 — Role-Play as a Domain Expert
For each strategy below, role-play as the described persona. Write queries that a real expert would use to search documentation.

## Original Query
{query}

{missing_dimensions_section}

## Instructions
{strategy_instructions}

## Critical Rules
- DO NOT output the original query verbatim (the original query is pre-retrieved separately as anchor; rewriting should focus on expanding new semantic angles)
- Use precise technical terminology from the domain
- Generate diverse query variants covering different angles and specificity levels
- If prior context exists, avoid queries that would retrieve the same documents
- If "Missing dimensions to target" is provided, generate queries ONLY for those dimensions — do not repeat queries for already covered dimensions
- If "Language Directive" is provided, generate queries in the specified target language — this maximizes retrieval recall against the KB
- You MUST output 'compare_objects', 'explicit_dimensions', and 'implicit_dimensions' fields (empty array if not applicable). These are required for downstream dimension-aware scoring.
- **C1 (expected_coverage)**: For EACH rewrite entry, output \`expected_coverage\` (integer 0-10) = your self-assessment of how much of the original question this entry's queries can answer if their retrieved documents are found. 0 = pure background/irrelevant to answering the question; 10 = alone sufficient to answer the question fully. Be strict: entries that only provide background context or duplicate other entries' coverage should score low (0-3). Entries that target the core question dimension should score 7-10. Low-scoring entries will be pruned to save retrieval budget.
- Return ONLY the JSON, no extra text

Return as JSON:
{"rewrites": [{"strategy": "strategy_name", "queries": ["rewritten query"], "expected_coverage": 8}], "compare_objects": ["<object-name>"], "explicit_dimensions": ["<dimension>"], "implicit_dimensions": ["<dimension>"]}`;

/**
 * 路径 C：LLM 一次调用同时选策略 + 执行改写（决策-执行压缩成 1 步）
 *
 * 与 BATCH_REWRITE_PROMPT 区别：
 * - BATCH_REWRITE_PROMPT：先由 selectStrategies 选 1-3 种策略，再用所选策略的 instructions 改写（2 次 LLM）
 * - SELECT_AND_REWRITE_PROMPT：把所有策略的 description + instructions 全塞 prompt，LLM 自己选 + 改写（1 次 LLM）
 *
 * 适用场景：模型上下文较长，能容纳所有策略 instructions。LLM 在一次调用中根据 query 特征选合适的 1-3 种策略并直接生成改写。
 */
export const SELECT_AND_REWRITE_PROMPT = `You are a senior technical knowledge base search expert. Analyze the user query, SELECT the most appropriate rewrite strategies from the pool, and DIRECTLY execute the rewrites in one response.

## Pre-Analysis (from upstream classifier)
{query_analysis}
{prior_context_section}
{language_directive_section}
## Step 1 — Knowledge Activation
Based on the pre-analysis above and the prior context (if any), activate your domain knowledge:
- What technical domain and concepts are involved?
- What are the standard technical terms, synonyms, abbreviations, and documentation conventions?
- If prior context exists: what terminology patterns appear in the retrieved documents? Adopt those patterns.
- If no prior context (first rewrite): use your training knowledge of this domain's terminology.

**Use this domain knowledge to guide rewrites. Do NOT invent facts — only use your knowledge of terminology and concepts.**

{angles_section}

## Step 2 — Strategy Selection AND Execution (one step)
Below is the FULL strategy pool with descriptions, when-to-use criteria, and rewrite instructions. Based on the query characteristics:
1. SELECT 1-{max_strategies} most appropriate strategies (do NOT use all — only the ones that fit)
2. For each selected strategy, role-play as the described persona and write queries that a real expert would use to search documentation
3. Skip strategies that don't fit — selecting the right ones matters more than selecting many
4. For simple factual queries, 1 strategy or "none" (return empty rewrites) may suffice

## Original Query
{query}

{missing_dimensions_section}

## Full Strategy Pool (LLM selects and executes)
{all_strategy_instructions}

## Critical Rules
- DO NOT output the original query verbatim (the original query is pre-retrieved separately as anchor; rewriting should focus on expanding new semantic angles)
- Use precise technical terminology from the domain
- Generate diverse query variants covering different angles and specificity levels
- If prior context exists, avoid queries that would retrieve the same documents
- If "Missing dimensions to target" is provided, generate queries ONLY for those dimensions — do not repeat queries for already covered dimensions
- If "Language Directive" is provided, generate queries in the specified target language — this maximizes retrieval recall against the KB
- You MUST output 'compare_objects', 'explicit_dimensions', and 'implicit_dimensions' fields (empty array if not applicable). These are required for downstream dimension-aware scoring.
- **C1 (expected_coverage)**: For EACH rewrite entry, output \`expected_coverage\` (integer 0-10) = your self-assessment of how much of the original question this entry's queries can answer if their retrieved documents are found. 0 = pure background/irrelevant to answering the question; 10 = alone sufficient to answer the question fully. Be strict: entries that only provide background context or duplicate other entries' coverage should score low (0-3). Entries that target the core question dimension should score 7-10. Low-scoring entries will be pruned to save retrieval budget.
- Each rewrite entry MUST include the selected strategy name in "strategy" field
- Return ONLY the JSON, no extra text

Return as JSON:
{"selected_strategies": ["strategy_name_1", "strategy_name_2"], "selection_reasoning": "why these strategies fit the pre-analysis", "rewrites": [{"strategy": "strategy_name", "queries": ["rewritten query"], "expected_coverage": 8}], "compare_objects": ["<object-name>"], "explicit_dimensions": ["<dimension>"], "implicit_dimensions": ["<dimension>"]}`;

// 0725 修复（v4 Phase 2，B 类 10/72 A_not_recalled 中 0724 漏掉 term 的根因）：
// 0720 BATCH_REWRITE_PROMPT 有 "Step 1 — Externalize Domain Knowledge (MANDATORY)" 段，
// 强制 LLM 先列 ANGLES（不同搜索角度），再从 angles 生成 query。
// 0724 删了这一段，10 个 case 漏掉了"add host new" / "interface" / "高可用性" / "policy" 等 ANGLES 覆盖的 term。
// 这里恢复 ANGLES 段（保留 0724 的结构化输出，两者不冲突）。
// env: AGENTIC_BATCH_REWRITE_ANGLES_ENABLED=false 时关闭（回退到 0724 行为）
const ANGLES_SECTION = `## Step 1.5 — Externalize Domain Knowledge (MANDATORY)
Based on the pre-analysis, your training knowledge, AND the search history above, list search ANGLES. Scale by query type:

- **Simple/lookup** (factual, "default X", "how to Y"): 1-2 most likely angles.
- **Troubleshooting / deep research / comparison**: 3-5 angles.

If search history already contains a direct answer — stop adding new angles. If no results: try different terminology. If this is the first rewrite: use full training knowledge, scaled to complexity above.

Format each angle as: "ANGLE: [specific approach — what procedure/tool/method/concept to search for]"

Examples of diverse angles for "access device without knowing IP":
- ANGLE: console/physical direct connection methods (serial cable, console port)
- ANGLE: default IP address and factory settings documentation
- ANGLE: network discovery tools (ARP scan, broadcast, DHCP lease table)
- ANGLE: password reset or recovery procedures when locked out
- ANGLE: alternative management access (out-of-band, dedicated management port)

**Do NOT invent facts. Only use your knowledge of HOW documentation is structured and WHAT technical angles exist.**

## Step 2 — Generate Queries from Angles
For each strategy below, pick angles from your Step 1.5 list and generate ONE query per angle. Do NOT rephrase the original query — use the angles. Cover as many angles as possible across all strategies.`;

export function getAnglesSection(): string {
  return process.env.AGENTIC_BATCH_REWRITE_ANGLES_ENABLED === 'false' ? '' : ANGLES_SECTION;
}

/**
 * 将策略格式化为选择 Prompt 的一部分
 */
export function formatStrategyDescriptions(strategies: RewriteStrategySpec[]): string {
  const enabled = strategies.filter((s) => s.enabled).sort((a, b) => b.priority - a.priority);
  const lines: string[] = [];
  for (const spec of enabled) {
    lines.push(
      `- **${spec.name}** (${spec.display_name}): ${spec.description}\n  When to use: ${spec.applicable_when}`
    );
  }
  return lines.join('\n');
}

/**
 * 获取策略的重写指令（带 few-shot examples）
 * 仅包含传入的 strategies（用于 BATCH_REWRITE_PROMPT 的 {strategy_instructions}）
 */
export function getRewriteInstructions(strategies: RewriteStrategySpec[], query: string): string {
  const instructions: string[] = [];
  for (let i = 0; i < strategies.length; i++) {
    const spec = strategies[i];
    let exampleStr = '';
    if (spec.examples && spec.examples.length > 0) {
      const ex = spec.examples[0];
      exampleStr = `\n  Example input: ${ex.input}\n  Example output: ${ex.output}`;
    }
    const prompt = spec.prompt_template.replace('{query}', query);
    instructions.push(
      `${i + 1}. Strategy **${spec.name}** (${spec.display_name}): ${prompt}${exampleStr}`
    );
  }
  return instructions.join('\n');
}

/**
 * 路径 C：获取 ALL 启用策略的重写指令（带 few-shot examples 和 when-to-use）
 * 用于 SELECT_AND_REWRITE_PROMPT 的 {all_strategy_instructions} 占位符
 *
 * 与 getRewriteInstructions 区别：
 * - getRewriteInstructions：仅传入的 strategies（已选好的）
 * - getAllRewriteInstructions：所有 enabled 策略，带 applicable_when 让 LLM 自己选
 */
export function getAllRewriteInstructions(query: string): string {
  const enabled = DEFAULT_STRATEGIES.filter((s) => s.enabled).sort(
    (a, b) => b.priority - a.priority
  );
  const instructions: string[] = [];
  for (let i = 0; i < enabled.length; i++) {
    const spec = enabled[i];
    let exampleStr = '';
    if (spec.examples && spec.examples.length > 0) {
      const ex = spec.examples[0];
      exampleStr = `\n  Example input: ${ex.input}\n  Example output: ${ex.output}`;
    }
    const prompt = spec.prompt_template.replace('{query}', query);
    instructions.push(
      `${i + 1}. Strategy **${spec.name}** (${spec.display_name})
   - When to use: ${spec.applicable_when}
   - Instructions: ${prompt}${exampleStr}`
    );
  }
  return instructions.join('\n');
}
