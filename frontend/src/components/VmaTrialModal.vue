<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useTableStore } from '../stores/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  createVmaTrialTask,
  deleteVmaTrialTask,
  fetchVmaTrialPreview,
  fetchVmaTrialRun,
  fetchVmaTrialRuns,
  fetchVmaTrialTasks,
  retryVmaTrialRun,
  startVmaTrialTaskRun,
  updateVmaTrialTask,
  type VmaTrialRun,
  type VmaTrialTask,
  type VmaTrialTaskInput,
} from '../api/vmaTrial'
import { notifyError, notifySuccess } from '../utils/notify'
import { useTableFillers } from '../utils/tableFillers'
import type { LogEvent } from '../types'

const props = defineProps<{ show: boolean }>()
defineEmits<{ 'update:show': [value: boolean] }>()

const table = useTableStore()

const MODEL_TYPES = [
  { key: 'LLM', label: 'LLM' },
  { key: 'embedding', label: 'Embedding' },
  { key: 'rerank', label: 'Rerank' },
  { key: 'p2t', label: 'PDF 解析(p2t)' },
]

const STATUS_META: Record<string, { text: string; cls: string }> = {
  never: { text: '未执行', cls: 'text-muted-foreground' },
  running: { text: '运行中', cls: 'text-amber-600' },
  success: { text: '成功', cls: 'text-green-600' },
  failed: { text: '失败', cls: 'text-destructive' },
  interrupted: { text: '中断', cls: 'text-orange-500' },
}

const STAGE_META: Record<string, { text: string; cls: string }> = {
  pending: { text: '未执行', cls: 'text-muted-foreground' },
  running: { text: '进行中', cls: 'text-amber-600' },
  done: { text: '完成', cls: 'text-green-600' },
  skipped: { text: '跳过', cls: 'text-muted-foreground' },
  failed: { text: '失败', cls: 'text-destructive' },
  interrupted: { text: '中断', cls: 'text-orange-500' },
}

function stageMeta(status: string) {
  return STAGE_META[status] || { text: status, cls: 'text-muted-foreground' }
}

function triggerText(trigger: string) {
  if (trigger === 'cron') return '定时'
  if (trigger === 'retry') return '重试'
  return '手动'
}

// ---------------------------------------------------------------- 列表

const tasks = ref<VmaTrialTask[]>([])
const loading = ref(false)
const listError = ref('')
const runningTaskId = ref<number | null>(null)

// 任务表按视口填满：不足一屏时用空白行补齐到区域底部，真实数据超高才表体内滚
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => tasks.value.length),
  computed(() => Math.max(tasks.value.length, 20)),
)
watch(tableViewport, () => attachFillers())

const hciOptions = computed(() =>
  table.hciOptions.map((o) => ({ label: o.link || `ID:${o.id}`, value: String(o.id) })),
)

function statusMeta(status: string) {
  return STATUS_META[status] || { text: status, cls: 'text-muted-foreground' }
}

function fmtTime(value?: string | null) {
  return value ? value.replace('T', ' ') : '—'
}

function scheduleText(task: VmaTrialTask) {
  if (task.schedule_mode === 'interval') return `每 ${task.interval_minutes} 分钟`
  const hh = String(task.cron_hour).padStart(2, '0')
  const mm = String(task.cron_minute).padStart(2, '0')
  return `每天 ${hh}:${mm}`
}

async function loadTasks(silent = false) {
  if (!silent) loading.value = true
  try {
    tasks.value = await fetchVmaTrialTasks()
    listError.value = ''
  } catch (e: any) {
    if (!silent) listError.value = e?.response?.data?.detail || e?.message || '加载周期任务失败'
  } finally {
    if (!silent) loading.value = false
  }
}

let pollTimer: ReturnType<typeof setInterval> | null = null
function startPoll() {
  stopPoll()
  pollTimer = setInterval(() => loadTasks(true), 3000)
}
function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

// ---------------------------------------------------------------- 新建 / 编辑

interface TaskForm extends VmaTrialTaskInput {}

const showForm = ref(false)
const editingId = ref<number | null>(null)
const saving = ref(false)
const formError = ref('')
const selectedTypes = ref<string[]>([])

