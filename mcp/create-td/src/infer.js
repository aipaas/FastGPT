'use strict';

import { STAGE, fail } from './errors.js';

/**
 * 推断规则（纯函数，零 IO）。
 *
 * 每条规则都对应 references/inference-rules.md 的一节；代码是真相源，文档是说明。
 * 共同纪律：**没命中就留空/走明示默认，绝不猜**——猜出来的字段看起来完整，
 * 却让人分不清"平台判断过"和"平台没看懂"。
 */

// ── 文本预处理 ────────────────────────────────────────────────────────────
const QUOTED_RE = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|'[^']*'/g;

/**
 * 剥掉成对引号内的界面原文。
 * 「无法登录，点击联系」是**按钮文案**，不是问题本身；拿它匹配会把
 * 「登录页多了个不该有的入口」拔高成「登录不可用」（实测踩过）。
 */
export function stripQuoted(text) {
  const src = String(text ?? '');
  const removed = src.match(QUOTED_RE) || [];
  return { text: src.replace(QUOTED_RE, ' '), removed };
}

// ── 严重性 ────────────────────────────────────────────────────────────────
const SEVERITY_RULES = [
  { level: 1, re: /数据丢失|数据损坏|业务中断|服务不可用|服务挂掉|崩溃|宕机|无法启动|启动失败/, note: '业务中断/数据受损类' },
  { level: 2, re: /登录失败|无法登录|登录不了|对话不可用|无法对话|解析失败|模型配置失败|模型调用失败|核心功能不可用|接口\s*500|HTTP\s*500|500\s*错误/, note: '核心功能不可用类' },
  { level: 2, re: /结果错误|计算错误|数据不对|功能异常|无法保存|保存失败|无法提交|提交失败|无法删除|删除失败|无法编辑|上传失败|导出失败/, note: '结果错误/无法完成主操作' },
  { level: 3, re: /显示|展示|排序|顺序|样式|文案|提示|排版|不一致|默认值|位置/, note: '展示/交互不一致类' },
  { level: 4, re: /建议|优化|改善|规范|冗余|体验不佳/, note: '优化建议类' },
];

// P1 最严重："就高"= 数字变小，"就低"= 数字变大
const ENV_WEIGHT = [
  { delta: -1, re: /正式|生产|客户|线上|现网|商用/, note: '生产/客户环境，就高' },
  { delta: +1, re: /预研|演示|POC/i, note: '预研/演示环境，就低' },
];

const bump = (level, delta) => Math.min(4, Math.max(1, level + delta));

/** 使用者显式指定：`P2` / `2` / `severity2` 都认；其余一律报错，不静默回落 */
export function parseSeverity(input) {
  if (input === undefined || input === null || input === '') return null;
  const m = String(input).trim().match(/^(?:severity|p)?\s*([1-4])$/i);
  if (!m) {
    throw fail(STAGE.PARAMS, 'BAD_SEVERITY', `severity 只接受 P1-P4（收到 ${input}）`, { allowed: ['P1', 'P2', 'P3', 'P4'] });
  }
  return `P${m[1]}`;
}

export function inferSeverity({ text, envType, explicit }) {
  const forced = parseSeverity(explicit);
  if (forced) {
    return { level: Number(forced.slice(1)), grade: forced, key: `severity${forced.slice(1)}`, rule: '使用者显式指定', confidence: '高', warnings: [] };
  }
  const { text: bare, removed } = stripQuoted(text);
  const warnings = [];
  let base = null;
  for (const r of SEVERITY_RULES) {
    if (r.re.test(bare)) { base = r; break; }
  }

  // 引号剥离可能把真实信号一起剥掉了：只在这种情况留痕，让复核者知道判定偏轻的可能
  if (!base && removed.length) {
    const inside = SEVERITY_RULES.find((r) => r.re.test(removed.join(' ')));
    if (inside) warnings.push(`判定变轻：原文本能命中「${inside.note}」（P${inside.level}），但该命中落在引号内的界面原文里`);
  }

  const level = base ? base.level : 3;
  const env = ENV_WEIGHT.find((e) => e.re.test(String(envType || '')));
  const final = env ? bump(level, env.delta) : level;
  const parts = [
    base ? `命中「${base.note}」基线 P${base.level}` : '无严重性信号，取中等基线 P3',
    env ? env.note : null,
    final !== level ? `调整为 P${final}` : null,
  ].filter(Boolean);

  return {
    level: final,
    grade: `P${final}`,
    key: `severity${final}`,
    rule: parts.join('；'),
    confidence: base ? (warnings.length ? '低' : '中') : '低',
    warnings,
  };
}

