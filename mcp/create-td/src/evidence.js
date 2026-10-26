'use strict';

import { exec, classifyKubectlFailure } from './ssh.js';
import { getRecipe } from './recipes/index.js';
import { newId } from './util.js';

/**
 * 证据：把"远程取证"变成结构化事实，而不是一段自由文本。
 *
 * 三件事必须成立，否则证据不可信：
 * 1. 命令是常量（来自 recipe），参数白名单——取证过程本身不可被注入；
 * 2. 解析成字段（image/tag/digest/version/commit/start_time）——不是让 agent 从文本里猜；
 * 3. 缺什么就说缺（unresolved / degraded）——绝不从 tag 或旁证"推出"一个版本。
 */

const isKubectl = (cmd) => /^\s*kubectl\b/.test(String(cmd));

/** 执行一条配方并解析；kubectl 失败按层分类（没装/没权限/连不上集群） */
export async function runRecipe(conn, recipe, params = {}) {
  if (!recipe) throw new Error('unknown recipe');
  const cmd = recipe.build(params);
  const res = await exec(conn, cmd, recipe.maxBytes ? { maxBytes: recipe.maxBytes } : {});
  if (res.exitCode !== 0 && isKubectl(cmd)) throw classifyKubectlFailure(res);
  const parsed = recipe.parse(res.stdout, params);
  return { recipe: recipe.id, cmd, exitCode: res.exitCode, stderr: res.stderr, truncated: res.truncated, parsed };
}

/** 取一组版本号里出现最多的那个（并列时取首个），并给出全集 */
function mode(values) {
  const list = values.filter(Boolean);
  if (!list.length) return { value: null, distinct: [] };
  const counts = new Map();
  for (const v of list) counts.set(v, (counts.get(v) || 0) + 1);
  const distinct = [...counts.keys()];
  const value = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { value, distinct };
}

const semverOf = (s) => (String(s ?? '').match(/(\d+\.\d+\.\d+)/) || [])[1] || null;

/**
 * 采集证据：平台发布版本 + 全命名空间 Pod 镜像。
 *
 * kubectl 不可用是**明确失败**（stage=kubectl），但会把已经拿到的平台版本塞进 details，
 * 免得调用方为了一个 stage 重跑一遍 SSH。
 */
