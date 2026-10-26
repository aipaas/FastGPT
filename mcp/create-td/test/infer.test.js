'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stripQuoted, parseSeverity, inferSeverity, inferDefectType, inferDiscoveryWay,
  inferProjectStage, inferMissType, inferModule, resolveModulePath, inferSteps,
  buildSummary, inferFields,
} from '../src/infer.js';

const MODULES = [
  '02-业务平台/02-应用构建/01-应用/01-智能问答',
  '02-业务平台/02-应用构建/01-应用/03-工作流',
  '02-业务平台/03-知识库/01-通用知识库/01-综合数据集',
  '03-管理平台/06-系统配置',
  '02-业务平台/06-登入登出',
];

test('剥引号：界面原文不参与严重性匹配', () => {
  const a = inferSeverity({ text: '登录页多了个「无法登录，点击联系」入口' });
  const b = inferSeverity({ text: '登录页多了个无法登录的入口' });
  assert.ok(a.level <= 3, `引号内文案不应拔高严重性，实际 ${a.grade}`);
  assert.ok(b.level >= 2, '未加引号时按字面命中');
  assert.equal(stripQuoted('「abc」def').text.trim(), 'def');
});

test('严重性：显式指定优先，非法值直接报错', () => {
  assert.equal(parseSeverity('P2'), 'P2');
  assert.equal(parseSeverity('3'), 'P3');
  assert.equal(parseSeverity('severity4'), 'P4');
  assert.throws(() => parseSeverity('P9'), (e) => e.stage === 'params' && e.code === 'BAD_SEVERITY');

  const r = inferSeverity({ text: '随便什么', explicit: 'P2' });
  assert.equal(r.grade, 'P2');
  assert.equal(r.confidence, '高');
});

test('严重性：生产环境就高、预研就低', () => {
  const show = inferSeverity({ text: '列表排序不对', envType: '测试' });
  const prod = inferSeverity({ text: '列表排序不对', envType: '生产' });
  const pre = inferSeverity({ text: '列表排序不对', envType: '预研' });
  assert.equal(show.grade, 'P3');
  assert.equal(prod.grade, 'P2');
  assert.equal(pre.grade, 'P4');
});

test('严重性：无信号落 P3 且置信度低', () => {
  const r = inferSeverity({ text: '说不清的问题' });
  assert.equal(r.grade, 'P3');
  assert.equal(r.confidence, '低');
});

test('质量属性 / 发现方式 / 发现阶段', () => {
  assert.equal(inferDefectType('服务崩溃重启').key, 'defect_type2');
  assert.equal(inferDefectType('响应超时').key, 'defect_type3');
  assert.equal(inferDefectType('样式错位').key, 'defect_type5');
  assert.equal(inferDefectType('文案不对').key, 'defect_type5');
  assert.equal(inferDefectType('排序不对').key, 'defect_type1');

  assert.equal(inferDiscoveryWay('流水线失败').id, 10018);
  assert.equal(inferDiscoveryWay('客户反馈').id, 10031);
  assert.equal(inferDiscoveryWay('随便').id, 10007);

  assert.equal(inferProjectStage('上线后出现').id, 8);
  assert.equal(inferProjectStage('随便').id, 9);
});

test('漏测类型：未实测到 id 的选项回退「非漏测」并告警', () => {
  const r = inferMissType('上版本就该发现这个问题');
  assert.equal(r.id, null);
  assert.equal(r.label, '执行（回归）漏测');
  assert.ok(r.warnings[0].includes('回退'));

  assert.equal(inferMissType('随便').id, 10931);
});

test('模块：末级名唯一命中、多命中取最长并降置信度', () => {
  assert.equal(resolveModulePath('03-管理平台/06-系统配置', MODULES).path, '03-管理平台/06-系统配置');
  const byLeaf = resolveModulePath('02-业务平台/06-登入登出', MODULES);
  assert.equal(byLeaf.path, '02-业务平台/06-登入登出');

  const cases = inferModule({ text: '知识库上传文档后解析失败', modulePaths: MODULES });
  assert.equal(cases.path, '02-业务平台/03-知识库/01-通用知识库/01-综合数据集');

  const wf = inferModule({ text: '工作流节点输出为空', modulePaths: MODULES });
  assert.equal(wf.path, '02-业务平台/02-应用构建/01-应用/03-工作流');
});

test('模块：没有关键词就留空，不做兜底模块', () => {
  const r = inferModule({ text: '说不上来的问题', modulePaths: MODULES });
  assert.equal(r.path, null);
  assert.equal(r.confidence, '低');
  assert.ok(r.warnings[0].includes('手工选择'));
});

test('模块：模块树不可用时也留空而不是崩', () => {
  const r = inferModule({ text: '工作流节点输出为空', modulePaths: [] });
  assert.equal(r.path, null);
});

test('步骤推断：按模块给典型路径，未知给通用三步', () => {
  const s = inferSteps('工作流节点输出为空', '02-业务平台/02-应用构建/01-应用/03-工作流');
  assert.equal(s.steps.length, 4);
  assert.ok(s.steps[0].includes('工作流'));

  const generic = inferSteps('说不清');
  assert.equal(generic.steps.length, 3);
  assert.ok(!generic.steps[0].includes('登录'), '通用回退第一步不含「登录」');
});

test('标题：格式【分类】【模块】现象，模块未知时省略该段', () => {
  const withModule = buildSummary({ text: '老版本启用的模型默认展示在后面。', modulePath: '03-管理平台/06-系统配置' });
  assert.equal(withModule.summary, '【功能缺陷】【系统配置】老版本启用的模型默认展示在后面');

  const noModule = buildSummary({ text: '说不清哪里不对' });
  assert.ok(!noModule.summary.includes('null'));
  assert.equal(noModule.confidence, '低');

  const customer = buildSummary({ text: '客户反馈页面打不开', modulePath: null });
  assert.ok(customer.summary.startsWith('【线上问题】'));
});

test('inferFields 汇总并把所有告警收集起来', () => {
  const r = inferFields({
    text: '知识库上传文档后解析失败',
    envType: '测试',
    modulePaths: MODULES,
    explicit: {},
  });
  assert.ok(r.summary.summary.includes('【综合数据集】'));
  assert.equal(r.severity.grade, 'P2');
  assert.ok(Array.isArray(r.warnings));
  assert.ok(r.warnings.some((w) => w.includes('测试步骤')));
});
