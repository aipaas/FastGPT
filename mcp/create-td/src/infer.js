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

// ── 严重性（深信服 P0-P4 定级标准 V3.2）───────────────────────────────
/**
 * 规则只做「文本 → 定级标准条目」的保守映射，不替代人工定级：
 * - P0 只认事故信号（索赔/监管/媒体舆情/批量共性/刻意隐瞒），不因"数据丢失"等业务故障自动升 P0；
 * - P1 对应平台级/核心/生产业务大范围中断、数据丢失、批量不可用；
 * - P2 对应边缘/局部/少量影响，核心业务未受影响；
 * - P3 对应轻微影响、展示/交互不合理、非核心功能异常；
 * - P4 对应 UI 展示/文案提示、咨询协助、需求建议。
 * 没命中就取 P3 并标低置信度，绝不为了"看起来完整"往上猜。
 */
const SEVERITY_RULES = [
  {
    level: 0,
    re: /索赔|经济补偿|扣绩效|罚款|免职|监管(调查|处罚|通报)|负面舆情|媒体.*(负面|曝光)|品牌危机|批量共性|大量硬件召回|硬件召回|返修|停采|降采|拒付|刻意隐瞒|隐瞒.*(上报|事故)|(?:3|三)\s*个(?:及以上)?租户|大面积租户/,
    note: '事故级：经济损失/监管通报/媒体舆情/批量共性',
  },
  {
    level: 1,
    re: /数据丢失|数据损坏|数据不一致|全网中断|全网卡顿|核心业务.*(中断|不可用|卡顿)|(?<!(?:部分|局部|边缘))业务中断|服务不可用|服务挂掉|崩溃|宕机|异常重启|无法启动|启动失败|控制台无法登录|无法登录控制台|变砖|升级失败.*(不可恢复|无法恢复)|核心数据泄露|勒索|银狐|业务失陷|主机失陷|硬件到货.*损坏|批量.*(蓝屏|黑屏|无法启动|认证失败|不可用|脱管)|大批量/,
    note: '严重：核心/生产业务大范围中断、数据丢失、批量不可用',
  },
  {
    level: 2,
    re: /部分业务中断|边缘业务|局部业务|少量.*(不可用|失败|卡顿|蓝屏|黑屏|无法启动|挂起)|单终端.*(蓝屏|黑屏|无法启动)|单台虚拟机.*(卡顿|异常|不可用)|页面.*(严重卡顿|分钟级)|响应.*分钟级|关键配件|分支\s*VPN|高级威胁|热门病毒|未检出|日志.*上报失败|告警.*断流|联动封锁失效|异常丢包|性能下降|登录失败|无法登录|登录不了|对话不可用|无法对话|核心功能不可用|解析失败|上传失败|保存失败|提交失败|删除失败|导出失败|结果错误|计算错误|数据不对|功能异常|接口\s*5\d\d|HTTP\s*5\d\d/,
    note: '重大：边缘/局部/少量影响，核心业务未受影响',
  },
  {
    level: 3,
    re: /显示|展示|排序|顺序|样式|文案|提示|排版|对齐|不一致|默认值|位置|交互.*不合理|偶发|丢包|轻微|性能波动|非核心功能|排查|异常日志|异常告警|资源使用异常|外观|LOGO|指示灯/,
    note: '一般：影响轻微/展示交互不合理/非核心功能异常',
  },
  {
    level: 4,
    re: /建议|优化|改善|规范|冗余|咨询|文档不完善|可读性|表述瑕疵|需求建议|上手难度|协助|配置逻辑复杂/,
    note: '轻微：UI 展示/文案提示/咨询建议',
  },
];

/**
 * 环境加权是**启发式**，不是定级标准本身：标准里的 P0-P4 已按业务影响划分。
 * 生产环境就高、预研/演示就低；但非 P0 最多升到 P1——P0 必须由事故信号触发。
 */
const ENV_WEIGHT = [
  { delta: -1, re: /正式|生产|客户|线上|现网|商用/, note: '生产/客户环境，就高' },
  { delta: +1, re: /预研|演示|POC/i, note: '预研/演示环境，就低' },
];

const bump = (level, delta) => {
  const floor = level === 0 ? 0 : 1;
  return Math.min(4, Math.max(floor, level + delta));
};

