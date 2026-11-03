'use strict';

import crypto from 'node:crypto';
import { TD } from './config.js';
import { inferFields, flattenModules, flattenModuleCatalog } from './infer.js';
import { renderEnvVersionLines } from './evidence.js';
import {
  classifyCodeOrigin, resolveFastgptBug, lookupGitOwners, suggestAssigners,
} from './provenance.js';
import { newId } from './util.js';

export { flattenModules, flattenModuleCatalog };

/**
 * 草稿装配：把「推断结果 + 证据 + TD 元数据」拼成一份**可提交的 fields**，
 * 同时产出人可读的预览。这一步没有任何副作用，可以在确认环节反复重算。
 *
 * 纪律：
 * - id 一律来自 TD 实时数据（field_option / 用户目录），常量只做兜底并留痕；
 * - 拿不到的字段**留空并进 unresolved**，不填一个"看起来对"的值；
 * - desc 由服务端渲染，agent 改不了正文——避免"描述与证据不一"。
 */

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

const p = (s) => `<p>${esc(s)}</p>`;

/** 从字段选项里按名字取 id（选项形状：{id, option_key, value, label, name}） */
export function optionId(options, names) {
  if (!Array.isArray(options)) return null;
  const want = [].concat(names).filter(Boolean).map(String);
  for (const o of options) {
    const cands = [o.value, o.label, o.name, o.option_key].filter((v) => v !== undefined && v !== null).map(String);
    if (cands.some((c) => want.includes(c))) return o.id ?? o.option_key ?? null;
  }
  return null;
}

/**
 * 模块级联树 → { '路径/末级名': id }，过滤 enable/valid 为假的节点。
 * 具体归一化/过滤逻辑在 infer.js（flattenModuleCatalog），这里保留导出给旧调用方。
 */

/**
 * 计划版本解析：名称全等 → 版本号数字串相等 → id 全等。
 * 都命中不到就**返回候选让使用者自己选**，不退而求其次挑"最接近的"。
 *
 * `none` 是一个显式选项：确实不挂计划版本的缺陷必须能表达出来，否则使用者会被卡在选择上。
 */
export function resolveTdVersion(input, options) {
  const list = (Array.isArray(options) ? options : []).map((o) => ({
    id: o.id ?? null,
    name: String(o.value ?? o.label ?? o.name ?? ''),
  })).filter((o) => o.name);

  // 名称形如 2026-09-30-v1.6.0，字典序倒排即时间倒序
  const sorted = [...list].sort((a, b) => b.name.localeCompare(a.name));
  const candidates = sorted.slice(0, 20).map((o, i) => ({ id: o.id, name: o.name, is_latest: i === 0 }));

  const want = String(input ?? '').trim();
  if (!want) return { id: null, name: null, candidates, confidence: null, rule: '使用者未给版本' };

  if (want.toLowerCase() === 'none') {
    return { id: null, name: null, none: true, candidates, confidence: '高', rule: '使用者明确选择「不挂计划版本」' };
  }

  const exact = list.find((o) => o.name === want);
  if (exact) return { id: exact.id, name: exact.name, candidates, confidence: '高', rule: '版本名全等命中 TD 计划版本' };

  const semver = (want.match(/(\d+\.\d+\.\d+)/) || [])[1];
  if (semver) {
    const bySemver = list.filter((o) => o.name.includes(semver));
    if (bySemver.length === 1) {
      return { id: bySemver[0].id, name: bySemver[0].name, candidates, confidence: '中', rule: `按版本号 ${semver} 唯一命中 TD 计划版本` };
    }
  }
  const byId = list.find((o) => String(o.id) === want);
  if (byId) return { id: byId.id, name: byId.name, candidates, confidence: '高', rule: '按 TD 计划版本 id 命中' };

  return { id: null, name: null, candidates, confidence: null, rule: `版本「${want}」在 TD 计划版本里找不到` };
}

// ── 代码级定位闸门 ────────────────────────────────────────────────────────
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;

/**
 * 出草案前必须有明确表态（done / skip），沉默不放行。
 *
 * 为什么做成闸门而不是话术：话术只在接入那一次被说出口，闸门每次调用都在。
 * 选 done 必须交出依据（indexed_commit + 嫌疑文件），否则「查过代码」和「我猜的」
 * 在单子上长得一模一样，复核的人无从分辨。
 *
 * 版本对不上只告警、不拦：平台索引常是主干，环境常是发布分支，拦死等于没有根因段。
 * 短 commit（镜像 tag 抠出来的 8 位）与 40 位 indexed_commit 用前缀比，不做全等。
 */
