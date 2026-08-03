// src/skills/atomic/batch_llm_selector.ts
// B3: batch listwise LLM selector — 第 2 轮起启用
// 一次性把所有候选 chunk 喂给 LLM 做整体 listwise 排序，
// 比 per-chunk scoring 更准（chunk 间相互对比），但耗时高。
// fallback：解析失败/超时回退到 per-chunk scoring（由调用方处理）

import type { LLMProvider } from '../../ports/llm';
import type { ChunkItem } from '../../types/chunk';
import { buildBatchListwisePrompt } from '../../prompts/atomic/batch_llm_selector_prompts';
import { BATCH_LLM_MAX_CHUNKS, BATCH_LLM_TIMEOUT_MS } from '../../config/settings';
import { standardizeDocText } from '../../utils/synonym_standardize';
import { getLogger } from '../../utils/logger';

export interface BatchScoreResult {
  /** 按 LLM 排序后的 chunks（最相关在前） */
  rankedChunks: ChunkItem[];
  /** 是否成功（false 表示 fallback 到 per-chunk） */
  success: boolean;
  /** 失败原因（success=false 时） */
  error?: string;
}

/**
 * BatchLlmSelector — 一次性 listwise LLM 排序
 *
 * 与 per-chunk scoring 的对比：
 * - per-chunk: 每个 chunk 独立打分（0-10），无 chunk 间对比，~50ms × N
 * - listwise: 所有 chunk 一次性喂给 LLM，LLM 在 chunk 间对比后排序，~500ms 固定
 *
 * listwise 优势：精度更高（chunk 间相对排序），劣势：耗时固定 + chunk 数受 token 限制
 * 仅第 2 轮起启用（searchCount >= 2）：第 1 轮用 per-chunk 快速粗排，第 2 轮用 listwise 精排
 *
 * chunk 数上限：~20（token budget 限制，每个 chunk 截断 1500 字符）
 */
export class BatchLlmSelector {
  private llm: LLMProvider | undefined;
  private maxChunks = 20;
  private timeoutMs = 5000;

  initialize(llm: LLMProvider): void {
    this.llm = llm;
    this.maxChunks = BATCH_LLM_MAX_CHUNKS();
    // v27-A 验证有效值 50000（原默认 5000）——deepseek-v4-pro 漏跑 reasoning 时单次 ~3-5s，
    // 50 候选 listwise 实测 avg 4s，p90 8s，50000ms 留充足余量
    this.timeoutMs = BATCH_LLM_TIMEOUT_MS();
  }

