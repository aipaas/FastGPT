import client from './client'

export type LdapMembershipMode = 'user_attribute' | 'group_member_dn' | 'user_member_of' | 'posix_member_uid'

export interface LdapStatus {
  running: boolean
  pid?: number | null
  host?: string
  port?: number
  /** 探测到的具体内网 IP；目标 FastGPT 环境应使用它而非 0.0.0.0。 */
  ip?: string
  scheme?: 'ldap' | 'ldaps'
  ldap_url?: string
  base_dn?: string
  bind_dn?: string
  data?: LdapDataSummary
  data_error?: string
  reason?: string
}

export interface LdapLogEntry {
  ts: string
  kind: string
  detail: string
}

export interface LdapDataSummary {
  running?: boolean
  message?: string
  base_dn?: string
  user_base_dn?: string
  org_container_dn?: string
  group_base_dn?: string
  bind_dn?: string
  seed?: number
  user_count?: number
  org_count?: number
  org_depth?: number
  counts?: Record<string, number>
  departments?: Array<{ dn: string; name: string; parent_dn?: string; depth?: number; kind?: string }>
  groups?: Array<Record<string, any>>
  edge_cases?: Array<Record<string, any> | string>
}

export interface LdapChecklistCommand {
  label: string
  cmd: string
  expect?: string
}

export interface LdapChecklist {
  mode: LdapMembershipMode
  mode_label: string
  generated_at: string
  instance: Record<string, any>
  target: Record<string, any>
  ldap: { env: Array<{ key: string; value: string; required?: boolean; note?: string }>; env_text: string; url: string }
  values_yaml: string
  steps: Array<{ title: string; detail: string; commands: LdapChecklistCommand[] }>
  preview: {
    available: boolean
    reason?: string
    mode?: string
    mode_label?: string
    org_filters?: Record<string, string>
    counts?: Record<string, number>
    orgs?: Array<Record<string, any>>
    users?: Array<Record<string, any>>
    warnings?: string[]
  }
  data_summary: LdapDataSummary | null
  warnings: string[]
  notes: string[]
}

export async function startLdapServer(configId: number) {
  const { data } = await client.post(`/mock-ldaps/${configId}/start`)
  return data as LdapStatus & { status: string }
}

export async function stopLdapServer(configId: number) {
  const { data } = await client.post(`/mock-ldaps/${configId}/stop`)
  return data as { status: string; pid?: number }
}

export async function getLdapStatus(configId: number) {
  const { data } = await client.get(`/mock-ldaps/${configId}/status`)
  return data as LdapStatus
}

export async function getAllLdapStatus() {
  const { data } = await client.get('/mock-ldaps/status/all')
  return data as Record<string, LdapStatus>
}

/** 读取实例的 LDAP bind/search 协议留痕（后端代理，无跨域）。 */
export async function getLdapLog(configId: number) {
  const { data } = await client.get(`/mock-ldaps/${configId}/log`)
  return data as { running: boolean; message?: string; entries: LdapLogEntry[]; counts: Record<string, number> }
}

/** 读取实例按 seed 生成的目录快照；实例未运行时也会返回 200 和 running:false。 */
export async function getLdapData(configId: number) {
  const { data } = await client.get(`/mock-ldaps/${configId}/data`)
  return data as LdapDataSummary
}

export async function getLdapChecklist(configId: number, mode: LdapMembershipMode, envId: number | null, ssoImage: string) {
  // env_id 为 null 时必须**整条参数省掉**，不能发成 env_id=：后端签名是 int | None，
  // 空串会被 pydantic 判 422（int_parsing），于是"不指定目标环境"这个默认选项
  // 永远生成不出清单，而界面上只表现为一句"生成清单失败"。
  const params: Record<string, string | number> = { mode, sso_image: ssoImage }
  if (envId) params.env_id = envId
  const { data } = await client.get(`/mock-ldaps/${configId}/checklist`, { params })
  return data as LdapChecklist
}

export async function getFastGPTEnvOptions() {
  const { data } = await client.get('/fastgpt_envs/options')
  return data as Array<{ id: number; env_ip: string }>
}

// ---------------- 一键对接 FastGPT（异步 + 实时日志） ----------------

export interface SyncLogEntry {
  ts: string
  level: string
  message: string
}

export interface SyncLogState {
  running: boolean
  message?: string
  entries: SyncLogEntry[]
  last?: { success: boolean; at: string; error?: string; [k: string]: any } | null
}

/** 启动后台一键对接任务（立即返回，进度走 sync-log 轮询）。 */
export async function applyLdapFastGPTAsync(configId: number, body: { mode?: LdapMembershipMode; env_id?: number; sso_image?: string }) {
  const { data } = await client.post(`/mock-ldaps/${configId}/apply-fastgpt-async`, body)
  return data as { ok: boolean; message: string }
}

/** 轮询获取对接实时日志。 */
export async function getLdapSyncLog(configId: number) {
  const { data } = await client.get(`/mock-ldaps/${configId}/sync-log`)
  return data as SyncLogState
}
