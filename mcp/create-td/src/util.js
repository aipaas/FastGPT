'use strict';

import crypto from 'node:crypto';
import { STAGE, fail } from './errors.js';

// ── 基础 ──────────────────────────────────────────────────────────────────

export const bytesOf = (s) => Buffer.byteLength(String(s ?? ''), 'utf8');

/** token/密码指纹（只用于绑定归属，不可逆） */
export const fingerprint = (secret) =>
  crypto.createHash('sha256').update(String(secret ?? '')).digest('hex').slice(0, 16);

export const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;

/** 按字节截断（不切断多字节字符），返回是否截断 */
export function truncateBytes(text, maxBytes) {
  const str = String(text ?? '');
  if (bytesOf(str) <= maxBytes) return { text: str, truncated: false };
  const buf = Buffer.from(str, 'utf8').subarray(0, maxBytes);
  let out = buf.toString('utf8');
  // subarray 可能切在多字节中间，末尾出现替换符就丢掉最后一个不完整字符
  if (out.endsWith('\uFFFD')) out = out.slice(0, -1);
  return { text: out, truncated: true };
}

/** POSIX shell 单引号转义。参数必须是已通过白名单校验的常量/枚举，切勿用于自由文本。 */
export const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export const clampInt = (v, min, max, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
};

// ── 脱敏 ──────────────────────────────────────────────────────────────────

const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const KV_RE = /\b([A-Za-z0-9_.-]*(?:token|password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(["']?)([^\s"',;}]{4,})\3/gi;

/**
 * 文本脱敏：密码/token/私钥/Bearer/JWT → ***。
 * 证据、日志、YAML 在返回给调用方之前一律过这里——否则"取证"会变成二次泄漏。
 */
export function redact(text) {
  return String(text ?? '')
    .replace(PRIVATE_KEY_RE, '-----BEGIN PRIVATE KEY-----***-----END PRIVATE KEY-----')
    .replace(BEARER_RE, '$1***')
    .replace(JWT_RE, '***')
    .replace(KV_RE, (_m, key, sep) => `${key}${sep}***`);
}

/** 统计脱敏次数，便于在返回值里给出 redactions 提示 */
export function redactWithCount(text) {
  const before = String(text ?? '');
  const after = redact(before);
  return { text: after, redacted: before === after ? 0 : 1 };
}

// ── 日志行 ────────────────────────────────────────────────────────────────

const TS_RE = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s*(.*)$/;
const LEVEL_RE = /\b(FATAL|PANIC|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)\b/i;
const LEVEL_ALIAS = { ERR: 'ERROR', WARNING: 'WARN' };

/**
 * 日志解析：时间戳 / 级别 / 正文 结构化，grep 与级别过滤在本地做。
 *
 * ⚠️ grep 由调用方给，但**绝不进远端 shell**——远端只跑固定的 kubectl/journalctl，
 *    过滤在这里做。这既防注入，也让返回值天生是结构化的。
 */
export function parseLogLines(text, { grep, level, maxLines }) {
  let re = null;
  if (grep) {
    if (String(grep).length > 200) throw fail(STAGE.PARAMS, 'BAD_GREP', 'grep 长度超过 200');
    try {
      re = new RegExp(grep, 'i');
    } catch (e) {
      throw fail(STAGE.PARAMS, 'BAD_REGEX', `grep 不是合法正则：${e.message}`);
    }
  }
  const wantLevel = level ? String(level).toUpperCase() : null;

  const rawLines = String(text ?? '').split(/\r?\n/).filter((l) => l.trim() !== '');
  const scanned = rawLines.length;
  const lines = [];
  for (const raw of rawLines) {
    if (re && !re.test(raw)) continue;
    const m = raw.match(TS_RE);
    const ts = m ? m[1] : null;
    const body = m ? m[2] : raw;
    const lm = body.match(LEVEL_RE);
    const lv = lm ? (LEVEL_ALIAS[lm[1].toUpperCase()] || lm[1].toUpperCase()) : null;
    if (wantLevel && lv !== wantLevel) continue;
    lines.push({ ts, level: lv, msg: body });
  }
  const kept = lines.length > maxLines ? lines.slice(-maxLines) : lines;
  return {
    lines: kept,
    scanned,
    matched: lines.length,
    truncated: lines.length > maxLines,
  };
}

// ── 入参校验 ──────────────────────────────────────────────────────────────

/**
 * 极简声明式校验（不引 zod，核心层保持零依赖以便单测）。
 * spec: { name: { type, required, default, pattern, enum, min, max, maxLength } }
 */
export function validateParams(spec, input) {
  const out = {};
  const errors = [];
  for (const [name, rule] of Object.entries(spec)) {
    let v = input?.[name];
    if (v === undefined || v === null || v === '') {
      if (rule.default !== undefined) v = rule.default;
      else if (rule.required) { errors.push(`${name} 必填`); continue; }
      else continue;
    }
    if (rule.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) { errors.push(`${name} 必须是数字`); continue; }
      v = n;
      if (rule.min !== undefined && v < rule.min) { errors.push(`${name} 不得小于 ${rule.min}`); continue; }
      if (rule.max !== undefined && v > rule.max) { errors.push(`${name} 不得大于 ${rule.max}`); continue; }
    } else if (rule.type === 'boolean') {
      v = v === true || v === 'true';
    } else {
      v = String(v);
      if (rule.maxLength && v.length > rule.maxLength) { errors.push(`${name} 长度超过 ${rule.maxLength}`); continue; }
      if (rule.pattern && !rule.pattern.test(v)) { errors.push(`${name} 格式非法：${v}`); continue; }
      if (rule.enum && !rule.enum.includes(v)) { errors.push(`${name} 取值必须是 ${rule.enum.join('/')}`); continue; }
    }
    out[name] = v;
  }
  if (errors.length) throw fail(STAGE.PARAMS, 'BAD_PARAMS', errors.join('；'), { errors });
  return out;
}

/** 常用格式（与 recipes 共用） */
export const PATTERN = Object.freeze({
  host: /^[A-Za-z0-9]([A-Za-z0-9._-]{0,252})$/,
  k8sName: /^[a-z0-9]([a-z0-9.-]{0,62})$/,
  namespace: /^[a-z0-9]([a-z0-9-]{0,62})$/,
  container: /^[a-z0-9]([a-z0-9.-]{0,62})$/,
  context: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  unit: /^[A-Za-z0-9@._-]{1,64}$/,
  since: /^\d{1,4}[smhd]$/,
  port: /^\d{1,5}$/,
});

/** 只给「/sf/data/local/...」这类白名单前缀的路径放行 */
export function assertReadablePath(p, prefixes) {
  const s = String(p ?? '');
  if (!s.startsWith('/') || s.includes('..') || /[\s;|&$`]/.test(s)) {
    throw fail(STAGE.PARAMS, 'BAD_PATH', `路径非法：${s}`);
  }
  if (!prefixes.some((pre) => s === pre || s.startsWith(pre))) {
    throw fail(STAGE.PARAMS, 'PATH_NOT_ALLOWED', `路径不在只读白名单内：${s}`, { allowed: prefixes });
  }
  return s;
}

/** http_get 的 path 校验：只允许普通 URL path + 简单 query，禁止 .. 与命令字符 */
export function assertLocalHttpPath(p) {
  const s = String(p ?? '/');
  if (!s.startsWith('/') || s.includes('..') || /[\s;|&$`\\]/.test(s)) {
    throw fail(STAGE.PARAMS, 'BAD_HTTP_PATH', `path 非法：${s}`);
  }
  return s;
}
