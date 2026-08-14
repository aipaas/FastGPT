// src/agent/domain_analyzer.ts
// R-6: Domain Specialist Analyzer — 与 classifier 并行的独立 LLM 调用，专做 domain 推断。
// 输出自然语言身份句（如 "深信服 NGAF 防火墙 SSL 解密配置专家"）+ KB-canonical 术语列表，
// 给 roleplayRefine 做 persona 锚定用。
// 失败/未启用时返回空字符串，roleplayRefine 退化为无 persona 句模式。
// 详见 .claude/design/agentic_search_r6_classifier_persona_design_20260811.md §2.3

import { detectLang } from '../utils/lang';
import { buildLanguageConfig } from '../utils/lang_directive';
import { parseJSON } from '../utils/json_parser';
import { buildDomainAnalyzerPrompt } from '../utils/prompt_loader';
import { buildSynonymDictSummary } from './roleplay_rewriter';
import { standardizeQueryWithDict } from '../utils/synonym_standardize';
import { extractChatHistoryInfo } from '../utils/compression';
import type { RequestSession } from './session';

export interface DomainAnalyzerResult {
  /** 自然语言身份句 ≤50 字符（如 "深信服 NGAF 防火墙 SSL 解密配置专家"）。
   *  类似 G5c "深信服产品专家"，但更具体（含子领域）。
   *  失败时返回空字符串，roleplayRefine 退化为无 persona 句模式。 */
  domain: string;
  /** practitioner canonical 术语列表，逗号分隔（如 "NGAF, SSL decryption, TLS 1.0, ssl-version, cipher suite"）。
   *  从 preRetrieval chunks 抽取（chunks override internalized knowledge）。 */
  domainContext: string;
  /** 推断说明 ≤80 tokens。解释为什么推断这个 domain、术语列表来源。供日志/debug。 */
  domainAnalysis: string;
  /** R-6b probe-only：仅在 AGENTIC_DOMAIN_ANALYZER_PROBE_DUMP=true 时填充。
   *  生产路径不读取此字段。供 bin/_domain_analyzer_probe.ts 验证 7 字段结构化输出 +
   *  代码层校验逻辑。 */
  debug?: {
    rawResponse: string;
    parsed: {
      vendor: string;
      product: string;
      sub_module: string;
      specialist_role: string;
      speculative: boolean;
      domain_context: string;
      domain_analysis: string;
    };
    normalized: {
      vendor: string;
      product: string;
      sub_module: string;
      specialist_role: string;
      speculative: boolean;
      abstract_hit: boolean;
      non_speculative_product_in_source: boolean;
      non_speculative_vendor_in_source: boolean;
      max_len: number;
    };
  };
}

/**
 * R-6: 调用 LLM 推断 domain 身份句 + KB-canonical 术语列表。
 * 与 classifier 并行（runner.ts Promise.all）。
 * 失败时返回空字符串，roleplayRefine 退化为无 persona 句模式（与 R-6 之前的 G5A baseline 等效）。
 *
 * Env:
 *   AGENTIC_USE_DOMAIN_ANALYZER=true  enable (default: disabled)
 */
