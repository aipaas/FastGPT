import client from './client'
import { runTaskForResult } from './tasks'

/**
 * 手动触发的探测/批量配置已改为后台任务：接口返回 { task_id }，
 * 这里统一提交并等待 RESULT 事件，调用方拿到的仍是原来的结果结构。
 */

export interface ConfigModelsBatchResult {
  total: number
  configured: number
  failed: number
  results: Array<{
    model: string
    model_type: string
    ok: boolean
    error?: string
    channel_id?: number | null
  }>
}

interface ProbeSingleResult {
  success: boolean
  probe_status: string
  latency_ms?: number
}

interface CapabilitiesResult {
  success: boolean
  capabilities: Record<string, unknown>
}

interface CapabilitiesAllResult {
  success: boolean
  total: number
  probed: number
  skipped: number
  results: Array<Record<string, unknown>>
}

interface EnvProbeResult {
  success: boolean
  status: string
  detail: Record<string, unknown>
}

/** 一键配置：把在线模型（可按类型过滤，缺省全部类型）推到指定 FastGPT 环境 */
export function configModelsBatch(body: { env_id: number; model_types?: string[] }) {
  return runTaskForResult<ConfigModelsBatchResult>('/fastgpt-config-models-batch', body)
}

/** 重探单条记录（models/hci/bare_metals/fastgpt_envs/databases） */
export function probeSingle(table: string, id: number) {
  return runTaskForResult<ProbeSingleResult>(`/probes/trigger/${table}/${id}`)
}

/** 手动探测单条模型能力（vision/function_call/reasoning 等） */
export function probeCapabilitiesSingle(table: string, id: number) {
  return runTaskForResult<CapabilitiesResult>(`/probes/capabilities/${table}/${id}`)
}

/** 一键探测全部模型能力（后台并发执行，含各模型结果摘要） */
export function probeCapabilitiesAll() {
  return runTaskForResult<CapabilitiesAllResult>('/probes/capabilities')
}

/** 手动触发一类探测（页面切页签时的自主探测，保持同步，不进操作审计） */
export function triggerProbe(kind: 'models' | 'caps' | 'infra' | 'fastgpt' | 'databases') {
  return client.post(`/probes/trigger?kind=${kind}`)
    .then((r) => r.data)
}

/** 部署/新建/更新后即时探测单个 FastGPT 环境 */
export function refreshFastgptEnv(env_id: number) {
  return runTaskForResult<EnvProbeResult>('/fastgpt-env-probe-refresh', { env_id })
}

/** LDAP 一键对接 FastGPT（后台任务，返回 task_id） */
export function applyLdapToFastgpt(
  configId: number,
  body: { env_id: number; mode: string; sso_image?: string },
): Promise<{ task_id: number; message: string }> {
  return client.post(`/mock-ldaps/${configId}/apply-fastgpt`, body)
    .then((r) => r.data)
}
