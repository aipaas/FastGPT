// test/unit/production_defaults.test.ts
// 验证 v27-A 默认值在 FastGPT 生产路径（createAgenticSearch 只传 searchMode/tokenBudget/searchOnly）生效
// 修复前：DEFAULT_SEARCH_CONFIG.MAX_SEARCH_ROUNDS=5/MAX_TOOL_CALLS=10/EMBEDDING_WEIGHT=0.5 是静态常量
//         buildRequiredConfig 回退到这些静态值，导致 AGENTIC_MAX_SEARCH_ROUNDS=50 等 env 在生产不生效
// 修复后：DEFAULT_SEARCH_CONFIG 引用 settings.ts 的 getter，buildRequiredConfig 也直接用 settings getter
//         v27-A 默认值 50/100/0.65 在生产路径无需设 env 即生效

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildRequiredConfig } from '../../src/agent/skills';
import { DEFAULT_SEARCH_CONFIG } from '../../src/utils/constants';
import {
  LLM_DRIVEN_REWRITE,
  LLM_DRIVEN_STOP,
  LLM_DRIVEN_SELECTOR,
  LLM_SELECTOR_MAX_CANDIDATES,
  L2_SCORING_MODE,
  BATCH_LLM_TIMEOUT_MS,
  BATCH_LLM_MAX_CHUNKS,
  MAX_SEARCH_ROUNDS,
  MAX_TOOL_CALLS,
  EMBEDDING_WEIGHT,
  SIMILARITY,
  RERANK_TOP_K,
  RETRIEVE_LIMIT
} from '../../src/config/settings';

