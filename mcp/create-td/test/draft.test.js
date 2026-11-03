'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  optionId, flattenModules, flattenModuleCatalog, resolveTdVersion, renderDesc, buildNotes, buildDraft, renderEvidenceComment,
} from '../src/draft.js';
import { classifyCodeOrigin, resolveFastgptBug, suggestAssigners } from '../src/provenance.js';

const TREE = [{
  id: 1,
  name: '02-业务平台',
  children: [
    { id: 11, name: '06-登入登出' },
    {
      id: 2,
      name: '03-知识库',
      children: [{ id: 21, name: '01-通用知识库', children: [{ id: 22, name: '01-综合数据集' }] }],
    },
  ],
}, {
  id: 3,
  name: '03-管理平台',
  children: [{ id: 31, name: '06-系统配置' }, { id: 32, name: '停用模块', enable: false }],
}];

const FIELD_OPTS = {
  func_module: TREE,
  severity: [{ id: 'severity3', value: 'P3' }, { id: 'severity2', value: 'P2' }],
  discovery_way: [{ id: 10007, value: '测试执行-非自动化' }],
  discoverer_role: [{ id: 10001, value: '测试人员' }],
  project_discovery_stage: [{ id: 9, value: '迭代&测试（TR4-TR5)' }],
  defect_type: [{ id: 'defect_type1', value: '功能' }],
  custom_field_10002: [{ id: 10931, value: '非漏测' }],
  custom_field_10762: [{ id: 15380, value: '是' }, { id: 15381, value: '否' }],
  td_v2_version: [
    { id: 10892, value: '2026-09-30-v1.6.0' },
    { id: 11283, value: '2026-10-30-v1.7.0' },
  ],
};

const fakeApi = (overrides = {}) => ({
  fetchFieldOptions: async () => FIELD_OPTS,
  resolveUser: async () => ({ id: 17474, display_name: '陈志82020', username: '82020' }),
  ...overrides,
});

const EVIDENCE = {
  evidence_id: 'ev_1',
  captured_at: '2026-10-26T00:00:00Z',
  readonly: true,
  target: { host: '10.109.96.119', port: 22345, user: 'root' },
  platform: { version: '1.6.0', patch: 'P-002', build: '2026-10-12 09:31', raw: 'Sangfor-Agent_Builder1.6.0' },
  components: [
    { name: 'fastgpt', kind: '产线', image: 'reg.local/fastgpt/develop-1.6.0/x86_64-20260915020035030-09156c18-a1b2c3d4/fastgpt:latest', version: '1.6.0', commit: '09156c18' },
    { name: 'redis', kind: '依赖', image: 'redis:7.2.16', version: '7.2.16', commit: null },
  ],
  pods: { total: 2, namespaces: ['default'], sample: [], truncated: false },
  counts: { total: 2, prod: 1, bundle: 0, dependency: 1 },
  version_evidence: { declared: '1.6.0', deployed: '1.6.0', commit: '09156c18', match: true, commits: ['09156c18'] },
  warnings: [],
  unresolved: [],
  degraded: false,
};

const ACTOR = { id: 18198, display_name: '潘李超44871', username: '44871', fingerprint: 'abc123' };

// 操作步骤必须来自真实页面路径：所有出稿用例都要带 steps
const STEPS = ['工作台 → 系统配置 → 模型提供商', '点击列表右上角「新建」'];

test('optionId 兼容 value/label/name/option_key 四种命名', () => {
  const opts = [{ id: 5, value: 'A' }, { id: 6, label: 'B' }, { id: 7, name: 'C' }, { option_key: 'severity2', id: 'severity2', value: 'D' }];
  assert.equal(optionId(opts, 'A'), 5);
  assert.equal(optionId(opts, 'B'), 6);
  assert.equal(optionId(opts, 'C'), 7);
  assert.equal(optionId(opts, 'D'), 'severity2');
  assert.equal(optionId(opts, 'Z'), null);
  assert.equal(optionId(null, 'A'), null);
});

