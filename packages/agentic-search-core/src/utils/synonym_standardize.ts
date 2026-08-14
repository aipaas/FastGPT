// src/utils/synonym_standardize.ts
// 移植自 doc/standardize.py，对齐 0714 baseline 工作流的"近义词替换"插件逻辑。
//
// 0714 baseline 链路：
//   原始 query → [近义词替换插件]
//     ├─ 知识库搜索（datasetId=近义词库, fullTextRecall, similarity=0.4, limit=1000）
//     └─ 代码运行 standardize.py main(data, query):
//         word_dict = {std_word: [std_word, alias1, alias2, ...]}
//         resp, matched = replace_synonym_to_standard(query, word_dict)
//   → 标准化后的 query → [RolePlayRewriter] → keywords → [SearchBase] 检索
//
// 这里只实现核心算法 replace_synonym_to_standard，调用方负责拉取同义词条目。

export type SynonymDict = Record<string, string[]>;

export interface SynonymMatch {
  std_name: string;
  aliases: string;
}

export interface StandardizeResult {
  /** 标准化后的 query（query 中的别名替换为标准词） */
  resp: string;
  /** 命中的标准词 → 别名列表（逗号分隔，对齐 python main 的 matched_synonyms） */
  matched: Record<string, string>;
}

/**
 * 把 chunks（每个 chunk: q=标准词, a=逗号分隔的别名列表）转成 word_dict。
 * 对齐 python main() 的 word_dict 构造逻辑：
 *   word_dict[std_word] = unique([std_word, ...aliases, ...existing])
 *
 * v24: 过滤"通用短语 alias"——v23 发现近义词库有 11 条问题条目，
 * alias 是 "how to use" / "where to configure" 等通用英语短语，
 * 替换后把 query 污染为完全无关的长短语（如 "Function description..."）。
 * 过滤标准：alias 是 "how to / where / what is / how do / how does" 开头，
 * 或 alias 是 4+ 单词的通用英语短语（非专业术语）。
 */
const GENERIC_PHRASE_PREFIXES = [
  'how to',
  'where to',
  'where is',
  "where's",
  'what is',
  "what's",
  'how do',
  'how does',
  'how can',
  'how is',
  'why is',
  'why does',
  'why do'
];