export function resolveLocalization(input, evidence) {
  const mode = String(input.localize ?? '').trim().toLowerCase();
  const rca = String(input.rca ?? '').trim();
  const options = [
    {
      id: 'done',
      intent: '做代码级定位',
      how: '先用本机挂的代码索引 MCP（gitnexus-*）的只读工具（query / context / impact）查平台同步下来的最新代码，再传 localize="done" + rca + rca_basis={indexed_commit, files}',
    },
    {
      id: 'skip',
      intent: '不做，只交环境证据',
      how: '传 localize="skip" 且不要给 rca；描述【备注】会写明「未做代码级定位」',
    },
  ];

  if (!mode) {
    return {
      blocked: true,
      need: 'localize',
      code: 'LOCALIZE_UNDECIDED',
      question: '这一单要不要做代码级根因定位（查平台代码索引 + 读代码）？',
      options,
      message: rca
        ? '给了 rca 但没表态：根因必须标明是查过索引得来的，还是没查过'
        : '尚未决定是否做代码级定位，请先问使用者',
      how_to: '问过使用者后重新调用 td_draft_defect：定位则先用代码索引 MCP（gitnexus-*）的 query / context / impact 查平台最新代码，再带 localize="done" + rca + rca_basis={indexed_commit:"<索引返回的 commit>", files:["<仓库内路径>"]}；不定位带 localize="skip"',
      next: 'ask_user',
    };
  }
  if (mode !== 'done' && mode !== 'skip') {
    return {
      blocked: true, need: 'localize', code: 'BAD_LOCALIZE_MODE',
      message: `localize 只认 done / skip，收到「${mode}」`,
      options, how_to: '二选一后重新调用', next: 'ask_user',
    };
  }
  if (mode === 'skip') {
    if (rca || input.rca_basis) {
      return {
        blocked: true, need: 'localize', code: 'LOCALIZE_SKIP_WITH_RCA',
        message: 'localize="skip" 与 rca/rca_basis 自相矛盾：写了根因就不能说没定位',
        how_to: '真查过代码就改成 localize="done" 并补齐 rca_basis；确实没查就去掉 rca',
        next: 'ask_user',
      };
    }
    return { mode: 'skip' };
  }

  const commit = String(input.rca_basis?.indexed_commit ?? '').trim().toLowerCase();
  const files = [].concat(input.rca_basis?.files || []).map((f) => String(f).trim()).filter(Boolean);
  const missing = [];
  if (!rca) missing.push('rca（结论）');
  if (!COMMIT_RE.test(commit)) missing.push('rca_basis.indexed_commit（7-40 位十六进制，索引 MCP 返回的 indexed_commit 原样填）');
  if (!files.length) missing.push('rca_basis.files（至少一个仓库内路径）');
  if (missing.length) {
    return {
      blocked: true, need: 'rca_basis', code: 'RCA_BASIS_REQUIRED',
      message: `已表态要定位，但依据不全：${missing.join('、')}`,
      requires: missing,
      how_to: '依据只能来自你真的调用过的索引查询与代码阅读；查不到就改用 localize="skip"，不要把推测当根因',
      next: 'use_code_index_mcp',
    };
  }
  const envCommit = String(evidence?.version_evidence?.commit ?? '').trim().toLowerCase();
  const versionCheck = !envCommit
    ? 'unknown'
    : (commit.startsWith(envCommit) || envCommit.startsWith(commit) ? 'match' : 'mismatch');
  // 调用方若已经从索引/评审结果里拿到责任人，可直接带进来；没有就由 draft 用 git 只读取最近提交作者
  const owners = [].concat(input.rca_basis?.owners || [])
    .map((o) => (typeof o === 'string' ? { name: o } : o))
    .filter((o) => o && String(o.name || '').trim())
    .slice(0, 20)
    .map((o) => ({
      name: String(o.name).trim(),
      email: o.email ? String(o.email).trim() : null,
      file: o.file ? String(o.file).trim() : null,
      commit: o.commit ? String(o.commit).trim() : null,
      date: o.date ? String(o.date).trim() : null,
    }));
  return {
    mode: 'done', rca, basis: { indexed_commit: commit, files, owners },
    version_check: versionCheck, env_commit: envCommit || null,
  };
}

/** 根因依据落进正文的一行：来自哪个 commit、查了哪些位置、与现场版本对不对得上 */
export function describeRcaBasis(localization) {
  const basis = localization?.basis;
  if (!basis?.indexed_commit) return null;
  const files = basis.files.slice(0, 6).join('、');
  const more = basis.files.length > 6 ? ` 等 ${basis.files.length} 处` : '';
  const tail = localization.version_check === 'mismatch'
    ? `；注意：索引 commit 与环境实测 commit ${localization.env_commit || '未知'} 不一致，本结论按平台最新代码推得`
    : (localization.version_check === 'match' ? '；与环境实测 commit 一致' : '');
  return `代码定位依据：平台索引 indexed_commit ${basis.indexed_commit}；嫌疑位置 ${files}${more}${tail}`;
}