test('flattenModules 只留叶子并过滤停用/无效节点', () => {
  const m = flattenModules(TREE);
  assert.equal(m['02-业务平台/06-登入登出'], 11);
  assert.equal(m['02-业务平台/03-知识库/01-通用知识库/01-综合数据集'], 22);
  assert.equal(m['03-管理平台/06-系统配置'], 31);
  assert.ok(!('03-管理平台/停用模块' in m));
  assert.ok(!('02-业务平台' in m), '父节点不占位');
});

test('模块树兼容多种形态：child/enabled/option_key/包装对象', () => {
  const alt = {
    data: [{
      id: 1,
      name: 'A',
      children: [
        { option_key: 2, label: 'B', enabled: '0' },
        { option_key: 3, label: 'C', child: [{ key: 4, name: 'D' }] },
      ],
    }],
  };
  const m = flattenModules(alt);
  assert.equal(m['A/C/D'], 4, 'child 与 key 形态也要能读出来');
  assert.ok(!('A/B' in m), 'enabled=0 的节点必须过滤');
  assert.ok(!('A/C' in m), '父节点不占位');

  const catalog = flattenModuleCatalog([{
    id: 9, name: 'X', owner_id: 14440, owner_display_name: '熊涛10037',
  }]);
  assert.equal(catalog[0].owner, '熊涛10037');
  assert.equal(catalog[0].owner_id, 14440);
});

test('归属判定：只有全部落在 FastGPT/ 才算开源问题，混合即适配问题', () => {
  const oss = classifyCodeOrigin(
    ['FastGPT/packages/service/core/workflow/dispatch/index.ts'],
    { inspectSubmodule: false },
  );
  assert.equal(oss.verdict, 'fastgpt_oss');
  assert.equal(oss.fastgpt_oss, true);

  const pro = classifyCodeOrigin(['FastGPT/pro/packages/service/index.ts'], { inspectSubmodule: false });
  assert.equal(pro.verdict, 'fastgpt_pro');

  const adapter = classifyCodeOrigin([
    'projects/backend/src/service/chat/dispatch.ts',
    'FastGPT/packages/service/core/workflow/dispatch/index.ts',
  ], { inspectSubmodule: false });
  assert.equal(adapter.verdict, 'adapter');
  assert.equal(adapter.counts.fastgpt, 1);
  assert.equal(adapter.counts.host, 1);

  const own = classifyCodeOrigin(['projects/backend/src/service/chat/dispatch.ts'], { inspectSubmodule: false });
  assert.equal(own.verdict, 'own');

  const unknown = classifyCodeOrigin([], { inspectSubmodule: false });
  assert.equal(unknown.verdict, 'unknown');
  assert.equal(unknown.fastgpt_oss, false);

  const forced = classifyCodeOrigin(['projects/backend/src/service/chat/dispatch.ts'], {
    explicit: 'fastgpt', inspectSubmodule: false,
  });
  assert.equal(forced.verdict, 'fastgpt_oss');
  assert.equal(forced.overridden, true);
  assert.ok(forced.warnings[0].includes('使用者指定'));
});

test('FastgptBug：纯子模块=是，适配/自研=否，未定位=不填，显式优先', () => {
  const oss = { verdict: 'fastgpt_oss', label: 'FastGPT 开源问题', basis: 'x' };
  const adapter = { verdict: 'adapter', label: '适配问题', basis: 'x' };
  const unknown = { verdict: 'unknown', label: '未定', basis: 'x' };

  assert.equal(resolveFastgptBug('auto', oss).value, '是');
  assert.equal(resolveFastgptBug(undefined, adapter).value, '否');
  assert.equal(resolveFastgptBug('auto', unknown).value, null);
  assert.equal(resolveFastgptBug('否', oss).value, '否');
  assert.equal(resolveFastgptBug('是', unknown).value, '是');
  assert.equal(resolveFastgptBug('随便', oss).invalid, true);
});