function isGenericPhrase(alias: string): boolean {
  const lower = alias.toLowerCase().trim();
  if (lower.length === 0) return false;
  // 1. 前缀匹配
  for (const prefix of GENERIC_PHRASE_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  // 2. 4+ 单词且含通用动词（use/configure/set/create/see/find/check/get/do）
  const words = lower.split(/\s+/);
  if (words.length >= 4) {
    const genericVerbs = [
      'use',
      'configure',
      'set',
      'create',
      'see',
      'find',
      'check',
      'get',
      'do',
      'go',
      'make',
      'show'
    ];
    if (words.some((w) => genericVerbs.includes(w))) return true;
  }
  return false;
}

export function buildSynonymDictFromChunks(
  chunks: Array<{ q?: string; a?: string } | null | undefined>
): SynonymDict {
  const wordDict: SynonymDict = {};
  for (const item of chunks) {
    if (!item) continue;
    const stdWord = (item.q ?? '').trim();
    if (!stdWord) continue;
    const allAliases = (item.a ?? '')
      .split(/[，,]/)
      .map((a) => a.trim())
      .filter((a) => a.length > 0);
    if (allAliases.length === 0) continue;
    // v24: 过滤通用短语 alias
    const filteredAliases = allAliases.filter((a) => !isGenericPhrase(a));
    if (filteredAliases.length === 0) {
      // 所有 alias 都是通用短语 → 跳过这条（不替换比错误替换好）
      continue;
    }
    const merged = new Set<string>([stdWord, ...filteredAliases, ...(wordDict[stdWord] ?? [])]);
    wordDict[stdWord] = [...merged];
  }
  return wordDict;
}

/**
 * 同义词替换函数 —— 严格对齐 doc/standardize.py 的 replace_synonym_to_standard。
 *
 * 策略：
 * 1. 智能识别重叠匹配，避免 "NGFWNGFW" 问题
 * 2. 优先保留语义更完整的匹配（长匹配优先）
 * 3. 边界检查：允许数字/符号/连字符/下划线，不允许字母
 *    特别地，紧跟版本号（如 AFv1.2.3、AF1.2.3）的 alias 视为合法匹配
 * 4. 从后往前替换，避免位置错位
 * 5. 消除相邻重复的标准词
 */
export function replaceSynonymToStandard(text: string, synonyms: SynonymDict): StandardizeResult {
  const matched: Record<string, string> = {};
  if (!text || !synonyms) return { resp: text, matched };

  // 去重多余空格
  text = text.replace(/\s+/g, ' ');

  // 第一步：收集所有匹配
  const allMatches: Array<{
    start: number;
    end: number;
    alias: string;
    std_name: string;
    length: number;
    matched_text: string;
  }> = [];

  for (const [stdName, aliasList] of Object.entries(synonyms)) {
    for (const alias of aliasList) {
      if (!alias) continue;
      // 只确保前面不是字母数字（对齐 python: (?<!\w)）
      const pattern = new RegExp(`(?<!\\w)${escapeRegExp(alias)}`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const beforeChar = start > 0 ? text[start - 1] : ' ';
        const afterChar = end < text.length ? text[end] : ' ';
        const afterChars = end < text.length ? text.slice(end, end + 12) : ' ';
        // 跟随版本号：v1.2 / 1.2.3 / v1.2.3 等
        const isFollowVersion = /^[v]?\d{1,3}(\.\d{0,3}){0,2}/.test(afterChars);

        // 智能边界：允许数字/符号/连字符/短横线/下划线，不允许字母
        // 但跟随版本号时允许字母（如 AFv1.2.3 中 AF 后面紧跟 v1.2.3）
        const validBefore = !isAlpha(beforeChar);
        const validAfter = !isAlpha(afterChar) || isFollowVersion;

        if (validBefore && validAfter) {
          allMatches.push({
            start,
            end,
            alias,
            std_name: stdName,
            length: m[0].length,
            matched_text: m[0]
          });
        }
        // 避免零长度匹配死循环
        if (m[0].length === 0) pattern.lastIndex++;
      }
    }
  }

  if (allMatches.length === 0) return { resp: text, matched };

  // 第二步：按长度降序，优先处理长匹配
  allMatches.sort((a, b) => b.length - a.length);

  // 第三步：智能去重（重叠区间只保留一个）
  const finalMatches: typeof allMatches = [];
  const occupiedRanges: Array<[number, number]> = [];
  for (const match of allMatches) {
    const { start, end } = match;
    const hasOverlap = occupiedRanges.some(([os, oe]) => !(end <= os || start >= oe));
    if (!hasOverlap) {
      finalMatches.push(match);
      occupiedRanges.push([start, end]);
    }
  }

  // 第四步：相邻且指向同一标准词时，保留长的，跳过短的
  // 注意：python 这里依赖 final_matches 的当前顺序（按 length 降序）做相邻判断，
  // 但后续会按 start 重排，所以这里只做 "i 与 i-1 相邻且同标准词" 的过滤
  const filteredMatches: typeof allMatches = [];
  for (let i = 0; i < finalMatches.length; i++) {
    const match = finalMatches[i];
    let shouldSkip = false;
    if (i > 0) {
      const prev = finalMatches[i - 1];
      if (
        match.std_name === prev.std_name &&
        match.start === prev.end &&
        match.length <= prev.length
      ) {
        shouldSkip = true;
      }
    }
    if (!shouldSkip) filteredMatches.push(match);
  }

  // 第五步：从后往前替换
  filteredMatches.sort((a, b) => b.start - a.start);

  let result = text;
  for (const match of filteredMatches) {
    result = result.slice(0, match.start) + match.std_name + result.slice(match.end);
    matched[match.std_name] = (synonyms[match.std_name] ?? []).join(',');
  }

  // 消除相邻重复的标准词（如 "redundancy redundancy" → "redundancy"）
  // 对齐 python: rf"\b{...}\b\s*\b{...}\b" → 取第一个
  // BUGFIX 2026-08-13：python 原版无条件保留第一个词，会把"不同标准词相邻"误删
  // （如 "check restore the factory configuration" → "check"），导致替换结果丢失标准词。
  // 只有 p1===p2（真重复）时才取第一个；不同词则保留两者。
  const stdNames = Object.keys(synonyms).filter((s) => s.length > 0);
  if (stdNames.length > 0) {
    const pattern = new RegExp(
      `\\b(${stdNames.map(escapeRegExp).join('|')})\\b\\s*\\b(${stdNames
        .map(escapeRegExp)
        .join('|')})\\b`,
      'g'
    );
    result = result.replace(pattern, (_m, p1: string, p2: string) =>
      p1 === p2 ? p1 : `${p1} ${p2}`
    );
  }

  return { resp: result, matched };
}

// ---------- 工具函数 ----------

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAlpha(c: string): boolean {
  return /[a-zA-Z]/.test(c);
}

/**
 * 替换 doc 文本中的 alias 为 standardTerm。
 * 长 alias 优先匹配（避免 "Network Secure" → "NGFW" 在 "Network" 之前被替换）。
 * 简单全局替换（无边界检查），与 chunk_selector.ts 原实现一致。
 *
 * 用于 reranker 阶段对 chunk 内容做标准化，让 query 和 chunk 在同一标准化空间对齐。
 */
export function standardizeDocText(text: string, dict: SynonymDict): string {
  if (!dict || Object.keys(dict).length === 0) return text;
  const replacements: Array<{ alias: string; standard: string }> = [];
  for (const [standard, aliases] of Object.entries(dict)) {
    for (const alias of aliases) {
      const trimmed = alias.trim();
      if (trimmed.length > 0) replacements.push({ alias: trimmed, standard });
    }
  }
  replacements.sort((a, b) => b.alias.length - a.alias.length);
  let result = text;
  for (const { alias, standard } of replacements) {
    const regex = new RegExp(escapeRegExp(alias), 'gi');
    result = result.replace(regex, standard);
  }
  return result;
}

/**
 * Query-level synonym standardization using a pre-built synonymDict.
 *
 * Production path: `agenticSearch.ts` injects synonymDict via `agent.stream({synonymDict})`
 * → session.synonymDict is populated in runner.ts. This function reuses that dict
 * directly (no HTTP fetch), making it the canonical implementation for production.
 *
 * On empty dict or no matches, returns the original query unchanged.
 */
export function standardizeQueryWithDict(
  query: string,
  dict: SynonymDict,
  logger?: import('../ports/logger').Logger
): { standardized: string; matched: Record<string, string> } {
  if (!query) return { standardized: query, matched: {} };
  if (!dict || Object.keys(dict).length === 0) return { standardized: query, matched: {} };
  const { resp, matched } = replaceSynonymToStandard(query, dict);
  if (Object.keys(matched).length === 0) {
    logger?.debug?.('[standardize] no alias matched in dict, query unchanged');
  }
  return { standardized: resp, matched };
}

/**
 * R-8e P1: V2 standardize — preserve original alias + append standard term in parentheses.
 *
 * R-8d 报告 §7 case 025 退化根因：replaceSynonymToStandard 把 "firewall" 直接替换为 "NGFW"，
 * 丢失用户原词 BM25 锚点。V2 改为 "<alias> (<standard>)" 形式，让 BM25 同时命中 user 原词与
 * KB-canonical 标准词。例：query="reset the firewall" alias=firewall standard=NGFW
 *   v1: "reset the NGFW"
 *   v2: "reset the firewall (NGFW)"
 *
 * 不修改 chunk 侧（standardizeDocText）：chunk 没有"用户原词"概念，全部替换为标准词即可。
 * env: AGENTIC_R8E_STANDARDISE_V2=true 启用 V2；默认 v1（保持向后兼容）。
 */
export function replaceSynonymToStandardV2(text: string, synonyms: SynonymDict): StandardizeResult {
  const matched: Record<string, string> = {};
  if (!text || !synonyms) return { resp: text, matched };

  text = text.replace(/\s+/g, ' ');

  // 收集所有匹配（与 v1 相同的边界检查逻辑）
  const allMatches: Array<{
    start: number;
    end: number;
    alias: string;
    std_name: string;
    length: number;
    matched_text: string;
  }> = [];

  for (const [stdName, aliasList] of Object.entries(synonyms)) {
    for (const alias of aliasList) {
      if (!alias) continue;
      // 别名等于标准词时无需并列（v2 形式会变成 "NGFW (NGFW)" 噪音）
      if (alias.toLowerCase() === stdName.toLowerCase()) continue;
      const pattern = new RegExp(`(?<!\\w)${escapeRegExp(alias)}`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const beforeChar = start > 0 ? text[start - 1] : ' ';
        const afterChar = end < text.length ? text[end] : ' ';
        const afterChars = end < text.length ? text.slice(end, end + 12) : ' ';
        const isFollowVersion = /^[v]?\d{1,3}(\.\d{0,3}){0,2}/.test(afterChars);
        const validBefore = !isAlpha(beforeChar);
        const validAfter = !isAlpha(afterChar) || isFollowVersion;
        if (validBefore && validAfter) {
          allMatches.push({
            start,
            end,
            alias,
            std_name: stdName,
            length: m[0].length,
            matched_text: m[0]
          });
        }
        if (m[0].length === 0) pattern.lastIndex++;
      }
    }
  }

  if (allMatches.length === 0) return { resp: text, matched };

  // 智能去重（与 v1 一致）：长匹配优先，重叠区间只保留一个
  allMatches.sort((a, b) => b.length - a.length);
  const finalMatches: typeof allMatches = [];
  const occupiedRanges: Array<[number, number]> = [];
  for (const match of allMatches) {
    const { start, end } = match;
    const hasOverlap = occupiedRanges.some(([os, oe]) => !(end <= os || start >= oe));
    if (!hasOverlap) {
      finalMatches.push(match);
      occupiedRanges.push([start, end]);
    }
  }

  // 从后往前替换，避免位置错位
  finalMatches.sort((a, b) => b.start - a.start);

  let result = text;
  for (const match of finalMatches) {
    // v2 关键差异：保留 alias + 并列 standard，形式 "alias (standard)"
    const replacement = `${match.matched_text} (${match.std_name})`;
    result = result.slice(0, match.start) + replacement + result.slice(match.end);
    matched[match.std_name] = (synonyms[match.std_name] ?? []).join(',');
  }

  return { resp: result, matched };
}

/**
 * V2 版本的 standardizeQueryWithDict：通过 env 开关切换。
 * env AGENTIC_R8E_STANDARDISE_V2=true 时使用 V2（保留原词 + 标准词并列），
 * 默认 v1（直接替换）。
 */
export function standardizeQueryWithDictV2(
  query: string,
  dict: SynonymDict,
  logger?: import('../ports/logger').Logger
): { standardized: string; matched: Record<string, string> } {
  if (!query) return { standardized: query, matched: {} };
  if (!dict || Object.keys(dict).length === 0) return { standardized: query, matched: {} };
  const useV2 = process.env.AGENTIC_R8E_STANDARDISE_V2 === 'true';
  const { resp, matched } = useV2
    ? replaceSynonymToStandardV2(query, dict)
    : replaceSynonymToStandard(query, dict);
  if (Object.keys(matched).length === 0) {
    logger?.debug?.('[standardize] no alias matched in dict, query unchanged');
  }
  return { standardized: resp, matched };
}
