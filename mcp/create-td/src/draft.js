'use strict';

import crypto from 'node:crypto';
import { TD } from './config.js';
import { inferFields } from './infer.js';
import { renderEnvVersionLines } from './evidence.js';
import { newId } from './util.js';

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

/** 模块级联树 → { '路径/末级名': id }，过滤 enable/valid 为假的节点 */
export function flattenModules(tree) {
  const out = {};
  const walk = (nodes, prefix) => {
    for (const n of nodes || []) {
      if (n.enable === false || n.valid === false) continue;
      const path = prefix ? `${prefix}/${n.name}` : n.name;
      if (Array.isArray(n.children) && n.children.length) walk(n.children, path);
      else if (n.id != null) out[path] = n.id;
    }
  };
  walk(tree, '');
  return out;
}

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
  return { mode: 'done', rca, basis: { indexed_commit: commit, files }, version_check: versionCheck, env_commit: envCommit || null };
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

// ── 描述渲染 ──────────────────────────────────────────────────────────────
/**
 * 六段式（无内容则省略）。参照缺陷体例，段落全部用 <p>，不嵌套 div/style。
 * 【环境版本】逐组件输出完整镜像地址——那是复现者 docker pull 用的部署事实。
 */
export function renderDesc({ envUrl, evidence, steps, expected, actual, rca, localization, notes }) {
  const parts = [];
  if (envUrl) parts.push(p('【测试环境】'), p(envUrl));

  const versionLines = renderEnvVersionLines(evidence);
  if (versionLines.length) {
    parts.push('<p>【环境版本】（读自环境全命名空间 Pod 的容器镜像，命令：<code>kubectl get pods --all-namespaces</code>）</p>');
    for (const line of versionLines) parts.push(p(line));
  }

  if (steps?.length) {
    parts.push(p('【测试步骤】'));
    steps.forEach((s, i) => parts.push(p(`${i + 1}. ${s}`)));
  }
  if (expected) parts.push(p('【期望结果】'), p(expected));
  if (actual) parts.push(p('【实际结果】'), p(actual));
  if (rca) {
    parts.push(p('【根因分析（推测，未验证）】'), p(rca));
    const basisLine = describeRcaBasis(localization);
    if (basisLine) parts.push(p(basisLine));
  }
  if (notes) parts.push(p('【备注】'), p(notes));

  return parts.join('');
}

/** 备注：把"哪里需要人拍板"写进缺陷正文，而不是只留在工具返回值里 */
export function buildNotes({ evidence, unresolvedFields, lowConfidence, declared, localization }) {
  const lines = [];
  if (localization?.mode === 'skip') lines.push('未做代码级定位（使用者确认跳过），根因需人工补充。');
  if (declared) lines.push(`发现版本（使用者提供）：${declared}`);
  const deployed = evidence?.version_evidence?.deployed;
  if (deployed) lines.push(`环境实测部署版本：${deployed}${evidence.version_evidence.commit ? `（commit ${evidence.version_evidence.commit}）` : ''}`);
  if (evidence?.version_evidence?.match === false) lines.push('声明版本与环境实测版本不一致，请确认复现环境。');
  for (const w of evidence?.warnings || []) lines.push(w);
  if (unresolvedFields.length) lines.push(`以下字段未能自动确定，需人工补充：${unresolvedFields.join('、')}`);
  if (lowConfidence.length) lines.push(`低置信度字段（请复核）：${lowConfidence.join('、')}`);
  return lines.join('\n');
}

// ── 装配 ──────────────────────────────────────────────────────────────────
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
  const text = [input.symptom, input.actual, input.expected].filter(Boolean).join('。');

  // 表态闸门放在最前：不查代码必须是使用者明确说不查，不能由 agent 沉默替代。
  const localization = resolveLocalization(input, evidence);
  if (localization.blocked) return localization;
  if (localization.version_check === 'mismatch') {
    warnings.push(`代码定位依据的索引 commit（${localization.basis.indexed_commit.slice(0, 12)}）与环境实测 commit（${localization.env_commit}）不一致，根因结论按平台最新代码推得`);
  }

  let fieldOpts = null;
  const moduleIds = {};
  if (api) {
    try {
      fieldOpts = await api.fetchFieldOptions();
      Object.assign(moduleIds, flattenModules(fieldOpts.func_module));
    } catch (err) {
      warnings.push(`TD 字段选项未取到，枚举 id 回退内置常量：${err.message}`);
    }
  }
  const modulePaths = Object.keys(moduleIds);
  const infer = inferFields({
    text,
    envType: input.env_type,
    modulePaths,
    explicit: {
      title: input.title,
      steps: input.steps,
      severity: input.severity,
      module: input.module,
    },
  });
  warnings.push(...infer.warnings);

  // id 覆盖：接口命中才覆盖，命中不到保留常量（接口与常量漂移时以接口为准）
  const severityId = optionId(fieldOpts?.severity, [`P${infer.severity.level}`, infer.severity.grade])
    ?? infer.severity.key;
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

  const funcModuleId = infer.module.path ? (moduleIds[infer.module.path] ?? null) : null;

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
        func_module: { id: funcModuleId, path: infer.module.path, confidence: infer.module.confidence },
        steps: infer.steps.steps,
        discovery_way: infer.discoveryWay.label,
        defect_type: infer.defectType.label,
      },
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

  const unresolved = [];
  if (!funcModuleId) unresolved.push('func_module');
  if (!tdVersion.id && !tdVersion.none) unresolved.push('td_v2_version');
  if (input.assigner && !assigner) unresolved.push('assigner');
  if (!evidence?.version_evidence?.deployed) unresolved.push('deployed_version');

  const lowConfidence = [];
  if (infer.module.confidence === '低') lowConfidence.push(`功能模块（${infer.module.rule}）`);
  if (infer.steps.confidence === '低') lowConfidence.push('测试步骤（按关键词推断，请核对路径）');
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

  const draft = {
    draft_id: newId('draft'),
    created_at: new Date().toISOString(),
    actor,
    target: evidence?.target || null,
    evidence_id: evidence?.evidence_id || null,
    fields,
    summary: fields.summary,
    desc,
    attachments: input.attachments || [],
    attach_evidence: input.attach_evidence !== false,
    localization: { ...localization },
    confidence: {
      summary: infer.summary.confidence,
      severity: infer.severity.confidence,
      func_module: infer.module.confidence,
      td_v2_version: tdVersion.confidence || '低',
      steps: infer.steps.confidence,
      assigner: assigner?.confidence || (input.assigner ? '低' : null),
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
      severity: { id: severityId, label: infer.severity.grade },
      func_module: { id: funcModuleId, path: infer.module.path },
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
    ['严重性', `${draft.enumerate.severity.label}（置信度 ${draft.confidence.severity}）`],
    ['功能模块', draft.enumerate.func_module.path || '（未解析，需人工指定）'],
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

  return [
    table,
    '',
    '**环境版本（实测）**',
    versionBlock,
    '',
    '**测试步骤（推断）**',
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
