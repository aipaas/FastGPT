'use strict';

import { LIMITS } from './config.js';
import { STAGE, fail } from './errors.js';
import { newId } from './util.js';
import { closeConnection } from './ssh.js';

/**
 * 会话池：一次 probe 建立连接，后续 logs/inspect 复用，省掉每次 0.3~1s 握手。
 *
 * 三条纪律：
 * 1. **只持连接，不持密码**——密码只在建连瞬间使用，不留在任何结构里；
 * 2. 每条记录绑 `subject`（token 指纹），A 拿到 B 的 session_id 一律拒绝；
 * 3. 空闲 90s 或超过 30min 总寿命即关闭；关闭后再用返回 session_expired，
 *    由调用方重新提供凭据，而不是服务端悄悄重连。
 */

const sessions = new Map();
let sweeper = null;

function sweep() {
  const now = Date.now();
  for (const [id, rec] of sessions) {
    const idle = now - rec.lastUsedAt;
    const aged = now - rec.createdAt;
    if (idle > LIMITS.sessionIdleMs || aged > LIMITS.sessionTtlMs) {
      closeConnection(rec.conn);
      sessions.delete(id);
    }
  }
}

function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(sweep, 30_000);
  sweeper.unref?.();
}

function evictIfNeeded(subject) {
  if (sessions.size >= LIMITS.sessionMaxGlobal) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)[0];
    if (oldest) { closeConnection(oldest[1].conn); sessions.delete(oldest[0]); }
  }
  const mine = [...sessions.entries()].filter(([, r]) => r.subject === subject);
  if (mine.length >= LIMITS.sessionMaxPerSubject) {
    mine.sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
    for (const [id, rec] of mine.slice(0, mine.length - LIMITS.sessionMaxPerSubject + 1)) {
      closeConnection(rec.conn);
      sessions.delete(id);
    }
  }
}

export function createSession({ subject, target, conn }) {
  ensureSweeper();
  evictIfNeeded(subject);
  const id = newId('sess');
  const now = Date.now();
  sessions.set(id, {
    id, subject, target, conn,
    createdAt: now, lastUsedAt: now,
  });
  return id;
}

export function getSession(id, subject) {
  if (!id) throw fail(STAGE.SESSION, 'SESSION_REQUIRED', '缺少 session_id（先调用 td_env_probe 建立会话）');
  const rec = sessions.get(id);
  if (!rec) {
    throw fail(STAGE.SESSION, 'SESSION_EXPIRED',
      '会话不存在或已过期（空闲超过 90s）。请重新调用 td_env_probe 建立会话。');
  }
  if (rec.subject !== subject) {
    throw fail(STAGE.SESSION, 'SESSION_FORBIDDEN', '该 session_id 不属于当前 token');
  }
  if (Date.now() - rec.lastUsedAt > LIMITS.sessionIdleMs) {
    closeConnection(rec.conn);
    sessions.delete(id);
    throw fail(STAGE.SESSION, 'SESSION_EXPIRED', '会话空闲超时，已回收。请重新调用 td_env_probe。');
  }
  rec.lastUsedAt = Date.now();
  return rec;
}

export function closeSession(id) {
  const rec = sessions.get(id);
  if (!rec) return;
  closeConnection(rec.conn);
  sessions.delete(id);
}

export function sessionStats() {
  return { count: sessions.size };
}

export function closeAll() {
  for (const rec of sessions.values()) closeConnection(rec.conn);
  sessions.clear();
}
