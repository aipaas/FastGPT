'use strict';

import { recipe as versionRecipe } from './version.js';
import { recipes as k8sRecipes } from './k8s.js';
import { recipes as logRecipes } from './logs.js';
import { recipes as hostRecipes } from './host.js';

/**
 * 配方注册表：唯一真相源。
 *
 * 工具接口只暴露 `op` 枚举，枚举值从这里生成——加一条命令 = 加一个 recipe 文件，
 * 不需要动 server.js、也不需要重新设计参数。这是"不写脚本"的实现方式：
 * 命令是常量，参数是白名单，解析器是纯函数。
 */

export const ALL = Object.freeze([
  versionRecipe,
  ...k8sRecipes,
  ...hostRecipes,
  ...logRecipes,
]);

export const BY_ID = new Map(ALL.map((r) => [r.id, r]));

/** 会改变远端状态的动词：任何配方里出现即视为编码错误（启动自检用） */
const WRITE_VERBS = /\b(apply|create|delete|patch|replace|edit|scale|drain|cordon|exec|cp|rollout\s+restart|set\s+image|label|annotate|rm|mv|dd|tee|truncate)\b/;

export function getRecipe(id) {
  return BY_ID.get(String(id || '')) || null;
}

export const INSPECT_OPS = Object.freeze(
  [versionRecipe, ...k8sRecipes, ...hostRecipes].map((r) => r.id),
);

export const LOG_OPS = Object.freeze(logRecipes.map((r) => r.id));

/**
 * 启动自检：任何配方只允许出现只读动词。
 * 宁可启动失败，也不要运行期才发现某一版把 `get` 写成了 `delete`。
 */
export function assertReadonlyCorpus() {
  for (const r of ALL) {
    if (r.readonly !== true) throw new Error(`recipe ${r.id} 缺少 readonly:true`);
    const cmd = r.build({ namespace: 'ns', pod: 'p', unit: 'u', kind: 'configmap', name: 'n', path: '/sf/data/local/version', port: 80, tail: 10, since: '10m' });
    if (WRITE_VERBS.test(cmd)) throw new Error(`recipe ${r.id} 含写动词：${cmd}`);
  }
}

/** 给工具描述生成一行 op 清单（agent 选 op 时看的就是它） */
export function opsCatalog(ids) {
  return ids.map((id) => {
    const r = BY_ID.get(id);
    const params = Object.keys(r.params || {});
    return `- ${id}: ${r.title}${params.length ? `（参数：${params.join(', ')}）` : '（无参数）'}`;
  }).join('\n');
}
