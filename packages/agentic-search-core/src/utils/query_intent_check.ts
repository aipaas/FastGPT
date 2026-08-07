// src/utils/query_intent_check.ts
// Query intent preservation check: algorithmic fallback for query rewrite drift.
//
// 当 classifier / roleplayRefine 的 resolvedQuery / rewrittenQuery 丢失了 user query 的核心内容词时,
// 说明 chunks 内容词污染了 query 改写 (drift), 回退到 user query 仅做术语标准化。
//
// 判据: user query 核心内容词在 rewritten 中的覆盖率 < 阈值时触发回退。
// 覆盖率 = |user_content_tokens ∩ rewritten_tokens (含子串匹配)| / |user_content_tokens|
//
// Env:
//   AGENTIC_USE_INTENT_CHECK=true   启用 (默认 disabled)
//   AGENTIC_INTENT_CHECK_THRESHOLD=0.6  覆盖率阈值, 低于此值触发回退 (default 0.6)
//
// 失败 / disabled: 返回 { passed: true, ... }, 不触发回退。

import { jiebaSplit } from './jieba';
import { detectLang } from './lang';
import type { Logger } from '../ports/logger';

const EN_STOPWORDS = new Set([
  // articles
  'a',
  'an',
  'the',
  // question / how-to verbs
  'how',
  'to',
  'do',
  'does',
  'is',
  'are',
  'can',
  'could',
  'would',
  'should',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'when',
  'where',
  'why',
  // auxiliaries / modals / common verbs that don't carry query intent
  'give',
  'me',
  'show',
  'tell',
  'help',
  'please',
  'want',
  'need',
  'about',
  // prepositions / short function words (incl. vbg-form like 'using')
  'of',
  'in',
  'on',
  'at',
  'for',
  'with',
  'by',
  'as',
  'from',
  'into',
  'onto',
  'using',
  'via',
  'through',
  'over',
  'under',
  'between',
  'within',
  'without',
  'and',
  'or',
  'but',
  'not',
  'so',
  'yet',
  // pronouns
  'i',
  'you',
  'he',
  'she',
  'it',
  'we',
  'they',
  'me',
  'him',
  'her',
  'us',
  'them',
  'my',
  'your',
  'his',
  'its',
  'our',
  'their',
  'this',
  'that',
  'these',
  'those',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  // conjunctions
  'if',
  'then',
  'else',
  // modal
  'will',
  'shall',
  'may',
  'might',
  'must'
]);

// Spanish stop words (for cases like "como usar libre nms para monitorear el firewall")
const ES_STOPWORDS = new Set([
  'como',
  'usar',
  'para',
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'de',
  'del',
  'al',
  'en',
  'y',
  'o',
  'que',
  'se',
  'su',
  'sus',
  'lo',
  'le',
  'les',
  'por',
  'con',
  'sin',
  'sobre',
  'entre',
  'desde',
  'hasta',
  'hacia',
  'es',
  'son',
  'fue',
  'era',
  'ser',
  'estar',
  'está',
  'están',
  'puede',
  'pueden',
  'debo',
  'debe',
  'deben',
  'mi',
  'mis',
  'tu',
  'tus',
  'yo',
  'tú',
  'él',
  'ella',
  'ellos',
  'ellas',
  'nosotros',
  'ellos',
  'qué',
  'cuál',
  'cuáles',
  'quién',
  'quiénes',
  'dónde',
  'cuándo',
  'por qué',
  'cómo',
  'este',
  'esta',
  'estos',
  'estas',
  'ese',
  'esa',
  'esos',
  'esas',
  'aquel',
  'aquella'
]);

// Chinese stop words (single char + common particles)
const ZH_STOPWORDS = new Set([
  '的',
  '了',
  '是',
  '在',
  '和',
  '与',
  '或',
  '也',
  '都',
  '及',
  '等',
  '怎',
  '怎么',
  '怎样',
  '如何',
  '哪',
  '哪里',
  '哪个',
  '哪些',
  '什么',
  '为',
  '为什么',
  '是不是',
  '能不能',
  '可以',
  '请',
  '请问',
  '把',
  '被',
  '让',
  '给',
  '跟',
  '对',
  '向',
  '从',
  '由',
  '于',
  '我',
  '你',
  '他',
  '她',
  '它',
  '我们',
  '你们',
  '他们',
  '它们',
  '这',
  '那',
  '这个',
  '那个',
  '这些',
  '那些',
  '一',
  '一个',
  '一些',
  '一种',
  '上',
  '下',
  '中',
  '里',
  '外',
  '有',
  '没有',
  '无',
  '不',
  '非',
  '未',
  '别',
  '莫',
  '要',
  '想',
  '需要',
  '希望',
  '应该',
  '个',
  '只',
  '条',
  '本',
  '该',
  '此',
  '其'
]);

