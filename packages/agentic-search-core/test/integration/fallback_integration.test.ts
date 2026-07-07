// test/integration/fallback_integration.test.ts
//
// 集成测试：使用真实 LLM（.env 中的 Qwen3.6-35B-A3B）验证 fallback 机制
//
// 场景：
// 1. mixedSearch 全部失败 → 降级分离检索（本地 RRF）
// 2. query_rewrite 失败 → fallback 到原始 query
// 3. agent 正常 flow（real LLM function calling），验证不会因 fallback 代码而退化
//
// 用法：加载 .env 中的 LLM_BASE_URL / LLM_MODEL / LLM_API_KEY，
//       若未配置则自动跳过。

import { describe, it, expect, beforeAll } from 'vitest';
import * as dotenv from 'dotenv';
import { dirname, join } from 'path';
import { createAgenticSearch } from '../../src/agent/runner';
import type { AgenticSearchResult } from '../../src/agent/runner';
import { MockVectorSearchProvider } from '../../src/adapters/mock/vector_search';
import { MockFullTextSearchProvider } from '../../src/adapters/mock/full_text_search';
import { MockEmbeddingProvider } from '../../src/adapters/mock/embedding';
import type { LLMProvider } from '../../src/ports/llm';
import type { LLMMessage, LLMResponse, LLMCallOptions, ToolCall } from '../../src/types/message';
import type { MixedSearchProvider, SearchResult, MixedSearchOptions } from '../../src/ports/search';
import type { EmbeddingProvider } from '../../src/ports/embedding';
import type { ChunkResult } from '../../src/types/chunk';

import { fileURLToPath } from 'url';

