<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FileText, ListTodo, RefreshCw } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import {
  followTask,
  isTaskDone,
  listTasks,
  retryTask,
  type TaskLogEvent,
  type TaskRun,
} from '../api/tasks'
import { notifyError } from '../utils/notify'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * 右下角「操作审计」悬浮面板。
 *
 * 部署 / 更新 / 监控注入 / LDAP 对接 / 释放环境都已改为服务端后台任务，
 * 这里统一展示：任务时间、任务名称、任务创建者、状态，以及「日志」回看。
 * 断线或刷新页面后重新拉取列表即可看到仍在执行的任务。
 */

const auth = useAuthStore()

const open = ref(false)
const tasks = ref<TaskRun[]>([])
const loading = ref(false)
let listTimer: ReturnType<typeof setInterval> | null = null

const runningCount = computed(
  () => tasks.value.filter((t) => t.status === 'running' || t.status === 'queued').length,
)

/** 状态条左侧那句摘要：优先显示正在跑的任务，否则显示最近一条。 */
const headlineTask = computed(
  () => tasks.value.find((t) => isRunning(t.status)) || tasks.value[0] || null,
)
const headlineText = computed(() => {
  const t = headlineTask.value
  if (!t) return '暂无操作记录'
  if (isRunning(t.status)) return `${t.title} · ${t.message || statusLabel(t.status)}`
  const when = formatCreated(t.created_at)
  return `${t.title} · ${statusLabel(t.status)}${when ? ' · ' + when : ''}`
})

async function refreshTasks() {
  if (!auth.loggedIn) {
    tasks.value = []
    return
  }
  loading.value = true
  try {
    tasks.value = await listTasks(30)
  } catch {
    // 轮询失败保持上一次结果（多为网络抖动）
  } finally {
    loading.value = false
  }
}

function startPolling() {
  stopPolling()
  refreshTasks()
  // 面板展开时更勤快；收起时也低频刷新，保证悬浮按钮上的进行中数量是准的
  listTimer = setInterval(refreshTasks, open.value ? 5000 : 20000)
}

function stopPolling() {
  if (listTimer) {
    clearInterval(listTimer)
    listTimer = null
  }
}

watch(open, () => {
  startPolling()
  if (open.value) refreshTasks()
})

onMounted(() => {
  if (auth.loggedIn) startPolling()
  window.addEventListener('task:created', onTaskCreated)
  window.addEventListener('task:open-log', onOpenLog as EventListener)
})

function onTaskCreated() {
  refreshTasks()
}

/** 提交任务的弹窗关掉后，用户点「查看日志」时直接在这里打开日志弹窗。 */
function onOpenLog(event: Event) {
  const uid = (event as CustomEvent<{ taskId: string }>).detail?.taskId
  if (!uid || !auth.loggedIn) return
  const known = tasks.value.find((t) => t.id === uid)
  openLog(known ?? ({ id: uid, uid, title: '任务日志', status: 'running' } as TaskRun))
}

watch(
  () => auth.loggedIn,
  (loggedIn) => {
    if (loggedIn) startPolling()
    else {
      stopPolling()
      tasks.value = []
      closeLog()
    }
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('task:created', onTaskCreated)
  window.removeEventListener('task:open-log', onOpenLog as EventListener)
  stopPolling()
  closeLog()
})

// ---------------------------------------------------------------- 日志弹窗

const logOpen = ref(false)
const logTask = ref<TaskRun | null>(null)
const logLines = ref<TaskLogEvent[]>([])
const logDone = ref(false)
const logRef = ref<HTMLElement | null>(null)
let logAbort: AbortController | null = null

function closeLog() {
  logAbort?.abort()
  logAbort = null
  logOpen.value = false
}

async function openLog(task: TaskRun) {
  logAbort?.abort()
  const controller = new AbortController()
  logAbort = controller

  logTask.value = task
  logLines.value = []
  logDone.value = isTaskDone(task.status)
  logOpen.value = true

  try {
    await followTask(task.id, {
      signal: controller.signal,
      interval: 1200,
      onEvent: (event) => {
        logLines.value.push(event)
        scrollLogToBottom()
      },
      onTask: (latest) => { logTask.value = latest },
      onDone: (latest) => {
        logTask.value = latest
        logDone.value = true
      },
    })
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      logLines.value.push({ level: 'ERROR', message: `读取任务日志失败：${e?.message || e}` })
      logDone.value = true
    }
  }
}