/** Token classification: keep content tokens, drop stop words / pure punctuation / very short tokens. */
function isContentToken(token: string, lang: string): boolean {
  const t = token.trim();
  if (!t) return false;
  // pure punctuation or numeric only → drop
  if (/^[^\w\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]+$/.test(t)) return false;
  // version-like / numeric → keep as anchor (e.g. "8.0.47", "v3.6", "NGAF")
  if (/[a-z]/i.test(t) && /\d/.test(t)) return true;
  if (/^\d+(\.\d+)+$/.test(t)) return true; // version "8.0.47"
  if (/^\d+$/.test(t)) return false; // pure number like "7" → drop (not anchor)
  if (lang === 'zh') {
    if (ZH_STOPWORDS.has(t)) return false;
    return t.length >= 1; // Chinese single-char tokens are valid content
  }
  // English / latin: drop if stopword or length < 2 (covers 'a', 'I', etc.)
  const lower = t.toLowerCase();
  if (EN_STOPWORDS.has(lower)) return false;
  if (lang === 'es' && ES_STOPWORDS.has(lower)) return false;
  return t.length >= 2;
}

/** Lowercase + strip simple punctuation around tokens. */
function normalizeToken(t: string): string {
  return t
    .toLowerCase()
    .replace(
      /^[^\w\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]+|[^\w\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]+$/g,
      ''
    );
}

/** Tokenize a query/string into content tokens (no stop words). */
export function extractContentTokens(text: string, lang?: string): string[] {
  if (!text) return [];
  const detected = lang ?? detectLang(text);
  if (detected === 'zh') {
    const tokens = jiebaSplit(text).split(/\s+/).map(normalizeToken).filter(Boolean);
    return tokens.filter((t) => isContentToken(t, 'zh'));
  }
  // English / latin: split on whitespace + punctuation, normalize, drop stopwords
  const raw = text
    .replace(/[?,.;:!"'`(){}\[\]<>\-_/\\|*&#@+=~]+/g, ' ')
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean);
  return raw.filter((t) => isContentToken(t, detected));
}

/** Loose token match: equality, prefix containment (recover ↔ recovery), or
 * substring containment for compound tokens (nms ↔ librenms). */
function tokenMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  // exact case-insensitive
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la.length >= 3 && lb.length >= 3) {
    // prefix containment: "recover" is prefix of "recovery" or vice versa (handle morphological variants)
    if (la.startsWith(lb) || lb.startsWith(la)) return true;
    // substring containment: short token embedded in compound token (e.g. "nms" in "librenms")
    // only when one token is substantially longer (compound) and the other is a recognizable subword
    if (la.length >= 6 && la.includes(lb)) return true;
    if (lb.length >= 6 && lb.includes(la)) return true;
  }
  return false;
}

export interface IntentCheckResult {
  /** true = keep resolvedQuery, false = fallback to user query */
  passed: boolean;
  coverage: number;
  userTokens: string[];
  resolvedTokens: string[];
  matchedUserTokens: string[];
  missingUserTokens: string[];
  fallbackReason?: string;
}

/**
 * Check whether resolvedQuery preserves user query's core content tokens.
 *
 * Returns passed=false when coverage < threshold (default 0.5).
 * Caller decides how to apply fallback (e.g. use original user query).
 */
export function checkQueryIntent(
  userQuery: string,
  resolvedQuery: string,
  options?: { threshold?: number; logger?: Logger }
): IntentCheckResult {
  const threshold = options?.threshold ?? Number(process.env.AGENTIC_INTENT_CHECK_THRESHOLD ?? 0.6);
  const logger = options?.logger;

  if (!userQuery || !resolvedQuery) {
    return {
      passed: true,
      coverage: 1,
      userTokens: [],
      resolvedTokens: [],
      matchedUserTokens: [],
      missingUserTokens: []
    };
  }

  const userTokens = extractContentTokens(userQuery);
  const resolvedTokens = extractContentTokens(resolvedQuery);

  if (userTokens.length === 0) {
    return {
      passed: true,
      coverage: 1,
      userTokens,
      resolvedTokens,
      matchedUserTokens: [],
      missingUserTokens: []
    };
  }

  const matched: string[] = [];
  const missing: string[] = [];
  for (const ut of userTokens) {
    const hit = resolvedTokens.some((rt) => tokenMatch(ut, rt));
    if (hit) matched.push(ut);
    else missing.push(ut);
  }
  const coverage = matched.length / userTokens.length;
  const passed = coverage >= threshold;

  logger?.debug?.(
    `[intent-check] coverage=${coverage.toFixed(2)} threshold=${threshold} matched=${matched.join(',')} missing=${missing.join(',')}`
  );

  return {
    passed,
    coverage,
    userTokens,
    resolvedTokens,
    matchedUserTokens: matched,
    missingUserTokens: missing,
    fallbackReason: passed ? undefined : `coverage ${coverage.toFixed(2)} < threshold ${threshold}`
  };
}

/** Whether intent check is enabled via env. */
export function isIntentCheckEnabled(): boolean {
  return process.env.AGENTIC_USE_INTENT_CHECK === 'true';
}