// ── 质量属性（TD 的 defect_type，key 型枚举）──────────────────────────────
const DEFECT_TYPE_RULES = [
  { key: 'defect_type2', label: '可靠性', re: /数据丢失|崩溃|宕机|不可用|服务中断|内存溢出|死循环|OOM|重启/ },
  { key: 'defect_type3', label: '性能', re: /性能|响应慢|超时|卡顿|吞吐|并发|耗时|延迟/ },
  { key: 'defect_type7', label: '兼容性', re: /浏览器|兼容|适配|移动端|分辨率/ },
  { key: 'defect_type5', label: '易用性', re: /样式|排版|对齐|交互|易用|文案|提示|体验/ },
  { key: 'defect_type6', label: '可运维性', re: /部署|升级|运维|安装|配置丢失|日志|监控/ },
];

export function inferDefectType(text) {
  const { text: bare } = stripQuoted(text);
  for (const r of DEFECT_TYPE_RULES) {
    if (r.re.test(bare)) return { key: r.key, label: r.label, rule: `命中「${r.label}」关键词`, confidence: '中' };
  }
  return { key: 'defect_type1', label: '功能', rule: '无质量属性信号，取默认「功能」', confidence: '高' };
}

// ── 发现方式 / 发现人角色 ─────────────────────────────────────────────────
const DISCOVERY_WAY_RULES = [
  { id: 10018, label: '测试执行-自动化', re: /自动化|脚本回归|流水线失败|CI\s*失败/i },
  { id: 10031, label: '外部转入-网上问题', re: /客户反馈|线上反馈|网上问题|客户报障/ },
  { id: 10001, label: '评审检视类', re: /评审|检视/ },
];

export function inferDiscoveryWay(text) {
  const { text: bare } = stripQuoted(text);
  for (const r of DISCOVERY_WAY_RULES) {
    if (r.re.test(bare)) return { id: r.id, label: r.label, rule: `命中「${r.label}」关键词`, confidence: '中' };
  }
  return { id: 10007, label: '测试执行-非自动化', rule: '无发现方式信号，取默认「测试执行-非自动化」', confidence: '高' };
}

export function inferDiscovererRole(text) {
  const { text: bare } = stripQuoted(text);
  if (/开发(人员)?(自测|发现|报的)/.test(bare)) return { id: 10002, label: '开发人员', rule: '文本自报开发人员', confidence: '中' };
  return { id: 10001, label: '测试人员', rule: '默认测试人员', confidence: '高' };
}

// ── 项目发现阶段 ──────────────────────────────────────────────────────────
const STAGE_RULES = [
  { id: 8, label: '正式发布(DCP5之后)', re: /上线后|生产|客户|线上|发布后|现网/ },
  { id: 2, label: '需求（TR1-TR2）', re: /需求评审|方案评审|方案讨论/ },
];

export function inferProjectStage(text) {
  const { text: bare } = stripQuoted(text);
  for (const r of STAGE_RULES) {
    if (r.re.test(bare)) return { id: r.id, label: r.label, rule: `命中「${r.label}」关键词`, confidence: '中' };
  }
  return { id: 9, label: '迭代&测试（TR4-TR5)', rule: '默认迭代&测试阶段（使用者是测试人员）', confidence: '高' };
}

// ── 漏测类型 ──────────────────────────────────────────────────────────────
const MISS_TYPE_RULES = [
  { label: '执行（回归）漏测', re: /上版本就该发现|回归没验|早就该发现/ },
  { label: '测试设计漏测', re: /用例没写|场景没覆盖|用例缺失/ },
  { label: '测试策略漏测', re: /策略没安排|测试范围没包含/ },
  { label: '需求（开发设计）漏测', re: /需求没写清|设计没写清/ },
];

export function inferMissType(text) {
  const { text: bare } = stripQuoted(text);
  for (const r of MISS_TYPE_RULES) {
    if (!r.re.test(bare)) continue;
    return {
      id: null,
      label: r.label,
      rule: `命中「${r.label}」模式`,
      confidence: '低',
      // 其余四种选项的 id 未实测到：不猜 id，宁可留「非漏测」+ 告警让用户去 TD 改一次
      warnings: [`漏测类型命中「${r.label}」，但该选项 id 未知，已回退「非漏测」，请在 TD 页面上手工修改`],
    };
  }
  return { id: 10931, label: '非漏测', rule: '无漏测信号，取默认「非漏测」', confidence: '高' };
}

