<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useTableStore } from '../stores/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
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
  createVmaTrialTask,
  deleteVmaTrialTask,
  fetchVmaTrialPreview,
  fetchVmaTrialRun,
  fetchVmaTrialRuns,
  fetchVmaTrialTasks,
  startVmaTrialTaskRun,
  updateVmaTrialTask,
  type VmaTrialRun,
  type VmaTrialTask,
  type VmaTrialTaskInput,
} from '../api/vmaTrial'
import { notifyError, notifySuccess } from '../utils/notify'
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

// ---------------------------------------------------------------- 列表

const tasks = ref<VmaTrialTask[]>([])
const loading = ref(false)
const listError = ref('')
const runningTaskId = ref<number | null>(null)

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

// ---------------------------------------------------------------- 立即执行 / 日志

const showLogs = ref(false)
const logTask = ref<VmaTrialTask | null>(null)
const runs = ref<VmaTrialRun[]>([])
const runsLoading = ref(false)
const detail = ref<VmaTrialRun | null>(null)
const liveLogs = ref<(LogEvent & { run_id?: number })[]>([])
const currentRunId = ref<number | null>(null)
const logRef = ref<HTMLElement | null>(null)
let abortRun: AbortController | null = null

const logsOpen = computed({
  get: () => showLogs.value,
  set: (v: boolean) => (showLogs.value = v),
})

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
}

async function openLogs(task: VmaTrialTask) {
  logTask.value = task
  detail.value = null
  liveLogs.value = []
  currentRunId.value = null
  showLogs.value = true
  await loadRuns()
}

async function openRunLog(run: VmaTrialRun) {
  try {
    detail.value = await fetchVmaTrialRun(run.id)
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || '加载执行日志失败')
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
  detail.value = null
  liveLogs.value = []
  currentRunId.value = null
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

onBeforeUnmount(() => {
  stopPoll()
  abortRun?.abort()
})
</script>

<template>
  <div v-if="show" class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="text-sm text-muted-foreground">
        每个周期任务独立调度、独立目标 IP；执行前会先在 HCI 上清理同 IP 的旧虚拟机再部署。
      </div>
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" @click="loadTasks()">刷新</Button>
        <Button size="sm" @click="openCreate">新建周期任务</Button>
      </div>
    </div>

    <div v-if="listError" class="text-sm text-destructive">{{ listError }}</div>

    <div class="overflow-x-auto rounded-lg border">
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
          </template>
        </tbody>
      </table>
    </div>

    <!-- 新建 / 编辑 -->
    <Dialog v-model:open="formOpen">
      <DialogContent class="max-h-[86vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑周期任务' : '新建周期任务' }}</DialogTitle>
          <DialogDescription>
            定时到点自动执行：清理同 IP 旧机 → 部署最新 VMA → 配置 IP → 安装 → 自动配置模型。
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
              推送「资源管理 → 模型」中探测状态为 online 的模型，已存在的会覆盖更新。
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
            <div class="text-sm font-medium">部署完成后自动授权</div>
            <label class="flex cursor-pointer items-start gap-2">
              <Checkbox
                :model-value="form.auto_license === 1"
                class="mt-0.5"
                @update:model-value="(v: any) => (form.auto_license = v ? 1 : 0)"
              />
              <span class="text-sm">
                确认部署完成后再自动申请并导入产品授权
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  失败只提示，不影响部署结果；可稍后在环境列表「申请授权」手动补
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

    <!-- 执行日志 / 历史 -->
    <Dialog v-model:open="logsOpen">
      <DialogContent class="max-h-[86vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            执行日志<template v-if="logTask"> · {{ logTask.name }}</template>
          </DialogTitle>
          <DialogDescription>
            {{ logTask?.target_ip }} · {{ logTask?.channel === 'main' ? 'main' : 'release' }}
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3">
          <div v-if="liveLogs.length || runningTaskId === logTask?.id" class="flex flex-col gap-1.5">
            <div class="flex items-center gap-2 text-xs">
              <Badge v-if="runningTaskId === logTask?.id" variant="outline" class="text-amber-500">执行中</Badge>
              <Badge v-else variant="outline">已结束</Badge>
              <span class="text-muted-foreground">
                {{ liveLogs.length }} 条日志
                <template v-if="currentRunId"> · run #{{ currentRunId }}</template>
              </span>
            </div>
            <div ref="logRef" class="deploy-log" style="max-height: 320px">
              <div
                v-for="(log, i) in liveLogs"
                :key="i"
                :class="['log-line', 'log-' + (log.level || 'info').toLowerCase()]"
              >
                {{ log.message }}
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between">
            <span class="text-sm font-medium">执行历史</span>
            <Button variant="outline" size="xs" :disabled="runsLoading" @click="loadRuns">刷新</Button>
          </div>
          <div v-if="!runs.length" class="text-xs text-muted-foreground">暂无执行记录</div>
          <div v-else class="max-h-56 overflow-y-auto rounded-lg border">
            <table class="w-full text-xs">
              <thead class="bg-muted/50 text-left">
                <tr>
                  <th class="px-2 py-1.5">时间</th>
                  <th class="px-2 py-1.5">触发</th>
                  <th class="px-2 py-1.5">状态</th>
                  <th class="px-2 py-1.5">模型</th>
                  <th class="px-2 py-1.5">说明</th>
                  <th class="px-2 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in runs" :key="r.id" class="border-t">
                  <td class="whitespace-nowrap px-2 py-1.5">{{ fmtTime(r.started_at) }}</td>
                  <td class="px-2 py-1.5">{{ r.trigger === 'cron' ? '定时' : '手动' }}</td>
                  <td class="px-2 py-1.5">
                    <span :class="['inline-flex items-center gap-1.5 whitespace-nowrap', statusMeta(r.status).cls]">
                      {{ statusMeta(r.status).text }}
                    </span>
                  </td>
                  <td class="px-2 py-1.5">{{ r.models_configured }}/{{ r.models_total }}</td>
                  <td class="max-w-[260px] truncate px-2 py-1.5 text-muted-foreground" :title="r.error">
                    {{ r.error || r.progress || '-' }}
                  </td>
                  <td class="px-2 py-1.5">
                    <Button variant="outline" size="xs" @click="openRunLog(r)">查看</Button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="detail" class="flex flex-col gap-1">
            <div class="flex items-center justify-between">
              <span class="text-xs text-muted-foreground">
                run #{{ detail.id }} · {{ detail.status }} · {{ detail.vm_id || '无 VM' }}
              </span>
              <Button variant="outline" size="xs" @click="detail = null">收起</Button>
            </div>
            <pre class="max-h-72 overflow-auto rounded-md bg-muted/40 p-2 text-[11px] leading-relaxed">{{ detail.log || '(无日志)' }}</pre>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </div>
</template>