function scrollLogToBottom() {
  nextTick(() => {
    const el = logRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

// ---------------------------------------------------------------- 展示辅助

const LEVEL_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  success: '成功',
  partial: '部分成功',
  failed: '失败',
  interrupted: '已中断',
  cancelled: '已取消',
}

function statusLabel(status: string): string {
  return LEVEL_LABEL[status] || status
}

function statusClass(status: string): string {
  switch (status) {
    case 'running':
      return 'text-amber-600'
    case 'queued':
      return 'text-sky-600'
    case 'success':
      return 'text-emerald-600'
    case 'partial':
      return 'text-amber-600'
    case 'failed':
      return 'text-red-600'
    default:
      return 'text-muted-foreground'
  }
}

function isRunning(status: string): boolean {
  return status === 'running' || status === 'queued'
}

/** 列表时间：今天只显示时分秒，更早的带月日 */
function formatCreated(value: string): string {
  if (!value) return ''
  const [date, time = ''] = value.split(' ')
  const today = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  if (date === todayStr) return time
  return `${date.slice(5)} ${time.slice(0, 5)}`
}

function formatLogTs(value?: string): string {
  if (!value) return ''
  const time = value.includes('T') ? value.split('T')[1] : value.split(' ')[1] || ''
  return time.slice(0, 8)
}

function levelClass(level: string): string {
  switch ((level || '').toUpperCase()) {
    case 'ERROR':
      return 'text-red-600'
    case 'WARN':
    case 'WARNING':
      return 'text-amber-600'
    case 'END':
    case 'DONE':
      return 'text-emerald-600'
    case 'RESULT':
      return 'text-primary'
    default:
      return 'text-foreground'
  }
}

// ---------------------------------------------------------------- 重试（阶段断点续跑）

const STAGE_LABEL: Record<string, { text: string; cls: string }> = {
  pending: { text: '未执行', cls: 'text-muted-foreground' },
  running: { text: '进行中', cls: 'text-amber-600' },
  done: { text: '完成', cls: 'text-emerald-600' },
  skipped: { text: '跳过', cls: 'text-muted-foreground' },
  failed: { text: '失败', cls: 'text-red-600' },
  interrupted: { text: '中断', cls: 'text-orange-500' },
}

function stageMeta(status: string) {
  return STAGE_LABEL[status] || { text: status, cls: 'text-muted-foreground' }
}

/** 列表上的「重试」按钮：失败/中断的 bello 部署 */
function canRetryTask(task: TaskRun | null): boolean {
  return (
    !!task &&
    task.kind === 'bello_deploy' &&
    ['failed', 'interrupted'].includes(task.status)
  )
}

/** 阶段面板的「重试此阶段」：任意非运行中状态都可（成功记录也能挑阶段重跑） */
function canRetryStages(task: TaskRun | null): boolean {
  return (
    !!task &&
    task.kind === 'bello_deploy' &&
    !isRunning(task.status) &&
    ['failed', 'interrupted', 'success'].includes(task.status)
  )
}

/** 从 fromStage（缺省=失败阶段）断点重试；新任务从断点续跑，不重导 VMA。 */
async function retryFrom(task: TaskRun | null, fromStage: string | null = null) {
  if (!task) return
  try {
    const newId = await retryTask(task.id, fromStage)
    refreshTasks()
    openLog({
      id: `t:${newId}`,
      uid: `t:${newId}`,
      source: 'task',
      ref_id: newId,
      kind: task.kind,
      title: `重试 · ${task.title}`,
      target: task.target,
      operator: task.operator,
      status: 'running',
      phase: '',
      percent: 0,
      message: '',
      error: '',
      created_at: '',
      started_at: '',
      finished_at: '',
    })
  } catch (e: any) {
    notifyError(e?.message || '重试失败')
  }
}
</script>

<template>
  <!-- 底部状态条：占位贴底（高度 32px），不再悬浮盖住表格内容 -->
  <div
    v-if="auth.loggedIn"
    class="flex h-8 shrink-0 items-center gap-2 border-t bg-card px-3 text-xs"
  >
    <ListTodo class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    <span class="shrink-0 font-medium">操作审计</span>
    <span
      v-if="runningCount"
      class="shrink-0 rounded-full bg-amber-100 px-1.5 text-[11px] font-medium text-amber-700"
    >{{ runningCount }} 个进行中</span>
    <span class="min-w-0 flex-1 truncate text-muted-foreground" :title="headlineText">
      {{ headlineText }}
    </span>
    <Button
      variant="ghost"
      size="xs"
      class="shrink-0"
      :disabled="loading"
      title="刷新"
      @click="refreshTasks"
    >
      <RefreshCw class="h-3 w-3" :class="{ 'animate-spin': loading }" />
    </Button>
    <Button variant="outline" size="xs" class="shrink-0" @click="open = true">展开</Button>
  </div>

  <!-- 展开：最近 30 条任务列表；单条日志仍走下面的日志弹窗 -->
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle class="text-base">操作审计</DialogTitle>
        <DialogDescription>
          部署 / 更新 / 监控注入 / LDAP 对接 / 释放环境等后台任务，最近 30 条。
        </DialogDescription>
      </DialogHeader>

      <div class="max-h-[60vh] divide-y overflow-y-auto rounded-md border">
        <div v-for="task in tasks" :key="task.id" class="px-3 py-2">
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium" :title="task.title">{{ task.title }}</div>
              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span class="tabular-nums">{{ formatCreated(task.created_at) }}</span>
                <span aria-hidden="true">·</span>
                <span class="truncate" :title="task.operator">{{ task.operator || '未知' }}</span>
                <span class="ml-auto font-medium" :class="statusClass(task.status)">
                  <span
                    v-if="isRunning(task.status)"
                    class="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500 align-middle"
                  />
                  {{ statusLabel(task.status) }}
                </span>
              </div>
              <div
                v-if="task.message"
                class="mt-1 truncate text-[11px] text-muted-foreground"
                :title="task.message"
              >{{ task.message }}</div>
            </div>
            <Button
              v-if="canRetryTask(task)"
              variant="outline"
              size="xs"
              class="mt-0.5 shrink-0"
              title="从失败阶段重试（断点续跑，不重导 VMA）"
              @click="retryFrom(task)"
            >
              <RefreshCw class="h-3 w-3" />
              重试
            </Button>
            <Button
              variant="outline"
              size="xs"
              class="mt-0.5 shrink-0"
              title="查看日志"
              @click="openLog(task)"
            >
              <FileText class="h-3 w-3" />
              日志
            </Button>
          </div>
        </div>
        <div v-if="!tasks.length" class="px-3 py-6 text-center text-xs text-muted-foreground">
          暂无操作记录
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="open = false">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="logOpen" @update:open="(v: boolean) => { if (!v) closeLog() }">
    <DialogContent class="sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2 text-base">
          {{ logTask?.title || '任务日志' }}
          <span
            v-if="logTask"
            class="text-xs font-normal"
            :class="statusClass(logTask.status)"
          >{{ statusLabel(logTask.status) }}</span>
        </DialogTitle>
        <DialogDescription>
          <span class="tabular-nums">{{ logTask?.created_at }}</span>
          <span v-if="logTask?.operator"> · {{ logTask.operator }}</span>
          <span v-if="!logDone"> · 实时刷新中</span>
        </DialogDescription>
      </DialogHeader>

      <!-- 阶段面板（bello 部署等阶段机任务）：重试 = 从该阶段续跑到结尾 -->
      <div
        v-if="logTask?.stages?.length"
        class="grid max-h-[160px] gap-0.5 overflow-y-auto rounded-md border p-2 text-xs"
      >
        <div class="px-1.5 pb-1 text-muted-foreground">
          阶段（重试 = 从该阶段续跑到结尾；已完成阶段沿用断点产物，不重导 VMA）
        </div>
        <div
          v-for="s in logTask.stages"
          :key="s.key"
          class="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted/40"
        >
          <span class="w-10 shrink-0" :class="stageMeta(s.status).cls">{{ stageMeta(s.status).text }}</span>
          <span class="flex-1 truncate" :title="s.error || s.title">{{ s.title }}</span>
          <span
            v-if="s.error"
            class="max-w-[220px] truncate text-muted-foreground"
            :title="s.error"
          >{{ s.error }}</span>
          <Button
            v-if="canRetryStages(logTask) && s.status !== 'running' && s.status !== 'pending'"
            variant="ghost"
            size="xs"
            @click="retryFrom(logTask, s.key)"
          >{{ s.status === 'failed' || s.status === 'interrupted' ? '重试此阶段' : '从此重试' }}</Button>
        </div>
      </div>

      <div
        ref="logRef"
        class="h-[50vh] overflow-y-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
      >
        <div
          v-for="(line, index) in logLines"
          :key="index"
          class="whitespace-pre-wrap break-words"
          :class="levelClass(line.level)"
        >
          <span class="mr-2 text-muted-foreground">{{ formatLogTs(line.ts) }}</span>
          <span class="mr-1 text-muted-foreground">[{{ line.level }}]</span>{{ line.message }}
        </div>
        <div v-if="!logLines.length" class="text-muted-foreground">暂无日志输出…</div>
      </div>

      <DialogFooter>
        <Button
          v-if="canRetryTask(logTask)"
          variant="outline"
          @click="retryFrom(logTask)"
        >
          <RefreshCw class="h-3 w-3" />
          重试（从失败阶段续跑）
        </Button>
        <Button variant="outline" @click="closeLog">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