test('建议指派：适配问题优先本仓作者，开源问题优先可指派的功能模块负责人', () => {
  const owners = [
    { name: '本仓作者', email: 'a@x.com', td_user_id: 1, date: '2026-01-01', area: '本仓' },
    { name: '上游作者', email: 'b@x.com', date: '2026-01-02', area: 'FastGPT 子模块' },
  ];
  const adapter = suggestAssigners({
    attribution: { verdict: 'adapter' },
    moduleOwner: { name: '模块负责人', id: 2 },
    gitOwners: owners,
  });
  assert.equal(adapter[0].name, '本仓作者');
  assert.equal(adapter[1].name, '模块负责人');
  assert.equal(adapter[2].name, '上游作者');

  const oss = suggestAssigners({
    attribution: { verdict: 'fastgpt_oss' },
    moduleOwner: { name: '模块负责人', id: 2 },
    gitOwners: owners,
  });
  assert.equal(oss[0].name, '模块负责人', '开源问题先落到 TD 上可指派的人');
});

test('计划版本：名称全等 / 版本号唯一命中 / id 命中 / none / 找不到给候选', () => {
  const opts = FIELD_OPTS.td_v2_version;
  assert.equal(resolveTdVersion('2026-09-30-v1.6.0', opts).id, 10892);
  assert.equal(resolveTdVersion('1.6.0', opts).id, 10892);
  assert.equal(resolveTdVersion('11283', opts).id, 11283);

  const none = resolveTdVersion('none', opts);
  assert.equal(none.id, null, 'none 是显式选项，不能当匹配失败');
  assert.equal(none.none, true);

  const missing = resolveTdVersion('1.9.9', opts);
  assert.equal(missing.id, null);
  assert.deepEqual(missing.candidates.map((c) => c.name), ['2026-10-30-v1.7.0', '2026-09-30-v1.6.0']);
  assert.equal(missing.candidates[0].is_latest, true, '候选需能看出哪个最新');
});

test('描述渲染：六段式，缺内容即省略，HTML 全部转义', () => {
  const html = renderDesc({
    envUrl: 'https://10.109.96.119:19443',
    evidence: EVIDENCE,
    steps: ['打开登录页', '查看入口文案'],
    expected: '不应出现 <b>多余</b> 入口',
    actual: '出现了额外入口 & 文案',
    notes: '模块未解析',
  });
  assert.ok(html.startsWith('<p>【测试环境】</p><p>https://10.109.96.119:19443</p>'));
  assert.ok(html.includes('<p>【环境版本】Pod 镜像版本已作为环境信息写入本单评论「自动取证摘要」的【环境版本】段，正文不再重复。</p>'));
  assert.ok(!html.includes('reg.local/fastgpt'), 'Pod 镜像版本不进正文，只指向评论');
  assert.ok(html.includes('<p>1. 打开登录页</p>'));
  assert.ok(html.includes('&lt;b&gt;'), '尖括号必须转义');
  assert.ok(html.includes('&amp;'));
  assert.ok(!html.includes('redis'), '依赖镜像不进正文');
  assert.ok(!html.includes('<b>'));
  assert.ok(html.indexOf('【期望结果】') < html.indexOf('【实际结果】'));

  const noSteps = renderDesc({ expected: 'a', actual: 'b' });
  assert.ok(!noSteps.includes('【操作步骤】'));
  assert.ok(!noSteps.includes('【测试环境】'));
});

test('备注：未确定字段与低置信度必须写进正文，不能只留在返回值里', () => {
  const notes = buildNotes({
    evidence: EVIDENCE,
    unresolvedFields: ['func_module'],
    lowConfidence: ['操作步骤（未按页面路径填写，请核对）'],
    declared: '1.6.0',
  });
  assert.ok(notes.includes('func_module'));
  assert.ok(notes.includes('低置信度'));
  assert.ok(notes.includes('1.6.0'));
  assert.ok(!notes.includes('环境实测部署版本'), 'Pod 版本只在评论里，正文备注不重复');
});

