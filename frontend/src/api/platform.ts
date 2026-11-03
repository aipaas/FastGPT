import client from './client'
import type {
  ReviewAgentDetect, ReviewAgentSettings, ReviewAgentUpdatePayload,
} from './code_review'

/**
 * 平台级能力：Agent 配置与开放 API Key。
 *
 * Agent 配置只有一份，代码 review 与外部调用（/api/open/*）共用；这里与
 * /review-scan/agent 是同一份数据的两个入口，字段完全同源。
 */

export interface ApiKeyItem {
  id: number
  name: string
  /** abk_ 开头的前 12 位，只用于辨认，不能当密钥使用 */
  prefix: string
  enabled: number
  created_at: string
  creator: string
  last_used_at: string
}

/** 创建响应里额外带一次明文 key；列表接口永远不返回它 */
export interface ApiKeyCreated extends ApiKeyItem {
  key: string
}

export async function getPlatformAgent() {
  const { data } = await client.get('/platform/agent')
  return data as ReviewAgentSettings
}

export async function updatePlatformAgent(payload: ReviewAgentUpdatePayload) {
  const { data } = await client.put('/platform/agent', payload)
  return data as ReviewAgentSettings
}

/** 一键探测（含登录态冒烟）：较慢，按需触发 */
export async function detectPlatformAgent(tool: 'claude' | 'csc' = 'claude') {
  const { data } = await client.get('/platform/agent/detect', { params: { tool } })
  return data as ReviewAgentDetect
}

export async function listApiKeys() {
  const { data } = await client.get('/platform/api-keys')
  return data as ApiKeyItem[]
}

export async function createApiKey(name: string) {
  const { data } = await client.post('/platform/api-keys', { name })
  return data as ApiKeyCreated
}

export async function deleteApiKey(id: number) {
  const { data } = await client.delete(`/platform/api-keys/${id}`)
  return data as { success: boolean }
}
