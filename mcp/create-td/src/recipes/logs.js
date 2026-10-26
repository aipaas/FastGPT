'use strict';

import { LIMITS } from '../config.js';
import { PATTERN, quote } from '../util.js';
import { parseLogLines, redact } from '../util.js';

/**
 * 日志配方：Pod 日志 / 主机 journal。
 *
 * grep 与 level 都是**本地过滤**：远端只跑固定的 kubectl logs / journalctl。
 * 这样既不会把调用方文本拼进 shell（注入面为 0），返回的也天生是结构化行。
 */

const kctx = (ctx) => (ctx ? `--context ${quote(ctx)} ` : '');

export const cmdPodLogs = (p) => [
  `kubectl ${kctx(p.kubectl_context)}logs`,
  `-n ${quote(p.namespace)}`,
  quote(p.pod),
  p.container ? `-c ${quote(p.container)}` : '',
  `--since=${quote(p.since)}`,
  `--tail=${p.tail}`,
  '--timestamps',
].filter(Boolean).join(' ');

export const cmdNodeLogs = (p) => [
  'journalctl',
  `-u ${quote(p.unit)}`,
  `-n ${p.tail}`,
  `--since ${quote('-' + p.since)}`,
  '--no-pager',
  '-o short-iso',
].join(' ');

/** 日志统一解析：结构化行 + 脱敏 + 行数上限 */
export function parseLogs(text, p) {
  const parsed = parseLogLines(text, { grep: p.grep, level: p.level, maxLines: p.tail });
  const lines = parsed.lines.map((l) => ({ ...l, msg: redact(l.msg) }));
  return {
    lines,
    scanned: parsed.scanned,
    matched: parsed.matched,
    truncated: parsed.truncated,
    hint: parsed.truncated
      ? '结果被截断：请缩小 since、指定 container 或加 grep 关键字'
      : undefined,
  };
}

export const recipePodLogs = {
  id: 'env.logs.pod',
  tool: 'logs',
  title: '读取 Pod 日志（按 since/tail 取，支持本地 grep 与级别过滤）',
  readonly: true,
  params: {
    kubectl_context: { pattern: PATTERN.context },
    namespace: { required: true, pattern: PATTERN.namespace },
    pod: { required: true, pattern: PATTERN.k8sName },
    container: { pattern: PATTERN.container },
    since: { default: '10m', pattern: PATTERN.since },
    tail: { type: 'number', default: LIMITS.logMaxLines, min: 1, max: 1000 },
    grep: { maxLength: 200 },
    level: { enum: ['ERROR', 'WARN', 'INFO', 'DEBUG', 'FATAL', 'TRACE', 'PANIC'] },
  },
  build: cmdPodLogs,
  parse: parseLogs,
};

export const recipeNodeLogs = {
  id: 'env.logs.node',
  tool: 'logs',
  title: '读取主机 systemd 服务日志（journalctl）',
  readonly: true,
  params: {
    unit: { required: true, pattern: PATTERN.unit },
    since: { default: '10m', pattern: PATTERN.since },
    tail: { type: 'number', default: LIMITS.logMaxLines, min: 1, max: 1000 },
    grep: { maxLength: 200 },
    level: { enum: ['ERROR', 'WARN', 'INFO', 'DEBUG', 'FATAL', 'TRACE', 'PANIC'] },
  },
  build: cmdNodeLogs,
  parse: parseLogs,
};

export const recipes = [recipePodLogs, recipeNodeLogs];