test('buildDraft：id 全部来自 TD 实时数据，字段编码符合提交规则', async () => {
  const draft = await buildDraft({
    subject: 'abc123',
    actor: ACTOR,
    evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip', assigner: '陈志82020', env_url: 'https://10.109.96.119:19443' },
    api: fakeApi(),
  });

  assert.match(draft.draft_id, /^draft_/);
  assert.equal(draft.fields.func_module, 11, '模块 id 来自模块树');
  assert.equal(draft.fields.severity, 'severity3', '严重性保持 key 型枚举');
  assert.equal(draft.fields.td_v2_version, 10892);
  assert.equal(draft.fields.assigner, 17474);
  assert.equal(draft.fields.version, 17127, '产品版本 id 固定');
  assert.equal(draft.fields.workflow, 10734);
  assert.equal(draft.fields.ipd_project, 102566);
  assert.equal(draft.fields.is_reappear, '1');
  assert.equal(draft.fields.requirementRelated, 'notshow');
  assert.equal(draft.fields.custom_field_10002, 10931);
  assert.equal(draft.fields.custom_field_10763, '1.6.0', '发现版本写文本字段');
  assert.equal(draft.fields.desc.includes('<p>'), true);
  assert.equal(draft.actor.display_name, '潘李超44871');
  assert.equal(draft.digest.length, 16);
  assert.ok(draft.preview_markdown.includes('| 标题 |'));
  assert.ok(draft.preview_markdown.includes('建单身份'));
});

test('操作步骤闸门：没有真实页面路径不出稿，也不编造路径', async () => {
  const res = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(res.blocked, true);
  assert.equal(res.need, 'steps');
  assert.equal(res.code, 'STEPS_REQUIRED');
  assert.equal(res.draft_id, undefined);
  assert.ok(res.how_to.includes('steps'));
});

test('环境版本：Pod 镜像只进评论，正文只留指向评论的一句', async () => {
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.ok(!draft.desc.includes('reg.local/fastgpt'), '正文不得出现完整镜像');
  assert.ok(draft.desc.includes('写入本单评论「自动取证摘要」'));
  assert.ok(draft.env_version_lines.some((l) => l.includes('reg.local/fastgpt')), '完整镜像留给评论');
  assert.ok(draft.preview_markdown.includes('提交后写入评论'));

  const comment = renderEvidenceComment(draft, ACTOR, 1);
  assert.ok(comment.includes('【自动取证摘要】'));
  assert.ok(comment.includes('【环境版本】'));
  assert.ok(comment.includes('reg.local/fastgpt'), '评论必须带完整 Pod 镜像');
  assert.ok(!comment.includes('redis'), '依赖镜像仍不进环境版本段');
  assert.ok(comment.includes('证据附件：1 个'));
});

test('标题与严重性：surface 进入标题，P0 可显式指定', async () => {
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '页面列表排序错乱', surface: 'UI', severity: 'P0', version: '1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.ok(draft.summary.startsWith('【UI】'), draft.summary);
  assert.equal(draft.enumerate.severity.label, 'P0');
  assert.equal(draft.fields.severity, 'severity0', 'TD 选项里没有 P0 时保留 key 型常量');
  assert.equal(draft.enumerate.surface.label, 'UI');
  assert.ok(draft.preview_markdown.includes('深信服P0-P4定级标准V3.2'));
});