/** 使用者显式指定：`P0` / `0` / `severity0` 都认；其余一律报错，不静默回落 */
export function parseSeverity(input) {
  if (input === undefined || input === null || input === '') return null;
  const m = String(input).trim().match(/^(?:severity|p)?\s*([0-4])$/i);
  if (!m) {
    throw fail(STAGE.PARAMS, 'BAD_SEVERITY', `severity 只接受 P0-P4（收到 ${input}）`, { allowed: ['P0', 'P1', 'P2', 'P3', 'P4'] });
  }
  return `P${m[1]}`;
}

export function inferSeverity({ text, envType, explicit }) {
  const forced = parseSeverity(explicit);
  if (forced) {
    return { level: Number(forced.slice(1)), grade: forced, key: `severity${forced.slice(1)}`, rule: '使用者显式指定（深信服P0-P4定级标准V3.2）', confidence: '高', warnings: [] };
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
    '标准：深信服P0-P4定级标准V3.2',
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
 * TD 模块树归一化与匹配。
 *
 * 现场踩过两个坑：
 * 1) `func_module` 的返回形态不只一种（数组 / {data|tree|children} 包装 / child 而非 children），
 *    只按一种形状解析会把整棵可用的树读成空；
 * 2) 关键词表写死的路径一旦和 TD 现网模块改名/挪位，就会推出一个**在 TD 里选不到**的模块。
 *    所以这里统一做：形状归一化 → 过滤停用/无效节点 → 用 TD 实时路径做多级匹配 + 相似度兜底，
 *    匹配不到时把候选路径交回去，而不是硬塞一个"看起来像"的模块。
 */

const MODULE_FALSEY = /^(0|false|no|off|disabled|deleted|invalid|inactive|停用|禁用)$/i;
const MODULE_TRUTHY = /^(1|true|yes|on|enabled|active|启用)$/i;

const pickField = (node, keys) => {
  for (const k of keys) {
    if (node?.[k] !== undefined && node?.[k] !== null) return node[k];
  }
  return undefined;
};

const isFalsey = (v) => v === false || v === 0
  || (typeof v === 'string' && MODULE_FALSEY.test(v.trim()));
const isTruthy = (v) => v === true || v === 1
  || (typeof v === 'string' && MODULE_TRUTHY.test(v.trim()));

/** 节点是否可用：兼容 enable/enabled/is_enable、disabled、valid/is_valid、deleted 等命名 */
export function moduleNodeEnabled(node) {
  if (!node || typeof node !== 'object') return false;
  if (isFalsey(pickField(node, ['enable', 'enabled', 'is_enable', 'isEnable']))) return false;
  if (isTruthy(pickField(node, ['disabled', 'is_disabled', 'isDisabled', 'disable']))) return false;
  if (isFalsey(pickField(node, ['valid', 'is_valid', 'isValid']))) return false;
  if (isTruthy(pickField(node, ['deleted', 'is_deleted', 'isDeleted']))) return false;
  return true;
}

export function moduleNodeChildren(node) {
  for (const k of ['children', 'child', 'nodes', 'list', 'items', 'sub']) {
    const v = node?.[k];
    if (Array.isArray(v)) return v;
  }
  return [];
}

export function moduleNodeId(node) {
  const v = pickField(node, ['id', 'option_key', 'optionKey', 'key', 'value']);
  return v === undefined || v === '' ? null : v;
}

export function moduleNodeName(node) {
  const v = pickField(node, ['name', 'label', 'title', 'option_value', 'optionValue', 'text']);
  return String(v ?? '').trim();
}

/** 兼容数组 / {data|tree|children|list} 包装 / 单节点 */
export function normalizeModuleTree(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'object') return [];
  // 单节点优先：有 id/name 的对象本身就是根节点，不能把它的 children 当成整棵树
  if (moduleNodeId(raw) != null || moduleNodeName(raw)) return [raw];
  for (const k of ['func_module', 'funcModule', 'module_tree', 'moduleTree', 'tree', 'data', 'list', 'items', 'children', 'nodes']) {
    if (Array.isArray(raw[k])) return raw[k];
    if (raw[k] && typeof raw[k] === 'object') return normalizeModuleTree(raw[k]);
  }
  return [];
}

/**
 * 展开为可提交的叶子清单（保留负责人等元数据，供建议指派使用）。
 * 父节点停用即整棵子树跳过——TD 不会把停用父节点下的子节点当成可选。
 */