// ── 功能模块 ──────────────────────────────────────────────────────────────
/**
 * 关键词 → 模块路径提示（顺序即优先级，命中即止）。
 *
 * 路径只是**提示**，最终 id 来自 TD 实时模块树；提示对不上就留空，
 * 不落到任何"兜底模块"——把不知道挂哪的缺陷硬挂到聊天下面，看的人不会去改。
 */
const MODULE_KEYWORDS = [
  [/知识库|数据集|文档解析|向量|切片|嵌入/, '02-业务平台/03-知识库/01-通用知识库/01-综合数据集'],
  [/工作流|编排|节点|流程画布/, '02-业务平台/02-应用构建/01-应用/03-工作流'],
  [/对话|聊天|会话|问答/, '02-业务平台/02-应用构建/01-应用/01-智能问答'],
  [/登入|登出|登录页|无法登录|联系我们/, '02-业务平台/06-登入登出'],
  [/(模型厂商|模型提供商|模型管理|模型配置|模型接入|模型列表|模型选择|模型调用|模型报错|模型失败|大模型|模型版本|启用模型|模型启用)/, '03-管理平台/06-系统配置'],
  [/模型/, '03-管理平台/06-系统配置'],
];

const leafOf = (path) => String(path || '').split('/').pop().replace(/^\d+-/, '').trim();

/**
 * 把路径提示对齐到 TD 实时模块树。
 * 四级：全等 → 后缀等 → 末级名等（多条取公共前缀最长者）→ 放弃。
 */
export function resolveModulePath(hint, modulePaths) {
  const paths = [...(modulePaths || [])];
  if (!hint || !paths.length) return { path: null, rule: '无模块树或无提示', confidence: '低' };
  if (paths.includes(hint)) return { path: hint, rule: '模块树全等命中', confidence: '高' };

  const suffix = paths.filter((p) => p.endsWith(`/${hint}`) || hint.endsWith(`/${p}`));
  if (suffix.length === 1) return { path: suffix[0], rule: '模块树后缀命中', confidence: '高' };

  const leaf = leafOf(hint);
  const sameLeaf = paths.filter((p) => leafOf(p) === leaf);
  if (sameLeaf.length === 1) return { path: sameLeaf[0], rule: `末级模块名「${leaf}」唯一命中`, confidence: '中' };
  if (sameLeaf.length > 1) {
    const longest = sameLeaf.sort((a, b) => b.length - a.length)[0];
    return {
      path: longest,
      rule: `末级模块名「${leaf}」命中 ${sameLeaf.length} 条，取路径最长者`,
      confidence: '低',
      warnings: [`模块候选不唯一：${sameLeaf.join(' / ')}`],
    };
  }
  return { path: null, rule: `模块树里没有「${hint}」对应的叶子`, confidence: '低' };
}

export function inferModule({ text, explicit, modulePaths }) {
  const paths = [...(modulePaths || [])];
  if (explicit) {
    const kw = String(explicit).trim();
    const direct = paths.find((p) => p === kw) || paths.find((p) => p.includes(kw)) || paths.find((p) => leafOf(p) === kw);
    if (direct) return { path: direct, rule: `使用者指定模块「${kw}」命中模块树`, confidence: '高' };
    const byTable = MODULE_KEYWORDS.find(([re]) => re.test(kw));
    const resolved = byTable ? resolveModulePath(byTable[1], paths) : { path: null, rule: '指定模块与关键词表都不命中', confidence: '低' };
    return {
      ...resolved,
      confidence: resolved.path ? '中' : '低',
      warnings: resolved.path ? [`指定模块「${kw}」不在模块树中，已按关键词表对齐到 ${resolved.path}`] : [`指定模块「${kw}」在模块树中找不到，已留空`],
    };
  }

  const { text: bare } = stripQuoted(text);
  for (const [re, hint] of MODULE_KEYWORDS) {
    if (!re.test(bare)) continue;
    const resolved = resolveModulePath(hint, paths);
    if (resolved.path) return { ...resolved, rule: `${resolved.rule}（关键词 → ${hint}）` };
  }
  return {
    path: null,
    rule: '现象里没有可用的模块关键词',
    confidence: '低',
    warnings: ['功能模块未解析：请在 TD 上手工选择（不做兜底模块）'],
  };
}