test('buildDraft：计划版本定不下来时阻塞，把候选交给人选（不产生草案）', async () => {
  const noDeclared = {
    ...EVIDENCE,
    version_evidence: { ...EVIDENCE.version_evidence, declared: null },
  };
  const noVersion = await buildDraft({
    subject: 's', actor: ACTOR, evidence: noDeclared,
    input: { steps: STEPS, symptom: '登录页多了个入口', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(noVersion.blocked, true);
  assert.equal(noVersion.draft_id, undefined, '阻塞时不得产生可提交草稿');
  assert.equal(noVersion.code, 'TD_VERSION_UNRESOLVED');
  assert.equal(noVersion.candidates.length, 2);
  assert.equal(noVersion.version_input, null);
  assert.ok(noVersion.resolved.summary.includes('登入登出'), '已推断的内容仍要回显，方便使用者一次决定');

  const notFound = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.9.9', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(notFound.blocked, true);
  assert.equal(notFound.version_input, '1.9.9');
});

test('buildDraft：版本只在 probe 给一次即可，draft 时回落到证据里的发现版本', async () => {
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(draft.blocked, undefined);
  assert.equal(draft.fields.td_v2_version, 10892);
  assert.equal(draft.fields.custom_field_10763, '1.6.0');
});

test('buildDraft：使用者从候选中选定后用 td_version 出草案，且优先于 version', async () => {
  const picked = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.9.9', td_version: '2026-09-30-v1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(picked.blocked, undefined);
  assert.equal(picked.fields.td_v2_version, 10892);
  assert.equal(picked.fields.custom_field_10763, '1.9.9', '发现版本仍按使用者原话落文本字段');
});

test('buildDraft：td_version=none 表示不挂计划版本，正常出草案且不算未确定', async () => {
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', td_version: 'none', localize: 'skip' },
    api: fakeApi(),
  });
  assert.equal(draft.blocked, undefined);
  assert.equal(draft.fields.td_v2_version, undefined);
  assert.ok(!draft.unresolved.includes('td_v2_version'));
  assert.equal(draft.enumerate.td_v2_version.none, true);
  assert.ok(draft.preview_markdown.includes('不挂计划版本'));
});

test('buildDraft：TD 不可用时降级，枚举走常量并显式告警', async () => {
  const api = fakeApi({ fetchFieldOptions: async () => { throw new Error('TD 超时'); } });
  const draft = await buildDraft({
    subject: 'abc123',
    actor: ACTOR,
    evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip' },
    api,
  });
  assert.equal(draft.fields.severity, 'severity3', '常量兜底');
  assert.ok(draft.unresolved.includes('func_module'), '模块无法确定必须可见');
  assert.ok(draft.unresolved.includes('td_v2_version'));
  assert.ok(draft.warnings.some((w) => w.includes('字段选项未取到')));
  assert.equal(draft.fields.func_module, undefined, '不猜模块 id');
});

test('buildDraft：指派对象查不到时留空，绝不顶替成别人', async () => {
  const api = fakeApi({ resolveUser: async () => ({ notFound: true, fuzzyCount: 13 }) });
  const draft = await buildDraft({
    subject: 'abc123',
    actor: ACTOR,
    evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '知识库解析失败', version: '1.6.0', localize: 'skip', assigner: '陈' },
    api,
  });
  assert.equal(draft.fields.assigner, undefined);
  assert.ok(draft.unresolved.includes('assigner'));
  assert.ok(draft.warnings.some((w) => w.includes('模糊候选')));
});

test('buildDraft：使用者显式指定 severity 非法时直接抛 params 错误', async () => {
  await assert.rejects(
    () => buildDraft({ subject: 's', actor: ACTOR, evidence: EVIDENCE, input: { steps: STEPS, symptom: 'x', severity: 'P9', localize: 'skip' }, api: fakeApi() }),
    (err) => err.stage === 'params' && err.code === 'BAD_SEVERITY',
  );
});

test('buildDraft：rca 有则进正文并标「推测，未验证」，无则不留空段', async () => {
  const withRca = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip', actual: '入口配置未下发' },
    api: fakeApi(),
  });
  assert.ok(!withRca.desc.includes('【根因分析'), 'skip 不得凭空多出根因段');

  const without = await buildDraft({
    subject: 's', actor: ACTOR, evidence: EVIDENCE,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.ok(!without.desc.includes('根因分析'));
});

test('buildDraft：版本测不到时进 unresolved 且标 degraded', async () => {
  const degradedEvidence = {
    ...EVIDENCE,
    platform: null,
    components: [{ name: 'custom', kind: '依赖', image: 'custom:latest', version: null, commit: null }],
    version_evidence: { declared: '1.6.0', deployed: null, commit: null, match: null, commits: [] },
    degraded: true,
    warnings: ['组件 custom 未取到版本'],
  };
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: degradedEvidence,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'skip' },
    api: fakeApi(),
  });
  assert.ok(draft.unresolved.includes('deployed_version'));
  assert.equal(draft.evidence_summary.degraded, true);
  assert.equal(draft.evidence_summary.version_match, null);
});

