import client from './client'

export interface DingtalkStatus {
  running: boolean
  pid?: number | null
  host?: string
  port?: number
  /** 探测到的具体内网 IP；被测同步程序应使用它而非 0.0.0.0。 */
  ip?: string
  /** 可直接复制给同步程序的 Base URL（http） */
  base_url?: string
  app_key?: string
  root_name?: string
  data?: DingtalkDataSummary
  data_error?: string
  reason?: string
}

export interface DingtalkDept {
  deptId: number
  name: string
  parentId: number
  depth: number
  /** 直属人数 */
  direct: number
  /** 含子部门人数 */
  total: number
}

export interface DingtalkUser {
  userId: string
  name: string
  mobile: string
  title: string
  jobNumber: string
  deptNames: string[]
  active: boolean
  hiredDate: string
}

export interface DingtalkDataSummary {
  running?: boolean
  message?: string
  instance?: string
  seed?: number
  generated_at?: string
  config?: Record<string, any>
  counts?: Record<string, number>
  departments?: DingtalkDept[]
  top_departments?: Array<{ deptId: number; name: string; count: number }>
  users_sample?: DingtalkUser[]
  edge_cases?: string[]
}

export interface DingtalkLogEntry {
  ts: string
  api: string
  method: string
  path: string
  params: string
  status: number
  count?: number | null
  duration_ms: number
}

export interface DingtalkGuide {
  instance: Record<string, any>
  facts: Record<string, any>
  replace_hint: string
  token_curl: string
  apis: Array<{ method: string; path: string; name: string; note: string; curl: string }>
  counts: Record<string, number>
  scope_notes: string[]
  warnings: string[]
  generated_at: string
}

export async function startDingtalkServer(configId: number) {
  const { data } = await client.post(`/mock-dingtalks/${configId}/start`)
  return data as DingtalkStatus & { status: string }
}

export async function stopDingtalkServer(configId: number) {
  const { data } = await client.post(`/mock-dingtalks/${configId}/stop`)
  return data as { status: string; pid?: number }
}

export async function getDingtalkStatus(configId: number) {
  const { data } = await client.get(`/mock-dingtalks/${configId}/status`)
  return data as DingtalkStatus
}

export async function getAllDingtalkStatus() {
  const { data } = await client.get('/mock-dingtalks/status/all')
  return data as Record<string, DingtalkStatus>
}

/** 读取实例的调用留痕（后端代理，无跨域）。 */
export async function getDingtalkLog(configId: number) {
  const { data } = await client.get(`/mock-dingtalks/${configId}/log`)
  return data as { running: boolean; message?: string; entries: DingtalkLogEntry[]; counts: Record<string, number> }
}

/** 读取本次 mock 出来的数据摘要；实例未运行时也返回 200 和 running:false。 */
export async function getDingtalkData(configId: number) {
  const { data } = await client.get(`/mock-dingtalks/${configId}/data`)
  return data as DingtalkDataSummary
}

/** 分页浏览本次 mock 出来的人员。 */
export async function getDingtalkUsers(configId: number, params: {
  page?: number; size?: number; keyword?: string; deptId?: string | number
}) {
  const query: Record<string, string | number> = {
    page: params.page || 1,
    size: params.size || 20,
  }
  if (params.keyword) query.keyword = params.keyword
  if (params.deptId) query.dept_id = params.deptId
  const { data } = await client.get(`/mock-dingtalks/${configId}/users`, { params: query })
  return data as { running: boolean; total: number; page: number; size: number; list: DingtalkUser[]; message?: string }
}

/** 接入说明：可复制 Base URL、域名替换规则、接口 curl、覆盖范围说明。只产出文本。 */
export async function getDingtalkGuide(configId: number) {
  const { data } = await client.get(`/mock-dingtalks/${configId}/guide`)
  return data as DingtalkGuide
}

// ---------------- 一键对接 FastGPT（异步 + 实时日志） ----------------

import type { SyncLogState } from './mock_ldap'

/** 启动后台一键对接任务（立即返回，进度走 sync-log 轮询）。 */
export async function applyDingtalkFastGPTAsync(configId: number, body: { env_id?: number }) {
  const { data } = await client.post(`/mock-dingtalks/${configId}/apply-fastgpt-async`, body)
  return data as { ok: boolean; message: string }
}

/** 轮询获取对接实时日志。 */
export async function getDingtalkSyncLog(configId: number) {
  const { data } = await client.get(`/mock-dingtalks/${configId}/sync-log`)
  return data as SyncLogState
}
