// src/config/settings.ts
// Global default settings - 支持从环境变量覆盖

/**
 * 获取默认 LLM 设置（环境变量覆盖默认值）
 * 兼容: LLM_BASE_URL, LLM_MODEL, LLM_API_KEY, LLM_MAX_TOKENS, LLM_TIMEOUT
 * 兼容: OPENAI_BASE_URL, OPENAI_API_KEY
 */
export function getDefaultLLM() {
  const baseUrl =
    process.env.LLM_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    'http://fastgpt-aiproxy.default:3000/v1';
  const apiKey = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
  const model = process.env.LLM_MODEL || 'Qwen3-Next-80B-A3B-Instruct-FP8';

  return {
    BASE_URL: baseUrl,
    MODEL: model,
    MAX_TOKENS: parseInt(process.env.LLM_MAX_TOKENS || '', 10) || 8192,
    TIMEOUT: parseInt(process.env.LLM_TIMEOUT || '', 10) || 120000,
    API_KEY: apiKey
  };
}

/**
 * 获取默认 Embedding 设置
 * 兼容: EMBEDDING_BASE_URL, EMBEDDING_MODEL, EMBEDDING_API_KEY
 */
export function getDefaultEmbedding() {
  const baseUrl = process.env.EMBEDDING_BASE_URL || 'http://fastgpt-aiproxy.default:3000/v1';
  const apiKey = process.env.EMBEDDING_API_KEY;
  const model = process.env.EMBEDDING_MODEL || 'bge-m3';

  return {
    BASE_URL: baseUrl,
    MODEL: model,
    DIMENSION: parseInt(process.env.EMBEDDING_DIMENSION || '', 10) || 1024,
    TIMEOUT: parseInt(process.env.EMBEDDING_TIMEOUT || '', 10) || 60000,
    API_KEY: apiKey
  };
}

/**
 * 获取默认 Reranker 设置
 * 兼容: RERANKER_BASE_URL, RERANKER_MODEL, RERANKER_API_KEY, RERANKER_TOP_K
 */
export function getDefaultReranker():
  | { BASE_URL: string; MODEL: string; TOP_N: number; TIMEOUT: number; API_KEY?: string }
  | undefined {
  const hasConfig =
    process.env.RERANKER_BASE_URL || process.env.RERANKER_MODEL || process.env.RERANKER_API_KEY;

  if (!hasConfig) {
    return undefined;
  }

  return {
    BASE_URL: process.env.RERANKER_BASE_URL || 'http://fastgpt-aiproxy.default:3000/v1',
    MODEL: process.env.RERANKER_MODEL || 'bge-reranker-large',
    // v27-A 验证有效值 50（原默认 20）——独立服务模式用；FastGPT 生产注入 reranker 时不用此处
    TOP_N: parseInt(process.env.RERANKER_TOP_K || '50', 10) || 50,
    TIMEOUT: parseInt(process.env.RERANKER_TIMEOUT || '', 10) || 60000,
    API_KEY: process.env.RERANKER_API_KEY
  };
}

/**
 * 获取默认 PGVector 设置
 */
export function getDefaultPGVector() {
  return {
    HOST: process.env.PG_HOST || 'fastgpt-pgvector.default',
    PORT: parseInt(process.env.PG_PORT || '', 10) || 5432,
    DATABASE: process.env.PG_DATABASE || 'postgres',
    USER: process.env.PG_USER || 'postgres',
    PASSWORD: process.env.PG_PASSWORD || 'password',
    TABLE_NAME: process.env.PG_TABLE_NAME || 'dataset_vectors',
    VECTOR_DIMENSION: parseInt(process.env.PG_VECTOR_DIMENSION || '', 10) || 1536,
    URL: process.env.PG_URL
  };
}

/**
 * 获取默认 Milvus 设置
 */
export function getDefaultMilvus() {
  return {
    ADDRESS: process.env.MILVUS_ADDRESS || 'localhost:19530',
    DATABASE: process.env.MILVUS_DATABASE || 'default',
    COLLECTION_NAME: process.env.MILVUS_COLLECTION || 'dataset_vectors',
    VECTOR_DIMENSION: parseInt(process.env.MILVUS_VECTOR_DIMENSION || '', 10) || 1536,
    TOKEN: process.env.MILVUS_TOKEN
  };
}

/**
 * 获取默认 MongoDB 设置
 * 兼容: MONGODB_URL, MONGODB_DATABASE
 */
export function getDefaultMongoDB() {
  return {
    URL: process.env.MONGODB_URL || 'mongodb://fastgpt-mongodb.default:27017',
    DATABASE: process.env.MONGODB_DATABASE || 'fastgpt'
  };
}

