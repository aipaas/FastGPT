'use strict';

import { LIMITS } from './config.js';
import { STAGE, fail } from './errors.js';
import { newId } from './util.js';

/**
 * 短时对象存储（证据 / 观察 / 草稿）。
 *
 * 为什么要有它：agent 不该把上千行日志抄进上下文，也不该有机会"编"日志。
 * 读操作返回 obs_id，草案只引用 id，引文由服务端渲染——证据与引用同源。
 *
 * 只存**非敏感**派生数据：连接凭据从不入库；证据里的敏感值已在采集时脱敏。
 */

const KIND_STAGE = { evidence: STAGE.EVIDENCE, obs: STAGE.OBS, draft: STAGE.DRAFT };
const stores = {
  evidence: new Map(),
  obs: new Map(),
  draft: new Map(),
};

let sweeper = null;
function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    const now = Date.now();
    for (const map of Object.values(stores)) {
      for (const [id, rec] of map) if (rec.expiresAt <= now) map.delete(id);
    }
  }, 60_000);
  sweeper.unref?.();
}

function trim(map) {
  if (map.size <= LIMITS.storeMaxEntries) return;
  const extra = map.size - LIMITS.storeMaxEntries;
  const ids = [...map.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
    .slice(0, extra).map(([id]) => id);
  for (const id of ids) map.delete(id);
}

export function put(kind, subject, value, ttlMs) {
  ensureSweeper();
  const map = stores[kind];
  if (!map) throw new Error(`unknown store kind: ${kind}`);
  const id = newId(kind);
  const now = Date.now();
  map.set(id, {
    id, subject, value,
    createdAt: now,
    expiresAt: now + ttlMs,
  });
  trim(map);
  return id;
}

/**
 * 以调用方给定的 id 落库。
 * 草稿需要「先有 id 再渲染预览」，所以 id 由 draft 层生成、这里只负责登记；
 * 归属校验与 TTL 行为与 put() 完全一致。
 */
export function putWithId(kind, id, subject, value, ttlMs) {
  ensureSweeper();
  const map = stores[kind];
  if (!map) throw new Error(`unknown store kind: ${kind}`);
  const now = Date.now();
  map.set(id, { id, subject, value, createdAt: now, expiresAt: now + ttlMs });
  trim(map);
  return id;
}

export function get(kind, id, subject) {
  const map = stores[kind];
  const stage = KIND_STAGE[kind] || STAGE.INTERNAL;
  if (!id) throw fail(stage, `${kind.toUpperCase()}_REQUIRED`, `缺少 ${kind}_id`);
  const rec = map.get(id);
  if (!rec || rec.expiresAt <= Date.now()) {
    map.delete(id);
    throw fail(stage, `${kind.toUpperCase()}_EXPIRED`, `${kind}_id 不存在或已过期：${id}`);
  }
  if (rec.subject !== subject) {
    throw fail(stage, `${kind.toUpperCase()}_FORBIDDEN`, `该 ${kind}_id 不属于当前 token`);
  }
  return rec.value;
}

export function update(kind, id, patch) {
  const map = stores[kind];
  const rec = map.get(id);
  if (!rec) return null;
  rec.value = { ...rec.value, ...patch };
  return rec.value;
}

export function stats() {
  return Object.fromEntries(Object.entries(stores).map(([k, m]) => [k, m.size]));
}
