'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * 代码归属判定：把「可疑代码路径」映射成
 *   FastGPT 开源问题 / FastGPT Pro 官方代码问题 / 适配问题 / 纯自研问题 / 未定
 *
 * 事实基础（不是猜的）：
 * - 本仓的 `FastGPT/` 是 git submodule（.gitmodules 指向 labring/FastGPT），
 *   其内部文件理论上就是上游代码；`FastGPT/pro/` 是嵌套的 fastgpt-pro 子模块；
 * - 本仓 `projects/` 等其余路径是 agent-builder 自研代码。
 *
 * 因此只有**可疑文件全部落在 FastGPT/ 下**才能判为 FastGPT 官方问题；
 * 一旦同时出现 `projects/` 路径，就是适配问题——修法通常在本仓适配层，不能把锅甩给开源。
 */

const FASTGPT_DIR = 'FastGPT';
const PRO_DIR = 'FastGPT/pro/';

/** 默认代码检出目录：仓库根 / data/kb/checkouts/agent-builder（平台同步的最新代码） */
export function defaultCodeRoot() {
  if (process.env.CTD_CODE_ROOT) return process.env.CTD_CODE_ROOT;
  if (process.env.CTD_REPO_ROOT) return process.env.CTD_REPO_ROOT;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../../data/kb/checkouts/agent-builder');
}