export function getDefaultAgent() {
  return {
    SEARCH_MODE:
      (process.env.AGENTIC_SEARCH_MODE as 'embedding' | 'fullTextRecall' | 'mixedRecall') ||
      'mixedRecall',
    MAX_SEARCH_ROUNDS: parseInt(process.env.AGENTIC_MAX_SEARCH_ROUNDS || '', 10) || 50,
    MAX_TOOL_CALLS: parseInt(process.env.AGENTIC_MAX_TOOL_CALLS || '', 10) || 100,
    // v27-A 验证有效值 0.65（默认 0.6 → 0.65）
    EMBEDDING_WEIGHT: parseFloat(process.env.AGENTIC_EMBEDDING_WEIGHT || '') || 0.65,
    SIMILARITY: parseFloat(process.env.AGENTIC_SIMILARITY || '') || 0.0,
    // v27-A 验证有效值 50（默认 12 → 50）
    RERANK_TOP_K: parseInt(process.env.AGENTIC_RERANK_TOP_K || '', 10) || 50,
    // v27-A 默认 100；v29k 实验扩大到 200 救 hit@50，但加重 reranker 长 list 注意力分散，
    // 穿刺报告 7/10 case raw_pos>10 → 回到 100（v30 决策，穿刺 2026-08-02）
    RETRIEVE_LIMIT: parseInt(process.env.AGENTIC_RETRIEVE_LIMIT || '', 10) || 100,
    // v27-A 路径 C：LLM 主导检索决策开关（v27-A 验证全部开启，默认 false → true）
    LLM_DRIVEN_REWRITE: process.env.AGENTIC_LLM_DRIVEN_REWRITE !== 'false',
    LLM_DRIVEN_STOP: process.env.AGENTIC_LLM_DRIVEN_STOP !== 'false',
    LLM_DRIVEN_SELECTOR: process.env.AGENTIC_LLM_DRIVEN_SELECTOR !== 'false',
    // v27-A 验证有效值 50（默认 30 → 50）
    LLM_SELECTOR_MAX_CANDIDATES:
      parseInt(process.env.AGENTIC_LLM_SELECTOR_MAX_CANDIDATES || '', 10) || 50,
    LLM_SELECTOR_TEMPERATURE: parseFloat(process.env.AGENTIC_LLM_SELECTOR_TEMPERATURE || '') || 0.1,
    LLM_SELECTOR_MAX_TOKENS: parseInt(process.env.AGENTIC_LLM_SELECTOR_MAX_TOKENS || '', 10) || 4096
  };
}

/**
 * 获取 FastGPT 配置（用于检索）
 */
export function getDefaultFastGPT() {
  return {
    BASE_URL:
      process.env.FASTGPT_API_BASE || process.env.FASTGPT_BASE_URL || 'http://fastgpt.default:3000',
    API_KEY: process.env.FASTGPT_API_KEY
  };
}

// ============================================================
// 命名导出 getter —— 集中"散落各处的高频重复 env 读取"
// 业务代码改为 import { LLM_DRIVEN_SELECTOR } from '../config/settings'
// 而非各自 process.env.AGENTIC_LLM_DRIVEN_SELECTOR !== 'false'
// v27-A 验证有效值已写入默认，env 可覆盖
// ============================================================

// ----- Agent 行为开关（bin/ 与生产共用） -----
/** v27-A 默认 true，设 'false' 关闭 */
export const LLM_DRIVEN_REWRITE = () => process.env.AGENTIC_LLM_DRIVEN_REWRITE !== 'false';
/** v27-A 默认 true，设 'false' 关闭 */
export const LLM_DRIVEN_STOP = () => process.env.AGENTIC_LLM_DRIVEN_STOP !== 'false';
/** v27-A 默认 true，设 'false' 关闭 */
export const LLM_DRIVEN_SELECTOR = () => process.env.AGENTIC_LLM_DRIVEN_SELECTOR !== 'false';

// ----- chunk_selector / batch_llm_selector 配置（bin/ 与生产共用） -----
/** v27-A 默认 batch_listwise（原 per_chunk） */
export const L2_SCORING_MODE = () =>
  (process.env.AGENTIC_L2_SCORING_MODE as 'batch_listwise' | 'per_chunk') ?? 'batch_listwise';
/** v27-A 默认 50000（原 5000）—— deepseek-v4-pro listwise 单次 3-5s，p90 8s */
export const BATCH_LLM_TIMEOUT_MS = () =>
  parseInt(process.env.AGENTIC_BATCH_LLM_TIMEOUT_MS ?? '50000', 10) || 50000;
