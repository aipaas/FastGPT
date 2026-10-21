import client from './client'

/** 可选仓库目录（创建同步任务的下拉来源，后端不落库） */
export interface KbCatalogItem {
  name: string
  remote: string
  default_branch: string
}

/** 仓库配置行（/kb/repos） */
export interface KbRepo {
  id: number
  name: string
  repo_url: string
  branch: string
  checkout_dir: string
  enabled: boolean
  cron_hour: number
  cron_minute: number
  include_pro: boolean
  max_retry: number
  workers: number
  embeddings_enabled: boolean
  gitlab_project_id: string
  artifact_repo_url: string
  mcp_enabled: boolean
  mcp_port: number
  mcp_status: string
  last_status: string
  last_synced_commit: string
  last_indexed_commit: string
  last_run_time: string
  creator: string
  created_at: string
  remark: string
}

/** 新鲜度快照行（/kb/status，表格展示与轮询的主数据源） */
export interface KbStatusRow {
  id: number
  name: string
  branch: string
  enabled: boolean
  last_status: string
  checkout: string
  checkout_exists: boolean
  stale: boolean | null
  indexed_commit: string
  head_commit: string
  distance: number | null
  indexed_at: string
  last_run_time: string
  index_nodes: number
  index_embeddings: number
  mcp_status: string
  mcp_port: number
}

export interface KbMcpConnection {
  repo: string
  status: string
  host: string
  port: number
  transport: string
  url: string
  messages_endpoint: string
  sse_endpoint: string
  headers: Record<string, string>
}

export interface KbCreateParams {
  name: string
  repo_url: string
  branch: string
  include_pro: boolean
  embeddings_enabled: boolean
  remark?: string
}

export async function listKbCatalog() {
  const { data } = await client.get('/kb/catalog')
  return data as KbCatalogItem[]
}

export async function listKbStatus() {
  const { data } = await client.get('/kb/status')
  return data as KbStatusRow[]
}

export async function createKbRepo(params: KbCreateParams, runNow = true) {
  const { data } = await client.post('/kb/repos', params, { params: { run_now: runNow } })
  return data as KbRepo
}

export async function deleteKbRepo(configId: number) {
  const { data } = await client.delete(`/kb/repos/${configId}`)
  return data as { success: boolean }
}

export async function runKbRepo(configId: number, mode: 'auto' | 'incremental' | 'full' = 'auto') {
  const { data } = await client.post(`/kb/repos/${configId}/run`, null, { params: { mode } })
  return data
}

export async function getKbMcp(configId: number) {
  const { data } = await client.get(`/kb/repos/${configId}/mcp`)
  return data as KbMcpConnection
}

export async function accessKbMcp(configId: number) {
  const { data } = await client.post(`/kb/repos/${configId}/mcp/access`)
  return data as KbMcpConnection
}

export async function stopKbMcp(configId: number) {
  const { data } = await client.post(`/kb/repos/${configId}/mcp/stop`)
  return data as { success: boolean; status: string }
}