// ── 归属初判 / 责任人 ─────────────────────────────────────────────────────
const FASTGPT_BUG_FIELD = 'custom_field_10762';
// 实测值：TD「FastgptBug」选项 是=15380 / 否=15381；实时字段选项取不到时兜底并留痕
const FASTGPT_BUG_FALLBACK = Object.freeze({ 是: 15380, 否: 15381 });

function assignerLabel(a) {
  const name = a.td_display_name || a.name || '未知';
  const id = a.td_user_id ? `，TD id ${a.td_user_id}` : '';
  const meta = [a.source, a.date, a.file].filter(Boolean).join('，');
  return `${name}（${meta}${id}）`;
}

/**
 * 归属初判的人读文本（正文/评论/预览共用同一份事实）。
 * includeUnknown=false 时，未做定位的空判定不渲染，避免每张 skip 单都多一段“不知道”。
 */
export function renderAttributionLines({ attribution, fastgptBug, assigners, includeUnknown = false } = {}) {
  const verdict = attribution?.verdict || 'unknown';
  if (verdict === 'unknown' && !includeUnknown && !fastgptBug?.value) return [];

  const lines = [`归属判定：${attribution?.label || '未定（缺少代码位置）'}`, `判定依据：${attribution?.basis || '未提供可疑代码文件'}`];
  if (attribution?.conclusion) lines.push(`结论：${attribution.conclusion}`);
  if (attribution?.overridden) lines.push('注意：归属判定被调用方显式覆盖，请复核文件路径与结论是否一致。');

  if (fastgptBug?.value) {
    lines.push(`FastGPT 开源缺陷：${fastgptBug.value}（TD 字段 FastgptBug；${fastgptBug.source}）`);
  } else {
    lines.push('FastGPT 开源缺陷：未判定（缺少代码归属证据，请人工确认后填 TD FastgptBug）');
  }

  if (assigners?.length) {
    lines.push(`建议指派：${assigners.slice(0, 3).map(assignerLabel).join('；')}`);
  }
  return lines;
}

function renderAttributionPreview(draft) {
  const lines = renderAttributionLines({
    attribution: draft.attribution,
    fastgptBug: draft.fastgpt_bug,
    assigners: draft.suggested_assigners,
    includeUnknown: Boolean(draft.attribution?.verdict && draft.attribution.verdict !== 'unknown'),
  });
  if (!lines.length) return '';
  return ['**初步推断（归属与责任）**', '', ...lines.map((l) => `- ${l}`), ''].join('\n');
}

// ── 描述渲染 ──────────────────────────────────────────────────────────────
/**
 * 六段式（无内容则省略）。参照缺陷体例，段落全部用 <p>，不嵌套 div/style。
 *
 * 环境版本（平台版本 + 各组件 Pod 镜像）**不再进正文**：那一串镜像地址会淹没现象本身。
 * 它作为环境信息写入建单后的「自动取证摘要」评论，正文只留一句指向评论。
 */
export function renderDesc({ envUrl, evidence, steps, expected, actual, rca, localization, notes, attribution, fastgptBug, assigners }) {
  const parts = [];
  if (envUrl) parts.push(p('【测试环境】'), p(envUrl));

  if (renderEnvVersionLines(evidence).length) {
    parts.push(p('【环境版本】Pod 镜像版本已作为环境信息写入本单评论「自动取证摘要」的【环境版本】段，正文不再重复。'));
  }

  if (steps?.length) {
    parts.push(p('【操作步骤】'));
    steps.forEach((s, i) => parts.push(p(`${i + 1}. ${s}`)));
  }
  if (expected) parts.push(p('【期望结果】'), p(expected));
  if (actual) parts.push(p('【实际结果】'), p(actual));

  const attributionLines = renderAttributionLines({ attribution, fastgptBug, assigners });
  if (attributionLines.length) {
    parts.push(p('【归属初判】'));
    attributionLines.forEach((line) => parts.push(p(line)));
  }

  if (rca) {
    parts.push(p('【根因分析（推测，未验证）】'), p(rca));
    const basisLine = describeRcaBasis(localization);
    if (basisLine) parts.push(p(basisLine));
  }
  if (notes) {
    parts.push(p('【备注】'));
    String(notes).split(/\r?\n/).filter(Boolean).forEach((line) => parts.push(p(line)));
  }

  return parts.join('');
}

