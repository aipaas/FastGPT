<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FileText, ListTodo, RefreshCw, X } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import {
  followTask,
  isTaskDone,
  listTasks,
  type TaskLogEvent,
  type TaskRun,
} from '../api/tasks'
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

/** 悬浮面板只放最近几条，避免展开后把页面右侧整块盖住；更早的进不去也不影响查日志。 */
const PANEL_LIMIT = 10
const visibleTasks = computed(() => tasks.value.slice(0, PANEL_LIMIT))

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
</script>

<template>
  <div
    v-if="auth.loggedIn"
    class="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2"
  >
    <div
      v-if="open"
      class="flex max-h-[42vh] w-[320px] flex-col overflow-hidden rounded-xl border bg-card shadow-xl"
    >
      <div class="flex items-center gap-2 border-b px-3 py-1.5">
        <ListTodo class="h-4 w-4 text-muted-foreground" />
        <span class="text-sm font-semibold">操作审计</span>
        <span
          v-if="runningCount"
          class="rounded-full bg-amber-100 px-1.5 text-[11px] font-medium text-amber-700"
        >{{ runningCount }} 个进行中</span>
        <span class="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            :disabled="loading"
            title="刷新"
            @click="refreshTasks"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
          </Button>
          <Button variant="ghost" size="icon-xs" title="收起" @click="open = false">
            <X class="h-3.5 w-3.5" />
          </Button>
        </span>
      </div>

      <div class="min-h-0 flex-1 divide-y overflow-y-auto">
        <div v-for="task in visibleTasks" :key="task.id" class="px-3 py-1.5">
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium" :title="task.title">{{ task.title }}</div>
              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span class="tabular-nums">{{ formatCreated(task.created_at) }}</span>
                <span aria-hidden="true">·</span>
                <span class="truncate" :title="task.operator">{{ task.operator || '未知' }}</span>
                <span
                  class="ml-auto font-medium"
                  :class="statusClass(task.status)"
                >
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
    </div>

    <Button
      size="lg"
      class="relative h-9 rounded-full px-3 text-xs shadow-lg"
      title="操作审计"
      @click="open = !open"
    >
      <ListTodo class="h-3.5 w-3.5" />
      操作审计
      <span
        v-if="runningCount"
        class="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white shadow"
      >{{ runningCount }}</span>
    </Button>
  </div>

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
        <Button variant="outline" @click="closeLog">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
