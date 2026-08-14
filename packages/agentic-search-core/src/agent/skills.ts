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
import {
  getDefaultAgent,
  MAX_SEARCH_ROUNDS,
  MAX_TOOL_CALLS,
  EMBEDDING_WEIGHT,
  SIMILARITY,
  RERANK_TOP_K,
  RETRIEVE_LIMIT
} from '../config/settings';
import { DEFAULT_SEARCH_CONFIG } from '../utils/constants';

export interface SkillBundle {
  searchSkill: SearchSkill;
  answerSkill: AnswerSkill;
  rewriteSkill: QueryRewriteSkill;
  rerankSkill: RerankSkill;
  chunkSelectorSkill: ChunkSelectorSkill;
  /** Exposed for preRetrieve (pre-classifier KB samples).
   *  See .claude/design/agentic_search_preretrieve_dynamic_domain_design.md */
  retrieveSkill: RetrieveSkill;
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

  return { searchSkill, answerSkill, rewriteSkill, rerankSkill, chunkSelectorSkill, retrieveSkill };
}

export function buildRequiredConfig(config?: AgenticSearchConfig): Required<AgenticSearchConfig> {
  // 回退源统一用 settings.ts 的 getter（v27-A 验证有效值已写入代码默认）
  // 修复生产路径：FastGPT createAgenticSearch({config:{searchMode,tokenBudget,searchOnly}})
  // 只传 3 个字段时，其余字段也能命中 v27-A 默认值（50/100/0.65），不再被
  // DEFAULT_SEARCH_CONFIG 的旧静态值（5/10/0.5）覆盖
  const dft = getDefaultAgent();
  return {
    searchMode: config?.searchMode ?? dft.SEARCH_MODE,
    maxSearchRounds: config?.maxSearchRounds ?? MAX_SEARCH_ROUNDS(),
    maxToolCalls: config?.maxToolCalls ?? MAX_TOOL_CALLS(),
    // D3: maxSearchCalls 默认 12（多轮检索召回广度优先，避免砍轮次导致 Hit@50 下降）
    // 第 1 轮跑全部 query（改写前置时序下 first_round 可到 8 条：
    //   rawQuestion + rewritten + keywords + bridgeTerms + cls.queries×4），
    // 5 的默认预算会把 first_round 截断（0429-idx-076 实证 8→5，R7 拼接串丢失）。
    // 放大到 12：first_round 全量 + 第 2 轮兜底余量。
    // 环境变量 AGENTIC_MAX_SEARCH_CALLS 可覆盖。
    maxSearchCalls: config?.maxSearchCalls ?? Number(process.env.AGENTIC_MAX_SEARCH_CALLS ?? 12),
    maxIterations: config?.maxIterations ?? 20,
    tokenBudget: config?.tokenBudget ?? Number(process.env.AGENTIC_TOKEN_BUDGET ?? 12000),
    embeddingWeight: config?.embeddingWeight ?? EMBEDDING_WEIGHT(),
    similarity: config?.similarity ?? SIMILARITY(),
    rerankTopK: config?.rerankTopK ?? RERANK_TOP_K(),
    retrieveLimit: config?.retrieveLimit ?? RETRIEVE_LIMIT(),
    answerMaxChunks: config?.answerMaxChunks ?? DEFAULT_SEARCH_CONFIG.ANSWER_MAX_CHUNKS,
    answerMaxTokens: config?.answerMaxTokens ?? DEFAULT_SEARCH_CONFIG.ANSWER_MAX_TOKENS,
    enableShowReferences: config?.enableShowReferences ?? true,
    enableInfoGain: config?.enableInfoGain ?? true,
    infoGainThreshold: config?.infoGainThreshold ?? 0.1,
    infoGainMaxHistory: config?.infoGainMaxHistory ?? 10,
    searchOnly: config?.searchOnly ?? false
  };
}
