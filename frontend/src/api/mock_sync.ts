import client from './client'
import type { SyncLogState } from './mock_ldap'

/** Mock 企业微信 / 飞书通讯录同步（后端同一张 mock_syncs 表，用 provider 区分） */
export type SyncProvider = 'wecom' | 'feishu'

export const SYNC_PROVIDER_LABEL: Record<SyncProvider, string> = {
  wecom: '企业微信',
  feishu: '飞书',
}

export interface SyncDept {
  /** 厂商视角的部门 id（企微数字串；飞书 od_<n>，根为 "0"） */
  deptId: string
  name: string
  parentId: string
  depth: number
  /** 应用可见范围（仅企微有意义；飞书恒 true） */
  visible: boolean
  isRoot: boolean
  /** 直属人数 */
  direct: number
  /** 含子部门人数 */
  total: number
}

export interface SyncUser {
  /** 厂商视角的成员 id（企微 userid；飞书 open_id） */
  userId: string
  /** 同步到 FastGPT 后的登录名：wecom-<userid> / feishu-<open_id> */
  username: string
  name: string
  mobile: string
  email: string
  title: string
  deptIds: string[]
  deptNames?: string[]
  /** 所属部门是否都在可见范围内（不可见的成员同步时会被丢弃） */
  will_sync: boolean
}

export interface SyncDataSummary {
  running?: boolean
  message?: string
  service?: string
  version?: string
  provider?: SyncProvider
  provider_label?: string
  instance?: string
  seed?: number
  generated_at?: string
  endpoints?: Record<string, string>
  config?: Record<string, any>
  counts?: Record<string, number>
  /** 预期同步结果：部门数 / 人员数 / 会被隐藏的部门与丢弃的人员 */
  expected?: {
    orgs?: number
    users?: number
    hidden_org_ids?: string[]
    dropped_user_ids?: string[]
    username_prefix?: string
    member_name_note?: string
  }
  departments?: SyncDept[]
  top_departments?: Array<{ deptId: string; name: string; total: number }>
  users_sample?: SyncUser[]
  edge_cases?: string[]
  protocol_notes?: string[]
}

export interface SyncStatus {
  running: boolean
  pid?: number | null
  host?: string
  port?: number
  /** 探测到的具体内网 IP；被测同步程序应使用它而非 0.0.0.0。 */
  ip?: string
  /** 可直接复制给同步程序的 Base URL（http） */
  base_url?: string
  provider?: SyncProvider
  root_name?: string
  data?: SyncDataSummary
  data_error?: string
  reason?: string
}

export interface SyncLogEntry {
  ts: string
  api: string
  method: string
  path: string
  params: string
  status: number
  count?: number | null
  duration_ms: number
}

export interface SyncGuide {
  instance: Record<string, any>
  facts: Record<string, any>
  replace_hint: string
  token_curl: string
  apis: Array<{ method: string; path: string; name: string; note: string; curl: string }>
  counts: Record<string, number>
  expected: SyncDataSummary['expected']
  scope_notes: string[]
  warnings: string[]
  generated_at: string
}

export async function startSyncServer(configId: number) {
  const { data } = await client.post(`/mock-syncs/${configId}/start`)
  return data as SyncStatus & { status: string }
}

export async function stopSyncServer(configId: number) {
  const { data } = await client.post(`/mock-syncs/${configId}/stop`)
  return data as { status: string; pid?: number }
}

export async function getSyncServerStatus(configId: number) {
  const { data } = await client.get(`/mock-syncs/${configId}/status`)
  return data as SyncStatus
}

export async function getAllSyncServerStatus() {
  const { data } = await client.get('/mock-syncs/status/all')
  return data as Record<string, SyncStatus>
}

/** 读取实例的调用留痕（后端代理，无跨域）。 */
export async function getSyncServerLog(configId: number) {
  const { data } = await client.get(`/mock-syncs/${configId}/log`)
  return data as { running: boolean; message?: string; entries: SyncLogEntry[]; counts: Record<string, number> }
}

/** 读取本次 mock 出来的数据摘要；实例未运行时也返回 200 和 running:false。 */
export async function getSyncServerData(configId: number) {
  const { data } = await client.get(`/mock-syncs/${configId}/data`)
  return data as SyncDataSummary
}

/** 分页浏览本次 mock 出来的人员。 */
export async function getSyncServerUsers(configId: number, params: {
  page?: number; size?: number; keyword?: string; deptId?: string | number
}) {
  const query: Record<string, string | number> = {
    page: params.page || 1,
    size: params.size || 20,
  }
  if (params.keyword) query.keyword = params.keyword
  if (params.deptId) query.dept_id = params.deptId
  const { data } = await client.get(`/mock-syncs/${configId}/users`, { params: query })
  return data as { running: boolean; total: number; page: number; size: number; list: SyncUser[]; message?: string }
}

/** 接入说明：可复制 Base URL、替换规则、接口 curl、覆盖范围说明。只产出文本。 */
export async function getSyncServerGuide(configId: number) {
  const { data } = await client.get(`/mock-syncs/${configId}/guide`)
  return data as SyncGuide
}

// ---------------- 一键对接 FastGPT（异步 + 实时日志） ----------------

/** 启动后台一键对接任务（立即返回，进度走 sync-log 轮询）。 */
export async function applySyncFastGPTAsync(configId: number, body: { env_id?: number }) {
  const { data } = await client.post(`/mock-syncs/${configId}/apply-fastgpt-async`, body)
  return data as { ok: boolean; message: string }
}

/** 轮询获取对接实时日志。 */
export async function getSyncApplyLog(configId: number) {
  const { data } = await client.get(`/mock-syncs/${configId}/sync-log`)
  return data as SyncLogState
}
