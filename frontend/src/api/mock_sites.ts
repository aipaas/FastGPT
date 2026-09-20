import client from './client'

/** 站点页面清单项（由实例 /config 回给后端、后端补上 url 后返回） */
export interface SitePage {
  path: string
  slug: string
  title: string
  /** 嵌在正文里的唯一标记，可在 FastGPT 知识库分块结果中直接检索 */
  marker: string
  /** 这一页要验证什么 */
  verify: string
  /** 建议填进 FastGPT 选择器框的值；null = 建议留空 */
  suggest_selector: string | null
  content_type: string
  /** 可直接复制给 FastGPT 的完整 URL（用探测到的内网 IP 拼成） */
  url: string
}

export interface SiteStatus {
  running: boolean
  pid?: number
  host?: string
  port?: number
  /** 探测到的具体内网 IP（运行中返回），供前端拼接可复制给 FastGPT 的地址 */
  ip?: string
  scheme?: 'http' | 'https'
  /** 目录首页地址（运行中返回） */
  home_url?: string
  /** 页面清单（运行中返回；实例不可达时为空数组） */
  pages?: SitePage[]
}

export async function startSiteServer(configId: number) {
  const { data } = await client.post(`/mock-sites/${configId}/start`)
  return data as SiteStatus & { status: string }
}

export async function stopSiteServer(configId: number) {
  const { data } = await client.post(`/mock-sites/${configId}/stop`)
  return data as { status: string }
}

export async function getSiteStatus(configId: number) {
  const { data } = await client.get(`/mock-sites/${configId}/status`)
  return data as SiteStatus
}

export async function getAllSiteStatus() {
  const { data } = await client.get('/mock-sites/status/all')
  return data as Record<string, SiteStatus>
}

/** 读取实例「最近抓取」留痕（后端代理，无跨域）。ua 字段是识别 FastGPT 抓取端身份的关键 */
export async function getSiteLog(configId: number) {
  const { data } = await client.get(`/mock-sites/${configId}/log`)
  return data as {
    running: boolean
    message?: string
    entries?: {
      ts: string
      method: string
      path: string
      ua: string
      referer: string
      status: number
      bytes: number
      cost_ms: number
    }[]
    counts?: Record<string, number>
  }
}
