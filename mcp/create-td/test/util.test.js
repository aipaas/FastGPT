'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import { truncateBytes, redact, parseLogLines, validateParams, quote } from '../src/util.js';
import { PATTERN } from '../src/util.js';

test('truncateBytes 按字节截断且不切断多字节字符', () => {
  const r = truncateBytes('中文中文', 7); // 每字 3 字节
  assert.equal(r.truncated, true);
  assert.ok(Buffer.byteLength(r.text, 'utf8') <= 7);
  assert.ok(!r.text.includes('\uFFFD'));
});

test('redact 打掉 token/密码/私钥/JWT', () => {
  const text = [
    'password: supersecret123',
    'Authorization: Bearer abcdefghijklmnop',
    'token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcd',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----',
  ].join('\n');
  const out = redact(text);
  assert.ok(!out.includes('supersecret123'));
  assert.ok(!out.includes('abcdefghijklmnop'));
  assert.ok(!out.includes('MIIE'));
  assert.ok(out.includes('password'));
});

test('parseLogLines 结构化时间戳/级别，并按本地 grep 过滤', () => {
  const raw = [
    '2026-10-26T10:00:00Z INFO started',
    '2026-10-26T10:00:01Z ERROR boom',
    '2026-10-26T10:00:02Z WARN slow',
  ].join('\n');
  const all = parseLogLines(raw, { maxLines: 10 });
  assert.equal(all.lines.length, 3);
  assert.equal(all.lines[1].level, 'ERROR');
  assert.equal(all.lines[2].level, 'WARN');

  const onlyErr = parseLogLines(raw, { level: 'ERROR', maxLines: 10 });
  assert.equal(onlyErr.lines.length, 1);

  const grep = parseLogLines(raw, { grep: 'slo', maxLines: 10 });
  assert.equal(grep.lines.length, 1);
  assert.match(grep.lines[0].msg, /slow/);
});

test('parseLogLines 拒绝非法正则（参数错误而不是崩溃）', () => {
  assert.throws(() => parseLogLines('x', { grep: '([', maxLines: 5 }), (e) => e.stage === 'params');
});

test('validateParams 填默认值、校验枚举、拒绝注入型 host', () => {
  const spec = {
    since: { default: '10m', pattern: PATTERN.since },
    tail: { type: 'number', default: 200, min: 1, max: 1000 },
    host: { pattern: PATTERN.host },
  };
  const ok = validateParams(spec, { host: '10.109.96.119' });
  assert.equal(ok.since, '10m');
  assert.equal(ok.tail, 200);

  assert.throws(() => validateParams(spec, { host: 'a; rm -rf /' }), (e) => e.stage === 'params');
  assert.throws(() => validateParams(spec, { tail: 9999 }), (e) => e.stage === 'params');
});

test('quote 单引号转义后不会逃逸', () => {
  assert.equal(quote("a'b"), `'a'\\''b'`);
});
