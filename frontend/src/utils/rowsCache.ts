/** 列表本地缓存（localStorage）：首屏秒显上次数据，再自动网络刷新。
 * 列表接口公开可读，但数据含登录信息等敏感字段，登出/登录失效时须清掉。 */
const ROWS_CACHE_KEY = 'rowsCache:v1'
const ROWS_CACHE_TTL = 7 * 24 * 3600 * 1000

type RowsCacheShape = Record<string, { at: number; data: Record<string, any>[] }>

function loadRowsCache(): RowsCacheShape {
  try {
    const obj = JSON.parse(localStorage.getItem(ROWS_CACHE_KEY) || '{}')
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

export function readRowsCache(tab: string): Record<string, any>[] | null {
  const entry = loadRowsCache()[tab]
  if (!entry || !Array.isArray(entry.data)) return null
  if (Date.now() - entry.at > ROWS_CACHE_TTL) return null
  return entry.data
}

export function writeRowsCache(tab: string, data: Record<string, any>[]) {
  try {
    const cache = loadRowsCache()
    cache[tab] = { at: Date.now(), data }
    localStorage.setItem(ROWS_CACHE_KEY, JSON.stringify(cache))
  } catch { /* 写失败（如空间满）不影响使用 */ }
}

export function clearRowsCache() {
  try { localStorage.removeItem(ROWS_CACHE_KEY) } catch { /* ignore */ }
}
