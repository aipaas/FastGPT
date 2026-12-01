import client from './client'
import type { LogEvent } from '../types'

export type VmaTrialTaskStatus = 'never' | 'running' | 'success' | 'failed' | 'interrupted'

/** 一条周期部署任务（可建多条，每条独立调度、独立目标 IP）。 */
export interface VmaTrialTask {
  id: number
  name: string
  /** 创建人：部署时 HCI 上按这个人建虚拟机分组（文件夹），由后端按登录用户写入 */
  creator: string
  enabled: number
  schedule_mode: 'daily' | 'interval'
  cron_hour: number
  cron_minute: number
  interval_minutes: number
  channel: 'main' | 'release'
  hci_id: number | null
  target_ip: string
  /** 同 IP 找到旧机时：1=关机后删除，0=仅关机保留 */
  delete_old_vm: number
  cpu: number
  memory: number
  ssh_password: string
  maintainer: string
  model_types: string
  /** 部署完成确认成功后自动申请并导入产品授权（1=开，0=关） */
  auto_license: number
  last_run_id: number | null
  last_run_time: string
  last_run_status: string
  last_error: string
  last_vm_id: string
  last_env_ip: string
  /** 运行状态：running 带实时 progress，进程重启遗留的 running 显示为 interrupted */
  status: VmaTrialTaskStatus
  progress: string
  next_run_time: string | null
}

export interface VmaTrialTaskInput {
  name: string
  enabled: number
  schedule_mode: 'daily' | 'interval'
  cron_hour: number
  cron_minute: number
  interval_minutes: number
  channel: 'main' | 'release'
  hci_id: number | null
  target_ip: string
  delete_old_vm: number
  cpu: number
  memory: number
  ssh_password: string
  maintainer: string
  model_types: string
  /** 部署完成确认成功后自动申请并导入产品授权（1=开，0=关，缺省开） */
  auto_license: number
}

export type VmaTrialStageStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'interrupted'

/** 流水线的一个阶段（断点驱动：完成后产物写进 checkpoint，失败可「从此重试」）。 */
export interface VmaTrialStage {
  key: string
  title: string
  status: VmaTrialStageStatus
  at: string
  error: string
}

export interface VmaTrialRun {
  id: number
  config_id: number | null
  config_name: string
  trigger: string
  status: string
  progress: string
  started_at: string
  finished_at: string
  channel: string
  package_build_id: string
  package_build_time?: string
  vma_name: string
  vma_url?: string
  target_ip: string
  vm_id: string
  env_id: number | null
  models_total: number
  models_configured: number
  error: string
  log?: string
  /** 重试来源 run（本条是「重试」时非空） */
  parent_run_id?: number | null
  /** 阶段列表（断点驱动，用于阶段面板 + 每阶段重试） */
  stages?: VmaTrialStage[]
}

export async function fetchVmaTrialTasks(): Promise<VmaTrialTask[]> {
  const { data } = await client.get('/vma-trial/tasks')
  return data
}

export async function createVmaTrialTask(body: VmaTrialTaskInput): Promise<VmaTrialTask> {
  const { data } = await client.post('/vma-trial/tasks', body)
  return data
}

export async function updateVmaTrialTask(
  id: number,
  body: Partial<VmaTrialTaskInput>,
): Promise<VmaTrialTask> {
  const { data } = await client.put(`/vma-trial/tasks/${id}`, body)
  return data
}

export async function deleteVmaTrialTask(id: number): Promise<void> {
  await client.delete(`/vma-trial/tasks/${id}`)
}

export async function fetchVmaTrialPreview(channel: 'main' | 'release') {
  const { data } = await client.get('/vma-trial/preview', { params: { channel } })
  return data
}

export async function fetchVmaTrialRuns(limit = 20, taskId?: number): Promise<VmaTrialRun[]> {
  const { data } = await client.get('/vma-trial/runs', {
    params: taskId ? { limit, task_id: taskId } : { limit },
  })
  return data
}

export async function fetchVmaTrialRun(id: number): Promise<VmaTrialRun> {
  const { data } = await client.get(`/vma-trial/runs/${id}`)
  return data
}

/** SSE 执行流（立即执行 / 重试共用）：逐帧回调 onLog，END 或流结束时 onDone。 */
async function streamVmaTrialSse(
  url: string,
  body: Record<string, unknown> | null,
  onLog: (event: LogEvent & { run_id?: number }) => void,
  onDone: () => void,
  signal?: AbortSignal,
) {
  const token = localStorage.getItem('token')
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : null,
    signal,
  })
  if (!response.ok) {
    const text = await response.text()
    let detail = ''
    try {
      detail = String(JSON.parse(text)?.detail || '')
    } catch {
      /* 非 JSON 错误体，原样透传 */
    }
    throw new Error(detail || `HTTP ${response.status}: ${text}`)
  }

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    onDone()
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      finish()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (match) {
        try {
          const data = JSON.parse(match[1])
          onLog(data)
          if (data.level === 'END') finish()
        } catch {
          /* ignore parse errors */
        }
      }
    }
  }
}

/** 立即执行指定周期任务（SSE）。START 事件里带本次 run_id。 */
export async function startVmaTrialTaskRun(
  taskId: number,
  onLog: (event: LogEvent & { run_id?: number }) => void,
  onDone: () => void,
  signal?: AbortSignal,
) {
  await streamVmaTrialSse(`/api/vma-trial/tasks/${taskId}/run`, null, onLog, onDone, signal)
}

/** 从失败阶段重试（断点续跑，SSE）：新 run 继承断点，fromStage 缺省=第一个未完成阶段。 */
export async function retryVmaTrialRun(
  runId: number,
  fromStage: string | null,
  onLog: (event: LogEvent & { run_id?: number }) => void,
  onDone: () => void,
  signal?: AbortSignal,
) {
  await streamVmaTrialSse(
    `/api/vma-trial/runs/${runId}/retry`,
    fromStage ? { from_stage: fromStage } : {},
    onLog,
    onDone,
    signal,
  )
}