// ── 代码级定位闸门 ───────────────────────────────────────────────────────
const MATCH_COMMIT = '09156c18a1b2c3d4e5f6071829a3b4c5';
const OTHER_COMMIT = 'c8e2ec97095d9c8db972388282472b6cc697c16c';
const BASIS = { indexed_commit: MATCH_COMMIT, files: ['projects/backend/src/service/chat/dispatch.ts', 'FastGPT/packages/service/core/app/workflow/index.ts'] };

const draftWith = (over = {}) => buildDraft({
  subject: 's', actor: ACTOR, evidence: EVIDENCE,
  input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', ...over },
  api: fakeApi(),
});

test('闸门：未表态时不出草案，“要不要定位”必须回给人问', async () => {
  const res = await draftWith();
  assert.equal(res.blocked, true);
  assert.equal(res.need, 'localize');
  assert.equal(res.code, 'LOCALIZE_UNDECIDED');
  assert.equal(res.next, 'ask_user', 'agent 自己默认不算表态');
  assert.equal(res.draft_id, undefined, '阻塞时不得产生可提交草稿');
  assert.deepEqual(res.options.map((o) => o.id), ['done', 'skip']);
  assert.match(res.how_to, /gitnexus/);
});

test('闸门：只塞 rca 不表态也拦下，不让推测蒙过根因段', async () => {
  const res = await draftWith({ rca: '入口配置项未随版本下发' });
  assert.equal(res.need, 'localize');
  assert.match(res.message, /给了 rca 但没表态/);
});

test('闸门：skip 能出草案，不留根因段但正文写明未做定位', async () => {
  const draft = await draftWith({ localize: 'skip' });
  assert.equal(draft.blocked, undefined);
  assert.ok(!draft.desc.includes('根因分析'));
  assert.ok(draft.desc.includes('未做代码级定位'), '【备注】要交代为什么没有根因段');
  assert.ok(draft.preview_markdown.includes('| 代码级定位 | 未做'));
  assert.equal(draft.localization.mode, 'skip');
});

test('闸门：skip 又塞 rca 是自相矛盾，不放行', async () => {
  const res = await draftWith({ localize: 'skip', rca: '猜的' });
  assert.equal(res.code, 'LOCALIZE_SKIP_WITH_RCA');
  assert.equal(res.next, 'ask_user');
});

test('闸门：done 没交依据不放行，并说清缺什么', async () => {
  const res = await draftWith({ localize: 'done', rca: '入口配置项未随版本下发' });
  assert.equal(res.need, 'rca_basis');
  assert.equal(res.code, 'RCA_BASIS_REQUIRED');
  assert.equal(res.next, 'use_code_index_mcp', '下一步是去查索引，不是去问人');
  assert.ok(res.requires.some((r) => r.includes('indexed_commit')));
  assert.ok(res.requires.some((r) => r.includes('files')));
});

test('闸门：done + 依据出草案，根因段带 indexed_commit 与嫌疑文件', async () => {
  const draft = await draftWith({ localize: 'done', rca: '工作流 dispatch 未下发新入口配置', rca_basis: BASIS });
  assert.equal(draft.blocked, undefined);
  assert.ok(draft.desc.includes('【根因分析（推测，未验证）】'));
  assert.ok(draft.desc.includes(`indexed_commit ${MATCH_COMMIT}`));
  assert.ok(draft.desc.includes('projects/backend/src/service/chat/dispatch.ts'));
  assert.equal(draft.localization.version_check, 'match', '环境实测 commit 是短 sha，用前缀比');
  assert.ok(draft.preview_markdown.includes(`已做（依据 indexed_commit ${MATCH_COMMIT.slice(0, 12)}`));
});

test('闸门：索引 commit 与环境实测对不上时只告警不拦，但写进正文', async () => {
  const draft = await draftWith({ localize: 'done', rca: '工作流 dispatch 未下发新入口配置', rca_basis: { ...BASIS, indexed_commit: OTHER_COMMIT } });
  assert.equal(draft.blocked, undefined, '主干索引对不上发布分支是常态，拦死等于没有根因段');
  assert.equal(draft.localization.version_check, 'mismatch');
  assert.ok(draft.warnings.some((w) => w.includes('不一致')));
  assert.ok(draft.desc.includes('本结论按平台最新代码推得'));
  assert.ok(draft.preview_markdown.includes('与环境实测 commit 不一致'));
});

