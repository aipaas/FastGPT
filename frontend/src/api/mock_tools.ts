import client from './client'

export interface ToolStatus {
  running: boolean
  pid?: number
  host?: string
  port?: number
  /** 探测到的具体内网 IP（运行中返回），供前端拼接可复制给 FastGPT 的地址 */
  ip?: string
  scheme?: 'http' | 'https'
  enable_mcp?: boolean
  enable_http?: boolean
  enable_https?: boolean
  mcp_auth?: string
}

export async function startToolServer(configId: number) {
  const { data } = await client.post(`/mock-tools/${configId}/start`)
  return data as ToolStatus & { status: string }
}

export async function stopToolServer(configId: number) {
  const { data } = await client.post(`/mock-tools/${configId}/stop`)
  return data as { status: string }
}

export async function getToolStatus(configId: number) {
  const { data } = await client.get(`/mock-tools/${configId}/status`)
  return data as ToolStatus
}

export async function getAllToolStatus() {
  const { data } = await client.get('/mock-tools/status/all')
  return data as Record<string, ToolStatus>
}

/** 读取实例「最近调用日志」（后端代理，无跨域） */
export async function getToolLog(configId: number) {
  const { data } = await client.get(`/mock-tools/${configId}/log`)
  return data as {
    running: boolean
    message?: string
    entries?: { ts: string; src: string; tool: string; params: string; status: number | string; resp_preview: string }[]
    counts?: Record<string, number>
  }
}
