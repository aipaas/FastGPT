// src/agent/tools/search.ts
// @search tool — wraps searchSkill, handles query parsing, dedup, chunk scoring.
// Uses pi AgentTool interface: @earendil-works/pi-agent-core

import { Type } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { RequestSession } from '../session';
import type { SkillBundle } from '../skills';
import { parseSearchQueries, isSimilarQuery } from '../../utils/text';
import type { ChunkItem } from '../../types/chunk';

// Note: schema 只保留 query / text_filter 两个 string 字段。
// 之前还有 queries: Type.Optional(Type.Array(Type.String()))，但 deepseek-v4-pro 网关
// 偶发返回 "Invalid schema for function 'search': null is not of type array" 400 错误。
// 推测是 deepseek 网关对 Optional+Array 的 schema 序列化边界条件触发。
// 移除 array 字段后，LLM 用 query 换行分隔多 query（description 中已说明用法）。
const SearchParams = Type.Object({
  query: Type.Optional(Type.String()),
  text_filter: Type.Optional(Type.String())
});

export function createSearchTool(
  session: RequestSession,
  skills: SkillBundle
): AgentTool<typeof SearchParams, { chunks: unknown[]; chunkCount: number }> {
  return {
    name: 'search',
    label: 'Search Knowledge Base',
    description:
      'Search the knowledge base for documents matching your query. ' +
      'Use newline-separated queries for parallel search: @search({"query": "Q1\\nQ2"}). ' +
      'Use text_filter to scope results to documents containing specific keywords ' +
      '(e.g. product names, error codes, version numbers). ' +
      'The KB uses standard terminology — put the KB-canonical term in text_filter even if the user used a colloquial alias. ' +
      'Multiple keywords: use spaces, e.g. text_filter="<product> <version>". ' +
      'text_filter uses SOFT weighting — matching chunks get score boost but non-matching chunks still appear via semantic search.',
    parameters: SearchParams,
    execute: async (_toolCallId: string, params: any) => {
      // Parse queries — schema 只有 query 和 text_filter 两个字段
      // 不再支持 queries 数组（v13 修复 deepseek 网关 schema 错误时已移除）
      const rawQuery = params.query as string | undefined;
      const queryInput = rawQuery || session.question;

      let parsedQueries = parseSearchQueries(queryInput);
      if (!parsedQueries || parsedQueries.length === 0) {
        return {
          content: [{ type: 'text', text: 'Empty query. Please provide a search query.' }],
          details: { chunks: [], chunkCount: 0 }
        };
      }

      // Exact match dedup
      const filteredByExact = parsedQueries.filter((q) => !session.searchQueries.includes(q));
      if (filteredByExact.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: `Already searched for ${parsedQueries.join(', ')}. Use different keywords.`
            }
          ],
          details: { chunks: [], chunkCount: 0 }
        };
      }

      // Fuzzy dedup
      const dedupedQueries: string[] = [];
      for (const q of filteredByExact) {
        const similar = isSimilarQuery(q, session.searchQueries);
        if (similar) {
          session.logger?.info(`[@search] Skipping similar query '${q}' (similar to '${similar}')`);
        } else {
          session.logger?.info(
            `[@search] Keeping query '${q}' (no similar match in ${session.searchQueries.length} existing)`
          );
          dedupedQueries.push(q);
        }
      }
      if (dedupedQueries.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'All queries too similar to previous searches. Use different keywords.'
            }
          ],
          details: { chunks: [], chunkCount: 0 }
        };
      }

      // Synonym standardization: replace alias terms with KB standard terms.
      // Runs after dedup so the agent's original query intent is preserved, but
      // the actual search terms match the KB vocabulary (e.g. "firewall"→"NGFW")
      const standardized = standardizeQueries(dedupedQueries, session.synonymDict);
      if (standardized.some((q, i) => q !== dedupedQueries[i])) {
        session.logger?.info(`[@search] synonym-standardized: ${JSON.stringify(standardized)}`);
      }

      // Post-standardization dedup: synonym mapping can collapse distinct
      // queries to the same standard term (e.g. "bridge mode" and "transparent
      // mode" both → "layer 2 mode"). Re-dedup to avoid wasted retrieval calls
      // on duplicate queries. Keep first occurrence order.
      const seenStd = new Set<string>();
      const dedupedStd = standardized.filter((q) => {
        const key = q.toLowerCase();
        if (seenStd.has(key)) return false;
        seenStd.add(key);
        return true;
      });
      if (dedupedStd.length < standardized.length) {
        session.logger?.info(
          `[@search] post-standardize dedup: ${standardized.length} → ${dedupedStd.length}`
        );
      }

      // Cap at 5 queries
      const finalQueries = dedupedStd.slice(0, 5);

      // Extract text_filter from params → split into boost keywords
      const textFilter = ((params as any)?.text_filter as string) || '';
      const boostKeywords = textFilter
        ? textFilter.split(/\s+/).filter((k: string) => k.length > 0)
        : undefined;
      if (boostKeywords) {
        session.logger?.info(`[@search] boostKeywords=[${boostKeywords.join(', ')}]`);
      }

      // A4: classifier keywords 不再走 boostKeywords (×1.3 加权放大噪声 chunk)，
      // 改为透传给 SearchSkill 拼进 rerank anchor 字符串，对齐 G5_clean 机制
      // （G5_clean 把 keywords 拼进 originalQuery，reranker cross-attention 自然处理）。
      const classifierKeywords = (session.classifierKeywords || '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);

      // Execute search
      session.logger?.info(`[@search] queries=${JSON.stringify(finalQueries)}`);

      const searchResult = await skills.searchSkill.execute({
        context: null as never,
        queries: finalQueries,
        datasetIds: session.getActiveDatasetIds(session.datasetIds),
        tokenBudget: session.config.tokenBudget,
        enableRerank: !!session.providers.reranker,
        topK: session.config.rerankTopK,
        retrieveLimit: session.config.retrieveLimit,
        originalQuery: session.question,
        resolvedQuery: session.resolvedQuery || undefined,
        rewrittenQuery: session.classifierRewrittenQuery || undefined,
        classifierKeywords: classifierKeywords.length > 0 ? classifierKeywords : undefined,
        synonymDict: session.synonymDict || undefined,
        searchCount: session.searchCount,
        ...(boostKeywords ? { boostKeywords } : {})
      });

      let typedChunks: ChunkItem[] = [];
      if (searchResult.success && searchResult.data) {
        const data = searchResult.data as {
          chunks: ChunkItem[];
          embeddingTokens?: number;
          rerankInputTokens?: number;
        };
        typedChunks = data.chunks || [];
        // Mark original-query anchor chunks for recall protection
        const isAnchor = finalQueries.includes(session.question);
        if (isAnchor) {
          session.anchorQuerySearched = true;
          for (const c of typedChunks) {
            (c as any).isOriginalQueryAnchor = true;
          }
        }
        session.embeddingTokens += data.embeddingTokens || 0;
        session.rerankInputTokens += data.rerankInputTokens || 0;
      }

      // Post-search processing delegated to hooks_factory.ts afterToolCall
      session.searchCount++;

      // @search returns full chunk content so the agent can make informed
      // decisions about search sufficiency. Snippet previews (80-150 chars
      // of content title) give a false sense of coverage and cause premature
      // @summary calls. The agent has a large context window — let it read.
      const sorted = [...typedChunks].sort(
        (a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0)
      );
      const parts: string[] = [];
      parts.push(`Search: ${finalQueries.length} query(s)`);
      for (const q of finalQueries) {
        parts.push(`  - "${q}"`);
      }
      parts.push(`\nChunks: ${typedChunks.length} new, ${session.allChunks.length} total\n`);
      for (let i = 0; i < sorted.length; i++) {
        const c = sorted[i];
        const score = (c.rerankScore ?? c.score ?? 0).toFixed(3);
        const anchor = (c as any).isOriginalQueryAnchor ? ' [ORIGINAL]' : '';
        parts.push(`[${i + 1}] ${c.id} | score=${score}${anchor}\n${c.content}`);
      }
      const summaryText = parts.join('\n');

      return {
        content: [{ type: 'text', text: summaryText }],
        // Pass the STANDARDIZED queries so after_tool_call records them in
        // session.searchQueries — dedup, overlap detection, and UI display
        // all use the KB-standard terminology rather than the agent's raw input.
        details: { chunks: typedChunks, chunkCount: typedChunks.length, queries: finalQueries }
      };
    },
    executionMode: 'parallel'
  };
}