/** 备注：把"哪里需要人拍板"写进缺陷正文，而不是只留在工具返回值里 */
export function buildNotes({ evidence, unresolvedFields, lowConfidence, declared, localization }) {
  const lines = [];
  if (localization?.mode === 'skip') lines.push('未做代码级定位（使用者确认跳过），根因需人工补充。');
  if (declared) lines.push(`发现版本（使用者提供）：${declared}`);
  // Pod 镜像版本属于环境信息，统一放评论「自动取证摘要」的【环境版本】段，正文不重复。
  if (evidence?.version_evidence?.match === false) lines.push('声明版本与环境实测版本不一致（实测版本见评论【环境版本】），请确认复现环境。');
  if (unresolvedFields.length) lines.push(`以下字段未能自动确定，需人工补充：${unresolvedFields.join('、')}`);
  if (lowConfidence.length) lines.push(`低置信度字段（请复核）：${lowConfidence.join('、')}`);
  return lines.join('\n');
}

/**
 * 建单后的取证摘要评论（HTML；TD 编辑器会清洗 style/div，这里只用 <p>）。
 *
 * 【环境版本】放在这里而不是缺陷正文：完整 Pod 镜像清单属于环境信息，
 * 放评论里既能追溯，又不会淹没现象与步骤。正文只留一句指向本评论。
 */
export function renderEvidenceComment(draft, actor, attachmentCount) {
  const ve = draft.evidence_summary || {};
  const versionLines = draft.env_version_lines || [];
  const attributionLines = renderAttributionLines({
    attribution: draft.attribution,
    fastgptBug: draft.fastgpt_bug,
    assigners: draft.suggested_assigners,
    includeUnknown: true,
  });
  const lines = [
    '【自动取证摘要】',
    `建单身份：${actor?.display_name || actor?.username || '未知'}`,
    `环境：${draft.target?.host || '未知'}${draft.target?.port ? `:${draft.target.port}` : ''}`,
    '【归属初判】',
    ...attributionLines,
    `环境实测部署版本：${ve.deployed_version || '未取到'}${ve.commit ? `（commit ${ve.commit}）` : ''}`,
    versionLines.length ? '【环境版本】（读自环境全命名空间 Pod 的容器镜像，命令：kubectl get pods --all-namespaces）' : null,
    ...versionLines,
    ve.declared_version ? `使用者声明版本：${ve.declared_version}（${ve.version_match === true ? '与实测一致' : ve.version_match === false ? '与实测不一致' : '无法比对'}）` : null,
    `证据附件：${attachmentCount} 个`,
    describeRcaBasis(draft.localization)
      ? `代码定位依据：${describeRcaBasis(draft.localization)}`
      : '代码定位：未做（使用者确认跳过）',
    draft.unresolved?.length ? `未自动确定的字段：${draft.unresolved.join('、')}` : null,
    draft.warnings?.length ? `告警：${draft.warnings.join('；')}` : null,
  ].filter(Boolean);
  return lines.map((l) => `<p>${esc(l)}</p>`).join('');
}

// ── 装配 ──────────────────────────────────────────────────────────────────
// V3.2 标准的中文等级名：TD 的 severity 选项可能用 P0 也可能是「P0（事故）」
const SEVERITY_LABELS = { 0: 'P0（事故）', 1: 'P1（严重）', 2: 'P2（重大）', 3: 'P3（一般）', 4: 'P4（轻微）' };
/**
 * @param {object} args
 * @param {string} args.subject  token 指纹（归属绑定）
 * @param {object} args.actor    TD 当前登录人（决定建单人是谁）
 * @param {object} args.evidence 结构化证据
 * @param {object} args.input    使用者输入
 * @param {object|null} args.api TD 客户端（用于拉实时枚举 / 用户目录；不可用则降级）
 */