const form = reactive<TaskForm>({
  name: '',
  enabled: 1,
  schedule_mode: 'daily',
  cron_hour: 3,
  cron_minute: 30,
  interval_minutes: 60,
  channel: 'release',
  hci_id: null,
  target_ip: '',
  delete_old_vm: 1,
  cpu: 12,
  memory: 24,
  ssh_password: 'adminsangfornetwork',
  maintainer: '',
  model_types: '',
  auto_license: 1,
})

const formOpen = computed({
  get: () => showForm.value,
  set: (v: boolean) => (showForm.value = v),
})

function toggleType(key: string) {
  selectedTypes.value = selectedTypes.value.includes(key)
    ? selectedTypes.value.filter((t) => t !== key)
    : [...selectedTypes.value, key]
}

function openCreate() {
  editingId.value = null
  Object.assign(form, {
    name: '',
    enabled: 1,
    schedule_mode: 'daily',
    cron_hour: 3,
    cron_minute: 30,
    interval_minutes: 60,
    channel: 'release',
    hci_id: hciOptions.value.length ? Number(hciOptions.value[0].value) : null,
    target_ip: '',
    delete_old_vm: 1,
    cpu: 12,
    memory: 24,
    ssh_password: 'adminsangfornetwork',
    maintainer: '',
    model_types: 'LLM,embedding,rerank,p2t',
    auto_license: 1,
  })
  selectedTypes.value = ['LLM', 'embedding', 'rerank', 'p2t']
  formError.value = ''
  showForm.value = true
}

function openEdit(task: VmaTrialTask) {
  editingId.value = task.id
  Object.assign(form, {
    name: task.name,
    enabled: task.enabled,
    schedule_mode: task.schedule_mode,
    cron_hour: task.cron_hour,
    cron_minute: task.cron_minute,
    interval_minutes: task.interval_minutes,
    channel: task.channel,
    hci_id: task.hci_id,
    target_ip: task.target_ip,
    delete_old_vm: task.delete_old_vm ?? 1,
    cpu: task.cpu,
    memory: task.memory,
    ssh_password: task.ssh_password,
    maintainer: task.maintainer,
    model_types: task.model_types,
    auto_license: task.auto_license ?? 1,
  })
  selectedTypes.value = (task.model_types || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  formError.value = ''
  showForm.value = true
}

async function saveTask() {
  formError.value = ''
  if (!form.name.trim()) return (formError.value = '请填写周期任务名称')
  if (!form.hci_id) return (formError.value = '请选择 HCI 环境')
  if (!form.target_ip.trim()) return (formError.value = '请填写目标 IP')
  if (form.schedule_mode === 'interval' && (!form.interval_minutes || form.interval_minutes < 1)) {
    return (formError.value = '间隔分钟数必须 ≥ 1')
  }

  const payload: VmaTrialTaskInput = {
    ...form,
    name: form.name.trim(),
    target_ip: form.target_ip.trim(),
    model_types: selectedTypes.value.join(','),
  }
  saving.value = true
  try {
    if (editingId.value) {
      await updateVmaTrialTask(editingId.value, payload)
      notifySuccess('周期任务已更新')
    } else {
      await createVmaTrialTask(payload)
      notifySuccess('周期任务已创建')
    }
    showForm.value = false
    await loadTasks(true)
  } catch (e: any) {
    formError.value = e?.response?.data?.detail || e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

async function removeTask(task: VmaTrialTask) {
  if (!window.confirm(`确定删除周期任务「${task.name}」吗？删除后不再定时执行，历史记录保留。`)) return
  try {
    await deleteVmaTrialTask(task.id)
    notifySuccess('周期任务已删除')
    await loadTasks(true)
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || '删除失败')
  }
}

// ---------------------------------------------------------------- 立即执行 / 日志抽屉

const showLogs = ref(false)
const logTask = ref<VmaTrialTask | null>(null)
const runs = ref<VmaTrialRun[]>([])
const runsLoading = ref(false)
const selectedRunId = ref(0)
const selectedRun = ref<VmaTrialRun | null>(null)
const runLogLoading = ref(false)
const liveLogs = ref<(LogEvent & { run_id?: number })[]>([])
const currentRunId = ref<number | null>(null)
const logRef = ref<HTMLElement | null>(null)
let abortRun: AbortController | null = null
let runPollTimer: ReturnType<typeof setInterval> | null = null

const logsOpen = computed({
  get: () => showLogs.value,
  set: (v: boolean) => (showLogs.value = v),
})

/** 正在执行时优先展示 SSE 实时流；执行结束后切回库里落盘的那一份 */
const isLiveView = computed(
  () => !!logTask.value && runningTaskId.value === logTask.value.id && liveLogs.value.length > 0,
)
const runPolling = computed(() => !!selectedRun.value && selectedRun.value.status === 'running')

interface LogLine {
  ts: string
  level: string
  message: string
}

/** 后端日志行格式：`[2026-11-25T03:01:48] INFO  message`；解析失败就整行原样显示 */
function parseLog(text: string): LogLine[] {
  return (text || '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const m = line.match(/^\[([^\]]+)\]\s+([A-Za-z]+)\s?(.*)$/)
      if (m) return { ts: m[1].replace('T', ' ').slice(5), level: m[2].toUpperCase(), message: m[3] }
      return { ts: '', level: 'INFO', message: line }
    })
}

const selectedLogLines = computed<LogLine[]>(() => parseLog(selectedRun.value?.log || ''))
const hasLogLines = computed(() =>
  isLiveView.value ? liveLogs.value.length > 0 : selectedLogLines.value.length > 0,
)

function logLineClass(level: string): string {
  const l = (level || '').toUpperCase()
  if (l === 'ERROR') return 'text-destructive'
  if (l === 'WARN' || l === 'WARNING') return 'text-amber-600'
  if (l === 'DONE' || l === 'END') return 'text-green-600'
  return ''
}

async function loadRuns() {
  if (!logTask.value) return
  runsLoading.value = true
  try {
    runs.value = await fetchVmaTrialRuns(20, logTask.value.id)
  } catch {
    runs.value = []
  } finally {
    runsLoading.value = false
  }
  // 选中的那条不在列表里（首次进入 / 被清理）就落到最新一条
  if (runs.value.length && !runs.value.some((r) => r.id === selectedRunId.value)) {
    selectedRunId.value = runs.value[0].id
  }
}

async function selectRun(id: number) {
  selectedRunId.value = Number(id) || 0
  if (!selectedRunId.value) {
    selectedRun.value = null
    stopRunPolling()
    return
  }
  runLogLoading.value = true
  try {
    selectedRun.value = await fetchVmaTrialRun(selectedRunId.value)
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || '加载执行日志失败')
    selectedRun.value = null
  } finally {
    runLogLoading.value = false
  }
  scrollLogToEnd()
  updateRunPolling()
}

