'use strict';

import { K8S_KINDS, LIMITS } from '../config.js';
import { STAGE, fail } from '../errors.js';
import { PATTERN, quote, redact, truncateBytes, validateParams } from '../util.js';

/**
 * K8s 只读配方集：pods / nodes / describe / events / get。
 *
 * 一律 `kubectl get|describe`，没有任何写动词；kind 走白名单（Secret 刻意不在列），
 * namespace/name 走 k8s 命名正则，context 走标识符正则，全部经 quote() 拼入。
 */

// ── 产线组件判定（与 scripts/resolve_env.js 同口径）──────────────────────
// 为什么是"认得出是自家的 → 产线，其余一律依赖"：按依赖包名判在第一性上就不可靠
// （实测产线与依赖同处 agent-builder-chart-dependencies-image 一个镜像包）。
const PROD_COMPONENTS = new Set([
  'fastgpt', 'fastgpt-pro', 'fastgpt-plugin', 'fastgpt-mcp-server', 'fastgpt-code-sandbox',
  'fastgpt-volume-manager', 'fastgpt-agent-sandbox-proxy', 'fastgpt-plugin-gateway', 'fastgpt-help',
  'agent-builder-backend', 'agent-builder-ui', 'aipaas-sn', 'aiproxy', 'diting', 'dative',
  'pdf2text', 'file-parse', 'aipaas-sft', 'sft-bridge', 'opensandbox-controller', 'opensandbox-server',
  'apisix', 'platform-apisix',
]);
const PROD_PREFIX = /^(fastgpt|agent-builder|aipaas|opensandbox|platform-|dative|diting|aiproxy|pdf2text|sft-bridge)/;
const BUNDLE_RE = /-dependencies-image$/;

export function classify(name) {
  if (BUNDLE_RE.test(name)) return '镜像包';
  return (PROD_COMPONENTS.has(name) || PROD_PREFIX.test(name)) ? '产线' : '依赖';
}

const kctx = (ctx) => (ctx ? `--context ${quote(ctx)} ` : '');
const kubectl = (ctx, rest) => `kubectl ${kctx(ctx)}${rest}`;

// ── 命令 ──────────────────────────────────────────────────────────────────
export const cmdPods = (p) => kubectl(p.kubectl_context, 'get pods --all-namespaces -o json');
export const cmdNodes = (p) => kubectl(p.kubectl_context, 'get nodes -o wide');
export const cmdDescribePod = (p) =>
  kubectl(p.kubectl_context, `describe pod -n ${quote(p.namespace)} ${quote(p.pod)}`);
export const cmdEvents = (p) =>
  kubectl(p.kubectl_context, 'get events --all-namespaces --sort-by=.lastTimestamp -o json');
export const cmdK8sGet = (p) => {
  const kind = String(p.kind || '');
  if (!K8S_KINDS.includes(kind)) {
    throw fail(STAGE.PARAMS, 'KIND_NOT_ALLOWED', `kind 只允许：${K8S_KINDS.join('/')}（Secret 不可读）`);
  }
  const scope = p.namespace ? `-n ${quote(p.namespace)} ` : '--all-namespaces ';
  return kubectl(p.kubectl_context, `get ${quote(kind)} ${scope}${quote(p.name)} -o yaml`);
};

// ── 解析：镜像 → 版本 / commit / digest ──────────────────────────────────
/**
 * 版本与 commit 的来源写清楚（source 字段），因为"看起来像版本"的值有好几个：
 *   路径段 `<分支>-1.5.0` → version
 *   构建戳 `<17位时间戳>-<hash>` → commit
 * 都取不到就留 null 并进 pending，绝不从 tag（多为 latest）瞎猜。
 */