test('闸门：commit 形状不对（非十六进制）算依据不全，不拿空话当 commit', async () => {
  const res = await draftWith({ localize: 'done', rca: 'x', rca_basis: { indexed_commit: 'main 分支最新', files: ['a.ts'] } });
  assert.equal(res.need, 'rca_basis');
});

test('闸门：环境没 commit 时 version_check 为 unknown，不谎称一致', async () => {
  const noCommit = { ...EVIDENCE, version_evidence: { ...EVIDENCE.version_evidence, commit: null } };
  const draft = await buildDraft({
    subject: 's', actor: ACTOR, evidence: noCommit,
    input: { steps: STEPS, symptom: '登录页多了个入口', version: '1.6.0', localize: 'done', rca: '入口配置未下发', rca_basis: BASIS },
    api: fakeApi(),
  });
  assert.equal(draft.localization.version_check, 'unknown');
  assert.ok(!draft.desc.includes('与环境实测 commit 一致'));
});

test('归属：可疑代码同时涉及本仓与子模块 → 适配问题，FastgptBug=否（15381）', async () => {
  const draft = await draftWith({ localize: 'done', rca: '工作流 dispatch 传参错误', rca_basis: BASIS });
  assert.equal(draft.attribution.verdict, 'adapter');
  assert.equal(draft.fastgpt_bug.value, '否');
  assert.equal(draft.fields.custom_field_10762, 15381);
  assert.ok(draft.preview_markdown.includes('**初步推断（归属与责任）**'));
  assert.ok(draft.preview_markdown.includes('backend/UI 与 FastGPT 开源的适配问题'));
  assert.ok(draft.desc.includes('【归属初判】'));
  assert.ok(draft.desc.includes('FastGPT 开源缺陷：否'));
  const comment = renderEvidenceComment(draft, ACTOR, 1);
  assert.ok(comment.includes('【归属初判】'));
  assert.ok(comment.includes('FastGPT 开源缺陷：否'));
});

test('归属：可疑代码全部在 FastGPT/ 子模块 → 开源问题，FastgptBug=是（15380）', async () => {
  const draft = await draftWith({
    localize: 'done',
    rca: '上游 dispatch 在 tmbId 为空时直接抛错',
    rca_basis: {
      indexed_commit: MATCH_COMMIT,
      files: ['FastGPT/packages/service/core/workflow/dispatch/index.ts'],
    },
  });
  assert.equal(draft.attribution.verdict, 'fastgpt_oss');
  assert.equal(draft.fastgpt_bug.value, '是');
  assert.equal(draft.fields.custom_field_10762, 15380);
  assert.ok(draft.preview_markdown.includes('FastGPT 开源问题'));
  assert.ok(draft.desc.includes('FastGPT 开源缺陷：是'));
});

test('归属：使用者可显式指定 FastgptBug（即使未做代码级定位）', async () => {
  const draft = await draftWith({ localize: 'skip', fastgpt_bug: '是' });
  assert.equal(draft.attribution.verdict, 'unknown');
  assert.equal(draft.fastgpt_bug.value, '是');
  assert.equal(draft.fields.custom_field_10762, 15380);
  assert.ok(draft.preview_markdown.includes('使用者显式指定'));
});

test('归属：可疑代码全在本仓 → 纯自研问题，FastgptBug=否', async () => {
  const draft = await draftWith({
    localize: 'done',
    rca: '适配层没有把 tmbId 传给上游',
    rca_basis: {
      indexed_commit: MATCH_COMMIT,
      files: ['projects/backend/src/service/chat/dispatch.ts'],
    },
  });
  assert.equal(draft.attribution.verdict, 'own');
  assert.equal(draft.fastgpt_bug.value, '否');
  assert.equal(draft.fields.custom_field_10762, 15381);
});