export async function collectEvidence({ conn, target, declaredVersion }) {
  const capturedAt = new Date().toISOString();

  const version = await runRecipe(conn, getRecipe('env.version'));
  const platform = version.parsed.platform || null;
  const warnings = [...(version.parsed.warnings || [])];

  let pods;
  try {
    pods = await runRecipe(conn, getRecipe('env.pods'));
  } catch (err) {
    err.details = {
      ...(err.details || {}),
      partial: platform ? { platform_version: platform.version, platform_raw: platform.raw } : null,
      note: '平台版本已取到，Pod 清单未取到——证据不完整，不能据此出草案',
    };
    throw err;
  }

  const components = pods.parsed.components || [];
  warnings.push(...(pods.parsed.warnings || []));

  const prod = components.filter((c) => c.kind !== '依赖');
  const bundle = components.filter((c) => c.kind === '镜像包');
  const vMode = mode(prod.map((c) => c.version));
  const cMode = mode(prod.map((c) => c.commit));

  const declared = declaredVersion ? String(declaredVersion).trim() : null;
  const declaredSemver = semverOf(declared);
  const deployed = platform?.version || vMode.value || null;
  const deployedSemver = semverOf(deployed);

  const versionEvidence = {
    declared,
    declared_source: declared ? '使用者提供' : null,
    deployed,
    deployed_source: platform?.version ? '平台版本文件 /sf/data/local/version' : (vMode.value ? '产线组件镜像路径版本段' : null),
    component_versions: vMode.distinct,
    commit: cMode.value,
    commit_source: cMode.value ? '镜像构建戳（17 位时间戳-commit）' : null,
    commits: cMode.distinct,
    // 只有两边都拿到才判断是否一致；缺一边就是"不知道"，不是"一致"
    match: declaredSemver && deployedSemver ? declaredSemver === deployedSemver : null,
  };

  const unresolved = [];
  if (!deployed) unresolved.push('deployed_version');
  if (!cMode.value) unresolved.push('commit');
  if (!platform?.patch) unresolved.push('patch');

  if (declared && !deployedSemver) {
    warnings.push(`使用者声明的版本 ${declared} 无法与环境实测版本比对（实测未取到版本号），请人工确认`);
  }
  if (versionEvidence.match === false) {
    warnings.push(`声明版本 ${declaredSemver} 与实测部署版本 ${deployedSemver} 不一致——请确认这条缺陷是在哪个版本上发现的`);
  }
  if (cMode.distinct.length > 1) {
    warnings.push(`产线组件存在 ${cMode.distinct.length} 个不同 commit（${cMode.distinct.join(', ')}），非统一构建`);
  }

  const evidence = {
    evidence_id: newId('ev'),
    captured_at: capturedAt,
    readonly: true,
    target: { host: target.host, port: target.port, user: target.user },
    probe: {
      version_cmd: version.cmd,
      pods_cmd: pods.cmd,
      commands_exit_code: { version: version.exitCode, pods: pods.exitCode },
      platform_file: platform?.raw || null,
    },
    platform: platform
      ? { version: platform.version, patch: platform.patch, build: platform.build, raw: platform.raw }
      : null,
    components: components.map((c) => ({
      name: c.name,
      kind: c.kind,
      image: c.image,
      tag: c.tag,
      digest: c.digest,
      version: c.version,
      version_source: c.version_source,
      commit: c.commit,
      commit_source: c.commit_source,
      instances: c.instances,
      namespaces: c.namespaces,
      first_start: c.first_start,
      restarts_max: c.restarts_max,
    })),
    pods: {
      total: pods.parsed.pods.length,
      namespaces: pods.parsed.namespaces || [],
      sample: (pods.parsed.pods || []).slice(0, 20),
      truncated: Boolean(pods.parsed.truncated),
    },
    counts: { total: components.length, prod: prod.length, bundle: bundle.length, dependency: components.length - prod.length },
    version_evidence: versionEvidence,
    warnings: [...new Set(warnings)],
    unresolved,
    // 声明了版本却测不到 → 降级（仍出草案，但显式标出来）
    degraded: Boolean(declared && !deployedSemver),
  };

  return evidence;
}

/** 证据的【环境版本】段渲染（HTML，逐组件完整镜像地址） */
export function renderEnvVersionLines(evidence) {
  const lines = [];
  const p = evidence?.platform;
  if (p) {
    const patch = p.patch ? `（${p.patch}）` : '';
    const build = p.build ? `，构建于 ${p.build}` : '';
    lines.push(`平台发布版本：${p.raw || p.version || '未知'}${patch}${build}`);
  }
  const prodLike = (evidence?.components || []).filter((c) => c.kind === '产线' || c.kind === '镜像包');
  for (const c of prodLike) {
    const repo = c.name !== imageRepoName(c.image) ? `${c.name}（仓库 ${imageRepoName(c.image)}）` : c.name;
    lines.push(`${repo} ${c.image}`);
  }
  return lines;
}

function imageRepoName(image) {
  const segs = String(image || '').split('/');
  const last = segs[segs.length - 1] || '';
  return last.split(':')[0] || '';
}

/** 证据摘要（给工具返回值用，不塞整份组件清单） */
export function summarizeEvidence(evidence) {
  const ve = evidence.version_evidence || {};
  return {
    evidence_id: evidence.evidence_id,
    captured_at: evidence.captured_at,
    target: evidence.target,
    platform: evidence.platform,
    deployed_version: ve.deployed,
    declared_version: ve.declared,
    version_match: ve.match,
    commit: ve.commit,
    counts: evidence.counts,
    prod_components: (evidence.components || [])
      .filter((c) => c.kind !== '依赖')
      .map((c) => ({ name: c.name, version: c.version, commit: c.commit })),
    degraded: evidence.degraded,
    unresolved: evidence.unresolved,
    warnings: evidence.warnings,
  };
}
