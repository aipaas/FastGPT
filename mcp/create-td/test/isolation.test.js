'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import { put, putWithId, get, update } from '../src/store.js';
import { createSession, getSession, closeSession } from '../src/session.js';
import { fingerprint } from '../src/util.js';

/**
 * 验收标准的核心：两个用户共享同一个服务进程时，任何对象都不能串号。
 * 这里直接对隔离机制下断言——它是"多用户各自挂载同一个 MCP"能否成立的地基。
 */

const A = fingerprint('token-of-user-a');
const B = fingerprint('token-of-user-b');

test('指纹：不同 token 必不同，且不可逆', () => {
  assert.notEqual(A, B);
  assert.equal(A.length, 16);
  assert.ok(!A.includes('token-of-user-a'));
  assert.equal(fingerprint('token-of-user-a'), A, '同 token 稳定');
});

test('store：A 的 evidence_id 对 B 返回 FORBIDDEN（不是"找不到"）', () => {
  const id = put('evidence', A, { hello: 'a' }, 60_000);
  assert.deepEqual(get('evidence', id, A), { hello: 'a' });
  assert.throws(() => get('evidence', id, B), (e) => e.stage === 'evidence' && e.code === 'EVIDENCE_FORBIDDEN');
});

test('store：A 的 draft_id 对 B 同样拒绝，且 draft 可原地更新', () => {
  putWithId('draft', 'draft_test_1', A, { fields: { summary: 'x' } }, 60_000);
  assert.throws(() => get('draft', 'draft_test_1', B), (e) => e.code === 'DRAFT_FORBIDDEN');

  update('draft', 'draft_test_1', { submitted: { key: '1' } });
  assert.equal(get('draft', 'draft_test_1', A).submitted.key, '1');
});

test('store：过期记录返回 EXPIRED，不返回旧值', () => {
  const id = put('obs', A, { lines: [] }, 1);
  return new Promise((resolve) => setTimeout(() => {
    assert.throws(() => get('obs', id, A), (e) => e.code === 'OBS_EXPIRED');
    resolve();
  }, 10));
});

test('会话：session_id 不能跨用户使用，关闭后即失效', () => {
  const conn = { ended: false, end() { this.ended = true; } };
  const id = createSession({ subject: A, target: { host: '10.0.0.1' }, conn });
  assert.throws(() => getSession(id, B), (e) => e.stage === 'session' && e.code === 'SESSION_FORBIDDEN');

  assert.equal(getSession(id, A).target.host, '10.0.0.1');
  closeSession(id);
  assert.equal(conn.ended, true, '关闭会话要断开底层连接');
  assert.throws(() => getSession(id, A), (e) => e.code === 'SESSION_EXPIRED');
});
