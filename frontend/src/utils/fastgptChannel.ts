/**
 * FastGPT 升级渠道（页面上的「代码分支」）。
 *
 * 2026-11 起打包按渠道出日包，打包产物（platform-pack 的 aipaas-develop-*）用
 * module_branch_list 标出所用模块分支：
 *   release（发布分支）→ 模块分支全部不含 main，如 daily-YYYYMMDD-HHMM，
 *                        镜像如 agent-builder-backend:v1.6.0-20261115-1914
 *   main（主干）      → 模块分支含 main，如 main-YYYYMMDD-HHMM，
 *                        镜像如 agent-builder-backend:main-20261116-0431
 * 后端在打包列表里取该渠道最近一次成功打包，并做两级审核（模块分支 → 制品地址），
 * 把找到的地址打进升级日志。
 */
export const FASTGPT_CHANNELS = [
  { value: 'release', label: 'release（发布分支，日包 daily-YYYYMMDD-HHMM）' },
  { value: 'main', label: 'main（主干，包标签 main-YYYYMMDD-HHMM）' },
]

export function isFastgptChannel(value: string | undefined | null): boolean {
  return value === 'release' || value === 'main'
}

/** 归一成 release / main：与后端 tools.fastgpt_upgrade.normalize_channel 同一规则，
 *  兼容旧配置里的 aipaas-develop-x.y.z（按发布分支）和包标签（daily-* / main-*）。 */
export function normalizeFastgptChannel(value: string | undefined | null): 'release' | 'main' {
  const v = (value || '').trim().toLowerCase()
  if (v === 'main' || v === 'master' || v.startsWith('main-')) return 'main'
  return 'release'
}

/** 列表展示用：release/main 显示中文，旧配置里的分支名原样显示。 */
export function fastgptChannelLabel(value: string | undefined | null): string {
  if (!value) return '-'
  const channel = normalizeFastgptChannel(value)
  if (channel === 'main') return 'main（主干）'
  if (isFastgptChannel(value) || value.startsWith('daily-') || value.startsWith('aipaas-develop')) {
    return 'release（发布分支）'
  }
  return value
}
