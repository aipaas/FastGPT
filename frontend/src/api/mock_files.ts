import client from './client'

export interface FileStatus {
  running: boolean
  pid?: number
  host?: string
  port?: number
  /** 探测到的具体内网 IP（运行中返回），供前端拼接可复制给 FastGPT 的配置 */
  ip?: string
  scheme?: 'http' | 'https'
  auth_token?: string
  base_path?: string
}

export async function startFileServer(configId: number) {
  const { data } = await client.post(`/mock-files/${configId}/start`)
  return data as FileStatus & { status: string }
}

export async function stopFileServer(configId: number) {
  const { data } = await client.post(`/mock-files/${configId}/stop`)
  return data as { status: string }
}

export async function getFileStatus(configId: number) {
  const { data } = await client.get(`/mock-files/${configId}/status`)
  return data as FileStatus
}

export async function getAllFileStatus() {
  const { data } = await client.get('/mock-files/status/all')
  return data as Record<string, FileStatus>
}

/** 读取实例「最近调用日志」（后端代理，无跨域） */
export async function getFileLog(configId: number) {
  const { data } = await client.get(`/mock-files/${configId}/log`)
  return data as {
    running: boolean
    message?: string
    entries?: { ts: string; src: string; endpoint: string; params: string; status: number | string; resp_preview: string }[]
    counts?: Record<string, number>
  }
}
