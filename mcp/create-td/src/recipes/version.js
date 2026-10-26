'use strict';

/**
 * 平台版本配方：读 /sf/data/local/version + images-backup 目录名里的补丁号。
 *
 * 为什么不用容器内 /app/package.json：那是上游开源版本（实测 4.14.11），
 * 与公司平台发布版本无关（见 SKILL.md「环境版本读的是 Pod 镜像」）。
 */

export const cmd = () => [
  "printf '===V===\\n'",
  'cat /sf/data/local/version 2>/dev/null || cat /sf/version 2>/dev/null',
  "printf '\\n===P===\\n'",
  'ls /sf/data/local/images-backup 2>/dev/null | tail -1',
  "printf '\\n===END===\\n'",
].join('; ');

function section(text, name) {
  const m = text.match(new RegExp(`===${name}===([\\s\\S]*?)(?:===[A-Z]+===|$)`));
  return m ? m[1].trim() : '';
}

/**
 * 解析三段输出。
 * 平台版本文件形如：
 *   Sangfor-Agent_Builder1.5.0_P
 *   build 2026-10-12 09:31
 */
export function parse(text) {
  const lines = section(text, 'V').split('\n').map((l) => l.trim()).filter(Boolean);
  const raw = lines[0] || '';
  if (!raw) {
    return { platform: null, patch: null, warnings: ['未读到 /sf/data/local/version'] };
  }
  const version = (raw.match(/(\d+\.\d+\.\d+)/) || [])[1] || null;
  const buildLine = lines.find((l) => /^build\b/i.test(l)) || '';
  const patchDir = section(text, 'P').split('\n').pop() || '';
  const patch = (patchDir.match(/[_-]([A-Z]-\d+)$/) || [])[1] || null;

  return {
    platform: {
      raw,
      name: raw.replace(/\d+\.\d+\.\d+.*$/, ''),
      version,
      patch,
      build: buildLine.replace(/^build\s*/i, '') || null,
    },
    patch,
    patch_dir: patchDir || null,
    warnings: [
      ...(version ? [] : ['平台版本文件里没有 x.y.z 形式的版本号']),
      ...(patch ? [] : ['未解析出补丁号（images-backup 目录为空或无匹配）']),
    ],
  };
}

export const recipe = {
  id: 'env.version',
  tool: 'inspect',
  title: '读取平台发布版本与补丁号',
  readonly: true,
  params: {},
  build: () => cmd(),
  parse,
};