export function normalizeFilePath(input) {
  return String(input ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
}

function isSafeRelative(p) {
  if (!p || p.includes('\0')) return false;
  if (path.isAbsolute(p)) return false;
  return !p.split('/').includes('..');
}

export function fileOrigin(file) {
  const p = normalizeFilePath(file);
  if (p === FASTGPT_DIR || p.startsWith(`${FASTGPT_DIR}/`)) {
    return p.startsWith(PRO_DIR) ? 'fastgpt_pro' : 'fastgpt_oss';
  }
  return 'host';
}

const VERDICT_LABELS = Object.freeze({
  fastgpt_oss: 'FastGPT 开源问题',
  fastgpt_pro: 'FastGPT 官方代码问题（Pro 子模块）',
  adapter: 'backend/UI 与 FastGPT 开源的适配问题',
  own: '纯自研问题',
  unknown: '未定（缺少代码位置）',
});

const VERDICT_CONCLUSIONS = Object.freeze({
  fastgpt_oss: '可疑代码全部位于 FastGPT/ 子模块（上游开源代码），属于 FastGPT 开源代码自身问题；本仓只需升级子模块版本或向上游回传，不应在本仓适配层打补丁掩盖。',
  fastgpt_pro: '可疑代码全部位于 FastGPT/pro/ 子模块（FastGPT 官方 Pro 代码，非开源），属于 FastGPT 官方代码问题；本仓只需升级子模块或走官方渠道，不应在本仓适配层打补丁掩盖。',
  adapter: '可疑代码同时落在 FastGPT/ 子模块与本仓自研代码，属于 backend/UI 与 FastGPT 开源的适配问题，不是纯开源缺陷；优先排查本仓适配层（projects/）对上游接口/运行时语义的使用是否正确。',
  own: '可疑代码全部位于本仓自研代码（projects/ 等），属于纯自研问题；FastGPT 子模块无需改动。',
  unknown: '没有拿到可疑代码位置，无法判定是否 FastGPT 开源问题；请补 localize="done" 与 rca_basis.files（至少一个真实仓库路径）。',
});

const EXPLICIT_MAP = Object.freeze({
  fastgpt: 'fastgpt_oss',
  fastgpt_oss: 'fastgpt_oss',
  fastgpt_pro: 'fastgpt_pro',
  adapter: 'adapter',
  own: 'own',
  unknown: 'unknown',
});

/**
 * @param {string[]} files 可疑/已定位的文件路径（仓库根相对）
 * @param {{explicit?: string, repoRoot?: string, inspectSubmodule?: boolean}} opts
 */
export function classifyCodeOrigin(files = [], opts = {}) {
  const normalized = [...new Set([].concat(files || []).map(normalizeFilePath).filter(Boolean))];
  const buckets = { fastgpt_oss: [], fastgpt_pro: [], host: [] };
  for (const f of normalized) buckets[fileOrigin(f)].push(f);

  const totals = {
    total: normalized.length,
    fastgpt: buckets.fastgpt_oss.length + buckets.fastgpt_pro.length,
    fastgpt_oss: buckets.fastgpt_oss.length,
    fastgpt_pro: buckets.fastgpt_pro.length,
    host: buckets.host.length,
  };

  let verdict;
  if (!normalized.length) verdict = 'unknown';
  else if (totals.host === 0) verdict = totals.fastgpt_pro > 0 ? 'fastgpt_pro' : 'fastgpt_oss';
  else verdict = totals.fastgpt > 0 ? 'adapter' : 'own';

  const warnings = [];
  const explicitRaw = String(opts.explicit ?? '').trim().toLowerCase();
  const explicit = explicitRaw && explicitRaw !== 'auto' ? EXPLICIT_MAP[explicitRaw] : null;
  if (explicitRaw && explicitRaw !== 'auto' && !explicit) {
    warnings.push(`code_origin 只接受 auto / fastgpt / adapter / own，收到「${opts.explicit}」，已忽略`);
  }
  let overridden = false;
  if (explicit && explicit !== verdict) {
    overridden = true;
    warnings.push(`归属判定被使用者指定为「${VERDICT_LABELS[explicit]}」，与文件路径推断出的「${VERDICT_LABELS[verdict]}」不同`);
    verdict = explicit;
  }

  const submodule = opts.inspectSubmodule === false ? null : inspectFastgptSubmodule({ repoRoot: opts.repoRoot });

  const evidenceParts = [];
  if (totals.total) {
    evidenceParts.push(`可疑代码 ${totals.total} 处：FastGPT 子模块 ${totals.fastgpt} 处、本仓 ${totals.host} 处`);
  } else {
    evidenceParts.push('未提供可疑代码文件');
  }
  if (totals.fastgpt && submodule) {
    evidenceParts.push(`子模块 FastGPT @ ${submodule.commit.slice(0, 9)}${submodule.version ? `（${submodule.version}）` : ''}${submodule.dirty ? '，工作区有本地改动' : '，工作区无本地改动'}`);
  }

  return {
    verdict,
    label: VERDICT_LABELS[verdict],
    conclusion: VERDICT_CONCLUSIONS[verdict],
    fastgpt_oss: verdict === 'fastgpt_oss' || verdict === 'fastgpt_pro',
    counts: totals,
    buckets,
    submodule,
    overridden,
    basis: evidenceParts.join('；'),
    warnings,
  };
}

/**
 * FastgptBug 取值：使用者显式指定优先；否则纯子模块=是、适配/自研=否、未定位=不填。
 * 返回的 value 是 TD 选项文案（是/否），id 由 draft 用实时字段选项解析。
 */
export function resolveFastgptBug(explicit, attribution) {
  const raw = String(explicit ?? '').trim().toLowerCase();
  const yes = ['是', 'yes', 'true', '1', 'y'];
  const no = ['否', 'no', 'false', '0', 'n'];
  if (yes.includes(raw)) return { value: '是', source: '使用者显式指定', reason: '调用方指定 FastgptBug=是' };
  if (no.includes(raw)) return { value: '否', source: '使用者显式指定', reason: '调用方指定 FastgptBug=否' };
  if (raw && raw !== 'auto') {
    return { value: null, source: 'auto', reason: `fastgpt_bug 只接受 auto / 是 / 否，收到「${explicit}」，已按未判定处理`, invalid: true };
  }
  if (!attribution || attribution.verdict === 'unknown') {
    return { value: null, source: 'auto', reason: '没有代码归属证据，FastgptBug 留空待人工判定' };
  }
  if (attribution.verdict === 'fastgpt_oss' || attribution.verdict === 'fastgpt_pro') {
    return { value: '是', source: '自动判定（可疑代码全部位于 FastGPT 子模块）', reason: attribution.basis };
  }
  return { value: '否', source: `自动判定（${attribution.label}）`, reason: attribution.basis };
}

// ── git 取证（只读；任何失败都静默跳过，不能阻断建单）───────────────────
function git(args, cwd, timeout = 2500) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024,
    }).trim();
  } catch {
    return '';
  }
}

const submoduleCache = new Map(); // repoRoot -> { at, value }

/** 读子模块指针与版本（用于归属证据；不是判定依据本身） */
export function inspectFastgptSubmodule({ repoRoot = defaultCodeRoot(), ttlMs = 10_000 } = {}) {
  const dir = path.join(repoRoot, FASTGPT_DIR);
  if (!fs.existsSync(dir)) return null;
  const hit = submoduleCache.get(repoRoot);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;

  const commit = git(['rev-parse', 'HEAD'], dir);
  if (!commit) return null;
  const version = git(['describe', '--tags', '--always'], dir) || null;
  const dirty = Boolean(git(['status', '--porcelain', '--untracked-files=no'], dir));
  const value = { path: FASTGPT_DIR, commit, version, dirty };
  submoduleCache.set(repoRoot, { at: Date.now(), value });
  return value;
}