/**
 * Replace alias terms in queries with KB standard terms, using the synonym
 * dictionary (standardTerm → [alias1, alias2, ...]). Longest-match first to
 * avoid partial replacement (e.g. "Network Secure" → "NGFW" before "Network").
 * Case-insensitive.
 */
export function standardizeQueries(queries: string[], dict: Record<string, string[]>): string[] {
  if (!dict || Object.keys(dict).length === 0) return queries;

  // Build replacement list: for each standard term, all its aliases
  const replacements: Array<{ alias: string; standard: string }> = [];
  for (const [standard, aliases] of Object.entries(dict)) {
    for (const alias of aliases) {
      const trimmed = alias.trim();
      if (trimmed.length > 0) {
        replacements.push({ alias: trimmed, standard });
      }
    }
  }
  // Sort by alias length descending (longest-match first)
  replacements.sort((a, b) => b.alias.length - a.alias.length);

  // Step 1: replace aliases with standard terms
  const replaced = queries.map((q) => {
    let result = q;
    for (const { alias, standard } of replacements) {
      const regex = new RegExp(escapeRegex(alias), 'gi');
      result = result.replace(regex, standard);
    }
    return result;
  });

  // Dedup: collapse consecutive duplicate standard terms introduced by
  // multiple aliases mapping to the same term (e.g. "Network Secure NGAF"
  // → "NGFW NGFW" → "NGFW").
  return replaced.map((q) => dedupStandardTerms(q, dict));
}

function dedupStandardTerms(query: string, dict: Record<string, string[]>): string {
  let result = query;
  for (const standard of Object.keys(dict)) {
    // Collapse "NGFW NGFW" → "NGFW"
    const pattern = new RegExp(`\\b${escapeRegex(standard)}\\s+${escapeRegex(standard)}\\b`, 'gi');
    while (pattern.test(result)) {
      result = result.replace(pattern, standard);
    }
  }
  return result;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