export async function analyzeDomain(session: RequestSession): Promise<DomainAnalyzerResult> {
  const { question, chatHistory, priorContext, providers } = session;
  const llm = providers.llm;
  const lang = detectLang(question);
  const { trackerConfig } = buildLanguageConfig(session.initialLanguageStats, lang);
  const queriesLang = trackerConfig.defaultLang;

  // Extract chat history summary (与 classifier 同口径)
  const historySummary = chatHistory.length > 0 ? extractChatHistoryInfo(chatHistory) : null;
  if (historySummary) {
    session.previousTopics = historySummary.previousTopics ?? [];
    session.previousPlaybooks = historySummary.previousPlaybooks ?? [];
    session.chatEntities = historySummary.entities ?? [];
  }

  try {
    // Build KB language stats (与 classifier 同口径)
    const stats = session.initialLanguageStats;
    let kbLangStats: { confidence: string; breakdown: string } | undefined;
    if (stats && Object.keys(stats).length > 0) {
      const total = Object.values(stats).reduce((s, c) => s + c, 0);
      if (total > 0) {
        kbLangStats = {
          confidence: trackerConfig.confidence,
          breakdown: Object.entries(stats)
            .filter(([, c]) => c > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([l, c]) => `${Math.round((c / total) * 100)}% ${l}`)
            .join(', ')
        };
      }
    }

    const prompt = buildDomainAnalyzerPrompt({
      question,
      lang,
      queriesLang,
      summary: historySummary,
      priorContext: priorContext || '',
      kbLangStats,
      preRetrievalChunks: session.preRetrievalChunks,
      synonymDictSummary: buildSynonymDictSummary(session.synonymDict || {}),
      userDomainContext: session.domainContext
    });

    const _t0 = Date.now();
    // 禁用 thinking（结构化 JSON 输出不需要思考，thinking 会引入推理噪声/超时），
    // 并强制 response_format=json_object 保证输出是 JSON（对齐 roleplay_rewriter）。
    const response = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.3,
      maxTokens: 512,
      enableThinking: false,
      extra: {
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: 'json_object' }
      }
    });
    const _elapsed = Date.now() - _t0;
    session.logger?.info(
      `[domainAnalyzer] event=llm_done elapsed=${_elapsed}ms ` +
        `question="${question}" lang=${lang} queriesLang=${queriesLang} ` +
        `promptLen=${prompt.length} responseLen=${response.content.length}`
    );
    session.logger?.debug(`[domainAnalyzer] event=response_full\n${response.content}`);

    const parsed = parseJSON(response.content);
    if (!parsed) throw new Error('Empty domainAnalyzer response');

    // R-6b: 解析 7 个结构化字段（vendor/product/sub_module/specialist_role/speculative/domain_context/domain_analysis）
    // 详见 .claude/design/agentic_search_r6b_domain_analyzer_optimization_design_20260811.md §2.4
    const data = parsed as Record<string, unknown>;
    const vendor = typeof data.vendor === 'string' ? data.vendor.trim() : '';
    const product = typeof data.product === 'string' ? data.product.trim() : '';
    const subModule =
      typeof data.sub_module === 'string'
        ? (data.sub_module as string).trim()
        : typeof data.subModule === 'string'
          ? (data.subModule as string).trim()
          : '';
    const specialistRole =
      typeof data.specialist_role === 'string'
        ? (data.specialist_role as string).trim()
        : typeof data.specialistRole === 'string'
          ? (data.specialistRole as string).trim()
          : '';
    const speculative = data.speculative === true || data.speculative === 'true';
    const domainContext =
      typeof data.domain_context === 'string'
        ? (data.domain_context as string).trim()
        : typeof data.domainContext === 'string'
          ? (data.domainContext as string).trim()
          : '';
    const domainAnalysis =
      typeof data.domain_analysis === 'string'
        ? (data.domain_analysis as string).trim()
        : typeof data.domainAnalysis === 'string'
          ? (data.domainAnalysis as string).trim()
          : '';
    // LLM 置信度（R-8f）：代码层拦截按置信度分级，避免误杀 LLM 的推理结果。
    // high = 产品/厂商在 chunks 或用户问题中显式出现 → 完全信任，跳过出现性校验；
    // medium = 强 cue 推理 → 仅做抽象词黑名单校验；
    // low = 弱推理 → 出现性校验兜底（防幻觉）。
    // 详见 .claude/design/agentic_search_catchup_g5clean_stage_report_20260813.md
    const confidence =
      typeof data.confidence === 'string' ? (data.confidence as string).trim().toLowerCase() : '';
    const trustLLM = confidence === 'high';

    // R-6b §2.4 Step 2: 通用抽象词黑名单（18 个跨域结构性词，与具体产品/厂商无关）
    const ABSTRACT_CATEGORY_WORDS = new Set([
      'configuration',
      'management',
      'monitoring',
      'operations',
      'network',
      'security',
      'infrastructure',
      'cloud',
      'gateway',
      'firewall',
      'system',
      'product',
      'solution',
      'service',
      'platform',
      'application',
      'integration',
      'deployment',
      'administration'
    ]);

    // R-6b §2.4 Step 3: 语言方向一致性校验 — specialist_role 必须跟随 queriesLang 的语言方向
    // 通用化（零领域枚举）：不枚举/不强制任何具体角色词（旧版强制"专家/工程师/specialist/engineer"四选一，
    // 会杀死医疗"药师"、化妆品"配方师"等各行业正确角色）。
    // 只保证语言方向：queriesLang=zh 时角色词必须是中文，queriesLang=en 时必须是英文。
    // 详见 .claude/design/agentic_search_domain_prompt_optimization_design_20260812.md §4.2-3
    const CJK_ROLE_RE = /[一-鿿぀-ヿ가-힯]/;
    const ASCII_ROLE_RE = /[a-zA-Z]{2,}/;
    let normalizedSpecialist = specialistRole;
    if (queriesLang === 'zh' && !CJK_ROLE_RE.test(specialistRole)) {
      session.logger?.warn(
        `[domainAnalyzer] specialist_role "${specialistRole}" not Chinese, clearing (queriesLang=zh).`
      );
      normalizedSpecialist = '';
    } else if (queriesLang === 'en' && !ASCII_ROLE_RE.test(specialistRole)) {
      session.logger?.warn(
        `[domainAnalyzer] specialist_role "${specialistRole}" not English, clearing (queriesLang=en).`
      );
      normalizedSpecialist = '';
    }

    // R-6b §2.4 Step 4: 通用抽象词黑名单校验 — product 是否完全由抽象类别词组成
    // R-8f：confidence=high 时信任 LLM（显式出现的产品名），跳过黑名单硬拦截；
    // medium/low 时黑名单校验保留（抽象类别词不该是产品名）。
    let normalizedProduct = product;
    let abstractHit = false;
    if (product && !trustLLM) {
      const productWords = product
        .toLowerCase()
        .split(/[\s\-_/]+/)
        .filter(Boolean);
      const isAbstractProduct =
        productWords.length > 0 && productWords.every((w) => ABSTRACT_CATEGORY_WORDS.has(w));
      if (isAbstractProduct) {
        session.logger?.warn(
          `[domainAnalyzer] abstract product "${product}" detected, clearing. speculative=${speculative} confidence=${confidence}`
        );
        normalizedProduct = '';
        abstractHit = true;
      }
    }

    // R-6b §2.4 Step 5: 出现性校验（P1 + P3 + P4 修复）
    // P3: 多 vendor/product 整串匹配 → sub-token 校验。LLM 输出 "Fortinet, Sangfor" 时，
    //     按逗号分割逐 token 校验，只保留 source 中出现的 token，重新 join；全空则清空整个字段。
    // P1: speculative=true 时也校验 vendor 必须在 (chunks + priorContext + chatHistory + question + synonymDict) 中出现，
    //     防止 LLM 幻觉第三方厂商（如 0429-idx-040 的 H3C）。speculative=true 的 product 仍允许推测。
    // P4: synonymDict 中的 canonical 和 alias 也加入 sourceText，让 LLM 通过同义词映射推测的 vendor/product
    //     即使不在 chunks 中，只要在 synonymDict 中有映射，也算"出现性校验通过"。例如 synonymDict
    //     {"Sangfor": ["深信服"]} 时，LLM 输出 vendor="深信服" 即使 chunks 无"深信服"字样也能保留。
    let normalizedVendor = vendor;
    let nonSpecProductInSource = true;
    let nonSpecVendorInSource = true;
    const synonymDict = session.synonymDict || {};
    const synonymTokens: string[] = [];
    for (const [canonical, aliases] of Object.entries(synonymDict)) {
      if (canonical) synonymTokens.push(canonical.toLowerCase());
      if (Array.isArray(aliases)) {
        for (const alias of aliases) {
          if (alias) synonymTokens.push(alias.toLowerCase());
        }
      }
    }
    const sourceText = [
      ...(session.preRetrievalChunks || []).map((c) => (c.content || '').toLowerCase()),
      (session.priorContext || '').toLowerCase(),
      ...(session.chatHistory || []).map((m) => (m.content || '').toLowerCase()),
      (session.question || '').toLowerCase(),
      ...synonymTokens
    ].join(' ');

    // P3: sub-token 校验函数 — 按逗号分割，逐 token 在 sourceText 中 includes，只保留出现的 token
    const filterBySource = (value: string): { kept: string; allFound: boolean } => {
      if (!value) return { kept: '', allFound: true };
      const tokens = value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (tokens.length === 0) return { kept: '', allFound: true };
      const keptTokens = tokens.filter((t) => sourceText.includes(t.toLowerCase()));
      return {
        kept: keptTokens.join(', '),
        allFound: keptTokens.length === tokens.length
      };
    };

    // R-8f：出现性校验仅 confidence=low 时执行（弱推理兜底，防幻觉）；
    // high/medium 信任 LLM（product/vendor 显式出现或强 cue 推理，出现性校验会误杀推理 vendor）。
    if (confidence === 'low') {
      if (!speculative) {
        // speculative=false: product + vendor 都做出性校验
        const productCheck = filterBySource(normalizedProduct);
        if (normalizedProduct && !productCheck.allFound) {
          session.logger?.warn(
            `[domainAnalyzer] low-conf product "${normalizedProduct}" partially/fully not in source, kept="${productCheck.kept}".`
          );
          nonSpecProductInSource = productCheck.allFound;
          normalizedProduct = productCheck.kept;
        }
        const vendorCheck = filterBySource(normalizedVendor);
        if (normalizedVendor && !vendorCheck.allFound) {
          if (normalizedProduct && sourceText.includes(normalizedProduct.toLowerCase())) {
            // product 在 source 中 → vendor 视为从产品推理，保留
            session.logger?.info(
              `[domainAnalyzer] low-conf vendor "${normalizedVendor}" not in source but product "${normalizedProduct}" is — keeping reasoned vendor.`
            );
          } else {
            session.logger?.warn(
              `[domainAnalyzer] low-conf vendor "${normalizedVendor}" not in source and product absent, clearing.`
            );
            nonSpecVendorInSource = vendorCheck.allFound;
            normalizedVendor = vendorCheck.kept;
          }
        }
      } else {
        // speculative=true: vendor 仍需在 source 中出现（防幻觉第三方厂商）
        const vendorCheck = filterBySource(normalizedVendor);
        if (normalizedVendor && !vendorCheck.allFound) {
          session.logger?.warn(
            `[domainAnalyzer] low-conf speculative vendor "${normalizedVendor}" not in source (likely hallucinated), clearing.`
          );
          nonSpecVendorInSource = vendorCheck.allFound;
          normalizedVendor = vendorCheck.kept;
        }
      }
    }

    // R-6b §2.4 Step 6: vendor 跟随 product — product 为空时 vendor 也清空
    // 避免 "<vendor> specialist" 这种无产品锚身份句
    if (!normalizedProduct) {
      normalizedVendor = '';
    }

    // P2 修复: vendor/product 重复时清空 vendor
    // 若 product 包含 vendor 字符串（不区分大小写），则清空 vendor，避免 "Sangfor Sangfor VPN" / "HCI HCI 虚拟机管理" 重复。
    if (
      normalizedVendor &&
      normalizedProduct &&
      normalizedProduct.toLowerCase().includes(normalizedVendor.toLowerCase())
    ) {
      session.logger?.warn(
        `[domainAnalyzer] vendor "${normalizedVendor}" is substring of product "${normalizedProduct}", clearing vendor (dedup).`
      );
      normalizedVendor = '';
    }

    // R-6b §2.4 Step 7 + 三要素组装（产品+角色，去掉 sub_module）
    // G5_clean 对齐：G5 外部改写 prompt 无 sub_module 概念（只有 rewritten/constraints/
    // bridge_terms/keywords），sub_module 是新时序独有且被 chunks 污染成错误术语
    // （0429-idx-025 "reset firewall via USB" → persona "password reset"；0429-idx-049 →
    // "ASW1100-24T4X switch"）。身份句收敛为 vendor + product + specialist_role，
    // 让 persona 只锚定产品族，不锚定可能被 adjacent-noise chunks 带偏的功能子项。
    // 详见 .claude/design/agentic_search_G5clean_vs_generalized_gap_analysis_20260813.md §3
    //
    // 注意：specialist_role 不做 sourceText 出现性校验（P1/P3 仅约束 vendor/product）：
    // 角色是从 chunks/question 泛化推断来的，要求出现会误杀跨域角色。

    // 组装身份句 — 三要素（vendor + product + specialist_role）
    // 组装顺序：先对 product 做 synonym 标准化（R-6c，长产品全称 → 短标准词），
    // 再拼 vendor。避免 standardizeQueryWithDict 对完整 domain 标准化时把 vendor
    // 也替换掉（synonymDict 含 vendor→标准词映射时，vendor 会被吞，如
    // "Sangfor NGAF" → "NGFW" 丢失 Sangfor）。
    let normalizedProductStd = normalizedProduct;
    if (
      normalizedProductStd &&
      session.synonymDict &&
      Object.keys(session.synonymDict).length > 0
    ) {
      const { standardized } = standardizeQueryWithDict(
        normalizedProductStd,
        session.synonymDict,
        session.logger
      );
      if (standardized && standardized !== normalizedProductStd) {
        session.logger?.info(
          `[domainAnalyzer] synonym standardize product "${normalizedProductStd}" → "${standardized}"`
        );
        normalizedProductStd = standardized.trim();
      }
    }
    // 组装形式：vendor 存在时用 "<vendor>'s <product>"（明确从属关系，
    // 避免 "Sangfor NGFW" 被 LLM 当两个并列名词），否则只拼 product。
    let domain = '';
    if (normalizedVendor && normalizedProductStd) {
      domain = `${normalizedVendor}'s ${normalizedProductStd}`;
    } else if (normalizedVendor) {
      domain = normalizedVendor;
    } else {
      domain = normalizedProductStd;
    }
    if (domain && normalizedSpecialist) {
      domain = `${domain} ${normalizedSpecialist}`;
    }

    // R-6b §2.4 Step 8: 长度上限校验 — 放宽约束避免截断丢失 vendor/product 锚点
    // 放宽至 en=60 / zh=40 保留完整身份句，仅对极长异常输出做兜底截断。
    // 分级裁剪：超长时先丢 vendor，再保 product+role。
    const MAX_LEN = queriesLang === 'zh' ? 40 : 60;
    if (domain.length > MAX_LEN && normalizedVendor) {
      const parts3 = [normalizedProduct, normalizedSpecialist].filter(
        (s) => s && s.trim().length > 0
      );
      const candidate = parts3.join(' ').trim();
      if (candidate.length <= MAX_LEN) {
        domain = candidate;
      }
    }
    if (domain.length > MAX_LEN) {
      const parts4 = [normalizedProduct, normalizedSpecialist].filter(
        (s) => s && s.trim().length > 0
      );
      const candidate = parts4.join(' ').trim();
      if (candidate.length <= MAX_LEN) {
        domain = candidate;
      }
    }
    if (domain.length > MAX_LEN) {
      domain = domain.slice(0, MAX_LEN).trim();
    }

    // R-6c: synonym 标准化已上移到组装前（仅对 product 独立标准化，避免吞 vendor）。
    // 这里不再对完整 domain 标准化——domain 含 vendor，standardizeQueryWithDict 会把
    // vendor 映射成标准词（如 Sangfor → NGFW），丢失厂商锚。
    const preStandardizedDomain = domain;

    session.logger?.info(
      `[domainAnalyzer] normalized domain="${domain}" len=${domain.length}/${MAX_LEN} ` +
        `lang=${queriesLang} vendor="${normalizedVendor}" product="${normalizedProduct}" ` +
        `sub_module="${subModule}" specialist="${normalizedSpecialist}" speculative=${speculative}` +
        (preStandardizedDomain !== domain ? ` preStandardized="${preStandardizedDomain}"` : '')
    );

    if (!domain && !domainContext) {
      throw new Error('domainAnalyzer returned empty domain and domain_context');
    }

    const result: DomainAnalyzerResult = { domain, domainContext, domainAnalysis };

    // R-6b probe-only debug dump — 仅在 AGENTIC_DOMAIN_ANALYZER_PROBE_DUMP=true 时填充
    // 生产路径不读取此字段，仅供 bin/_domain_analyzer_probe.ts 验证 7 字段结构化输出 + 代码层校验逻辑
    if (process.env.AGENTIC_DOMAIN_ANALYZER_PROBE_DUMP === 'true') {
      result.debug = {
        rawResponse: response.content,
        parsed: {
          vendor,
          product,
          sub_module: subModule,
          specialist_role: specialistRole,
          speculative,
          domain_context: domainContext,
          domain_analysis: domainAnalysis
        },
        normalized: {
          vendor: normalizedVendor,
          product: normalizedProduct,
          sub_module: subModule,
          specialist_role: normalizedSpecialist,
          speculative,
          abstract_hit: abstractHit,
          non_speculative_product_in_source: nonSpecProductInSource,
          non_speculative_vendor_in_source: nonSpecVendorInSource,
          max_len: MAX_LEN
        }
      };
    }

    return result;
  } catch (e) {
    session.logger?.warn(`[domainAnalyzer] failed: ${e instanceof Error ? e.message : String(e)}`);
    return { domain: '', domainContext: '', domainAnalysis: '' };
  }
}
