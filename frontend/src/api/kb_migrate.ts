import client from './client'
import { followTask, submitTask } from './tasks'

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

/** 执行迁移：提交后台任务后按 offset 轮询日志（关页面/刷新不影响迁移执行） */
export async function executeMigration(
  srcIp: string,
  dstIp: string,
  datasetIds: string[],
  onEvent: (event: MigrateEvent) => void,
) {
  const taskId = await submitTask('/kb-migrate/execute', {
    src_ip: srcIp,
    dst_ip: dstIp,
    dataset_ids: datasetIds,
  })
  let ended = false
  await followTask(taskId, {
    interval: 1500,
    onEvent: (event) => {
      const data = event as unknown as MigrateEvent
      // 任务收尾可能再补一个 END；只把流水线自己的 END（带 results）交给界面
      if (data.level === 'END') {
        if (ended) return
        ended = true
      }
      onEvent(data)
    },
  })
}
