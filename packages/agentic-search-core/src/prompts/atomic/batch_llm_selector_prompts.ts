// src/prompts/atomic/batch_llm_selector_prompts.ts
// B3: batch listwise LLM selector prompts (playbook-aware)
// 第 2 轮起启用——一次性把所有候选 chunk 喂给 LLM 做整体 listwise 排序，
// 比 per-chunk scoring 更准（chunk 间相互对比），但耗时高，仅第 2 轮起用。
//
// v29d 改造：传入 resolvedQuery + analysis，让 LLM 做语义匹配而非关键词匹配。
// v29k 改造：按 effective query 长度分治（短 query 走实体匹配 prompt）。
// v29l 实验：按 playbook 分治（intent-aware）已验证退化，回退到 v29k。

/**
 * 构建 listwise 精排 prompt
 * v29k: 按 effective query 长度分治——短 query 走实体匹配 prompt，长 query 走语义匹配 prompt
 */
export function buildBatchListwisePrompt(args: {
  query: string;
  chunks: Array<{ id: string; content: string }>;
  playbook: string;
  /** 分类器 LLM 重写的简洁自然语言问题（优先于 query） */
  resolvedQuery?: string;
  /** 分类器 LLM 输出的意图描述 */
  analysis?: string;
}): string {
  const { query, chunks, playbook, resolvedQuery, analysis } = args;

  // 优先用 resolvedQuery（分类器重写的简洁问题），缺失时 fallback 到 query
  const userQuestion = resolvedQuery || query;
  // analysis 截断到 300 字符（防止 prompt 过长，分类器偶尔输出长描述）
  const intentAnalysis = analysis ? analysis.substring(0, 300) : '';

  const analysisSection = intentAnalysis ? `\n## User Intent Analysis\n${intentAnalysis}\n` : '\n';

  // v29k: 按 effective query 长度分治——短 query 走实体匹配 prompt，长 query 走语义匹配 prompt
  // 阈值：≤3 词走短 query prompt
  // 中文 query 无空格时，按字符数判断（≤8 字符视为短 query）
  const effectiveQuery = (resolvedQuery || query || '').trim();
  const wordCount = effectiveQuery.split(/\s+/).filter(Boolean).length;
  const isShortQuery = wordCount <= 3 || (wordCount === 1 && effectiveQuery.length <= 8);

  if (isShortQuery) {
    return buildShortEntityPrompt({ userQuestion, chunks, analysisSection });
  }

  return buildLongSemanticPrompt({
    userQuestion,
    chunks,
    playbook,
    playbookFocus: getPlaybookFocus(playbook),
    analysisSection
  });
}

/**
 * v29k 短 query prompt（≤3 词）：强调实体精确匹配
 * 适用于 "scmt port"、"Api document"、"CPU compatibility" 等短实体查询
 */
function buildShortEntityPrompt(args: {
  userQuestion: string;
  chunks: Array<{ id: string; content: string }>;
  analysisSection: string;
}): string {
  const { userQuestion, chunks, analysisSection } = args;

  const chunkList = chunks
    .map((c, i) => `[C${i + 1}]\n${c.content.substring(0, 1500)}`)
    .join('\n\n---\n\n');

  return `You are a senior knowledge base search result ranker. The user query is a SHORT ENTITY QUERY (≤3 words), asking for a specific term/concept/entity definition or location.

## User Question
${userQuestion}
${analysisSection}
## Candidate Chunks (${chunks.length} total, labeled C1..C${chunks.length})
${chunkList}

## Task
Rank ALL chunks by how DIRECTLY they define or address the entity in the user question. The top-ranked chunk should be the one that most directly defines or introduces the entity.

## Output Format
Return ONLY a JSON array of chunk labels (C1, C2, ...), most relevant first:
["C1", "C2", "C3", ...]

## Critical Rules
- The user is asking for a specific entity. Rank chunks that DIRECTLY DEFINE OR INTRODUCE that entity highest
- The chunk that names the entity AND provides a definition/location/configuration ranks top
- Do NOT rank a chunk higher just because it discusses the entity in a broader context or as part of another topic
- Prefer EXACT entity name match (or close synonym) over semantic relatedness
- If the query contains a version number (e.g., "8.0.47"), prefer chunks that mention that specific version
- For "X vs Y" or "difference between X and Y" patterns: prefer chunks that directly compare X and Y
- Include ALL ${chunks.length} labels (C1..C${chunks.length}) in the output, no omissions
- Output ONLY the JSON array, no markdown fences, no explanation`;
}

/**
 * v29k 长 query prompt（>3 词）：保持 v29d 语义化匹配
 */
function buildLongSemanticPrompt(args: {
  userQuestion: string;
  chunks: Array<{ id: string; content: string }>;
  playbook: string;
  playbookFocus: string;
  analysisSection: string;
}): string {
  const { userQuestion, chunks, playbook, playbookFocus, analysisSection } = args;

  const chunkList = chunks
    .map((c, i) => `[C${i + 1}]\n${c.content.substring(0, 1500)}`)
    .join('\n\n---\n\n');

  return `You are a senior knowledge base search result ranker. Rank the following chunks by how well they ANSWER the user's question.

## User Question
${userQuestion}
${analysisSection}
## Playbook Context
${playbookFocus}

## Candidate Chunks (${chunks.length} total, labeled C1..C${chunks.length})
${chunkList}

## Task
Rank ALL chunks by how well they ANSWER the user question above. The top-ranked chunk should directly answer the question; the bottom-ranked chunk should be the least relevant.

## Output Format
Return ONLY a JSON array of chunk labels (C1, C2, ...), most relevant first:
["C1", "C2", "C3", ...]

## Critical Rules
- Rank by ANSWER RELEVANCE (semantic match to user intent), NOT keyword overlap
- A chunk that explains the procedure/definition/answer ranks higher than a chunk that merely mentions the keyword
- A chunk that is semantically related to the user intent ranks higher than a chunk with high keyword overlap but different meaning
- ${playbook === 'comparative_analysis' ? 'For comparison queries: chunks that directly compare objects rank higher than chunks about a single object' : ''}
- ${playbook === 'troubleshooting' ? 'For troubleshooting: chunks with concrete diagnostic steps or solutions rank higher than background context' : ''}
- ${playbook === 'deep_research' ? 'For deep research: chunks with concrete facts, definitions, or specific items rank higher than background' : ''}
- Include ALL ${chunks.length} labels (C1..C${chunks.length}) in the output, no omissions
- Output ONLY the JSON array, no markdown fences, no explanation`;
}

function getPlaybookFocus(playbook: string): string {
  const focus: Record<string, string> = {
    comparative_analysis:
      'Focus: chunks that compare multiple objects directly > chunks about single object > background.',
    troubleshooting:
      'Focus: chunks with root cause, diagnostic steps, concrete solutions > symptom descriptions > background.',
    deep_research:
      'Focus: chunks with concrete facts, specific items, key definitions > related concepts > background.',
    general: 'Focus: chunks that directly answer the question > related context > background.'
  };
  return focus[playbook] || focus.general;
}
