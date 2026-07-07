// src/agent/skills.ts
// Skill bundle factory and config builder.
// Extracted from deleted graph.ts. Used by runner_pi.ts and tools.

import type { AgenticSearchConfig, AgenticSearchProviders } from '../ports/agentic';
import { RetrieveSkill } from '../skills/atomic/retrieve';
import { RerankSkill } from '../skills/atomic/rerank';
import { ChunkSelectorSkill } from '../skills/atomic/chunk_selector';
import { SearchSkill } from '../skills/expertise/search';
import { AnswerSkill } from '../skills/expertise/answer';
import { QueryRewriteSkill } from '../skills/expertise/query_rewrite/index';
import { DEFAULT_SEARCH_CONFIG } from '../utils/constants';

export interface SkillBundle {
  searchSkill: SearchSkill;
  answerSkill: AnswerSkill;
  rewriteSkill: QueryRewriteSkill;
  rerankSkill: RerankSkill;
  chunkSelectorSkill: ChunkSelectorSkill;
}

export function createSkills(providers: AgenticSearchProviders): SkillBundle {
  const { llm, vectorSearch, fullTextSearch, embed, reranker, mixedSearch } = providers;

  const retrieveSkill = new RetrieveSkill();
  retrieveSkill.initialize(llm);
  retrieveSkill.initializeProviders(vectorSearch, fullTextSearch, embed, mixedSearch);

  const rerankSkill = new RerankSkill();
  rerankSkill.initialize(llm);
  if (reranker) rerankSkill.initializeProvider(reranker);

  const chunkSelectorSkill = new ChunkSelectorSkill();
  chunkSelectorSkill.initializeProvider(llm);

  const searchSkill = new SearchSkill();
  searchSkill.initialize(llm);
  searchSkill.initializeSkills(retrieveSkill, rerankSkill);

  const answerSkill = new AnswerSkill();
  answerSkill.initialize(llm);

  const rewriteSkill = new QueryRewriteSkill();
  rewriteSkill.initialize(llm);

  return { searchSkill, answerSkill, rewriteSkill, rerankSkill, chunkSelectorSkill };
}

export function buildRequiredConfig(config?: AgenticSearchConfig): Required<AgenticSearchConfig> {
  return {
    searchMode: config?.searchMode ?? DEFAULT_SEARCH_CONFIG.SEARCH_MODE,
    maxSearchRounds: config?.maxSearchRounds ?? DEFAULT_SEARCH_CONFIG.MAX_SEARCH_ROUNDS,
    maxToolCalls: config?.maxToolCalls ?? DEFAULT_SEARCH_CONFIG.MAX_TOOL_CALLS,
    maxSearchCalls: config?.maxSearchCalls ?? 5,
    maxIterations: config?.maxIterations ?? 20,
    tokenBudget: config?.tokenBudget ?? 12000,
    embeddingWeight: config?.embeddingWeight ?? DEFAULT_SEARCH_CONFIG.EMBEDDING_WEIGHT,
    similarity: config?.similarity ?? DEFAULT_SEARCH_CONFIG.SIMILARITY_THRESHOLD,
    rerankTopK: config?.rerankTopK ?? DEFAULT_SEARCH_CONFIG.RERANK_TOP_K,
    retrieveLimit: config?.retrieveLimit ?? DEFAULT_SEARCH_CONFIG.RETRIEVE_LIMIT,
    answerMaxChunks: config?.answerMaxChunks ?? DEFAULT_SEARCH_CONFIG.ANSWER_MAX_CHUNKS,
    answerMaxTokens: config?.answerMaxTokens ?? DEFAULT_SEARCH_CONFIG.ANSWER_MAX_TOKENS,
    enableShowReferences: config?.enableShowReferences ?? true,
    enableInfoGain: config?.enableInfoGain ?? true,
    infoGainThreshold: config?.infoGainThreshold ?? 0.1,
    infoGainMaxHistory: config?.infoGainMaxHistory ?? 10,
    searchOnly: config?.searchOnly ?? false
  };
}