function parseImage(image, imageID) {
  const segs = String(image || '').split('/');
  const last = segs[segs.length - 1] || '';
  const [namePart, tag = ''] = last.split(':');
  const name = namePart || segs[segs.length - 2] || '';

  const vIdx = segs.findIndex((s) => /-[0-9]+\.[0-9]+\.[0-9]+/.test(s));
  const version = vIdx >= 0 ? ((segs[vIdx].match(/-([0-9]+\.[0-9]+\.[0-9]+[^/]*)$/) || [])[1] || null) : null;
  const buildSeg = segs.find((s) => /^[a-z0-9_]+-\d{17}-/.test(s)) || '';
  const commit = (buildSeg.match(/\d{17}-([0-9a-f]{6,40})/) || [])[1] || null;

  const tagIsVersion = Boolean(tag) && tag !== 'latest' && /\d+\.\d+/.test(tag);
  const digest = String(imageID || '').replace(/^docker-(pullable|preloaded)?:\/\//, '') || null;

  return {
    name,
    /** 完整镜像地址原样保留：复现者要拿它 docker pull，任何摘要都会丢掉分支/构建戳 */
    image: String(image || ''),
    tag: tag || null,
    digest,
    version: version || (tagIsVersion ? tag : null),
    version_source: version ? '镜像路径版本段' : (tagIsVersion ? '镜像 tag' : null),
    commit,
    commit_source: commit ? '镜像构建戳' : null,
    kind: classify(name),
  };
}

/**
 * 解析 `kubectl get pods -A -o json`。
 * 同时产出两样东西：逐 Pod 行（排障用）与按镜像聚合的组件清单（证据用）。
 */
export function parsePods(text, { maxRows = LIMITS.podListMaxRows } = {}) {
  let doc;
  try {
    doc = JSON.parse(String(text || '{}'));
  } catch {
    return {
      components: [], pods: [], namespaces: [],
      warnings: ['pods JSON 解析失败（可能被截断），请改用 env.nodes 或缩小范围重试'],
    };
  }
  const items = Array.isArray(doc.items) ? doc.items : [];
  const byName = new Map();
  const pods = [];
  const namespaces = new Set();
  const warnings = [];

  for (const pod of items) {
    const md = pod.metadata || {};
    const st = pod.status || {};
    const ns = md.namespace || 'default';
    namespaces.add(ns);

    const statusByName = new Map(
      (st.containerStatuses || []).map((c) => [c.name, c]),
    );
    let restarts = 0;
    for (const c of st.containerStatuses || []) restarts += Number(c.restartCount || 0);

    const images = (pod.spec?.containers || []).map((c) => {
      const cs = statusByName.get(c.name) || {};
      const parsed = parseImage(c.image, cs.imageID);
      const prev = byName.get(parsed.name);
      if (!prev) {
        byName.set(parsed.name, {
          ...parsed,
          namespaces: [ns],
          instances: 1,
          first_start: st.startTime || null,
          restarts_max: restarts,
        });
      } else {
        prev.instances += 1;
        if (!prev.namespaces.includes(ns)) prev.namespaces.push(ns);
        if (st.startTime && (!prev.first_start || st.startTime < prev.first_start)) prev.first_start = st.startTime;
        prev.restarts_max = Math.max(prev.restarts_max, restarts);
        if (!prev.digest && parsed.digest) prev.digest = parsed.digest;
      }
      return parsed.name;
    });

    pods.push({
      namespace: ns,
      name: md.name || '',
      node: pod.spec?.nodeName || null,
      phase: st.phase || null,
      start_time: st.startTime || null,
      restarts,
      images,
    });
  }

  const components = [...byName.values()]
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind.localeCompare(b.kind)));
  for (const c of components) {
    if (!c.version) warnings.push(`组件 ${c.name} 未取到版本（镜像路径无版本段、tag=${c.tag || '无'}）`);
    if (!c.commit) warnings.push(`组件 ${c.name} 未取到 commit（镜像路径无构建戳）`);
  }

  const truncated = pods.length > maxRows;
  return {
    components,
    pods: truncated ? pods.slice(0, maxRows) : pods,
    namespaces: [...namespaces].sort(),
    truncated,
    warnings: warnings.slice(0, 20),
  };
}

/** 解析 `kubectl get events -o json`：只留可行动字段 */
export function parseEvents(text, { maxRows = 100 } = {}) {
  let doc;
  try {
    doc = JSON.parse(String(text || '{}'));
  } catch {
    return { events: [], warnings: ['events JSON 解析失败（可能被截断）'] };
  }
  const items = Array.isArray(doc.items) ? doc.items : [];
  const events = items.map((e) => ({
    namespace: e.metadata?.namespace || null,
    last_seen: e.lastTimestamp || e.eventTime || e.metadata?.creationTimestamp || null,
    type: e.type || null,
    reason: e.reason || null,
    object: [e.involvedObject?.kind, e.involvedObject?.name].filter(Boolean).join('/') || null,
    count: Number(e.count || 1),
    message: redact(e.message || '').slice(0, 400),
  })).sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)));

  return {
    events: events.slice(0, maxRows),
    total: events.length,
    truncated: events.length > maxRows,
  };
}

// ── 配方 ──────────────────────────────────────────────────────────────────
export const recipePods = {
  id: 'env.pods',
  tool: 'inspect',
  title: '列出全部 Pod 与镜像版本（组件清单 + 逐 Pod 行）',
  readonly: true,
  maxBytes: 4 * 1024 * 1024, // 大集群的 pods JSON 可能超过默认上限
  params: { kubectl_context: { pattern: PATTERN.context } },
  build: cmdPods,
  parse: (text) => parsePods(text),
};

export const recipeNodes = {
  id: 'env.nodes',
  tool: 'inspect',
  title: '列出集群节点（版本/状态/资源）',
  readonly: true,
  params: { kubectl_context: { pattern: PATTERN.context } },
  build: cmdNodes,
  parse: (text) => ({ text: truncateBytes(text, LIMITS.cmdMaxBytes).text }),
};

export const recipeDescribePod = {
  id: 'env.pod.describe',
  tool: 'inspect',
  title: '查看 Pod 详情（重启原因/事件/资源压力）',
  readonly: true,
  params: {
    kubectl_context: { pattern: PATTERN.context },
    namespace: { required: true, pattern: PATTERN.namespace },
    pod: { required: true, pattern: PATTERN.k8sName },
  },
  build: cmdDescribePod,
  parse: (text) => {
    const t = truncateBytes(text, LIMITS.cmdMaxBytes);
    return { text: redact(t.text), truncated: t.truncated };
  },
};

export const recipeEvents = {
  id: 'env.events',
  tool: 'inspect',
  title: '列出集群事件（OOM/镜像拉取失败/调度失败）',
  readonly: true,
  maxBytes: 2 * 1024 * 1024,
  params: { kubectl_context: { pattern: PATTERN.context } },
  build: cmdEvents,
  parse: parseEvents,
};

export const recipeK8sGet = {
  id: 'env.k8s.get',
  tool: 'inspect',
  title: '读取 K8s 对象 YAML（Secret 不可读，敏感值打码）',
  readonly: true,
  params: {
    kubectl_context: { pattern: PATTERN.context },
    kind: { required: true, enum: [...K8S_KINDS] },
    name: { required: true, pattern: PATTERN.k8sName },
    namespace: { pattern: PATTERN.namespace },
  },
  build: cmdK8sGet,
  parse: (text) => {
    const t = truncateBytes(text, LIMITS.yamlMaxBytes);
    return { yaml: redact(t.text), truncated: t.truncated };
  },
};

export const recipes = [recipePods, recipeNodes, recipeDescribePod, recipeEvents, recipeK8sGet];

export { validateParams };
