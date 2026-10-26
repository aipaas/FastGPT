'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import { parse as parseVersion } from '../src/recipes/version.js';
import { parsePods, parseEvents, classify } from '../src/recipes/k8s.js';
import { cmdPodLogs, cmdNodeLogs } from '../src/recipes/logs.js';
import { cmdFileRead, parseHttpLocal } from '../src/recipes/host.js';
import { ALL, INSPECT_OPS, LOG_OPS, assertReadonlyCorpus, opsCatalog, getRecipe } from '../src/recipes/index.js';

const podsDoc = {
  items: [
    {
      metadata: { name: 'fastgpt-abc', namespace: 'default' },
      spec: {
        nodeName: 'master-01',
        containers: [{
          name: 'fastgpt',
          image: '10.72.10.203:8082/fastgpt/develop-1.6.0/x86_64-20260915020035030-09156c18-a1b2c3d4/fastgpt:latest',
        }],
      },
      status: {
        phase: 'Running',
        startTime: '2026-09-15T02:10:00Z',
        containerStatuses: [{
          name: 'fastgpt',
          restartCount: 2,
          imageID: 'docker-pullable://10.72.10.203:8082/fastgpt/fastgpt@sha256:deadbeef',
        }],
      },
    },
    {
      metadata: { name: 'mongo-0', namespace: 'default' },
      spec: { containers: [{ name: 'mongo', image: 'mongo:4.4.30' }] },
      status: { phase: 'Running', containerStatuses: [{ name: 'mongo', restartCount: 0 }] },
    },
  ],
};

test('版本配方解析平台版本与补丁号', () => {
  const text = [
    '===V===',
    'Sangfor-Agent_Builder1.6.0',
    'build 2026-10-12 09:31',
    '===P===',
    'Sangfor-Agent_Builder1.6.0_P-002',
    '===END===',
  ].join('\n');
  const r = parseVersion(text);
  assert.equal(r.platform.version, '1.6.0');
  assert.equal(r.platform.build, '2026-10-12 09:31');
  assert.equal(r.patch, 'P-002');
});

test('版本配方读不到文件时给 warning 而不是猜', () => {
  const r = parseVersion('===V===\n===P===\n===END===');
  assert.equal(r.platform, null);
  assert.ok(r.warnings.length >= 1);
});

test('pods 解析：版本取镜像路径段、commit 取构建戳、digest 去掉 docker 前缀', () => {
  const r = parsePods(JSON.stringify(podsDoc));
  const fastgpt = r.components.find((c) => c.name === 'fastgpt');
  assert.equal(fastgpt.version, '1.6.0');
  assert.equal(fastgpt.version_source, '镜像路径版本段');
  assert.equal(fastgpt.commit, '09156c18');
  assert.equal(fastgpt.digest, '10.72.10.203:8082/fastgpt/fastgpt@sha256:deadbeef');
  assert.equal(fastgpt.kind, '产线');
  assert.equal(fastgpt.instances, 1);
  assert.equal(fastgpt.restarts_max, 2);
  assert.ok(fastgpt.image.endsWith('fastgpt:latest'), '完整镜像地址必须原样保留');

  const mongo = r.components.find((c) => c.name === 'mongo');
  assert.equal(mongo.kind, '依赖');
  assert.equal(mongo.version, '4.4.30');
  assert.equal(mongo.commit, null);
});

test('pods 解析：latest 不算版本，缺版本进 warnings 而不是瞎猜', () => {
  const doc = {
    items: [{
      metadata: { name: 'x', namespace: 'default' },
      spec: { containers: [{ name: 'mystery', image: 'reg.local/team/mystery:latest' }] },
      status: { phase: 'Running' },
    }],
  };
  const r = parsePods(JSON.stringify(doc));
  const c = r.components[0];
  assert.equal(c.version, null);
  assert.ok(r.warnings.some((w) => w.includes('mystery')));
});

test('pods 解析：JSON 被截断时给 warning 而不是抛错', () => {
  const r = parsePods('{"items":[{"metadata"');
  assert.deepEqual(r.components, []);
  assert.ok(r.warnings[0].includes('解析失败'));
});

test('镜像包与产线分类', () => {
  assert.equal(classify('fastgpt-dependencies-image'), '镜像包');
  assert.equal(classify('platform-apisix'), '产线');
  assert.equal(classify('redis'), '依赖');
});

test('events 解析按时间倒序并脱敏', () => {
  const doc = {
    items: [
      { metadata: { namespace: 'default' }, lastTimestamp: '2026-10-01T00:00:00Z', type: 'Warning', reason: 'OOMKilling', involvedObject: { kind: 'Pod', name: 'a' }, count: 3, message: 'token=abcdefgh1 oom' },
      { metadata: { namespace: 'default' }, lastTimestamp: '2026-10-02T00:00:00Z', type: 'Normal', reason: 'Pulled', involvedObject: { kind: 'Pod', name: 'b' }, message: 'ok' },
    ],
  };
  const r = parseEvents(JSON.stringify(doc));
  assert.equal(r.events[0].reason, 'Pulled');
  assert.ok(!r.events[1].message.includes('abcdefgh1'));
});

test('日志命令：grep 不进远端 shell，参数经单引号包裹', () => {
  const cmd = cmdPodLogs({ namespace: 'default', pod: 'p-1', since: '10m', tail: 100, kubectl_context: 'ctx' });
  assert.ok(cmd.startsWith("kubectl --context 'ctx' logs"));
  assert.ok(cmd.includes("--since='10m'"));
  assert.ok(!cmd.includes('grep'));

  const node = cmdNodeLogs({ unit: 'kubelet', since: '1h', tail: 50 });
  assert.ok(node.startsWith('journalctl'));
  assert.ok(node.includes("'-1h'"));
});

test('文件读取走白名单：head -c 限制 + 单引号包裹', () => {
  assert.ok(cmdFileRead({ path: '/sf/data/local/version' }).startsWith('head -c '));
});

test('http.local 解析状态码并截断响应体', () => {
  const r = parseHttpLocal('{"ok":true}\n===HTTP_CODE:200===');
  assert.equal(r.status, 200);
  assert.equal(r.ok, true);
  assert.ok(r.body.includes('ok'));
});

test('配方语料只读自检通过，且 op 清单可生成', () => {
  assert.doesNotThrow(() => assertReadonlyCorpus());
  assert.ok(ALL.length >= 10);
  assert.ok(INSPECT_OPS.includes('env.pods'));
  assert.ok(LOG_OPS.includes('env.logs.pod'));
  assert.ok(!INSPECT_OPS.includes('env.logs.pod'), '日志工具只走 td_env_logs');
  assert.match(opsCatalog(INSPECT_OPS), /env\.pods: /);
  assert.equal(getRecipe('env.nope'), null);
});