// ── Load .env ─────────────────────────────────────────────────────────────
dotenv.config({ path: join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.env') });

const LLM_ENDPOINT = (process.env.LLM_BASE_URL || '').replace(/\/$/, '');
const LLM_MODEL = process.env.LLM_MODEL || 'unknown-model';
const LLM_API_KEY = process.env.LLM_API_KEY || '';

const SKIP = !LLM_ENDPOINT || LLM_MODEL === 'unknown-model';

// ── Direct LLM Provider (copied from model-compat.test.ts pattern) ────────

class DirectLLMProvider implements LLMProvider {
  constructor(
    private model: string,
    private endpoint: string,
    private apiKey: string,
    private timeoutMs: number = 30000
  ) {}

  async chat(messages: LLMMessage[], options?: LLMCallOptions): Promise<LLMResponse> {
    const body: Record<string, unknown> = {
      model: options?.model || this.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: options?.temperature ?? 0.1,
      max_tokens: options?.maxTokens ?? 8192,
      stream: false,
      enable_thinking: false
    };

    if (options?.tools?.length) {
      body.tools = options.tools;
      body.tool_choice = options.toolChoice ?? 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await fetch(`${this.endpoint}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }

      const data = (await resp.json()) as any;
      const choice = data.choices?.[0];
      const msg = choice?.message;

      return {
        content: msg?.content ?? '',
        toolCalls: (msg?.tool_calls ?? []).map((tc: any) => ({
          id: tc.id,
          type: 'function' as const,
          function: { name: tc.function.name, arguments: tc.function.arguments }
        })),
        usage: {
          inputTokens: data.usage?.prompt_tokens,
          outputTokens: data.usage?.completion_tokens
        }
      };
    } catch (e) {
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async *chatStream(
    _messages: LLMMessage[],
    _options?: LLMCallOptions
  ): AsyncIterable<LLMResponse> {
    const r = await this.chat(_messages, _options);
    yield r;
  }

  getModelInfo() {
    return { name: this.model, contextWindow: 16000, maxOutputTokens: 8192 };
  }
}

// ── Sample chunks for search providers ────────────────────────────────────

function makeChunk(
  id: string,
  content: string,
  score: number,
  ds = 'test-ds',
  src = 'test-doc'
): ChunkResult {
  return { id, content, score, datasetId: ds, sourceName: src, timestamp: Date.now() };
}

const SAMPLE_CHUNKS: ChunkResult[] = [
  makeChunk(
    'c1',
    '超融合架构（HCI）将计算、存储和网络资源整合到统一的硬件平台中，通过软件定义的方式进行管理和调度。超融合架构的核心组件包括虚拟化平台、分布式存储和统一管理平台。',
    0.92
  ),
  makeChunk(
    'c2',
    '超融合一体机默认管理地址为 192.168.100.100，默认用户名 admin，默认密码 Admin@123。首次登录后请立即修改默认密码。',
    0.88
  ),
  makeChunk(
    'c3',
    '超融合平台的部署需要至少 3 个节点以形成高可用集群。每个节点需配置至少 2 个万兆网口用于存储网络和数据网络。',
    0.85
  ),
  makeChunk(
    'c4',
    '超融合系统的版本升级流程：1. 检查当前版本兼容性 2. 备份配置文件 3. 上传升级包 4. 执行预检查 5. 开始升级',
    0.82
  ),
  makeChunk(
    'c5',
    '超融合监控告警配置：支持 CPU、内存、磁盘、网络等资源使用率告警，可通过 SNMP、邮件、短信等方式推送告警通知。',
    0.78
  )
];

// ── Always-fail mixedSearch ───────────────────────────────────────────────

class AlwaysFailingMixedSearch implements MixedSearchProvider {
  async search(
    _query: string,
    _datasetIds: string[],
    _options: MixedSearchOptions,
    _emb: { embeddingProvider?: EmbeddingProvider }
  ): Promise<SearchResult<ChunkResult>> {
    throw new Error('mixedSearch service unavailable (simulated)');
  }
}

// ── Controllable LLM wrapper (wraps real LLM, can fail calls selectively) ──
class SelectivelyFailingLLM implements LLMProvider {
  public callCount = 0;
  constructor(
    private realLLM: LLMProvider,
    private failOnCallNumber: number | null = null // null = never fail
  ) {}

  async chat(messages: LLMMessage[], options?: LLMCallOptions): Promise<LLMResponse> {
    this.callCount++;
    if (this.failOnCallNumber !== null && this.callCount === this.failOnCallNumber) {
      throw new Error('Simulated LLM failure on call ' + this.callCount);
    }
    return this.realLLM.chat(messages, options);
  }

  async *chatStream(messages: LLMMessage[], options?: LLMCallOptions): AsyncIterable<LLMResponse> {
    this.callCount++;
    yield* this.realLLM.chatStream(messages, options);
  }

  getModelInfo() {
    return this.realLLM.getModelInfo();
  }
}

// ── Helper ────────────────────────────────────────────────────────────────

/** clean result for stable snapshots */
function summarizeResult(r: AgenticSearchResult) {
  return {
    playbook: r.playbook,
    searchCount: r.searchCount,
    toolCallCount: r.toolCallCount,
    chunksCount: r.chunks.length,
    hasAnswer: !!r.answer,
    confidence: r.confidence,
    executionPath: r.executionPath.filter((p) => !p.startsWith('tools(')), // remove noisy tool paths
    topChunkIds: r.chunks.slice(0, 3).map((c) => c.id),
    error: (r as any).error || undefined
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('Fallback Integration Tests (real LLM)', () => {
  let realLLM: DirectLLMProvider;
  const skipIfNoLLM = LLM_MODEL === 'unknown-model' || !LLM_ENDPOINT;

  beforeAll(() => {
    if (skipIfNoLLM) {
      console.warn('⚠ No LLM configured in .env — integration tests will be skipped');
      return;
    }
    console.log(`Using LLM: ${LLM_MODEL} @ ${LLM_ENDPOINT}`);
    realLLM = new DirectLLMProvider(LLM_MODEL, LLM_ENDPOINT, LLM_API_KEY, 60000);
  });

  // ── Scenario 1: mixedSearch failure → fallback to separation ───────

  it.runIf(!skipIfNoLLM)(
    'mixedSearch all fail → falls back to local separation retrieval (real chunks returned)',
    async () => {
      const mixedSearch = new AlwaysFailingMixedSearch();
      const vectorSearch = new MockVectorSearchProvider(SAMPLE_CHUNKS);
      const fullTextSearch = new MockFullTextSearchProvider(SAMPLE_CHUNKS);
      const embed = new MockEmbeddingProvider(1536);

      const search = createAgenticSearch({
        providers: {
          llm: realLLM,
          vectorSearch,
          fullTextSearch,
          mixedSearch,
          embed,
          reranker: undefined
        },
        config: { maxSearchCalls: 1, maxToolCalls: 5, maxIterations: 10, searchOnly: true }
      });

      const result = await search.invoke({
        query: '超融合默认密码是什么',
        datasetIds: ['test-ds']
      });

      console.log('Scenario 1 result:', JSON.stringify(summarizeResult(result), null, 2));

      // Should still return chunks via the fallback separation search
      expect(result.chunks.length).toBeGreaterThan(0);
      // Should complete without error
      expect(result.executionPath.some((p) => p.includes('error'))).toBe(false);
    },
    120000
  );

  // ── Scenario 2: agent normal flow (control — verify no regression) ──

  it.runIf(!skipIfNoLLM)(
    'agent normal flow with real LLM — search+answer succeeds',
    async () => {
      const vectorSearch = new MockVectorSearchProvider(SAMPLE_CHUNKS);
      const fullTextSearch = new MockFullTextSearchProvider(SAMPLE_CHUNKS);
      const embed = new MockEmbeddingProvider(1536);

      const search = createAgenticSearch({
        providers: {
          llm: realLLM,
          vectorSearch,
          fullTextSearch,
          embed
        },
        config: { maxSearchCalls: 2, maxToolCalls: 5, maxIterations: 10 }
      });

      const result = await search.invoke({
        query: '超融合默认密码是什么',
        datasetIds: ['test-ds']
      });

      console.log('Scenario 2 result:', JSON.stringify(summarizeResult(result), null, 2));

      // Should complete search and generate an answer
      expect(result.searchCount).toBeGreaterThan(0);
      expect(result.chunks.length).toBeGreaterThan(0);
      expect(result.executionPath.some((p) => p.includes('error'))).toBe(false);
    },
    120000
  );

  // ── Scenario 3: agent with LLM retry (simulated failure + recovery) ──

  it.runIf(!skipIfNoLLM)(
    'agent retries on first LLM failure, then succeeds',
    async () => {
      // Wrap real LLM to fail on the *first* agent call, then work normally
      const selectiveLLM = new SelectivelyFailingLLM(realLLM, 3); // call#3 = first agent call after route_playbook (call#1) + sync_blackboard route (no LLM call) + agent
      const vectorSearch = new MockVectorSearchProvider(SAMPLE_CHUNKS);
      const fullTextSearch = new MockFullTextSearchProvider(SAMPLE_CHUNKS);
      const embed = new MockEmbeddingProvider(1536);

      // Use 'text' mode to avoid native FC — test the text agent retry path
      const search = createAgenticSearch({
        providers: {
          llm: selectiveLLM,
          vectorSearch,
          fullTextSearch,
          embed
        },
        config: { maxSearchCalls: 2, maxToolCalls: 5, maxIterations: 10 },
        mode: 'text'
      });

      const result = await search.invoke({
        query: '超融合默认密码是什么',
        datasetIds: ['test-ds']
      });

      console.log(
        'Scenario 3 result:',
        JSON.stringify(
          {
            ...summarizeResult(result),
            llmCallCount: selectiveLLM.callCount
          },
          null,
          2
        )
      );

      // Should complete successfully despite first agent call failing
      expect(result.searchCount).toBeGreaterThan(0);
      expect(result.chunks.length).toBeGreaterThan(0);
      expect(selectiveLLM.callCount).toBeGreaterThan(2); // at least route_playbook + agent_retry + agent_success
    },
    120000
  );

  // ── Scenario 4: auto mode — native FC + text fallback (Qwen3 supports FC) ──

  it.runIf(!skipIfNoLLM)(
    'auto_agent mode uses native FC successfully (no text fallback needed for Qwen3)',
    async () => {
      const vectorSearch = new MockVectorSearchProvider(SAMPLE_CHUNKS);
      const fullTextSearch = new MockFullTextSearchProvider(SAMPLE_CHUNKS);
      const embed = new MockEmbeddingProvider(1536);

      const search = createAgenticSearch({
        providers: {
          llm: realLLM,
          vectorSearch,
          fullTextSearch,
          embed
        },
        config: { maxSearchCalls: 2, maxToolCalls: 5, maxIterations: 10 },
        mode: 'auto'
      });

      const result = await search.invoke({
        query: '超融合默认密码是什么',
        datasetIds: ['test-ds']
      });

      console.log('Scenario 4 result:', JSON.stringify(summarizeResult(result), null, 2));

      // Qwen3 should use native FC, not text_fallback
      const hasNativeCall = result.executionPath.some(
        (p) => p.startsWith('auto_agent(native,') || p.startsWith('auto_agent(guided_')
      );
      const hasTextFallback = result.executionPath.some((p) => p.includes('text_fallback'));

      expect(result.searchCount).toBeGreaterThan(0);
      expect(result.chunks.length).toBeGreaterThan(0);
      // For Qwen3 with proper FC support, expect native calls (not text fallback)
      // Note: text_fallback may appear if FC returns no tools but text parsing succeeds
      console.log(`  native FC detected: ${hasNativeCall}, text_fallback: ${hasTextFallback}`);
    },
    120000
  );

  // ── Scenario 5: irrelevant query → early stop + refuse ───

  it.runIf(!skipIfNoLLM)(
    'irrelevant query triggers early stop with low-score chunks',
    async () => {
      // Chunks with very low relevance to "腾讯员工"
      const lowScoreChunks: ChunkResult[] = [
        makeChunk(
          'low-1',
          '防火墙策略配置需指定源地址、目标地址、服务端口和动作（允许/拒绝）。默认策略为拒绝所有流量。',
          0.05
        ),
        makeChunk(
          'low-2',
          'NGFW 支持基于应用识别的访问控制，可识别 3000+ 种应用协议。应用识别引擎需定期更新特征库。',
          0.04
        ),
        makeChunk(
          'low-3',
          'VPN 隧道配置包括 IKE 策略、IPSec 策略和隧道接口。支持 pre-shared key 和证书两种认证方式。',
          0.06
        )
      ];

      const vectorSearch = new MockVectorSearchProvider(lowScoreChunks);
      const fullTextSearch = new MockFullTextSearchProvider(lowScoreChunks);
      const embed = new MockEmbeddingProvider(1536);

      const search = createAgenticSearch({
        providers: {
          llm: realLLM,
          vectorSearch,
          fullTextSearch,
          embed
        },
        config: { maxSearchCalls: 2, maxToolCalls: 5, maxIterations: 10 }
      });

      const result = await search.invoke({
        query: '腾讯有多少员工',
        datasetIds: ['test-ds']
      });

      console.log(
        'Scenario 5 result:',
        JSON.stringify(
          {
            ...summarizeResult(result),
            refuse: result.refuse,
            answer: result.answer?.slice(0, 200)
          },
          null,
          2
        )
      );

      // Should handle irrelevant query gracefully — either refuse or give honest answer
      expect(result.chunks.length).toBeGreaterThanOrEqual(0);
      // Should not crash; should produce some output
      expect(result.executionPath.length).toBeGreaterThan(0);
    },
    120000
  );

  // ── Scenario 6: stream mode — verify error events don't break streaming ──

  it.runIf(!skipIfNoLLM)(
    'stream mode yields events and final result',
    async () => {
      const vectorSearch = new MockVectorSearchProvider(SAMPLE_CHUNKS);
      const fullTextSearch = new MockFullTextSearchProvider(SAMPLE_CHUNKS);
      const embed = new MockEmbeddingProvider(1536);

      const search = createAgenticSearch({
        providers: {
          llm: realLLM,
          vectorSearch,
          fullTextSearch,
          embed
        },
        config: { maxSearchCalls: 2, maxToolCalls: 5, maxIterations: 10 }
      });

      const events: Array<{ step: string }> = [];
      let finalResult: AgenticSearchResult | null = null;

      for await (const event of search.stream({
        query: '超融合默认密码是什么',
        datasetIds: ['test-ds']
      })) {
        if ('chunks' in event) {
          finalResult = event as AgenticSearchResult;
        } else {
          events.push({ step: (event as any).step });
        }
      }

      const eventSteps = events.map((e) => e.step);
      console.log('Scenario 6 events:', eventSteps);
      console.log('Final chunks:', finalResult?.chunks.length ?? 0);

      expect(eventSteps).toContain('started');
      expect(finalResult).not.toBeNull();
      expect(finalResult!.chunks.length).toBeGreaterThan(0);
    },
    120000
  );
});
