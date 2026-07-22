// src/utils/lang_directive.ts
// LanguageTracker + buildLanguageConfig
// 职责：初始化语言默认值 + 运行时 per-search 语言反馈 + 异常检测

import type { ChunkItem } from '../types/chunk';
import { detectLang } from './lang';
import type { Logger } from '../ports/logger';

// ISO 639-1 → 语言名映射（覆盖 eld/small 支持的所有语种及显式检测的 CJK 语种）
const LANG_MAP: Partial<Record<string, { name: string; nativeName: string }>> = {
  af: { name: 'Afrikaans', nativeName: 'Afrikaans' },
  am: { name: 'Amharic', nativeName: 'አማርኛ' },
  ar: { name: 'Arabic', nativeName: 'اَلْعَرَبِيَّةُ' },
  az: { name: 'Azerbaijani', nativeName: 'azərbaycan dili' },
  be: { name: 'Belarusian', nativeName: 'беларуская мова' },
  bg: { name: 'Bulgarian', nativeName: 'български език' },
  bn: { name: 'Bengali', nativeName: 'বাংলা' },
  bs: { name: 'Bosnian', nativeName: 'bosanski jezik' },
  ca: { name: 'Catalan', nativeName: 'Català' },
  cs: { name: 'Czech', nativeName: 'čeština' },
  cy: { name: 'Welsh', nativeName: 'Cymraeg' },
  da: { name: 'Danish', nativeName: 'dansk' },
  de: { name: 'German', nativeName: 'Deutsch' },
  el: { name: 'Greek', nativeName: 'Ελληνικά' },
  en: { name: 'English', nativeName: 'English' },
  es: { name: 'Spanish', nativeName: 'Español' },
  et: { name: 'Estonian', nativeName: 'eesti' },
  eu: { name: 'Basque', nativeName: 'euskara' },
  fa: { name: 'Persian', nativeName: 'فارسی' },
  fi: { name: 'Finnish', nativeName: 'suomi' },
  fr: { name: 'French', nativeName: 'Français' },
  ga: { name: 'Irish', nativeName: 'Gaeilge' },
  gl: { name: 'Galician', nativeName: 'galego' },
  gu: { name: 'Gujarati', nativeName: 'ગુજરાતી' },
  he: { name: 'Hebrew', nativeName: 'עברית' },
  hi: { name: 'Hindi', nativeName: 'हिन्दी' },
  hr: { name: 'Croatian', nativeName: 'Hrvatski' },
  ht: { name: 'Haitian', nativeName: 'Kreyòl ayisyen' },
  hu: { name: 'Hungarian', nativeName: 'magyar' },
  hy: { name: 'Armenian', nativeName: 'Հայերեն' },
  id: { name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  is: { name: 'Icelandic', nativeName: 'Íslenska' },
  it: { name: 'Italian', nativeName: 'Italiano' },
  ja: { name: 'Japanese', nativeName: '日本語' },
  jv: { name: 'Javanese', nativeName: 'basa Jawa' },
  ka: { name: 'Georgian', nativeName: 'ქართული' },
  kk: { name: 'Kazakh', nativeName: 'қазақ тілі' },
  km: { name: 'Khmer', nativeName: 'ខេមរភាសា' },
  kn: { name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  ko: { name: 'Korean', nativeName: '한국어' },
  lt: { name: 'Lithuanian', nativeName: 'lietuvių kalba' },
  lv: { name: 'Latvian', nativeName: 'latviešu valoda' },
  mk: { name: 'Macedonian', nativeName: 'македонски јазик' },
  ml: { name: 'Malayalam', nativeName: 'മലയാളം' },
  mn: { name: 'Mongolian', nativeName: 'Монгол хэл' },
  mr: { name: 'Marathi', nativeName: 'मराठी' },
  ms: { name: 'Malay', nativeName: 'Bahasa Melayu' },
  mt: { name: 'Maltese', nativeName: 'Malti' },
  my: { name: 'Burmese', nativeName: 'ဗမာစာ' },
  ne: { name: 'Nepali', nativeName: 'नेपाली' },
  nl: { name: 'Dutch', nativeName: 'Nederlands' },
  no: { name: 'Norwegian', nativeName: 'Norsk' },
  pa: { name: 'Panjabi', nativeName: 'ਪੰਜਾਬੀ' },
  pl: { name: 'Polish', nativeName: 'Polski' },
  pt: { name: 'Portuguese', nativeName: 'Português' },
  ro: { name: 'Romanian', nativeName: 'Română' },
  ru: { name: 'Russian', nativeName: 'Русский' },
  si: { name: 'Sinhala', nativeName: 'සිංහල' },
  sk: { name: 'Slovak', nativeName: 'slovenčina' },
  sl: { name: 'Slovenian', nativeName: 'slovenščina' },
  sq: { name: 'Albanian', nativeName: 'Shqip' },
  sr: { name: 'Serbian', nativeName: 'српски језик' },
  su: { name: 'Sundanese', nativeName: 'Basa Sunda' },
  sv: { name: 'Swedish', nativeName: 'Svenska' },
  sw: { name: 'Swahili', nativeName: 'Kiswahili' },
  ta: { name: 'Tamil', nativeName: 'தமிழ்' },
  te: { name: 'Telugu', nativeName: 'తెలుగు' },
  th: { name: 'Thai', nativeName: 'ไทย' },
  tl: { name: 'Tagalog', nativeName: 'Wikang Tagalog' },
  tr: { name: 'Turkish', nativeName: 'Türkçe' },
  uk: { name: 'Ukrainian', nativeName: 'Українська' },
  ur: { name: 'Urdu', nativeName: 'اردو' },
  vi: { name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  zh: { name: 'Chinese', nativeName: '中文' },
  zu: { name: 'Zulu', nativeName: 'isiZulu' }
};

function langName(code: string): string {
  const entry = LANG_MAP[code];
  if (!entry) return code;
  if (entry.nativeName !== entry.name) return `${entry.name} (${entry.nativeName})`;
  return entry.name;
}

// ============================================================
// 类型
// ============================================================

export interface LanguageTrackerConfig {
  defaultLang: string;
  userLang: string;
  confidence: 'authoritative' | 'tentative' | 'fallback';
}

export interface LangGuidanceResult {
  /** 语言纠正消息。null = 无异常或已去重 */
  guidance: string | null;
  /** 是否应压制早停信号（⚡STOP/⚠️RELEVANCE WARNING） */
  suppressEarlyStop: boolean;
  /** 是否应注入 language-guidance 消息 */
  shouldPush: boolean;
}

interface LanguageRecord {
  query: string;
  queryLang: string;
  resultStats: Record<string, number>;
}

/** 权威默认阈值：主导语言占比超过此值 → L1 */
const AUTHORITATIVE_THRESHOLD = 0.7;
/** 非默认语言最小占比，低于此值不纳入多语言候选 */
const MIN_LANG_RATIO = 0.1;

// ============================================================
// buildLanguageConfig（纯函数，route_playbook 调用）
// ============================================================

/**
 * 从 DB 采样结果构建语言配置和 system prompt directive。
 * 不依赖 LanguageTracker 实例，可在 route_playbook 节点（无 ctx）中调用。
 *
 * 返回两个 directive 变体：
 * - directive: 完整版本，适用于搜索场景
 * - answerDirective: 仅回答语言约束，适用于 reformatting 等无需搜索的场景
 */
export function buildLanguageConfig(
  stats: Record<string, number> | null | undefined,
  userLang: string
): {
  directive: string;
  trackerConfig: LanguageTrackerConfig;
} {
  if (!stats) {
    return {
      directive: `No KB language data available. Start with user language ${langName(userLang)}. Adapt from search results.\nFinal answer MUST be in: ${langName(userLang)}`,
      trackerConfig: { defaultLang: userLang, userLang, confidence: 'fallback' }
    };
  }

  const entries = Object.entries(stats).filter(([, c]) => c > 0);
  if (entries.length === 0) {
    return {
      directive: `No KB language data available. Start with user language ${langName(userLang)}. Adapt from search results.\nFinal answer MUST be in: ${langName(userLang)}`,
      trackerConfig: { defaultLang: userLang, userLang, confidence: 'fallback' }
    };
  }

  const total = entries.reduce((s, [, c]) => s + c, 0);
  const sorted = entries.sort((a, b) => b[1] - a[1]);
  const [dominantLang, dominantCount] = sorted[0];
  const dominantRatio = dominantCount / total;

  if (dominantRatio > AUTHORITATIVE_THRESHOLD) {
    // L1: 权威默认
    const pct = (dominantRatio * 100).toFixed(0);
    const breakdown = sorted.map(([l, c]) => `${((c / total) * 100).toFixed(0)}% ${l}`).join(', ');
    const userHint =
      dominantLang !== userLang
        ? `User asked in ${langName(userLang)}. If ${langName(dominantLang)} queries return weak results, try ${langName(userLang)} queries.`
        : '';
    return {
      directive:
        `DEFAULT SEARCH LANGUAGE: ${langName(dominantLang)} (${pct}%: ${breakdown})\n` +
        `${userHint}Final answer MUST be in: ${langName(userLang)}`.trim(),
      trackerConfig: { defaultLang: dominantLang, userLang, confidence: 'authoritative' }
    };
  }

  // L2: 分布均匀
  const breakdown = sorted.map(([l, c]) => `${((c / total) * 100).toFixed(0)}% ${l}`).join(', ');
  const userHint =
    dominantLang !== userLang
      ? `User asked in ${langName(userLang)}. If ${langName(dominantLang)} queries return weak results, try ${langName(userLang)} queries.\n`
      : '';
  return {
    directive:
      `DEFAULT SEARCH LANGUAGE: ${langName(dominantLang)} (${breakdown})\n` +
      `${userHint}Final answer MUST be in: ${langName(userLang)}\n` +
      `Monitor results — if a topic returns non-${dominantLang} chunks, adapt.`,
    trackerConfig: { defaultLang: dominantLang, userLang, confidence: 'tentative' }
  };
}

/**
 * 返回 L2/L3 下应作为多语言探测目标的语言列表。
 * L1 authoritative → 空（不需要多语言探测）
 */
export function getTargetLanguages(
  config: LanguageTrackerConfig,
  stats?: Record<string, number> | null
): string[] {
  if (config.confidence === 'authoritative') return [];
  if (!stats) return [];
  const total = Object.values(stats).reduce((s, c) => s + c, 0);
  if (total === 0) return [];
  return Object.entries(stats)
    .filter(([l, c]) => l !== config.defaultLang && c / total >= MIN_LANG_RATIO)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2) // 最多 2 个额外目标语言
    .map(([l]) => l);
}

// ============================================================
// LanguageTracker（session 级追踪器）
// ============================================================

export class LanguageTracker {
  readonly defaultLang: string;
  readonly userLang: string;
  readonly confidence: 'authoritative' | 'tentative' | 'fallback';
  private records: LanguageRecord[] = [];
  private activeAnomaly: string | null = null;
  private logger?: Logger;

  constructor(config: LanguageTrackerConfig, logger?: Logger) {
    this.defaultLang = config.defaultLang;
    this.userLang = config.userLang;
    this.confidence = config.confidence;
    this.logger = logger;
  }

  /** 从 trackerConfig 创建实例（sync_blackboard 调用） */
  static fromConfig(config: LanguageTrackerConfig, logger?: Logger): LanguageTracker {
    return new LanguageTracker(config, logger);
  }

  /**
   * 记录一次搜索的语言反馈。
   * 调用时机：@search 返回 chunks 后、sub_query filter 前。
   * 使用 chunk 相关分数加权，避免噪声 dataset 的低分 chunk 干扰语言分布。
   */
  recordSearch(query: string, chunks: ChunkItem[]): void {
    const queryLang = detectLang(query);
    const resultStats: Record<string, number> = {};
    for (const c of chunks) {
      // L4: chunk 没显式声明 detectedLanguage 时标记为 'unknown'，
      // 不 fallback 到 detectLang(content) —— 短文本 detectLang 容易误判，
      // 用 unknown 标记可避免污染语言统计（测试 L134-140 期望此行为）。
      const lang = c.detectedLanguage || 'unknown';
      // 加权计数：高分 chunk 主导语言分布，噪声 dataset 的低分 chunk 权重低
      const weight = Math.max(c.rerankScore ?? c.score ?? 0, 0);
      resultStats[lang] = (resultStats[lang] || 0) + weight;
    }
    this.records.push({ query, queryLang, resultStats });
  }

  /**
   * 检测语言异常，生成条件性 guidance。
   *
   * 调用时机：sub_query filter 后（用 filter 后的 chunks 判断相关性）。
   */
  buildGuidance(filteredChunks: ChunkItem[]): LangGuidanceResult {
    if (this.records.length === 0) {
      return { guidance: null, suppressEarlyStop: false, shouldPush: false };
    }

    const last = this.records[this.records.length - 1];
    const resultDominant = this.getDominantLang(last.resultStats);

    // 计算相关性分数（跨语言检测和用户语言断连检测共用）
    const bestLLM = Math.max(
      ...filteredChunks
        .map((c) => c.llm_sub_query_score)
        .filter((s): s is number => s !== undefined),
      -Infinity
    );
    const bestRerank = Math.max(...filteredChunks.map((c) => c.rerankScore ?? c.score ?? 0), 0);

    const LLM_RELEVANT = 5;
    const RERANK_RELEVANT = 0.3;

    const isRelevant =
      (bestLLM !== -Infinity && bestLLM >= LLM_RELEVANT) || bestRerank >= RERANK_RELEVANT;

    // DEBUG
    const debugInfo = `queryLang=${last.queryLang} resultDominant=${resultDominant} defaultLang=${this.defaultLang} userLang=${this.userLang} bestLLM=${bestLLM} bestRerank=${bestRerank.toFixed(3)} isRel=${isRelevant} records=${this.records.length}`;
    return this._buildGuidanceInner(last, resultDominant, isRelevant, debugInfo);
  }

  private _buildGuidanceInner(
    last: LanguageRecord,
    resultDominant: string | null,
    isRelevant: boolean,
    debugInfo: string
  ): LangGuidanceResult {
    const log = (branch: string, result: LangGuidanceResult) => {
      this.logger?.debug(
        `[LanguageTracker] ${debugInfo} branch=${branch} → guidance=${result.guidance ? 'yes' : 'null'} suppress=${result.suppressEarlyStop} shouldPush=${result.shouldPush}`
      );
    };

    // 正常：搜索语言与返回主导语言一致；无法判断（语言未知）
    if (
      !resultDominant ||
      resultDominant === 'unknown' ||
      resultDominant === last.queryLang ||
      resultDominant === this.defaultLang
    ) {
      // 用户语言断连检测：搜索和结果都不是用户语言，且相关性弱
      if (
        resultDominant !== this.userLang &&
        last.queryLang !== this.userLang &&
        resultDominant !== 'unknown' &&
        !isRelevant
      ) {
        const userLangKey = `user-lang:${last.queryLang}`;
        if (this.activeAnomaly === userLangKey) {
          const result: LangGuidanceResult = {
            guidance: null,
            suppressEarlyStop: false,
            shouldPush: false
          };
          log('user-lang-dup', result);
          return result;
        }
        this.activeAnomaly = userLangKey;
        const result: LangGuidanceResult = {
          guidance:
            `⚠ LANGUAGE: Searches in ${langName(resultDominant!)} returned weak results. User asked in ${langName(this.userLang)}.\n` +
            `NEXT STEP: You MUST call @query_rewrite with strategy "translate_to ${this.userLang}" to search effectively.`,
          suppressEarlyStop: false,
          shouldPush: true
        };
        log('user-lang-disconnect', result);
        return result;
      }
      const result: LangGuidanceResult = {
        guidance: null,
        suppressEarlyStop: false,
        shouldPush: false
      };
      log('normal', result);
      return result;
    }

    // 语言不匹配 — 检查是否是跨语言 embedding 生效
    if (isRelevant) {
      const result: LangGuidanceResult = {
        guidance: null,
        suppressEarlyStop: false,
        shouldPush: false
      };
      log('cross-lingual-relevant', result);
      return result;
    }

    // 异常：语言不匹配且相关性低
    const anomalyKey = `${last.queryLang}→${resultDominant}`;
    if (this.activeAnomaly === anomalyKey) {
      const result: LangGuidanceResult = {
        guidance: null,
        suppressEarlyStop: true,
        shouldPush: false
      };
      log('anomaly-dup', result);
      return result;
    }

    this.activeAnomaly = anomalyKey;
    const result: LangGuidanceResult = {
      guidance:
        `⚠ LANGUAGE MISMATCH: Searched in ${langName(last.queryLang)} but results are mostly ${langName(resultDominant!)}.\n` +
        `NEXT STEP: You MUST call @query_rewrite to reformulate all queries in ${resultDominant}. Do NOT search again without rewording first.`,
      suppressEarlyStop: true,
      shouldPush: true
    };
    log('anomaly', result);
    return result;
  }

  clearAnomaly(): void {
    this.activeAnomaly = null;
  }

  getLastRecord(): LanguageRecord | undefined {
    return this.records[this.records.length - 1];
  }

  private getDominantLang(stats: Record<string, number>): string | null {
    const entries = Object.entries(stats).filter(([, c]) => c > 0);
    if (entries.length === 0) return null;
    return entries.sort((a, b) => b[1] - a[1])[0][0];
  }

  /**
   * 累积计算所有搜索记录中 KB 检索结果的主导语言（动态自适应）。
   * 用于 @query_rewrite 的语言指令：每轮改写的检索词应跟随 KB 实际主导语言。
   * 加权方式：每个 chunk 的权重 = rerankScore（recordSearch 时已加权）。
   * 累积所有 records，避免单次噪声影响。
   * 返回 null 表示尚无搜索结果（首轮改写前），此时应回退到 defaultLang。
   */
  getCurrentKbDominantLang(): string | null {
    const cumulative = this.getCumulativeLangStats();
    return this.getDominantLang(cumulative);
  }

  /**
   * 累积所有搜索记录的语言统计，返回加权计数 Map。
   * 内部 helper，被 getCurrentKbDominantLang 和 getLanguageDirective 共用。
   */
  private getCumulativeLangStats(): Record<string, number> {
    const cumulative: Record<string, number> = {};
    for (const rec of this.records) {
      for (const [lang, weight] of Object.entries(rec.resultStats)) {
        if (weight > 0) cumulative[lang] = (cumulative[lang] || 0) + weight;
      }
    }
    return cumulative;
  }

  /**
   * 按 KB 检索结果的语言集中度分档生成 @query_rewrite 的 languageDirective。
   *
   * 分档逻辑（避免一刀切翻译丢失术语精度）：
   *   - 首轮（无搜索结果）：回退到 defaultLang vs queryLang，若不同则软提示
   *   - 集中度高（dominant 占比 > 70%）：强制翻译到 dominantLang
   *   - 集中度中（50-70%）：软提示，建议生成 dominantLang + userLang 双语 queries
   *   - 集中度低（< 50%，多语种 KB）：不注入 directive，让 LLM 自行决定
   *   - dominantLang === queryLang：不注入（同语言无需翻译）
   *
   * 输入到 agenticSearch 的 query 已被前序 RolePlayRewriter 改写适配 KB，
   * 此 directive 仅作"补充提示"，不强求翻译——避免二次翻译丢术语。
   */
  getLanguageDirective(queryLang: string): string | undefined {
    if (this.records.length === 0) {
      // 首轮：用 defaultLang（启动探测的 KB 默认语言），软提示
      const dominant = this.defaultLang;
      if (dominant === queryLang || dominant === 'unknown') return undefined;
      return `KB documents are primarily in "${dominant}". You MAY generate some queries in "${dominant}" to maximize recall, but keep the original terminology precision. Preserve specific identifiers (version numbers, product names, error codes) — do not over-translate them.`;
    }

    const cumulative = this.getCumulativeLangStats();
    const entries = Object.entries(cumulative).filter(([, c]) => c > 0);
    if (entries.length === 0) return undefined;
    const total = entries.reduce((s, [, c]) => s + c, 0);
    entries.sort((a, b) => b[1] - a[1]);
    const [dominantLang, dominantCount] = entries[0];
    const dominantRatio = dominantCount / total;

    // 同语言或语言未知，不注入
    if (dominantLang === queryLang || dominantLang === 'unknown') return undefined;

    if (dominantRatio > 0.7) {
      // 集中度高：强制翻译到 dominantLang，但保留术语精度提醒
      return `KB documents are primarily in "${dominantLang}" (${(dominantRatio * 100).toFixed(0)}% of retrieved chunks). Generate queries in "${dominantLang}" to maximize retrieval recall. The user asked in "${queryLang}" — translate the search intent to "${dominantLang}" queries that match how KB documents are written. Preserve specific identifiers (version numbers, product names, error codes) — do not paraphrase them.`;
    }

    if (dominantRatio >= 0.5) {
      // 集中度中：软提示，建议双语 queries
      const secondLang = entries[1]?.[0];
      const hint =
        secondLang && secondLang !== queryLang
          ? ` Include "${queryLang}" queries too since KB also contains ${langName(secondLang)} content.`
          : '';
      return `KB documents are mostly in "${dominantLang}" (${(dominantRatio * 100).toFixed(0)}%) but also contain other languages. Generate queries primarily in "${dominantLang}", with some "${queryLang}" queries to cover multilingual chunks.${hint} Preserve specific identifiers (version numbers, product names).`;
    }

    // 集中度低（< 50%）：KB 多语种，不强制翻译，让 LLM 自行决定
    return undefined;
  }
}