describe('production defaults (v27-A)', () => {
  // 记录所有改动过的 env，测试后还原
  const envKeys = [
    'AGENTIC_MAX_SEARCH_ROUNDS',
    'AGENTIC_MAX_TOOL_CALLS',
    'AGENTIC_EMBEDDING_WEIGHT',
    'AGENTIC_SIMILARITY',
    'AGENTIC_RERANK_TOP_K',
    'AGENTIC_RETRIEVE_LIMIT',
    'AGENTIC_LLM_DRIVEN_REWRITE',
    'AGENTIC_LLM_DRIVEN_STOP',
    'AGENTIC_LLM_DRIVEN_SELECTOR',
    'AGENTIC_LLM_SELECTOR_MAX_CANDIDATES',
    'AGENTIC_L2_SCORING_MODE',
    'AGENTIC_BATCH_LLM_TIMEOUT_MS',
    'AGENTIC_BATCH_LLM_MAX_CHUNKS'
  ];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of envKeys) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  describe('buildRequiredConfig — 模拟 FastGPT 生产调用', () => {
    // FastGPT 生产路径：createAgenticSearch({providers, config:{searchMode, tokenBudget, searchOnly}})
    // config 只传 3 个字段，其余回退到 DEFAULT_SEARCH_CONFIG（修复前是静态值，修复后引用 settings getter）
    it('should use v27-A defaults when env not set', () => {
      const cfg = buildRequiredConfig({
        searchMode: 'mixedRecall',
        tokenBudget: 5000,
        searchOnly: true
      });

      // v27-A 验证有效值（修复前会拿到 5/10/0.5）
      // RETRIEVE_LIMIT: v29k 扩到 200 救 hit@50，但 reranker 长 list 注意力分散 → 回到 100（v30，穿刺 2026-08-02）
      expect(cfg.maxSearchRounds).toBe(50);
      expect(cfg.maxToolCalls).toBe(100);
      expect(cfg.embeddingWeight).toBe(0.65);
      expect(cfg.rerankTopK).toBe(50);
      expect(cfg.retrieveLimit).toBe(100);
      expect(cfg.similarity).toBe(0.0);
    });

    it('should allow env override', () => {
      process.env.AGENTIC_EMBEDDING_WEIGHT = '0.4';
      process.env.AGENTIC_MAX_SEARCH_ROUNDS = '20';

      const cfg = buildRequiredConfig({
        searchMode: 'mixedRecall',
        tokenBudget: 5000,
        searchOnly: true
      });

      expect(cfg.embeddingWeight).toBe(0.4);
      expect(cfg.maxSearchRounds).toBe(20);
    });

    it('should respect explicitly passed config over env', () => {
      process.env.AGENTIC_EMBEDDING_WEIGHT = '0.4';

      const cfg = buildRequiredConfig({
        searchMode: 'mixedRecall',
        tokenBudget: 5000,
        searchOnly: true,
        embeddingWeight: 0.7
      });

      expect(cfg.embeddingWeight).toBe(0.7);
    });
  });

  describe('DEFAULT_SEARCH_CONFIG — 引用 settings getter', () => {
    it('should reflect v27-A defaults via getter', () => {
      expect(DEFAULT_SEARCH_CONFIG.MAX_SEARCH_ROUNDS).toBe(50);
      expect(DEFAULT_SEARCH_CONFIG.MAX_TOOL_CALLS).toBe(100);
      expect(DEFAULT_SEARCH_CONFIG.EMBEDDING_WEIGHT).toBe(0.65);
      expect(DEFAULT_SEARCH_CONFIG.RERANK_TOP_K).toBe(50);
      // v30: RETRIEVE_LIMIT 回到 100（v29k 200 救 hit@50 但加重 reranker 长 list 注意力分散）
      expect(DEFAULT_SEARCH_CONFIG.RETRIEVE_LIMIT).toBe(100);
      expect(DEFAULT_SEARCH_CONFIG.SIMILARITY_THRESHOLD).toBe(0.0);
    });

    it('should reflect env override via getter', () => {
      process.env.AGENTIC_RERANK_TOP_K = '30';
      expect(DEFAULT_SEARCH_CONFIG.RERANK_TOP_K).toBe(30);
    });
  });

  describe('settings getters — 散落读取统一', () => {
    it('LLM_DRIVEN_* default to true, can be disabled via "false"', () => {
      expect(LLM_DRIVEN_REWRITE()).toBe(true);
      expect(LLM_DRIVEN_STOP()).toBe(true);
      expect(LLM_DRIVEN_SELECTOR()).toBe(true);

      process.env.AGENTIC_LLM_DRIVEN_REWRITE = 'false';
      process.env.AGENTIC_LLM_DRIVEN_STOP = 'false';
      process.env.AGENTIC_LLM_DRIVEN_SELECTOR = 'false';

      expect(LLM_DRIVEN_REWRITE()).toBe(false);
      expect(LLM_DRIVEN_STOP()).toBe(false);
      expect(LLM_DRIVEN_SELECTOR()).toBe(false);
    });

    it('L2_SCORING_MODE defaults to batch_listwise', () => {
      expect(L2_SCORING_MODE()).toBe('batch_listwise');

      process.env.AGENTIC_L2_SCORING_MODE = 'per_chunk';
      expect(L2_SCORING_MODE()).toBe('per_chunk');
    });

    it('BATCH_LLM_* carry v27-A values', () => {
      expect(BATCH_LLM_TIMEOUT_MS()).toBe(50000);
      expect(BATCH_LLM_MAX_CHUNKS()).toBe(20);

      process.env.AGENTIC_BATCH_LLM_TIMEOUT_MS = '10000';
      expect(BATCH_LLM_TIMEOUT_MS()).toBe(10000);
    });

    it('LLM_SELECTOR_MAX_CANDIDATES defaults to 50 (v27-A)', () => {
      expect(LLM_SELECTOR_MAX_CANDIDATES()).toBe(50);

      process.env.AGENTIC_LLM_SELECTOR_MAX_CANDIDATES = '30';
      expect(LLM_SELECTOR_MAX_CANDIDATES()).toBe(30);
    });

    it('retrieval params getters return v27-A + v29k defaults', () => {
      expect(MAX_SEARCH_ROUNDS()).toBe(50);
      expect(MAX_TOOL_CALLS()).toBe(100);
      expect(EMBEDDING_WEIGHT()).toBe(0.65);
      expect(SIMILARITY()).toBe(0.0);
      expect(RERANK_TOP_K()).toBe(50);
      // v30: 100（v29k 200 救 hit@50 但加重 reranker 长 list 注意力分散 → 回到 100）
      expect(RETRIEVE_LIMIT()).toBe(100);
    });
  });
});