/** 运行中的执行每 5 秒拉一次（后端也是每 5 秒把日志刷进库） */
function updateRunPolling() {
  stopRunPolling()
  if (!showLogs.value || !runPolling.value || isLiveView.value) return
  runPollTimer = setInterval(async () => {
    const id = selectedRunId.value
    if (!id) return
    try {
      const fresh = await fetchVmaTrialRun(id)
      selectedRun.value = fresh
      scrollLogToEnd()
      if (fresh.status !== 'running') {
        stopRunPolling()
        await loadRuns()
      }
    } catch {
      // 网络抖动保持上一次结果，下一轮再试
    }
  }, 5000)
}

function stopRunPolling() {
  if (runPollTimer) {
    clearInterval(runPollTimer)
    runPollTimer = null
  }
}

async function openLogs(task: VmaTrialTask) {
  logTask.value = task
  liveLogs.value = []
  currentRunId.value = null
  selectedRunId.value = 0
  selectedRun.value = null
  showLogs.value = true
  await loadRuns()
  if (runs.value.length) await selectRun(runs.value[0].id)
}

async function refreshRunsAndLog() {
  await loadRuns()
  if (runs.value.length) {
    await selectRun(selectedRunId.value || runs.value[0].id)
  }
}

function scrollLogToEnd() {
  nextTick(() => {
    const el = logRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

async function runTask(task: VmaTrialTask) {
  if (runningTaskId.value) return
  runningTaskId.value = task.id
  logTask.value = task
  liveLogs.value = []
  currentRunId.value = null
  selectedRunId.value = 0
  selectedRun.value = null
  showLogs.value = true
  abortRun = new AbortController()
  await loadRuns()
  try {
    await startVmaTrialTaskRun(
      task.id,
      (event) => {
        liveLogs.value.push(event)
        if (event.run_id) currentRunId.value = event.run_id
        scrollLogToEnd()
      },
      () => {
        runningTaskId.value = null
      },
      abortRun.signal,
    )
  } catch (e: any) {
    if (e?.name !== 'AbortError') notifyError(e?.message || '执行失败')
  } finally {
    runningTaskId.value = null
    abortRun = null
    await loadTasks(true)
    await loadRuns()
    // 执行结束后切到这次落盘的日志（实时流不再更新）
    if (currentRunId.value) await selectRun(currentRunId.value)
  }
}

// ---------------------------------------------------------------- 重试（断点续跑）

/** 失败/中断的执行可以重试；成功执行可从任一阶段重跑（阶段面板逐个给）。 */
const canRetryRun = computed(
  () =>
    !!selectedRun.value &&
    ['failed', 'interrupted'].includes(selectedRun.value.status) &&
    !runningTaskId.value,
)
const canRetryStage = computed(() => !!selectedRun.value && !runningTaskId.value)

/** 从 fromStage（缺省=失败阶段）起重试：新 run 继承断点，不重导 VMA。 */
async function retryRun(fromStage: string | null = null) {
  if (!selectedRun.value || !logTask.value || runningTaskId.value) return
  const originId = selectedRun.value.id
  runningTaskId.value = logTask.value.id
  liveLogs.value = []
  currentRunId.value = null
  abortRun = new AbortController()
  try {
    await retryVmaTrialRun(
      originId,
      fromStage,
      (event) => {
        liveLogs.value.push(event)
        if (event.run_id) currentRunId.value = event.run_id
        scrollLogToEnd()
      },
      () => {
        runningTaskId.value = null
      },
      abortRun.signal,
    )
  } catch (e: any) {
    if (e?.name !== 'AbortError') notifyError(e?.message || '重试失败')
  } finally {
    runningTaskId.value = null
    abortRun = null
    await loadTasks(true)
    await loadRuns()
    if (currentRunId.value) await selectRun(currentRunId.value)
  }
}

// ---------------------------------------------------------------- VMA 预览

const vmaPreview = ref<any>(null)
const previewLoading = ref(false)
const previewError = ref('')

async function previewVma() {
  previewLoading.value = true
  previewError.value = ''
  try {
    vmaPreview.value = await fetchVmaTrialPreview(form.channel)
  } catch (e: any) {
    vmaPreview.value = null
    previewError.value = e?.response?.data?.detail || e?.message || '获取失败'
  } finally {
    previewLoading.value = false
  }
}

// ---------------------------------------------------------------- 生命周期

watch(
  () => props.show,
  (show) => {
    if (show) {
      loadTasks()
      startPoll()
    } else {
      stopPoll()
      abortRun?.abort()
      abortRun = null
      runningTaskId.value = null
      showForm.value = false
      showLogs.value = false
    }
  },
  { immediate: true },
)

// 抽屉关闭就停掉轮询；打开时若选中的执行还在跑，立刻恢复
watch(showLogs, (open) => {
  if (open) updateRunPolling()
  else stopRunPolling()
})

onBeforeUnmount(() => {
  stopPoll()
  stopRunPolling()
  abortRun?.abort()
})
</script>

<template>
  <div v-if="show" class="tool-panel">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="m-0 text-xs text-muted-foreground">
        每个周期任务独立调度、独立目标 IP；执行前会先在 HCI 上清理同 IP 的旧虚拟机再部署。
      </p>
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" @click="loadTasks()">刷新</Button>
        <Button size="sm" @click="openCreate">新建周期任务</Button>
      </div>
    </div>

    <div v-if="listError" class="text-sm text-destructive">{{ listError }}</div>

    <!-- 表格吃掉内容区剩余高度：不足一屏补空白行，不再只按数据条数展示 -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-auto overflow-y-auto">
      <table class="w-full text-sm">
        <thead class="bg-muted/50 text-left text-xs">
          <tr>
            <th class="px-3 py-2 font-medium">周期任务名称</th>
            <th class="px-3 py-2 font-medium">状态</th>
            <th class="px-3 py-2 font-medium">实时进度</th>
            <th class="px-3 py-2 font-medium">最近部署时间</th>
            <th class="sticky right-0 z-10 border-l bg-muted px-3 py-2 text-right font-medium whitespace-nowrap">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading" class="border-t">
            <td colspan="5" class="px-3 py-6 text-center text-xs text-muted-foreground">加载中...</td>
          </tr>
          <tr v-else-if="!tasks.length" class="border-t">
            <td colspan="5" class="px-3 py-6 text-center text-xs text-muted-foreground">
              还没有周期任务，点击右上角「新建周期任务」创建。
            </td>
          </tr>
          <template v-else>
            <tr v-for="task in tasks" :key="task.id" class="border-t align-top">
              <td class="px-3 py-2">
                <div class="font-medium">{{ task.name }}</div>
                <div class="text-xs text-muted-foreground">
                  {{ scheduleText(task) }} · {{ task.channel === 'main' ? 'main' : 'release' }} · {{ task.target_ip || '未设置 IP' }}
                  · {{ task.delete_old_vm === 0 ? '旧机仅关机' : '旧机关机后删除' }}
                  · 创建人 {{ task.creator || '未记录' }}
                  <template v-if="task.enabled === 0"> · 已停用定时</template>
                </div>
              </td>
              <td class="px-3 py-2">
                <span :class="['inline-flex items-center gap-1.5 text-xs', statusMeta(task.status).cls]">
                  <span
                    v-if="task.status === 'running'"
                    class="size-1.5 animate-pulse rounded-full bg-current"
                  />
                  {{ statusMeta(task.status).text }}
                </span>
                <div v-if="task.next_run_time" class="mt-0.5 text-[11px] text-muted-foreground">
                  下次 {{ fmtTime(task.next_run_time) }}
                </div>
              </td>
              <td class="max-w-[320px] px-3 py-2">
                <div v-if="task.status === 'running'" class="truncate text-xs text-amber-600" :title="task.progress">
                  {{ task.progress || '执行中...' }}
                </div>
                <div
                  v-else-if="task.status === 'failed' || task.status === 'interrupted'"
                  class="truncate text-xs"
                  :class="task.status === 'failed' ? 'text-destructive' : 'text-orange-500'"
                  :title="task.last_error"
                >
                  {{ task.last_error || (task.status === 'failed' ? '执行失败' : '服务重启，执行已中断') }}
                </div>
                <span v-else class="text-xs text-muted-foreground">—</span>
              </td>
              <td class="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                {{ fmtTime(task.last_run_time) }}
              </td>
              <td class="sticky right-0 z-10 border-l bg-card px-3 py-2">
                <div class="flex flex-nowrap items-center justify-end gap-1.5">
                  <!-- 操作列按钮与资源列表/定时任务表保持一致：带边框的小按钮 -->
                  <button
                    type="button"
                    class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary"
                    @click="openEdit(task)"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    :disabled="!!runningTaskId"
                    class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                    @click="runTask(task)"
                  >
                    立即执行
                  </button>
                  <button
                    type="button"
                    class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary"
                    @click="openLogs(task)"
                  >
                    日志
                  </button>
                  <button
                    type="button"
                    class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-destructive transition-colors hover:border-destructive hover:text-destructive"
                    @click="removeTask(task)"
                  >
                    删除
                  </button>
                </div>
              </td>
            </tr>
            <tr
              v-for="n in fillerRows"
              :key="'filler-' + n"
              data-fill="1"
              class="pointer-events-none"
              :style="{ height: fillerRowH + 'px' }"
              aria-hidden="true"
            >
              <td v-for="c in 5" :key="c" />
            </tr>
          </template>
        </tbody>
      </table>
      </div>
    </div>

    <!-- 新建 / 编辑 -->
    <Dialog v-model:open="formOpen">
      <DialogContent class="max-h-[86vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑周期任务' : '新建周期任务' }}</DialogTitle>
          <DialogDescription>
            定时到点自动执行：清理同 IP 旧机 → 部署最新 VMA → 配置 IP → 安装 → 自动授权 → 自动配置模型。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-5">
          <section class="flex flex-col gap-3">
            <div class="text-sm font-medium">基本信息</div>
            <div class="flex flex-col gap-1.5">
              <Label>周期任务名称 <span class="text-destructive">*</span></Label>
              <Input v-model="form.name" placeholder="如：FastGPT 夜间试用环境" />
            </div>
          </section>

          <section class="flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div>
                <div class="text-sm font-medium">调度周期</div>
                <div class="text-xs text-muted-foreground">
                  {{ form.schedule_mode === 'interval'
                    ? `每 ${form.interval_minutes || 0} 分钟`
                    : `每天 ${String(form.cron_hour).padStart(2, '0')}:${String(form.cron_minute).padStart(2, '0')}` }}
                </div>
              </div>
              <Switch
                :model-value="form.enabled === 1"
                @update:model-value="(v: boolean) => (form.enabled = v ? 1 : 0)"
              />
            </div>
            <div class="flex flex-wrap items-end gap-3">
              <div class="flex flex-col gap-1.5">
                <Label>调度方式</Label>
                <Select
                  :model-value="form.schedule_mode"
                  @update:model-value="(v: any) => (form.schedule_mode = v)"
                >
                  <SelectTrigger class="w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">每天固定时刻</SelectItem>
                    <SelectItem value="interval">按间隔</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <template v-if="form.schedule_mode === 'daily'">
                <div class="flex flex-col gap-1.5">
                  <Label>时</Label>
                  <Input
                    class="w-20"
                    type="number" min="0" max="23"
                    :model-value="String(form.cron_hour)"
                    @update:model-value="(v: any) => (form.cron_hour = Number(v) || 0)"
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <Label>分</Label>
                  <Input
                    class="w-20"
                    type="number" min="0" max="59"
                    :model-value="String(form.cron_minute)"
                    @update:model-value="(v: any) => (form.cron_minute = Number(v) || 0)"
                  />
                </div>
              </template>
              <div v-else class="flex flex-col gap-1.5">
                <Label>间隔（分钟）</Label>
                <Input
                  class="w-28"
                  type="number" min="1"
                  :model-value="String(form.interval_minutes)"
                  @update:model-value="(v: any) => (form.interval_minutes = Number(v) || 0)"
                />
              </div>
            </div>
          </section>

          <section class="flex flex-col gap-3">
            <div class="text-sm font-medium">部署目标</div>
            <div class="flex flex-col gap-1.5">
              <Label>HCI 环境 <span class="text-destructive">*</span></Label>
              <Select
                :model-value="form.hci_id === null ? '' : String(form.hci_id)"
                @update:model-value="(v: any) => (form.hci_id = v ? Number(v) : null)"
              >
                <SelectTrigger class="w-full">
                  <SelectValue placeholder="请选择 HCI 环境" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="o in hciOptions" :key="o.value" :value="o.value">
                    {{ o.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>目标 IP <span class="text-destructive">*</span></Label>
              <Input v-model="form.target_ip" placeholder="如 10.103.66.126" />
              <span class="text-xs text-muted-foreground">
                每次执行前先按该 IP 在 HCI 上查虚拟机：找到（含多台）就全部关机，是否删除见下方「旧机处理」。
              </span>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>旧机处理</Label>
              <Select
                :model-value="String(form.delete_old_vm)"
                @update:model-value="(v: any) => (form.delete_old_vm = Number(v))"
              >
                <SelectTrigger class="w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">关机后删除（推荐）</SelectItem>
                  <SelectItem value="0">仅关机，保留虚拟机</SelectItem>
                </SelectContent>
              </Select>
              <span class="text-xs text-muted-foreground">
                同 IP 匹配到多台时同样生效：都是先全部关机，再由这里决定是否删除。
              </span>
            </div>
            <div class="flex flex-wrap items-end gap-3">
              <div class="flex flex-col gap-1.5">
                <Label>分支</Label>
                <Select
                  :model-value="form.channel"
                  @update:model-value="(v: any) => (form.channel = v)"
                >
                  <SelectTrigger class="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="release">release · 发布分支</SelectItem>
                    <SelectItem value="main">main · 主干</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button variant="outline" :disabled="previewLoading" @click="previewVma">
                {{ previewLoading ? '获取中...' : '预览最新 VMA' }}
              </Button>
            </div>
            <div v-if="previewError" class="text-xs text-destructive">{{ previewError }}</div>
            <div v-else-if="vmaPreview" class="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
              <div>打包 {{ vmaPreview.package_build_id }}（{{ vmaPreview.package_build_time || '时间未知' }}）</div>
              <div class="break-all">{{ vmaPreview.vma_name }}</div>
            </div>
            <div class="flex items-end gap-3">
              <div class="flex flex-1 flex-col gap-1.5">
                <Label>CPU（核）</Label>
                <Input
                  type="number" min="1"
                  :model-value="String(form.cpu)"
                  @update:model-value="(v: any) => (form.cpu = Number(v) || 0)"
                />
              </div>
              <div class="flex flex-1 flex-col gap-1.5">
                <Label>内存（GB）</Label>
                <Input
                  type="number" min="1"
                  :model-value="String(form.memory)"
                  @update:model-value="(v: any) => (form.memory = Number(v) || 0)"
                />
              </div>
            </div>
          </section>

          <section class="flex flex-col gap-3">
            <div class="text-sm font-medium">自动配置模型</div>
            <div class="text-xs text-muted-foreground">
              推送「资源管理 → 模型」中探测状态为 online 的模型，已存在的会覆盖更新；
              PDF 解析(p2t) 写入系统配置，需环境已激活产品授权（自动授权在配置模型之前执行）。
            </div>
            <div class="flex flex-wrap gap-4">
              <label
                v-for="t in MODEL_TYPES"
                :key="t.key"
                class="flex cursor-pointer items-center gap-2 text-sm"
              >
                <Checkbox
                  :model-value="selectedTypes.includes(t.key)"
                  @update:model-value="toggleType(t.key)"
                />
                {{ t.label }}
              </label>
            </div>
          </section>

          <section class="flex flex-col gap-3">
            <div class="text-sm font-medium">部署完成后自动授权（配置模型前）</div>
            <label class="flex cursor-pointer items-start gap-2">
              <Checkbox
                :model-value="form.auto_license === 1"
                class="mt-0.5"
                @update:model-value="(v: any) => (form.auto_license = v ? 1 : 0)"
              />
              <span class="text-sm">
                部署完成即自动申请并导入产品授权，再配置模型
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  失败只提示，不影响部署结果；可稍后在环境列表「申请授权」手动补。
                  不授权时系统配置接口被「系统未激活」拦截，PDF 解析(p2t) 无法配置
                </span>
              </span>
            </label>
          </section>

          <div v-if="formError" class="text-sm text-destructive">{{ formError }}</div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="formOpen = false">取消</Button>
          <Button :disabled="saving" @click="saveTask">
            {{ saving ? '保存中...' : '保存' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 执行日志抽屉：选一次执行 → 下方看该次完整日志 -->
    <Sheet v-model:open="logsOpen">
      <SheetContent class="sm:max-w-[820px]">
        <SheetHeader>
          <SheetTitle>
            执行日志<template v-if="logTask"> · {{ logTask.name }}</template>
          </SheetTitle>
          <SheetDescription>
            {{ logTask?.target_ip }} · {{ logTask?.channel === 'main' ? 'main' : 'release' }}
            · 每次执行独立记录日志；执行中每 5 秒自动刷新，关掉抽屉即停
          </SheetDescription>
        </SheetHeader>

        <div class="flex min-h-0 flex-col gap-3">
          <!-- 选一次执行 -->
          <div class="flex items-center gap-2">
            <Label class="shrink-0">执行记录</Label>
            <Select
              :model-value="selectedRunId ? String(selectedRunId) : undefined"
              :disabled="!runs.length"
              @update:model-value="(v: any) => selectRun(Number(v))"
            >
              <SelectTrigger class="flex-1">
                <SelectValue placeholder="选择一次执行" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="r in runs" :key="r.id" :value="String(r.id)">
                  #{{ r.id }} · {{ fmtTime(r.started_at) }} · {{ triggerText(r.trigger) }} ·
                  {{ statusMeta(r.status).text }}
                </SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="xs" :disabled="runsLoading" @click="refreshRunsAndLog">
              刷新
            </Button>
          </div>

          <!-- 选中执行概要 -->
          <div v-if="selectedRun" class="grid gap-1.5 rounded-lg border p-3 text-xs">
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <span :class="statusMeta(selectedRun.status).cls">{{ statusMeta(selectedRun.status).text }}</span>
              <span class="text-muted-foreground">#{{ selectedRun.id }}</span>
              <span class="text-muted-foreground">{{ triggerText(selectedRun.trigger) }}</span>
              <span class="text-muted-foreground">{{ fmtTime(selectedRun.started_at) }}</span>
              <span v-if="selectedRun.finished_at" class="text-muted-foreground">
                → {{ fmtTime(selectedRun.finished_at) }}
              </span>
              <span class="ml-auto text-muted-foreground">
                模型 {{ selectedRun.models_configured }}/{{ selectedRun.models_total }}
              </span>
              <Button v-if="canRetryRun" variant="outline" size="xs" @click="retryRun(null)">
                重试（从失败阶段续跑）
              </Button>
            </div>
            <div v-if="selectedRun.vma_name" class="truncate text-muted-foreground" :title="selectedRun.vma_name">
              VMA：{{ selectedRun.vma_name }}
            </div>
            <div
              v-if="selectedRun.error"
              class="whitespace-pre-wrap rounded-md bg-destructive/5 px-2 py-1 text-destructive"
            >{{ selectedRun.error }}</div>
            <div v-else-if="selectedRun.progress" class="truncate text-muted-foreground" :title="selectedRun.progress">
              {{ selectedRun.progress }}
            </div>
          </div>
          <div v-else class="rounded-lg border px-3 py-6 text-center text-sm text-muted-foreground">
            该任务还没有执行记录
          </div>

          <!-- 阶段面板：断点驱动；重试只重跑该阶段及之后，不重导 VMA -->
          <div v-if="selectedRun?.stages?.length" class="grid gap-0.5 rounded-lg border p-2 text-xs">
            <div class="px-1.5 pb-1 text-muted-foreground">
              阶段（重试 = 从该阶段续跑到结尾；已完成阶段沿用断点产物）
            </div>
            <div
              v-for="s in selectedRun.stages"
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
                v-if="canRetryStage && (s.status === 'failed' || s.status === 'interrupted')"
                variant="ghost"
                size="xs"
                @click="retryRun(s.key)"
              >重试此阶段</Button>
              <Button
                v-else-if="canRetryStage && s.status !== 'running' && s.status !== 'pending'"
                variant="ghost"
                size="xs"
                class="text-muted-foreground"
                @click="retryRun(s.key)"
              >从此重试</Button>
            </div>
          </div>

          <!-- 日志 -->
          <div class="grid min-h-0 gap-1.5">
            <div class="flex items-center justify-between">
              <Label>日志（最新在底部）<template v-if="isLiveView"> · 实时</template></Label>
              <span v-if="runPolling && !isLiveView" class="text-xs text-muted-foreground">
                运行中，每 5 秒自动刷新
              </span>
              <span v-else-if="runLogLoading" class="text-xs text-muted-foreground">加载中...</span>
            </div>
            <div
              ref="logRef"
              class="h-[42vh] overflow-auto rounded-lg border bg-muted/30 p-2 font-mono text-[11px] leading-5"
            >
              <template v-if="isLiveView">
                <div
                  v-for="(line, i) in liveLogs"
                  :key="'live-' + i"
                  class="whitespace-pre-wrap break-all"
                  :class="logLineClass(line.level)"
                >
                  <span class="mr-1 text-muted-foreground">[{{ (line.level || 'INFO').toUpperCase() }}]</span>{{ line.message }}
                </div>
              </template>
              <template v-else>
                <div
                  v-for="(line, i) in selectedLogLines"
                  :key="i"
                  class="whitespace-pre-wrap break-all"
                  :class="logLineClass(line.level)"
                >
                  <span class="mr-2 text-muted-foreground">{{ line.ts }}</span>
                  <span class="mr-1 text-muted-foreground">[{{ line.level }}]</span>{{ line.message }}
                </div>
              </template>
              <div v-if="!hasLogLines" class="py-4 text-center text-muted-foreground">暂无日志</div>
            </div>
          </div>
        </div>

        <SheetFooter>
          <Button variant="outline" @click="logsOpen = false">关闭</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  </div>
</template>