/**
 * 取每个可疑文件最近一次提交作者。
 * - `FastGPT/...` 在子模块自己的 git 里查，路径去掉前缀；
 * - 其余文件在本仓查；
 * - 文件不存在 / 不是 git 仓库 / 超时都跳过，绝不阻断出稿。
 */
export function lookupGitOwners(files = [], { repoRoot = defaultCodeRoot(), maxFiles = 10 } = {}) {
  const list = [...new Set([].concat(files || []).map(normalizeFilePath).filter(Boolean))].slice(0, maxFiles);
  if (!list.length || !fs.existsSync(repoRoot)) return [];

  const out = [];
  for (const file of list) {
    if (!isSafeRelative(file)) continue;
    const origin = fileOrigin(file);
    const cwd = origin === 'host' ? repoRoot : path.join(repoRoot, FASTGPT_DIR);
    const rel = origin === 'host' ? file : file.slice(`${FASTGPT_DIR}/`.length);
    if (!fs.existsSync(path.join(cwd, rel))) continue;

    const raw = git(['log', '-1', '--format=%an%x09%ae%x09%h%x09%ad', '--date=short', '--', rel], cwd);
    if (!raw) continue;
    const [name, email, commit, date] = raw.split('\n')[0].split('\t');
    if (!name) continue;
    out.push({
      name: name.trim(),
      email: (email || '').trim() || null,
      commit: commit || null,
      date: date || null,
      file,
      area: origin === 'host' ? '本仓' : (origin === 'fastgpt_pro' ? 'FastGPT Pro 子模块' : 'FastGPT 子模块'),
    });
  }
  return out;
}

/** 把最近提交作者按「同一人」去重，保留最近一条 */
export function dedupeOwners(owners = []) {
  const seen = new Map();
  for (const o of owners) {
    const key = String(o.td_user_id || o.email || o.name || '').toLowerCase();
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev || String(o.date || '') > String(prev.date || '')) seen.set(key, o);
  }
  return [...seen.values()];
}

/**
 * 建议指派：只给候选，不自动改 assigner。
 * 排序原则——能直接指派的人（TD 用户目录命中）优先，然后功能模块负责人，最后未入 TD 的提交作者。
 */
export function suggestAssigners({ attribution, moduleOwner, gitOwners = [], explicitAssigner = null } = {}) {
  const verdict = attribution?.verdict || 'unknown';
  const resolved = dedupeOwners(gitOwners).filter((o) => o.td_user_id);
  const unresolved = dedupeOwners(gitOwners).filter((o) => !o.td_user_id);

  const list = [];
  const push = (x) => {
    if (!x) return;
    const key = String(x.td_user_id || x.email || x.name || '').toLowerCase();
    if (!key || list.some((y) => String(y.td_user_id || y.email || y.name || '').toLowerCase() === key)) return;
    list.push(x);
  };

  const moduleItem = moduleOwner?.name
    ? {
      name: moduleOwner.name,
      td_user_id: moduleOwner.id ?? null,
      td_display_name: moduleOwner.name,
      source: '功能模块负责人',
      confidence: '中',
    }
    : null;

  if (verdict === 'fastgpt_oss' || verdict === 'fastgpt_pro') {
    // 开源问题：先落到 TD 上可指派的功能模块负责人，再列子模块提交作者（可能不在 TD）
    push(moduleItem);
    resolved.forEach((o) => push({ ...o, source: `代码最近修改人（${o.area}）`, confidence: '中' }));
    unresolved.forEach((o) => push({ ...o, source: `代码最近修改人（${o.area}，未在 TD 匹配到）`, confidence: '低' }));
  } else {
    // 适配/自研：本仓代码作者才是直接关系人，模块负责人退居其次
    const hostFirst = [...resolved].sort((a, b) => {
      const rank = (x) => (x.area === '本仓' ? 0 : 1);
      return rank(a) - rank(b);
    });
    hostFirst.forEach((o) => push({ ...o, source: `代码最近修改人（${o.area}）`, confidence: o.area === '本仓' ? '高' : '中' }));
    push(moduleItem);
    unresolved.forEach((o) => push({ ...o, source: `代码最近修改人（${o.area}，未在 TD 匹配到）`, confidence: '低' }));
  }

  if (explicitAssigner?.id) {
    push({
      name: explicitAssigner.name,
      td_user_id: explicitAssigner.id,
      td_display_name: explicitAssigner.name,
      source: '使用者指定',
      confidence: '高',
    });
  }
  return list;
}

export { VERDICT_LABELS, VERDICT_CONCLUSIONS };