  /**
   * listwise 排序所有 chunks
   * 失败时返回 success=false，调用方回退 per-chunk
   *
   * @param maxChunksOverride 可选，临时覆盖 this.maxChunks（路径 C 用 30，B3 默认 20）
   * @param resolvedQuery 分类器 LLM 重写的简洁自然语言问题（优先于 query 喂给 LLM）
   * @param analysis 分类器 LLM 输出的意图描述（注入 prompt 的 User Intent Analysis 段）
   *
   * 详见 .claude/design/agentic_search_listwise_query_semantic_fix.md
   */
  async scoreListwise(
    query: string,
    chunks: ChunkItem[],
    playbook: string,
    maxChunksOverride?: number,
    resolvedQuery?: string,
    analysis?: string,
    synonymDict?: Record<string, string[]>
  ): Promise<BatchScoreResult> {
    if (!this.llm) {
      return { rankedChunks: chunks, success: false, error: 'no LLM provider' };
    }
    if (chunks.length <= 1) {
      return { rankedChunks: chunks, success: true };
    }

    const effectiveMaxChunks = maxChunksOverride ?? this.maxChunks;
    // 路径 C 模式候选数更多（30 vs 默认 20），按比例放大 timeout
    const effectiveTimeout =
      maxChunksOverride && maxChunksOverride > this.maxChunks
        ? Math.round(this.timeoutMs * (maxChunksOverride / this.maxChunks))
        : this.timeoutMs;
    // 截断到 effectiveMaxChunks（按 rerankScore 降序取前 N）
    const candidates = [...chunks]
      .sort((a, b) => (b.rerankScore ?? b.score ?? 0) - (a.rerankScore ?? a.score ?? 0))
      .slice(0, effectiveMaxChunks);

    getLogger()?.debug(
      `[batch_llm] event=listwise_start chunks=${candidates.length} maxChunks=${effectiveMaxChunks} timeoutMs=${effectiveTimeout}`
    );

    // 双向标准化：listwise LLM 拿到的 chunk content 已用 synonymDict 替换 alias → standardTerm，
    // 与 query 侧（standardizeQueries + resolvedQuery）在同一标准化空间对齐。
    // 例：query "NGFW 5200" + chunk "ngaf 5200" → LLM 看到 query "NGFW 5200" + chunk "NGFW 5200"。
    // 仅用于 LLM 输入，不影响原 chunk.content（下游使用方仍看到原文本）。
    const hasSynonymDict = synonymDict && Object.keys(synonymDict).length > 0;
    const prompt = buildBatchListwisePrompt({
      query,
      chunks: candidates.map((c) => ({
        id: c.id,
        content: hasSynonymDict ? standardizeDocText(c.content, synonymDict!) : c.content
      })),
      playbook,
      resolvedQuery,
      analysis
    });

    const _llmStart = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), effectiveTimeout);

      const response = await Promise.race([
        this.llm.chat([{ role: 'user', content: prompt }], {
          temperature: 0,
          // LLM 输出 ["C1", "C2", ...] 编号格式。原 *8 公式（30 chunks→240、50→400）
          // 未考虑 deepseek-v4-pro 漏跑 reasoning 占用 32-130 tokens，实测 100 次中
          // 30 chunks truncated=32%、50 chunks truncated=15%。
          // 修复 v1: 固定下限 1000 + 每候选 20 tokens → 100 次测试 0% truncated
          // 修复 v2: 生产 325 case 实测 maxTokens=1000 仍有 62 次 truncated（reasoning 平均 600+ tokens）
          //   提高到 2000 + 每候选 40 tokens，覆盖 reasoning 1200 + content 800
          // 详见 .claude/design/v27_llm_debug_analysis_20260728.md
          maxTokens: Math.max(2000, candidates.length * 40)
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('batch_listwise timeout')), effectiveTimeout)
        )
      ]);

      clearTimeout(timeout);

      const content = (response as { content: string }).content.trim();
      const _llmElapsed = Date.now() - _llmStart;
      const rankedIds = this.parseRankedIds(content, candidates);

      if (rankedIds.length === 0) {
        // 解析失败时打印 LLM 原始输出前 200 字（截断，避免刷屏）
        getLogger()?.warn(
          `[batch_llm] event=listwise_parse_failed rawFirst200="${content.slice(0, 200).replace(/\n/g, ' ')}" chunks=${candidates.length} elapsed=${_llmElapsed}ms`
        );
        return {
          rankedChunks: candidates,
          success: false,
          error: 'failed to parse LLM output'
        };
      }

      // 按 LLM 排序的 id 顺序重排 chunks，未在列表中的 chunk 追加到末尾
      const idToChunk = new Map(candidates.map((c) => [c.id, c]));
      const ranked: ChunkItem[] = [];
      const seen = new Set<string>();
      for (const id of rankedIds) {
        const chunk = idToChunk.get(id);
        if (chunk && !seen.has(id)) {
          ranked.push(chunk);
          seen.add(id);
        }
      }
      // 追加未在列表中的 chunk（LLM 漏掉的）
      for (const c of candidates) {
        if (!seen.has(c.id)) ranked.push(c);
      }

      // 给排序后的 chunk 赋予 listwise_score（按位置降权，供后续合并）
      ranked.forEach((c, i) => {
        (c as ChunkItem & { listwise_score?: number }).listwise_score =
          1 - i / Math.max(ranked.length, 1);
      });

      getLogger()?.debug(
        `[batch_llm] event=listwise_done ranked=${rankedIds.length}/${candidates.length} elapsed=${_llmElapsed}ms`
      );

      // DEBUG-COMBO-PROBE: listwise_score 明细，供 combo 退化 case 验证用
      // 打印前 10 chunk 的 id / listwise_pos / listwise_score / rerankScore（原 chunk 上的）
      if (process.env.AGENTIC_DEBUG_COMBO_PROBE === 'true') {
        const topDump = ranked.slice(0, 10).map((c, i) => {
          const ls = (c as ChunkItem & { listwise_score?: number }).listwise_score ?? 0;
          const rr = c.rerankScore ?? c.score ?? 0;
          return `${i + 1}:${c.id.slice(-8)}(ls=${ls.toFixed(3)},rr=${rr.toFixed(3)})`;
        });
        getLogger()?.info(
          `[combo-probe] event=listwise_score_detail q="${query.slice(0, 40)}" top10=${topDump.join(' | ')}`
        );
      }

      return { rankedChunks: ranked, success: true };
    } catch (e) {
      const _llmElapsed = Date.now() - _llmStart;
      getLogger()?.warn(
        `[batch_llm] event=listwise_error error="${(e instanceof Error ? e.message : String(e)).slice(0, 100)}" chunks=${candidates.length} elapsed=${_llmElapsed}ms`
      );
      return {
        rankedChunks: chunks,
        success: false,
        error: e instanceof Error ? e.message : String(e)
      };
    }
  }

  /**
   * 解析 LLM 输出的 JSON array of chunk id strings
   * 容忍：markdown fences、前导文字、尾随文字
   */
  private parseRankedIds(content: string, candidates: ChunkItem[]): string[] {
    if (!content || typeof content !== 'string') return [];

    // 候选 chunk id 集合，用于过滤无效 id
    const validIds = new Set(candidates.map((c) => c.id));
    const candidateIdArr = candidates.map((c) => c.id);

    // 多策略解析，避免 LLM 输出格式不严格导致解析失败
    // 主路径：LLM 输出 ["C1", "C2", ...] 编号格式（prompt 已要求）
    // 兼容：LLM 偶尔输出真实 chunk id 或 [1, 2, 3] 数字格式
    const tryParse = (jsonStr: string): string[] => {
      try {
        const arr = JSON.parse(jsonStr);
        if (!Array.isArray(arr)) return [];
        const ids: string[] = [];
        for (const item of arr) {
          // "C1" / "C2" 编号格式（主路径，prompt 要求）
          if (typeof item === 'string') {
            const cIdxMatch = item.match(/^C(\d+)$/i);
            if (cIdxMatch) {
              const idx = parseInt(cIdxMatch[1], 10) - 1;
              if (idx >= 0 && idx < candidateIdArr.length) {
                ids.push(candidateIdArr[idx]);
              }
              continue;
            }
            // 直接是真实 chunk id（兼容旧 prompt 输出）
            if (validIds.has(item)) {
              ids.push(item);
              continue;
            }
            // 兜底：数字字符串 "1" / "2"（极少见，LLM 可能省略 C 前缀）
            const numMatch = item.match(/^(\d+)$/);
            if (numMatch) {
              const idx = parseInt(numMatch[1], 10) - 1;
              if (idx >= 0 && idx < candidateIdArr.length) {
                ids.push(candidateIdArr[idx]);
              }
            }
          } else if (typeof item === 'number') {
            // [1, 2, 3] 数字数组
            const idx = item - 1;
            if (idx >= 0 && idx < candidateIdArr.length) {
              ids.push(candidateIdArr[idx]);
            }
          }
        }
        return ids;
      } catch {
        return [];
      }
    };

    // 0. 兜底（被截断）：LLM 输出 ["C1", "C2", "C3   没闭合 ]
    //    直接用 regex 提取所有 C\d+ 编号，按出现顺序去重
    const extractLabels = (s: string): string[] => {
      const labelMatches = s.match(/C(\d+)/gi);
      if (!labelMatches) return [];
      const ids: string[] = [];
      const seen = new Set<number>();
      for (const m of labelMatches) {
        const idx = parseInt(m.match(/\d+/)![0], 10) - 1;
        if (idx >= 0 && idx < candidateIdArr.length && !seen.has(idx)) {
          ids.push(candidateIdArr[idx]);
          seen.add(idx);
        }
      }
      return ids;
    };

    // 1. 提取 ```json ... ``` 代码块（LLM 经常加 markdown fence）
    const codeBlock = content.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/i);
    if (codeBlock) {
      const ids = tryParse(codeBlock[1].trim());
      if (ids.length > 0) return ids;
    }

    // 2. 提取最后一个 JSON 数组（LLM 可能先输出解释，最后才给数组）
    //    用非贪婪 + lastIndex 优化，找最后一个完整 [...] 块
    const allArrays: string[] = [];
    let lastEnd = -1;
    while (true) {
      const start = content.indexOf('[', lastEnd + 1);
      if (start === -1) break;
      // 从 start 开始找匹配的 ]
      let depth = 0;
      let inString = false;
      let escape = false;
      let end = -1;
      for (let i = start; i < content.length; i++) {
        const ch = content[i];
        if (escape) {
          escape = false;
          continue;
        }
        if (ch === '\\') {
          escape = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;
        if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end === -1) break;
      allArrays.push(content.slice(start, end + 1));
      lastEnd = end;
    }
    // 从最后一个数组往前试，找到第一个能解析出非空 id 列表的
    for (let i = allArrays.length - 1; i >= 0; i--) {
      const ids = tryParse(allArrays[i]);
      if (ids.length > 0) return ids;
    }

    // 3. 兜底：LLM 输出被截断（maxTokens 不够）或格式不规范
    //    用 extractLabels 从内容中按出现顺序提取所有 C\d+ 编号，按出现顺序去重
    //    覆盖：
    //    - 数组没闭合 `]`：```json\n["C1", "C2", "C3   （被截断）
    //    - 非数组格式："C1, C3, C5" 或 "C1\nC2\nC3"
    //    - 编号带方括号：[C1], [C2]...
    const labelIds = extractLabels(content);
    if (labelIds.length > 0) return labelIds;

    return [];
  }
}