/** batch listwise 候选 chunk 上限（路径 C 用 30，B3 默认 20） */
export const BATCH_LLM_MAX_CHUNKS = () =>
  parseInt(process.env.AGENTIC_BATCH_LLM_MAX_CHUNKS ?? '20', 10) || 20;
/** v27-A 默认 50（原 30）—— LLM listwise selector 候选数上限 */
export const LLM_SELECTOR_MAX_CANDIDATES = () =>
  parseInt(process.env.AGENTIC_LLM_SELECTOR_MAX_CANDIDATES || '50', 10) || 50;

// ----- 检索参数 getter（DEFAULT_SEARCH_CONFIG 与 buildRequiredConfig 共用单一真相源） -----
/** v27-A 默认 50（原 5） */
export const MAX_SEARCH_ROUNDS = () =>
  parseInt(process.env.AGENTIC_MAX_SEARCH_ROUNDS || '', 10) || 50;
/** v27-A 默认 100（原 10） */
export const MAX_TOOL_CALLS = () => parseInt(process.env.AGENTIC_MAX_TOOL_CALLS || '', 10) || 100;
/** v27-A 默认 0.65（原 0.5） */
export const EMBEDDING_WEIGHT = () =>
  parseFloat(process.env.AGENTIC_EMBEDDING_WEIGHT || '') || 0.65;
/** v27-A 默认 0.0 */
export const SIMILARITY = () => parseFloat(process.env.AGENTIC_SIMILARITY || '') || 0.0;
/** v27-A 默认 50（原 12）—— 检索后保留数量 */
export const RERANK_TOP_K = () => parseInt(process.env.AGENTIC_RERANK_TOP_K || '', 10) || 50;
/** v27-A 默认 100；v29k 扩到 200 救 hit@50，但 reranker 长 list 注意力分散 → 回到 100（v30，穿刺 2026-08-02） */
export const RETRIEVE_LIMIT = () => parseInt(process.env.AGENTIC_RETRIEVE_LIMIT || '', 10) || 100;

/** G5 路径：跳过 mixedSearch 内部 rerank，强制走 Path A（客户端 RerankSkill 在标准化 chunk 上独占排序）。
 *  默认 true（G5 路径，hit@1=51）。设 false 回退到默认 Path B（服务端 rerank 主导）。 */
export const SKIP_INTERNAL_RERANK = () =>
  process.env.AGENTIC_SEARCH_SKIP_INTERNAL_RERANK !== 'false';

/** bge rerank 锚点 query 模式（pre-E4' 默认，A2/A4 路径）。
 *  - "rewritten"：rewrittenQuery || resolvedQuery || originalQuery
 *  - "resolved"（R-8e R3 默认）：resolvedQuery || originalQuery
 *  - "original"：originalQuery
 *  R-8e R3: 改默认为 resolved，配合 3 路召回（rewritten/cls.queries/keywords）共用单一 resolved 锚点。
 *  原 'rewritten' 默认会跟 rewrittenQuery 串扰，rewrittenQuery 已通过首段召回路径送入 BM25，
 *  作为 anchor 反而稀释 rerank 精度。 */
export const RERANK_QUERY_ANCHOR = () =>
  process.env.AGENTIC_SEARCH_RERANK_QUERY_ANCHOR || 'resolved';

/** 是否把 classifierKeywords 拼进 bge rerank anchor 字符串（A4 kwSuffix）。
 *  默认 true（开启 kwSuffix，A4 行为，pre-E4' 默认）。
 *  设 false 关闭（E4' 验证让 cross-attention 集中单一锚点会退化，见上注释）。 */
export const RERANK_ANCHOR_KEYWORDS = () =>
  process.env.AGENTIC_SEARCH_RERANK_ANCHOR_KEYWORDS !== 'false';

/** 实验 B-1：在 rerank anchor 头部 prepend originalQuery，对齐 G5c 的 `{query}; {rewritten}; {keywords}` 三段拼接。
 *  默认 false（mode2 baseline 形态 = `{rewritten}; {keywords}` 两段）。
 *  设 true 时 anchor = `${originalQuery}; ${baseAnchor}${kwSuffix}`。
 *  详见 .claude/design/agentic_search_g5c_advantage_decomposition_design_v2.md §5 */
export const RERANK_ANCHOR_PREPEND_QUERY = () =>
  process.env.AGENTIC_SEARCH_RERANK_ANCHOR_PREPEND_QUERY === 'true';