export async function buildDraft({ subject, actor, evidence, input, api }) {
  const warnings = [];
  // 环境告警（含声明/实测版本不一致等）随评论走；正文只保留与复现有关的提示
  warnings.push(...(evidence?.warnings || []));
  const text = [input.symptom, input.actual, input.expected].filter(Boolean).join('。');

  // 表态闸门放在最前：不查代码必须是使用者明确说不查，不能由 agent 沉默替代。
  const localization = resolveLocalization(input, evidence);
  if (localization.blocked) return localization;
  if (localization.version_check === 'mismatch') {
    warnings.push(`代码定位依据的索引 commit（${localization.basis.indexed_commit.slice(0, 12)}）与环境实测 commit（${localization.env_commit}）不一致，根因结论按平台最新代码推得`);
  }

  // 归属判定只依赖代码路径，先算出来：即使后面因缺步骤/版本阻塞，也能把初步推断一起回显。
  const attribution = classifyCodeOrigin(
    localization.mode === 'done' ? localization.basis.files : [],
    { explicit: input.code_origin, repoRoot: process.env.CTD_CODE_ROOT || process.env.CTD_REPO_ROOT },
  );
  warnings.push(...(attribution.warnings || []));
  const fastgptBug = resolveFastgptBug(input.fastgpt_bug, attribution);
  if (fastgptBug.invalid) warnings.push(fastgptBug.reason);
  if (attribution.verdict === 'adapter') {
    warnings.push('归属初判为「适配问题」：可疑代码同时涉及 FastGPT 子模块与本仓自研代码，FastgptBug 应填「否」，不要把适配缺陷记到开源头上');
  }

  // 操作步骤必须能对得上页面：没有真实路径就不出稿，服务端不再按关键词编"典型路径"。
  const explicitSteps = [].concat(input.steps || [])
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  if (!explicitSteps.length) {
    return {
      blocked: true,
      need: 'steps',
      code: 'STEPS_REQUIRED',
      message: '操作步骤必须与页面实际操作路径一致：请按真实菜单/按钮路径逐步给出，服务端不推断页面路径',
      examples: ['工作台 → 模型提供商', '点击列表右上角「新建」', '填写名称后点击「确定」'],
      how_to: '把复现时的页面路径逐条填进 steps（每一步对应一个真实页面/按钮/弹窗），再重新调用 td_draft_defect',
      next: 'ask_user',
      attribution,
      fastgpt_bug: fastgptBug,
    };
  }

  let fieldOpts = null;
  const moduleIds = {};
  let moduleCatalog = [];
  if (api) {
    try {
      fieldOpts = await api.fetchFieldOptions();
      moduleCatalog = flattenModuleCatalog(fieldOpts.func_module);
      Object.assign(moduleIds, flattenModules(fieldOpts.func_module));
    } catch (err) {
      warnings.push(`TD 字段选项未取到，枚举 id 回退内置常量：${err.message}`);
    }
  }
  const modulePaths = moduleCatalog.length ? moduleCatalog.map((e) => e.path) : Object.keys(moduleIds);
  const infer = inferFields({
    text,
    summaryText: input.symptom,
    envType: input.env_type,
    modulePaths,
    moduleCatalog,
    explicit: {
      title: input.title,
      steps: explicitSteps,
      severity: input.severity,
      module: input.module,
      surface: input.surface,
    },
  });
  warnings.push(...infer.warnings);

  // id 覆盖：接口命中才覆盖，命中不到保留常量（接口与常量漂移时以接口为准）
  const severityOpt = optionId(fieldOpts?.severity, [
    `P${infer.severity.level}`,
    infer.severity.grade,
    `severity${infer.severity.level}`,
    String(infer.severity.level),
    SEVERITY_LABELS[infer.severity.level],
  ]);
  if (fieldOpts?.severity?.length && severityOpt == null) {
    warnings.push(`TD 严重性选项里没有「${infer.severity.grade}」，已按常量 ${infer.severity.key} 提交；请在 TD 上确认该等级是否已启用`);
  }
  const severityId = severityOpt ?? infer.severity.key;
  const wayId = optionId(fieldOpts?.discovery_way, infer.discoveryWay.label) ?? infer.discoveryWay.id;
  const roleId = optionId(fieldOpts?.discoverer_role, infer.discovererRole.label) ?? infer.discovererRole.id;
  const stageId = optionId(fieldOpts?.project_discovery_stage, infer.projectStage.label) ?? infer.projectStage.id;
  const defectTypeId = optionId(fieldOpts?.defect_type, infer.defectType.label) ?? infer.defectType.key;

  // 漏测类型：只有「非漏测」的 id 实测到；命中其余四种时回退并告警
  let missTypeId = 10931;
  if (infer.missType.label !== '非漏测') {
    const resolved = optionId(fieldOpts?.custom_field_10002, infer.missType.label);
    if (resolved != null) missTypeId = resolved;
  }

  // FastgptBug：TD 真实字段是 custom_field_10762（没有 fastgptbug 这个 key）
  let fastgptBugId = null;
  if (fastgptBug.value) {
    const fromTd = optionId(fieldOpts?.[FASTGPT_BUG_FIELD], [fastgptBug.value]);
    fastgptBugId = fromTd ?? FASTGPT_BUG_FALLBACK[fastgptBug.value] ?? null;
    if (fromTd == null) {
      warnings.push(`TD 字段选项里没取到 FastgptBug 的「${fastgptBug.value}」选项，回退实测 id ${fastgptBugId}`);
    }
  }

  // 模块 id 必须来自当前 TD 建单视图的可用叶子；路径对不上就留空并给候选，不提交一个"TD 里看不到"的 id。
  const moduleEntry = infer.module.path ? moduleCatalog.find((e) => e.path === infer.module.path) : null;
  const funcModuleId = moduleEntry?.id ?? (infer.module.path ? (moduleIds[infer.module.path] ?? null) : null);
  if (infer.module.path && funcModuleId == null) {
    warnings.push(`推断出的功能模块「${infer.module.path}」不在当前 TD 模块树的可选叶子里，已留空；候选：${(infer.module.candidates || []).slice(0, 5).map((c) => c.path).join(' / ') || '无'}`);
  }

  // 计划版本：显式 td_version 优先于发现版本。两者都无法唯一确定时**不产出草案**，
  // 把 TD 上的候选原样交给使用者选（`none` 是显式出口：确实不挂计划版本）。
  // 发现版本只在 probe 时给了一次就够：这里回落到证据里记下的那个，不要求重复输入。
  const declaredVersion = String(input.version ?? '').trim() || String(evidence?.version_evidence?.declared ?? '').trim();
  const tdVersionInput = String(input.td_version ?? '').trim() || declaredVersion;
  const tdVersion = resolveTdVersion(tdVersionInput, fieldOpts?.td_v2_version);
  if (!tdVersion.id && !tdVersion.none && tdVersion.candidates.length) {
    return {
      blocked: true,
      need: 'td_version',
      code: 'TD_VERSION_UNRESOLVED',
      version_input: tdVersionInput || null,
      reason: tdVersion.rule,
      message: tdVersionInput
        ? `${tdVersion.rule}；请从 candidates 里选一个计划版本`
        : '尚未确定计划版本（未给 version）；请从 candidates 里选一个',
      how_to: '选定后重新调用 td_draft_defect：传 td_version=<id 或名称>；确实不挂计划版本时传 td_version="none"',
      next: 'ask_user',
      candidates: tdVersion.candidates,
      resolved: {
        summary: infer.summary.summary,
        severity: { id: severityId, label: infer.severity.grade, confidence: infer.severity.confidence },
        func_module: {
          id: funcModuleId,
          path: infer.module.path,
          owner: moduleEntry?.owner || null,
          owner_id: moduleEntry?.owner_id ?? null,
          candidates: (infer.module.candidates || []).slice(0, 6),
          confidence: infer.module.confidence,
        },
        steps: infer.steps.steps,
        discovery_way: infer.discoveryWay.label,
        defect_type: infer.defectType.label,
      },
      attribution,
      fastgpt_bug: fastgptBug,
      warnings: [...new Set(warnings)],
    };
  }

  // 指派对象：只做精确匹配；查不到就留空（绝不退化成"第一个人"）
  let assigner = null;
  if (input.assigner && api) {
    try {
      const hit = await api.resolveUser(input.assigner);
      if (hit && hit.id) assigner = { id: hit.id, name: hit.display_name, rule: 'TD 用户目录精确命中', confidence: '高' };
      else warnings.push(`指派对象「${input.assigner}」在 TD 用户目录里精确匹配不到（模糊候选 ${hit?.fuzzyCount ?? 0} 条），已留空`);
    } catch (err) {
      warnings.push(`指派对象反查失败：${err.message}`);
    }
  }

  // 责任人：调用方带来的 owners 优先，其次对每个嫌疑文件取 git 最近提交作者；
  // 再尝试用 email/姓名匹配 TD 用户目录，能匹配上的才是可直接指派的人。
  const gitOwners = [];
  if (localization.mode === 'done') {
    gitOwners.push(...(localization.basis.owners || []));
    if (gitOwners.length < 6) {
      gitOwners.push(...lookupGitOwners(localization.basis.files, {
        repoRoot: process.env.CTD_CODE_ROOT || process.env.CTD_REPO_ROOT,
      }));
    }
  }
  const resolvedOwners = [];
  for (const o of gitOwners.slice(0, 6)) {
    if (api) {
      try {
        const hit = await api.resolveUser(o.email || o.name);
        if (hit?.id) {
          resolvedOwners.push({ ...o, td_user_id: hit.id, td_display_name: hit.display_name });
          continue;
        }
      } catch { /* 用户目录不可用时保留原始作者名，不影响出稿 */ }
    }
    resolvedOwners.push(o);
  }
  const moduleOwner = moduleEntry?.owner
    ? { name: moduleEntry.owner, id: moduleEntry.owner_id }
    : null;
  const suggestedAssigners = suggestAssigners({
    attribution, moduleOwner, gitOwners: resolvedOwners, explicitAssigner: assigner,
  });

  const unresolved = [];
  if (!funcModuleId) unresolved.push('func_module');
  if (!tdVersion.id && !tdVersion.none) unresolved.push('td_v2_version');
  if (input.assigner && !assigner) unresolved.push('assigner');
  if (!evidence?.version_evidence?.deployed) unresolved.push('deployed_version');

  const lowConfidence = [];
  if (infer.module.confidence === '低') lowConfidence.push(`功能模块（${infer.module.rule}）`);
  if (infer.steps.confidence === '低') lowConfidence.push('操作步骤（未按页面实际路径填写，请核对）');
  if (infer.severity.confidence === '低') lowConfidence.push(`严重性（${infer.severity.rule}）`);
  for (const w of infer.severity.warnings) warnings.push(w);

  const steps = infer.steps.steps;
  const expected = input.expected
    || '功能行为应与同类功能 / 历史版本一致，不应出现上述现象';
  const actual = input.actual || input.symptom;

  const notes = buildNotes({
    evidence,
    unresolvedFields: unresolved.filter((u) => u !== 'deployed_version'),
    lowConfidence,
    declared: declaredVersion,
    localization,
  });

  const desc = renderDesc({
    envUrl: input.env_url,
    evidence,
    steps,
    expected,
    actual,
    rca: localization.mode === 'done' ? localization.rca : undefined,
    localization,
    notes: notes || undefined,
    attribution,
    fastgptBug,
    assigners: suggestedAssigners,
  });

  const fields = {
    summary: infer.summary.summary,
    desc,
    severity: severityId,
    project_discovery_stage: stageId,
    discovery_way: wayId,
    discoverer_role: roleId,
    test_features: TD.testFeaturesId,
    defect_type: defectTypeId,
    case_analysis: 10002,
    custom_field_10002: missTypeId,
    is_reappear: '1',
    workflow: TD.workflowId,
    ipd_project: TD.ipdProjectId,
    version: TD.versionId,
    requirementRelated: 'notshow',
    caseRelated: 'notshow',
    icare_defect_id: '',
    icare_defect_no: '',
  };
  if (funcModuleId) fields.func_module = funcModuleId;
  if (tdVersion.id) fields.td_v2_version = tdVersion.id;
  if (assigner) fields.assigner = assigner.id;
  if (declaredVersion) fields.custom_field_10763 = declaredVersion;
  if (fastgptBugId != null) fields[FASTGPT_BUG_FIELD] = fastgptBugId;

  const draft = {
    draft_id: newId('draft'),
    created_at: new Date().toISOString(),
    actor,
    target: evidence?.target || null,
    evidence_id: evidence?.evidence_id || null,
    fields,
    summary: fields.summary,
    desc,
    // 环境版本随提交写入评论；草稿里留一份，预览和提交共用同一份事实
    env_version_lines: renderEnvVersionLines(evidence),
    attachments: input.attachments || [],
    attach_evidence: input.attach_evidence !== false,
    localization: { ...localization },
    attribution,
    fastgpt_bug: {
      ...fastgptBug,
      field: FASTGPT_BUG_FIELD,
      id: fastgptBugId,
    },
    suggested_assigners: suggestedAssigners,
    confidence: {
      summary: infer.summary.confidence,
      severity: infer.severity.confidence,
      func_module: infer.module.confidence,
      td_v2_version: tdVersion.confidence || '低',
      steps: infer.steps.confidence,
      assigner: assigner?.confidence || (input.assigner ? '低' : null),
      fastgpt_bug: fastgptBug.value ? (fastgptBug.source.startsWith('使用者') ? '高' : '中') : null,
    },
    rules: {
      summary: infer.summary.rule,
      severity: infer.severity.rule,
      func_module: infer.module.rule,
      td_v2_version: tdVersion.rule,
      steps: infer.steps.rule,
      discovery_way: infer.discoveryWay.rule,
      defect_type: infer.defectType.rule,
      project_discovery_stage: infer.projectStage.rule,
      miss_type: infer.missType.rule,
    },
    enumerate: {
      severity: { id: severityId, label: infer.severity.grade, standard: '深信服P0-P4定级标准V3.2' },
      surface: { label: infer.summary.surface?.label || null, confidence: infer.summary.surface?.confidence || null },
      func_module: {
        id: funcModuleId,
        path: infer.module.path,
        owner: moduleEntry?.owner || null,
        owner_id: moduleEntry?.owner_id ?? null,
        candidates: (infer.module.candidates || []).slice(0, 6),
      },
      attribution: {
        verdict: attribution.verdict,
        label: attribution.label,
        counts: attribution.counts,
        submodule: attribution.submodule,
        basis: attribution.basis,
      },
      fastgpt_bug: {
        value: fastgptBug.value,
        field: FASTGPT_BUG_FIELD,
        id: fastgptBugId,
        source: fastgptBug.source,
        reason: fastgptBug.reason,
      },
      suggested_assigners: suggestedAssigners,
      td_v2_version: {
        id: tdVersion.id,
        name: tdVersion.name,
        none: Boolean(tdVersion.none),
        candidates: tdVersion.candidates,
      },
      discovery_way: { id: wayId, label: infer.discoveryWay.label },
      discoverer_role: { id: roleId, label: infer.discovererRole.label },
      project_discovery_stage: { id: stageId, label: infer.projectStage.label },
      defect_type: { id: defectTypeId, label: infer.defectType.label },
      miss_type: { id: missTypeId, label: infer.missType.id ? infer.missType.label : '非漏测（回退）' },
      assigner: assigner ? { id: assigner.id, name: assigner.name } : null,
    },
    unresolved,
    warnings: [...new Set(warnings)],
    evidence_summary: {
      deployed_version: evidence?.version_evidence?.deployed || null,
      declared_version: evidence?.version_evidence?.declared || null,
      version_match: evidence?.version_evidence?.match ?? null,
      commit: evidence?.version_evidence?.commit || null,
      degraded: Boolean(evidence?.degraded),
    },
  };

  draft.digest = crypto.createHash('sha256')
    .update(`${draft.summary}\n${draft.desc}`).digest('hex').slice(0, 16);
  draft.preview_markdown = renderPreview(draft, evidence, steps, expected, actual);
  return draft;
}

