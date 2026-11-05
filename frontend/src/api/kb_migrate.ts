import client from './client'

/** 探测单侧结果（迁入侧需 llm_count / embedding_count 均 >0，否则前端置灰） */
export interface ProbeSide {
  ok: boolean
  error?: string
  dataset_count?: number
  model_names?: { name: string; type: string }[]
  llm_count?: number
  embedding_count?: number
}

export interface ProbeResult {
  src: ProbeSide
  dst: ProbeSide
}

export interface DatasetItem {
  id: string
  name: string
  type: string
  collection_count: number
  data_count: number
  /** 挂靠预览：迁出侧该库绑定的模型名 */
  vector_model: string
  agent_model: string
}

export interface MigrateEvent {
  level: 'INFO' | 'WARN' | 'ERROR' | 'END'
  phase: string
  message?: string
  dataset?: string
  done?: number
  total?: number
  /** 阶段内进度（2026-11-02 日志细化）：copy_files=文件数、copy_vectors=向量行数、copy_docs=文档数 */
  phase_done?: number
  phase_total?: number
  /** 整体进度 0-100（2026-11-04 进度条汇总）：后端按「库×阶段加权」折算，每个事件都带 */
  pct?: number
  task_id?: string
  reason?: string
  results?: DatasetResult[]
}

export interface DatasetResult {
  dataset_id: string
  new_dataset_id?: string
  name: string
  status: 'success' | 'degraded' | 'failed'
  collections?: number
  datas?: number
  vectors?: number
  files?: number
  model_binding?: { vector: string; agent: string }
  note?: string
  error?: string
  duration_sec?: number
}

export async function probeEnvs(srcIp: string, dstIp: string) {
  const { data } = await client.post('/kb-migrate/probe', { src_ip: srcIp, dst_ip: dstIp })
  return data as ProbeResult
}

export async function listDatasets(ip: string) {
  const { data } = await client.post('/kb-migrate/datasets', { ip })
  return data as DatasetItem[]
}

export async function decide(taskId: string, action: 'reembed_continue' | 'cancel') {
  const { data } = await client.post('/kb-migrate/decision', { task_id: taskId, action })
  return data as { ok: boolean }
}

/** 执行迁移：SSE 流（fetch reader，解析格式与 api/deploy.ts 一致） */
export async function executeMigration(
  srcIp: string,
  dstIp: string,
  datasetIds: string[],
  onEvent: (event: MigrateEvent) => void,
) {
  const token = localStorage.getItem('token')
  const response = await fetch('/api/kb-migrate/execute', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ src_ip: srcIp, dst_ip: dstIp, dataset_ids: datasetIds }),
  })
  if (!response.ok || !response.body) {
    let detail = ''
    try {
      detail = String((await response.json())?.detail ?? '')
    } catch { /* 非 JSON 响应体忽略 */ }
    throw new Error(`迁移请求失败：HTTP ${response.status}${detail ? ` ${detail}` : ''}`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (!match) continue
      try {
        const event: MigrateEvent = JSON.parse(match[1])
        onEvent(event)
      } catch { /* ignore parse errors */ }
    }
  }
}