// ── 标题分类 / 步骤推断 ───────────────────────────────────────────────────
const TITLE_CATEGORIES = [
  { label: '线上问题', re: /客户|线上|生产|现网|商用|报障/ },
  { label: '性能', re: /性能|超时|卡顿|响应慢|耗时/ },
  { label: '兼容性', re: /兼容|适配|浏览器|分辨率/ },
  { label: '缺陷预防', re: /预防|提前|主动|隐患/ },
];

export function titleCategory(text) {
  const { text: bare } = stripQuoted(text);
  for (const c of TITLE_CATEGORIES) {
    if (c.re.test(bare)) return c.label;
  }
  return '功能缺陷';
}

const STEP_HINTS = [
  [/模型/, ['进入「工作台 → 模型提供商」页面', '查看模型列表的默认排序与启用状态', '启用旧版本模型后刷新，观察展示位置', '切换到当前版本重复对比']],
  [/知识库|数据集/, ['进入「知识库」页面', '选择目标知识库', '上传/选择文档触发解析', '查看分段结果与检索命中']],
  [/工作流|编排/, ['进入「工作台 → 工作流」', '打开目标工作流', '触发相关节点', '观察节点输出与分支走向']],
  [/对话|聊天|问答/, ['进入「聊天」页面', '选择目标应用', '发起对话', '观察返回结果']],
  [/登入|登出|登录/, ['打开登录页面', '查看登录按钮下方区域', '依次查看各入口/链接及其文案', '点击异常入口，观察弹窗标题与内容']],
  [/权限|角色|用户管理/, ['进入「用户管理」', '查看目标成员/角色配置', '调整权限或角色后保存', '用目标账号重新登录验证生效情况']],
];

/** 步骤是**推断**的，不是复现的；调用方（和用户）必须能改 */
export function inferSteps(text, modulePath) {
  const haystack = `${text || ''} ${leafOf(modulePath)}`;
  for (const [re, steps] of STEP_HINTS) {
    if (re.test(haystack)) return { steps: [...steps], rule: '按模块关键词推断的典型路径', confidence: '低' };
  }
  return {
    steps: ['打开测试环境，进入与现象相关的页面或入口', '按现象描述的场景执行操作', '观察并记录实际表现'],
    rule: '无模块线索，给通用路径',
    confidence: '低',
  };
}

/** 标题：`【分类】【模块末级】现象`；模块未知时整段省略，不退化成【null】 */
export function buildSummary({ text, modulePath, title }) {
  if (title) return { summary: String(title).replace(/[。；;，,.\s]+$/, ''), rule: '使用者直接给出标题', confidence: '高' };
  const cat = titleCategory(text);
  const leaf = leafOf(modulePath);
  const body = String(text || '').replace(/[\r\n]+/g, ' ').replace(/[。；;，,.\s]+$/, '').trim();
  const summary = `【${cat}】${leaf ? `【${leaf}】` : ''}${body.slice(0, 90)}`;
  return { summary, rule: `分类由现象推出（${cat}）${leaf ? `，模块取末级名「${leaf}」` : '，模块未知而省略'}`, confidence: leaf ? '中' : '低' };
}

/** 一次性推断全部字段，返回可直接渲染草稿的中间结果 */
export function inferFields({ text, envType, explicit = {}, modulePaths }) {
  const module = inferModule({ text, explicit: explicit.module, modulePaths });
  const steps = explicit.steps?.length
    ? { steps: explicit.steps, rule: '使用者给出操作步骤', confidence: '高' }
    : inferSteps(text, module.path);
  const warnings = [];
  const push = (r) => { if (r?.warnings) warnings.push(...r.warnings); };

  const severity = inferSeverity({ text, envType, explicit: explicit.severity });
  const summary = buildSummary({ text, modulePath: module.path, title: explicit.title });
  const missType = inferMissType(text);
  const records = { severity, module, summary, missType };
  for (const r of Object.values(records)) push(r);
  // 步骤永远是推断的，必须留痕（调用方会写进 desc【备注】）
  if (steps.confidence === '低') warnings.push('测试步骤是按模块关键词推断的，请核对实际路径');

  return {
    summary,
    severity,
    module,
    steps,
    missType,
    defectType: inferDefectType(text),
    discoveryWay: inferDiscoveryWay(text),
    discovererRole: inferDiscovererRole(text),
    projectStage: inferProjectStage(text),
    warnings,
  };
}
