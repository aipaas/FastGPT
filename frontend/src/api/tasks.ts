import client from './client'

/** 后台任务状态：queued → running → success / partial / failed / interrupted */
export type TaskStatus =
  | 'queued'
  | 'running'
  | 'success'
  | 'partial'
  | 'failed'
  | 'interrupted'
  | 'cancelled'

/** 统一任务 id：t:<id> 原生任务 / kb:<id> 图谱索引 / scan:<id> 扫描任务 */
export type TaskId = number | string

/** 流水线阶段（断点驱动：失败可「从此重试」） */
export interface TaskStage {
  key: string
  title: string
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed' | 'interrupted'
  at: string
  error: string
}

export interface TaskRun {
  id: string
  uid: string
  /** task=task_runs；kb=代码图谱；scan=i18n/review 扫描 */
  source: 'task' | 'kb' | 'scan'
  ref_id: number
  kind: string
  title: string
  target: string
  operator: string
  status: TaskStatus
  phase: string
  percent: number
  message: string
  error: string
  created_at: string
  started_at: string
  finished_at: string
  /** 重试来源任务（本条是「重试」时非空） */
  parent_task_id?: number | null
  /** 阶段列表（bello 部署等阶段机任务才有） */
  stages?: TaskStage[]
}

/** 日志行与原来的 SSE 事件同构（level/message/code/urls/ts...） */
export interface TaskLogEvent {
  ts?: string
  level: string
  message: string
  code?: number
  data?: unknown
  [key: string]: unknown
}

export interface TaskLogPage {
  events: TaskLogEvent[]
  /** JSONL 是字节偏移；扫描任务是无状态的指纹字符串 */
  next_offset: number | string
  done: boolean
  task: TaskRun
}

const TERMINAL: TaskStatus[] = ['success', 'partial', 'failed', 'interrupted', 'cancelled']

export function isTaskDone(status: string): boolean {
  return TERMINAL.includes(status as TaskStatus)
}

export async function listTasks(limit = 30): Promise<TaskRun[]> {
  const { data } = await client.get<TaskRun[]>('/tasks', { params: { limit } })
  return data
}

function normalizeTaskId(taskId: TaskId): string {
  return typeof taskId === 'number' ? `t:${taskId}` : taskId
}

export async function getTaskLog(
  taskId: TaskId,
  offset: number | string = 0,
): Promise<TaskLogPage> {
  const { data } = await client.get<TaskLogPage>(`/tasks/${normalizeTaskId(taskId)}/log`, {
    params: { offset },
  })
  return data
}

export interface FollowTaskOptions {
  onEvent?: (event: TaskLogEvent) => void
  onTask?: (task: TaskRun) => void
  onDone?: (task: TaskRun) => void
  /** 轮询间隔（毫秒），默认 1.5s */
  interval?: number
  signal?: AbortSignal
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('aborted', 'AbortError'))
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 轮询任务日志直到结束。部署/更新已改为后端后台执行：
 * 关闭弹窗、刷新页面都不会再中止任务，重新进入还能从 offset 0 回放完整日志。
 */
export async function followTask(taskId: TaskId, options: FollowTaskOptions = {}): Promise<TaskRun> {
  const uid = normalizeTaskId(taskId)
  const interval = options.interval ?? 1500
  let offset: number | string = 0
  let consecutiveErrors = 0

  // 通知右下角「操作审计」面板立即刷新（不用等下一轮轮询）
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('task:created', { detail: { taskId: uid } }))
  }

  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    let page: TaskLogPage
    try {
      page = await getTaskLog(uid, offset)
      consecutiveErrors = 0
    } catch (e) {
      // 网络抖动不结束任务（后端仍在跑）；连续失败才抛给调用方
      if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      consecutiveErrors += 1
      if (consecutiveErrors >= 5) throw e
      await sleep(interval, options.signal)
      continue
    }

    offset = page.next_offset
    for (const event of page.events) {
      options.onEvent?.(event)
    }
    options.onTask?.(page.task)
    if (page.done) {
      options.onDone?.(page.task)
      return page.task
    }
    await sleep(interval, options.signal)
  }
}

/** 等到任务结束（不关心日志）；返回最终任务行。 */
export function waitForTask(taskId: TaskId, signal?: AbortSignal): Promise<TaskRun> {
  return followTask(taskId, { signal, interval: 2000 })
}

/** 提交一个「后台任务式」接口（返回 {task_id}）。 */
export async function submitTask(
  path: string,
  payload: Record<string, unknown> = {},
): Promise<number> {
  try {
    const { data } = await client.post<{ task_id: number }>(path, payload)
    if (!data?.task_id) throw new Error('服务端未返回任务 ID')
    announceTask(data.task_id)
    return data.task_id
  } catch (e: any) {
    const detail = e?.response?.data?.detail
    if (typeof detail === 'string' && detail.trim()) throw new Error(detail)
    throw e
  }
}

/** 断点重试（bello 部署任务）：从失败阶段续跑，返回新任务 id。 */
export async function retryTask(taskId: TaskId, fromStage?: string | null): Promise<number> {
  try {
    const { data } = await client.post<{ task_id: number }>(
      `/tasks/${normalizeTaskId(taskId)}/retry`,
      fromStage ? { from_stage: fromStage } : {},
    )
    if (!data?.task_id) throw new Error('服务端未返回任务 ID')
    announceTask(data.task_id)
    return data.task_id
  } catch (e: any) {
    const detail = e?.response?.data?.detail
    if (typeof detail === 'string' && detail.trim()) throw new Error(detail)
    throw e
  }
}

/** 通知右下角「操作审计」面板：有新任务了，立刻刷新并把它标出来。 */
export function announceTask(taskId: TaskId): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('task:created', { detail: { taskId: normalizeTaskId(taskId) } }))
}

/** 让面板直接打开某个任务的日志弹窗（提交成功后给一个「查看日志」入口用）。 */
export function requestTaskLog(taskId: TaskId): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('task:open-log', { detail: { taskId: normalizeTaskId(taskId) } }))
}

/**
 * 提交任务并等到完成，返回任务里 `level=RESULT` 事件携带的 data。
 * 失败时抛出带后端错误信息的 Error，调用方按原来的 catch 处理即可。
 */
export async function runTaskForResult<T = unknown>(
  path: string,
  payload: Record<string, unknown> = {},
  options: FollowTaskOptions = {},
): Promise<T> {
  const taskId = await submitTask(path, payload)
  let result: unknown
  let hasResult = false
  const task = await followTask(taskId, {
    ...options,
    onEvent: (event) => {
      options.onEvent?.(event)
      if (event.level === 'RESULT' && event.data !== undefined) {
        result = event.data
        hasResult = true
      }
    },
  })
  if (task.status !== 'success') {
    throw new Error(task.error || task.message || '任务执行失败')
  }
  if (!hasResult) throw new Error('任务已完成，但未返回结果')
  return result as T
}
