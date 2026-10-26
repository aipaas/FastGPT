'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { collectEvidence, renderEnvVersionLines, summarizeEvidence } from '../src/evidence.js';

const VERSION_TEXT = [
  '===V===',
  'Sangfor-Agent_Builder1.6.0',
  'build 2026-10-12 09:31',
  '===P===',
  'Sangfor-Agent_Builder1.6.0_P-002',
  '===END===',
].join('\n');

const PODS_JSON = JSON.stringify({
  items: [
    {
      metadata: { name: 'fastgpt-1', namespace: 'default' },
      spec: { nodeName: 'master-01', containers: [{ name: 'fastgpt', image: 'reg.local/fastgpt/develop-1.6.0/x86_64-20260915020035030-09156c18-a1b2c3d4/fastgpt:latest' }] },
      status: { phase: 'Running', startTime: '2026-09-15T02:10:00Z', containerStatuses: [{ name: 'fastgpt', restartCount: 1, imageID: 'docker-pullable://reg.local/fastgpt@sha256:abc' }] },
    },
    {
      metadata: { name: 'fastgpt-pro-1', namespace: 'default' },
      spec: { containers: [{ name: 'fastgpt-pro', image: 'reg.local/fastgpt-pro/develop-1.6.0/x86_64-20260915020035030-09156c18-b2c3d4e5/fastgpt-pro:latest' }] },
      status: { phase: 'Running', containerStatuses: [{ name: 'fastgpt-pro', restartCount: 0 }] },
    },
    {
      metadata: { name: 'redis-0', namespace: 'default' },
      spec: { containers: [{ name: 'redis', image: 'redis:7.2.16' }] },
      status: { phase: 'Running', containerStatuses: [{ name: 'redis', restartCount: 0 }] },
    },
  ],
});

/** 假 SSH：按顺序返回预设输出，close 码可指定（用来模拟 kubectl 缺失） */
function fakeConn(outputs) {
  let i = 0;
  return {
    exec(_cmd, cb) {
      const stream = new EventEmitter();
      stream.stderr = new EventEmitter();
      const item = outputs[i++] ?? { out: '', code: 0 };
      cb(null, stream);
      // 必须异步：exec 在回调返回后才注册 listener
      setImmediate(() => {
        const { out = '', err = '', code = 0 } = item;
        if (out) stream.emit('data', Buffer.from(out, 'utf8'));
        if (err) stream.stderr.emit('data', Buffer.from(err, 'utf8'));
        stream.emit('close', code);
      });
    },
  };
}

const TARGET = { host: '10.109.96.119', port: 22345, user: 'root' };

test('证据：平台版本 + 组件版本 + commit 全部结构化', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: PODS_JSON }]);
  const ev = await collectEvidence({ conn, target: TARGET, declaredVersion: '1.6.0' });

  assert.match(ev.evidence_id, /^ev_/);
  assert.equal(ev.readonly, true);
  assert.deepEqual(ev.target, TARGET, '证据里不含密码，只有 host/port/user');
  assert.equal(ev.platform.version, '1.6.0');
  assert.equal(ev.platform.patch, 'P-002');
  assert.equal(ev.version_evidence.deployed, '1.6.0');
  assert.equal(ev.version_evidence.declared, '1.6.0');
  assert.equal(ev.version_evidence.match, true);
  assert.equal(ev.version_evidence.commit, '09156c18');
  assert.equal(ev.counts.prod, 2);
  assert.equal(ev.counts.dependency, 1);
  assert.equal(ev.degraded, false);
  assert.deepEqual(ev.unresolved, []);
  assert.equal(ev.pods.total, 3);
});

test('证据：声明版本与实测不一致时给 warning，且 match=false', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: PODS_JSON }]);
  const ev = await collectEvidence({ conn, target: TARGET, declaredVersion: '1.5.0' });
  assert.equal(ev.version_evidence.match, false);
  assert.ok(ev.warnings.some((w) => w.includes('不一致')));
});

test('证据：读不到版本文件时用组件版本兜底并标出来源', async () => {
  const conn = fakeConn([{ out: '===V===\n===P===\n===END===' }, { out: PODS_JSON }]);
  const ev = await collectEvidence({ conn, target: TARGET, declaredVersion: '1.6.0' });
  assert.equal(ev.platform, null);
  assert.equal(ev.version_evidence.deployed, '1.6.0');
  assert.equal(ev.version_evidence.deployed_source, '产线组件镜像路径版本段');
  assert.ok(ev.unresolved.includes('patch'));
});

test('证据：kubectl 缺失 → stage=kubectl，并把已取到的平台版本带在 details 里', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: '', err: 'bash: kubectl: command not found', code: 127 }]);
  await assert.rejects(
    () => collectEvidence({ conn, target: TARGET }),
    (err) => {
      assert.equal(err.stage, 'kubectl');
      assert.equal(err.code, 'MISSING');
      assert.equal(err.details.partial.platform_version, '1.6.0');
      return true;
    },
  );
});

test('证据：无 kubeconfig 权限 → stage=kubectl/FORBIDDEN', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: '', err: 'Error from server (Forbidden): pods is forbidden', code: 1 }]);
  await assert.rejects(() => collectEvidence({ conn, target: TARGET }), (err) => err.stage === 'kubectl' && err.code === 'FORBIDDEN');
});

test('证据渲染：只输出产线与镜像包，依赖镜像不进正文', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: PODS_JSON }]);
  const ev = await collectEvidence({ conn, target: TARGET, declaredVersion: '1.6.0' });
  const lines = renderEnvVersionLines(ev);
  assert.ok(lines[0].includes('平台发布版本'));
  assert.ok(lines.some((l) => l.includes('reg.local/fastgpt/develop-1.6.0')));
  assert.ok(!lines.some((l) => l.includes('redis')), '依赖镜像不进【环境版本】段');
});

test('证据摘要：不塞整份组件清单，只留产线组件的 name/version/commit', async () => {
  const conn = fakeConn([{ out: VERSION_TEXT }, { out: PODS_JSON }]);
  const ev = await collectEvidence({ conn, target: TARGET });
  const s = summarizeEvidence(ev);
  assert.equal(s.version_match, null, '没给声明版本时不判断一致性');
  assert.equal(s.prod_components.length, 2);
  assert.ok(!s.prod_components.some((c) => c.name === 'redis'), '依赖组件不进摘要');
  assert.equal(s.target.host, TARGET.host);
});
