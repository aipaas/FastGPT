'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import { put, putWithId, get } from '../src/store.js';
import { newId, fingerprint } from '../src/util.js';

/**
 * 155 现场缺陷（使用者连续 4 次 td_submit_defect 全回 EVIDENCE_EXPIRED）：
 * 报错里的 id 是 ev_…，而 td_env_probe 给的是 evidence_…。根因是同一份证据有**两个身份**——
 * value 自带 newId('ev')，而 put() 登记时又造一个 evidence_<uuid> 当存储键；草案存的是前者、
 * 提交查表用的是后者的表，所以无论间隔多短、重试多少次都必然查不到。
 */

const SUBJECT = fingerprint('token-of-evidence-test');
const OTHER = fingerprint('token-of-another-user');

// 与 collectEvidence 同形：id 由采集层自带
const mint = () => ({ evidence_id: newId('ev'), target: { host: '10.109.96.111' } });

test('反例：put() 另造存储键，自带 id 查不到（就是那次 EVIDENCE_EXPIRED）', () => {
  const ev = mint();
  const key = put('evidence', SUBJECT, ev, 60_000);
  assert.notEqual(key, ev.evidence_id, 'put 造的是另一个 id');
  assert.deepEqual(get('evidence', key, SUBJECT), ev, '按存储键能查到');
  assert.throws(
    () => get('evidence', ev.evidence_id, SUBJECT),
    (e) => e.stage === 'evidence' && e.code === 'EVIDENCE_EXPIRED',
    '按自带 id 查表必然 EXPIRED —— 草案绑的就是它，提交侧走的就是这条',
  );
});

test('正例：putWithId 用自带 id 登记 → probe/draft/submit 三处同一个身份', () => {
  const ev = mint();
  putWithId('evidence', ev.evidence_id, SUBJECT, ev, 60_000);
  const published = ev.evidence_id; // probe 对外发布的 id
  const bound = get('evidence', published, SUBJECT).evidence_id; // 草案写进 draft 的 id
  assert.equal(bound, published, '草案绑的 id 与对外发布的 id 同源');
  assert.deepEqual(get('evidence', bound, SUBJECT), ev, '提交侧按草案里的 id 能查回证据');
});

test('改用 putWithId 不绕开归属校验：别人的 token 仍 FORBIDDEN', () => {
  const ev = mint();
  putWithId('evidence', ev.evidence_id, SUBJECT, ev, 60_000);
  assert.throws(() => get('evidence', ev.evidence_id, OTHER), (e) => e.code === 'EVIDENCE_FORBIDDEN');
});