export function flattenModuleCatalog(tree) {
  const out = [];
  const walk = (nodes, prefix, depth, parentId) => {
    for (const n of nodes || []) {
      if (!moduleNodeEnabled(n)) continue;
      const name = moduleNodeName(n);
      const id = moduleNodeId(n);
      const path = prefix && name ? `${prefix}/${name}` : (name || prefix);
      const kids = moduleNodeChildren(n);
      if (kids.length) {
        walk(kids, path, depth + 1, id);
        continue;
      }
      if (id == null || !path) continue;
      out.push({
        path,
        id,
        name,
        leaf: true,
        depth,
        parent_id: parentId,
        owner: pickField(n, ['owner_display_name', 'owner_name', 'ownerDisplayName', 'owner']) || null,
        owner_id: pickField(n, ['owner_id', 'ownerId']) ?? null,
      });
    }
  };
  walk(normalizeModuleTree(tree), '', 0, null);
  return out;
}

/** 叶子路径 → id（提交字段用） */
export function flattenModules(tree) {
  const out = {};
  for (const e of flattenModuleCatalog(tree)) out[e.path] = e.id;
  return out;
}

const leafOf = (path) => String(path || '').split('/').pop().replace(/^\s*\d+\s*[-_.、]\s*/, '').trim();
const normSeg = (s) => String(s || '').replace(/^\s*\d+\s*[-_.、]\s*/, '').replace(/\s+/g, '').toLowerCase();
const normPath = (p) => String(p || '').split('/').map(normSeg).join('/');

const MODULE_STOPWORDS = new Set([
  '页面', '界面', '显示', '展示', '出现', '问题', '功能', '点击', '无法', '失败', '错误',
  '异常', '列表', '数据', '没有', '不能', '一个', '时候', '现在', '开始', '进行', '用户',
  '系统', '平台', '之后', '之前', '还是', '就是', '这个', '那个', '可以', '需要', '应该',
]);

/** 中文二元组 + 英文/数字词，用于模块名相似度；只做兜底，不替代关键词表 */
function tokensOf(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  for (const m of s.matchAll(/[a-z0-9][a-z0-9._-]{1,}/g)) out.add(m[0]);
  const cn = s.replace(/[^一-龥]+/g, '');
  for (let i = 0; i + 1 < cn.length; i += 1) {
    const t = cn.slice(i, i + 2);
    if (!MODULE_STOPWORDS.has(t)) out.add(t);
  }
  return [...out];
}

function similarity(hint, path) {
  const ht = tokensOf(hint);
  const pt = new Set(tokensOf(path));
  if (!ht.length) return 0;
  const hit = ht.filter((t) => pt.has(t)).length;
  let score = hit / ht.length;
  const leaf = leafOf(path).toLowerCase();
  if (leaf && String(hint).toLowerCase().includes(leaf)) score += 0.35;
  return Math.min(1, score);
}