/** 人读预览（Markdown，给 agent 原样贴给使用者确认） */
export function renderPreview(draft, evidence, steps, expected, actual) {
  const rows = [
    ['标题', draft.summary],
    ['严重性', `${draft.enumerate.severity.label}（深信服P0-P4定级标准V3.2，置信度 ${draft.confidence.severity}）`],
    ['缺陷表面', draft.enumerate.surface?.label ? `【${draft.enumerate.surface.label}】` : '（未判断，请用 surface="UI" / "接口" 指定）'],
    ['功能模块', draft.enumerate.func_module.path
      ? `${draft.enumerate.func_module.path}${draft.enumerate.func_module.owner ? `（模块负责人 ${draft.enumerate.func_module.owner}）` : ''}`
      : `（未解析，需人工指定${(draft.enumerate.func_module.candidates || []).length ? `；候选：${draft.enumerate.func_module.candidates.map((c) => c.path).join(' / ')}` : ''}）`],
    ['归属判定', `${draft.attribution?.label || '未定'}${draft.attribution?.basis ? `（${draft.attribution.basis}）` : ''}`],
    ['FastGPT 开源缺陷', draft.fastgpt_bug?.value
      ? `${draft.fastgpt_bug.value}（TD 字段 FastgptBug，id ${draft.fastgpt_bug.id}，${draft.fastgpt_bug.source}）`
      : '未判定（未做代码级定位或缺少依据）'],
    ['建议指派', (draft.suggested_assigners || []).length
      ? draft.suggested_assigners.map(assignerLabel).join('；')
      : '（无）'],
    ['计划版本', draft.enumerate.td_v2_version.name
      ? `${draft.enumerate.td_v2_version.name}（置信度 ${draft.confidence.td_v2_version}）`
      : (draft.enumerate.td_v2_version.none ? '（使用者选择不挂计划版本）' : '（留空）')],
    ['代码级定位', draft.localization.mode === 'done'
      ? `已做（依据 indexed_commit ${draft.localization.basis.indexed_commit.slice(0, 12)}，${draft.localization.basis.files.length} 处嫌疑位置${draft.localization.version_check === 'mismatch' ? '，与环境实测 commit 不一致' : draft.localization.version_check === 'match' ? '，与环境实测 commit 一致' : ''}）`
      : '未做（使用者确认跳过；缺陷不会有根因段）'],
    ['发现方式', draft.enumerate.discovery_way.label],
    ['质量属性', draft.enumerate.defect_type.label],
    ['发现阶段', draft.enumerate.project_discovery_stage.label],
    ['漏测类型', draft.enumerate.miss_type.label],
    ['指派对象', draft.enumerate.assigner ? `${draft.enumerate.assigner.name}（id ${draft.enumerate.assigner.id}）` : '（未指定）'],
    ['建单身份', `${draft.actor?.display_name || draft.actor?.username || '未知'}（TD 创建人就是该账号）`],
  ];
  const table = ['| 字段 | 取值 |', '| --- | --- |', ...rows.map(([k, v]) => `| ${k} | ${String(v).replace(/\|/g, '\\|')} |`)].join('\n');

  const versionLines = renderEnvVersionLines(evidence);
  const versionBlock = versionLines.length ? versionLines.map((l) => `- ${l}`).join('\n') : '（环境版本未取到）';
  const stepBlock = steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  const warnBlock = draft.warnings.length ? draft.warnings.map((w) => `- ⚠️ ${w}`).join('\n') : '（无）';
  const unresolvedBlock = draft.unresolved.length ? draft.unresolved.join('、') : '（无）';

  const attributionBlock = renderAttributionPreview(draft);

  return [
    ...(attributionBlock ? [attributionBlock] : []),
    table,
    '',
    '**环境版本（提交后写入评论「自动取证摘要」，正文只指向评论）**',
    versionBlock,
    '',
    '**操作步骤（页面实际操作路径）**',
    stepBlock,
    '',
    '**期望结果**', expected,
    '',
    '**实际结果**', actual,
    '',
    `**未确定字段**：${unresolvedBlock}`,
    '',
    '**告警**',
    warnBlock,
    '',
    `草稿 ${draft.draft_id} ｜ 校验摘要 ${draft.digest} ｜ 30 分钟内可提交`,
  ].join('\n');
}