/** 按相似度给候选（匹配不到时用于让 agent/使用者挑一个，而不是硬猜） */
export function moduleCandidates(hint, modulePaths, limit = 6) {
  const paths = [...(modulePaths || [])];
  return paths
    .map((path) => ({ path, score: Number(similarity(hint, path).toFixed(2)) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit);
}

/**
 * 把路径提示对齐到 TD 实时模块树。
 * 五级：全等 → 去编号归一化全等 → 后缀等 → 末级名等 → 相似度兜底。
 * 多命中/兜底命中都降置信度并带 candidates，预览里能看到备选。
 */
export function resolveModulePath(hint, modulePaths) {
  const paths = [...(modulePaths || [])];
  if (!hint || !paths.length) return { path: null, rule: '无模块树或无提示', confidence: '低', candidates: [] };
  const raw = String(hint).trim();
  if (paths.includes(raw)) return { path: raw, rule: '模块树全等命中', confidence: '高', candidates: [] };

  const target = normPath(raw);
  const normed = paths.filter((p) => normPath(p) === target);
  if (normed.length === 1) return { path: normed[0], rule: '忽略编号后全等命中', confidence: '高', candidates: [] };

  const suffix = paths.filter((p) => {
    const np = normPath(p);
    return np === target || np.endsWith(`/${target}`) || target.endsWith(`/${np}`);
  });
  if (suffix.length === 1) return { path: suffix[0], rule: '模块树后缀命中', confidence: '高', candidates: [] };

  const leaf = normSeg(leafOf(raw));
  const sameLeaf = paths.filter((p) => normSeg(leafOf(p)) === leaf);
  if (sameLeaf.length === 1) return { path: sameLeaf[0], rule: `末级模块名「${leafOf(raw)}」唯一命中`, confidence: '中', candidates: [] };
  if (sameLeaf.length > 1) {
    const hintSegs = normPath(raw).split('/');
    const ranked = sameLeaf
      .map((p) => {
        const segs = normPath(p).split('/');
        let common = 0;
        while (common < segs.length && common < hintSegs.length
          && segs[segs.length - 1 - common] === hintSegs[hintSegs.length - 1 - common]) common += 1;
        return { path: p, common, len: segs.length };
      })
      .sort((a, b) => b.common - a.common || b.len - a.len)
      .map((x) => x.path);
    const candidates = moduleCandidates(raw, sameLeaf);
    return {
      path: ranked[0],
      rule: `末级模块名「${leafOf(raw)}」命中 ${sameLeaf.length} 条，取路径最贴近者`,
      confidence: '低',
      candidates,
      warnings: [`模块候选不唯一：${sameLeaf.join(' / ')}`],
    };
  }

  const candidates = moduleCandidates(raw, paths);
  const top = candidates[0];
  const second = candidates[1];
  if (top && top.score >= 0.5 && (!second || top.score - second.score >= 0.12)) {
    return {
      path: top.path,
      rule: `无精确命中，按关键词相似度对齐（${Math.round(top.score * 100)}%）`,
      confidence: '低',
      candidates,
      warnings: [`模块按相似度推断：${top.path}（${Math.round(top.score * 100)}%），请复核；备选 ${candidates.slice(0, 3).map((c) => c.path).join(' / ')}`],
    };
  }
  return {
    path: null,
    rule: `模块树里没有「${raw}」对应的叶子`,
    confidence: '低',
    candidates,
  };
}

/**
 * 关键词 → 模块路径提示（顺序即优先级，命中即止）。
 *
 * 每个关键词可以带多个候选路径：先试最贴近现网页面的那个，再退回历史路径。
 * 比如「模型」在本产品里是 `02-业务平台/05-系统配置/04-模型管理`，
 * 而不是管理平台的 `03-管理平台/06-系统配置`——写错就会推出一个在 TD 里对不上页面的模块。
 */
const KB = '02-业务平台/03-知识库';
const SYS = '02-业务平台/05-系统配置';
const APP = '02-业务平台/02-应用构建';

const MODULE_KEYWORDS = [
  [/faq/i, [`${KB}/01-通用知识库/02-FAQ数据集`]],
  [/同义词/, [`${KB}/01-通用知识库/03-同义词`]],
  [/(web\s*站点|网页同步|网站同步)/i, [`${KB}/02-Web站点同步`]],
  [/第三方知识库/, [`${KB}/03-第三方知识库`]],
  [/(文件数据库|数据库)/, [`${KB}/04-数据库/02-数据库`, `${KB}/04-数据库/01-文件数据库`]],
  [/知识库|数据集|文档解析|向量|切片|嵌入|分段|召回/, [`${KB}/01-通用知识库/01-综合数据集`]],
  [/工作流|编排|流程画布|节点输出/, [`${APP}/01-应用/03-工作流`]],
  [/agent|智能体/i, [`${APP}/01-应用/02-agent`]],
  [/对话|聊天|会话|问答|chat/i, [`${APP}/01-应用/01-智能问答`]],
  [/从模板新建/, [`${APP}/01-应用/05-从模板新建`]],
  [/导入\s*json|json\s*配置/i, [`${APP}/01-应用/04-导入JSON配置`]],
  [/应用市场/, ['02-业务平台/04-应用市场']],
  [/(门户|首页|工作台)/, ['02-业务平台/01-门户']],
  [/(mcp\s*服务|mcp\s*server)/i, [`${APP}/04-MCP服务`]],
  [/工具管理|系统工具/, [`${APP}/03-工具`, `${SYS}/06-系统工具管理`]],
  [/skill/i, [`${APP}/02-Skill`]],
  [/(团队管理|成员管理|团队成员)/, [`${SYS}/02-团队管理`]],
  [/(api\s*密钥|apikey|api\s*key)/i, [`${SYS}/05-API密钥`]],
  [/个人信息|个人资料|头像/, [`${SYS}/01-个人信息`]],
  [/使用记录|用量统计/, [`${SYS}/03-使用记录`]],
  [/第三方账号|第三方登录|sso/i, [`${SYS}/07-第三方账号`]],
  [/变更授权/, [`${SYS}/08-变更授权`]],
  [/语言与时区|语言设置|时区/, [`${SYS}/10-语言与时区`]],
  [/通知管理/, ['03-管理平台/02-通知管理']],
  [/(站内通知|消息通知|通知列表)/, [`${SYS}/09-通知`]],
  [/(小模型部署|模型部署|v?gpu)/i, ['01-部署运维/01-安装部署/02-小模型部署/01-整卡部署', '01-部署运维/01-安装部署/02-小模型部署/02-vGPU部署']],
  [/(模型厂商|模型提供商|模型管理|模型配置|模型接入|模型列表|模型选择|模型调用|模型报错|模型失败|大模型|模型版本|启用模型|模型启用|模型测试)/, [`${SYS}/04-模型管理`, '03-管理平台/06-系统配置']],
  [/模型/, [`${SYS}/04-模型管理`, '03-管理平台/06-系统配置']],
  [/登入|登出|登录页|无法登录|联系我们/, ['02-业务平台/06-登入登出']],
  [/(安装部署|单机部署|高可用|部署失败|安装失败)/, ['01-部署运维/01-安装部署/01-平台部署/01-单机部署', '01-部署运维/01-安装部署/01-平台部署/02-高可用']],
  [/(升级|升级失败)/, ['01-部署运维/02-升级']],
  [/服务配置/, ['01-部署运维/03-服务配置']],
  [/性能|响应慢|超时|卡顿|耗时|吞吐|并发/, ['06-性能/01-性能指标']],
  [/资源占用|内存占用|cpu\s*占用/i, ['06-性能/02-资源占用']],
  [/规格指标/, ['06-性能/03-规格指标']],
  [/兼容|适配|浏览器|分辨率/, ['08-兼容性/02-软件兼容性', '08-兼容性/01-硬件兼容性']],
  [/国际化|i18n|多语言|翻译/i, ['10-国际化']],
  [/安全|鉴权|越权|注入|泄露/, ['07-安全性']],
  [/可靠性|宕机|崩溃|重启|不可用/, ['04-可靠性']],
  [/稳定性|偶现|偶发|抖动/, ['05-稳定性']],
  [/可运维性|监控|告警|日志/, ['09-可运维性']],
  [/数据面板|仪表盘/, ['03-管理平台/01-数据面板']],
  [/审计日志/, ['03-管理平台/08-审计日志']],
  [/用户管理/, ['03-管理平台/04-用户管理']],
  [/资源管理/, ['03-管理平台/05-资源管理']],
  [/日志管理/, ['03-管理平台/03-日志管理']],
];

const resolveHints = (hints, paths) => {
  for (const hint of [].concat(hints || [])) {
    const resolved = resolveModulePath(hint, paths);
    if (resolved.path) return { ...resolved, hint };
  }
  return null;
};

export function inferModule({ text, explicit, modulePaths, moduleCatalog }) {
  const paths = [...(modulePaths || [])];
  const catalog = Array.isArray(moduleCatalog) ? moduleCatalog : [];
  const byId = new Map(catalog.map((e) => [String(e.id), e]));

  if (explicit) {
    const kw = String(explicit).trim();
    // 允许直接给 TD 模块 id（从模块树里选出来的数字）
    if (/^\d+$/.test(kw) && byId.has(kw)) {
      const e = byId.get(kw);
      return { path: e.path, id: e.id, owner: e.owner, owner_id: e.owner_id, rule: `使用者直接指定模块 id ${kw}`, confidence: '高', candidates: [] };
    }
    const direct = paths.find((p) => p === kw)
      || paths.find((p) => normPath(p) === normPath(kw))
      || paths.find((p) => leafOf(p) === kw)
      || paths.find((p) => p.includes(kw));
    if (direct) {
      const e = catalog.find((x) => x.path === direct);
      return { path: direct, id: e?.id, owner: e?.owner, owner_id: e?.owner_id, rule: `使用者指定模块「${kw}」命中模块树`, confidence: '高', candidates: [] };
    }
    const byTable = resolveHints(MODULE_KEYWORDS.find(([re]) => re.test(kw))?.[1], paths);
    if (byTable) {
      return {
        ...byTable,
        confidence: '中',
        warnings: [`指定模块「${kw}」不在模块树中，已按关键词表对齐到 ${byTable.path}`],
      };
    }
    const resolved = resolveModulePath(kw, paths);
    return {
      ...resolved,
      confidence: resolved.path ? '中' : '低',
      warnings: resolved.path
        ? [`指定模块「${kw}」不在模块树中，已按相似度对齐到 ${resolved.path}`]
        : [`指定模块「${kw}」在模块树中找不到，已留空；候选：${(resolved.candidates || []).map((c) => c.path).join(' / ') || '无'}`],
    };
  }

  const { text: bare } = stripQuoted(text);
  for (const [re, hints] of MODULE_KEYWORDS) {
    if (!re.test(bare)) continue;
    const resolved = resolveHints(hints, paths);
    if (resolved) {
      const { hint, ...rest } = resolved;
      return { ...rest, rule: `${rest.rule}（关键词 → ${hint}）` };
    }
  }

  // 关键词表没命中：用 TD 现网模块名做相似度兜底（阈值保守，宁缺毋滥）
  const fuzzy = resolveModulePath(bare, paths);
  if (fuzzy.path) {
    return {
      ...fuzzy,
      rule: `${fuzzy.rule}（关键词表未命中，按现象与模块名相似度兜底）`,
      warnings: [...(fuzzy.warnings || []), '功能模块按相似度推断，请复核后再提交'],
    };
  }
  return {
    path: null,
    rule: '现象里没有可用的模块关键词',
    confidence: '低',
    candidates: fuzzy.candidates || [],
    warnings: [
      '功能模块未解析：请在 TD 上手工选择（不做兜底模块）',
      `候选模块：${(fuzzy.candidates || []).slice(0, 5).map((c) => c.path).join(' / ') || '无'}`,
    ],
  };
}

// ── 缺陷表面（UI / 接口）/ 标题分类 ───────────────────────────────────────
/**
 * 缺陷名称必须一眼看出是**页面（UI）**还是**接口（API）**的问题。
 * 显式 surface 优先；没给就按现象里的信号推断，两可时先按「接口」并留告警。
 * 推断不出来就不硬贴标签——宁可让复核者看到告警，也不要贴错面。
 */
const API_SIGNAL_RE = /接口|API|HTTP\s*[45]\d\d|状态码|后端|服务端|返回(?:码|体|值|数据|错误|异常)|响应(?:码|体|数据|错误|异常)|请求(?:失败|超时|异常)|报文|参数错误|鉴权失败|token/i;
const UI_SIGNAL_RE = /页面|界面|按钮|弹窗|对话框|菜单|页签|标签页|样式|排版|布局|展示|显示|文案|提示|图标|颜色|对齐|列宽|表单|搜索框|下拉|上传入口|点击|列表/;

export function normalizeSurface(input) {
  if (input === undefined || input === null || input === '') return null;
  const raw = String(input).trim();
  if (/^(ui|前端|页面|界面)$/i.test(raw)) return 'UI';
  if (/^(api|接口|后端|服务端)$/i.test(raw)) return '接口';
  throw fail(STAGE.PARAMS, 'BAD_SURFACE', `surface 只接受 UI / 接口（收到 ${input}）`, { allowed: ['UI', '接口'] });
}

export function inferSurface(text, explicit) {
  const forced = normalizeSurface(explicit);
  if (forced) return { label: forced, rule: '使用者显式指定缺陷表面', confidence: '高', warnings: [] };

  const { text: bare } = stripQuoted(text);
  const apiHit = API_SIGNAL_RE.test(bare);
  const uiHit = UI_SIGNAL_RE.test(bare);
  if (apiHit && !uiHit) return { label: '接口', rule: '现象命中接口/后端信号', confidence: '中', warnings: [] };
  if (uiHit && !apiHit) return { label: 'UI', rule: '现象命中页面/交互信号', confidence: '中', warnings: [] };
  if (apiHit && uiHit) {
    return {
      label: '接口',
      rule: '同时命中页面与接口信号，按根因面取「接口」',
      confidence: '低',
      warnings: ['现象同时包含 UI 与接口信号：标题先按【接口】标记；若根因在页面渲染，请显式传 surface="UI"'],
    };
  }
  return {
    label: null,
    rule: '现象里没有 UI/接口信号',
    confidence: '低',
    warnings: ['未判断是 UI 还是接口缺陷：请显式传 surface="UI" 或 surface="接口"，标题会用【UI】/【接口】标明'],
  };
}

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

/**
 * 操作步骤必须**来自真实页面路径**（菜单 → 页签 → 按钮 → 弹层），
 * 服务端不再按模块关键词编步骤：编出来的"典型路径"看起来像复现记录，
 * 实际复现不了，是缺陷单里最误导人的噪声。
 *
 * 调用方给了 steps 就原样采用；没给就返回空数组并留告警，由出稿闸门拦下。
 */
export function inferSteps(text, modulePath, explicit) {
  const steps = [].concat(explicit || [])
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  if (steps.length) return { steps, rule: '使用者按页面实际操作路径给出', confidence: '高' };
  return {
    steps: [],
    rule: '未提供操作步骤（服务端不推断页面路径）',
    confidence: '低',
    warnings: ['未提供操作步骤：请按页面实际菜单/按钮路径填写（如「工作台 → 模型提供商 → 点击右上角『新建』」），不要用泛化描述替代'],
  };
}

/**
 * 标题：`【UI/接口】【分类（非功能缺陷时）】【模块末级】现象`
 * - 表面标签放最前：看标题就能判断该找前端还是后端；
 * - 「功能缺陷」是默认分类，不占标签位；其余分类（线上问题/性能/兼容性/缺陷预防）保留；
 * - 模块未知时整段省略，不退化成【null】。
 */
export function buildSummary({ text, modulePath, title, surface }) {
  const face = inferSurface(text, surface);
  const faceTag = face.label ? `【${face.label}】` : '';
  if (title) {
    const clean = String(title).replace(/[。；;，,.\s]+$/, '').trim();
    const tagged = clean.match(/^【(UI|接口)】/);
    if (tagged) {
      return {
        summary: clean,
        rule: '使用者直接给出标题（标题已带【UI/接口】标签）',
        confidence: '高',
        surface: { label: tagged[1], rule: '标题自带表面标签', confidence: '高', warnings: [] },
        warnings: [],
      };
    }
    return {
      summary: faceTag ? `${faceTag}${clean}` : clean,
      rule: faceTag ? '使用者直接给出标题，按缺陷表面补【UI/接口】标签' : '使用者直接给出标题（未标明 UI/接口）',
      confidence: '高',
      surface: face,
      warnings: face.warnings || [],
    };
  }
  const cat = titleCategory(text);
  const leaf = leafOf(modulePath);
  const body = String(text || '').replace(/[\r\n]+/g, ' ').replace(/[。；;，,.\s]+$/, '').trim();
  const catTag = cat === '功能缺陷' ? '' : `【${cat}】`;
  const leafTag = leaf ? `【${leaf}】` : '';
  const summary = `${faceTag}${catTag}${leafTag}${body.slice(0, 90)}`;
  const confident = Boolean(face.label && leaf);
  return {
    summary,
    rule: `缺陷表面${face.label ? `由「${face.rule}」推出（${face.label}）` : '未能判断（标题无【UI/接口】标签）'}，分类由现象推出（${cat}）${leaf ? `，模块取末级名「${leaf}」` : '，模块未知而省略'}`,
    confidence: confident ? '中' : '低',
    surface: face,
    warnings: face.warnings || [],
  };
}

/** 一次性推断全部字段，返回可直接渲染草稿的中间结果 */
export function inferFields({ text, summaryText, envType, explicit = {}, modulePaths }) {
  const module = inferModule({ text, explicit: explicit.module, modulePaths });
  const steps = explicit.steps?.length
    ? { steps: explicit.steps, rule: '使用者给出操作步骤', confidence: '高' }
    : inferSteps(text, module.path);
  const warnings = [];
  const push = (r) => { if (r?.warnings) warnings.push(...r.warnings); };

  const severity = inferSeverity({ text, envType, explicit: explicit.severity });
  // 标题只取现象原述：把「期望/实际」一起拼进去会把标题撑成一段话
  const summary = buildSummary({ text: summaryText || text, modulePath: module.path, title: explicit.title, surface: explicit.surface });
  const missType = inferMissType(text);
  const records = { severity, module, summary, missType };
  for (const r of Object.values(records)) push(r);
  // 没有真实步骤就必须留痕（调用方会写进 desc【备注】）
  if (steps.confidence === '低') warnings.push('未提供操作步骤：必须按页面实际菜单/按钮路径填写，不能用泛化描述替代');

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
