<script setup lang="ts">
/**
 * Mock 企业微信 / 飞书通讯录同步 —— 两个侧栏 Tab 共用同一组件，用 provider 区分。
 *
 * 两份 mock 的**控制面完全一致**（启停/编辑/数据/一键对接/删除/新增/刷新），
 * 只有三处不同：凭证字段（wecom 需要 corp_id/agent_id/同步 secret，飞书要 app_id）、
 * 可见范围（只有企微应用有）、以及飞书的协议能力边界（通讯录地址在 sso-service 里写死）。
 */
import { ref, computed, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startSyncServer, stopSyncServer, getAllSyncServerStatus,
  getSyncServerLog, getSyncServerData, getSyncServerUsers, getSyncServerGuide,
  applySyncFastGPTAsync, getSyncApplyLog,
  type SyncProvider, type SyncStatus, type SyncDataSummary, type SyncLogEntry,
  type SyncUser, type SyncGuide,
} from '../api/mock_sync'
import { getFastGPTEnvOptions, type SyncLogEntry as ApplyLogEntry, type SyncLogState } from '../api/mock_ldap'
import { notifyError, notifySuccess, confirmAction } from '../utils/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Checkbox } from '@/components/ui/checkbox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter,
} from '@/components/ui/sheet'
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty,
} from '@/components/ui/table'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean; provider: SyncProvider }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

const PROVIDER_META = {
  wecom: {
    label: '企业微信',
    defaultPort: 19006,
    appTitle: 'Mock 企业微信同步',
    tokenLabel: '获取 access_token',
    syncDesc: '平台把 Mock 企业微信作为通讯录源写入目标环境 fastgpt-sso（provider: wecom）并执行 helm upgrade，全程日志在下方实时输出。',
    emptyText: '还没有 Mock 企业微信配置，点「新增配置」创建',
  },
  feishu: {
    label: '飞书',
    defaultPort: 19007,
    appTitle: 'Mock 飞书同步',
    tokenLabel: '获取 tenant_access_token',
    syncDesc: '平台为飞书 provider 写入登录链路地址（provider: feishu）并执行 helm upgrade；⚠ 通讯录同步仍访问真实飞书（sso-service 的 feishu.ts 写死了 open.feishu.cn），本实例可用于登录联调与接口对拍。',
    emptyText: '还没有 Mock 飞书配置，点「新增配置」创建',
  },
} as const
const meta = computed(() => PROVIDER_META[props.provider])
const isWecom = computed(() => props.provider === 'wecom')

interface SyncConfig {
  id: number
  name: string
  provider: SyncProvider
  host: string
  port: number
  description: string
  keep_running: boolean
  root_name: string
  user_count: number
  dept_count: number
  dept_depth: number
  multi_dept_ratio: number
  inactive_ratio: number
  seed: number
  edge_cases: boolean
  corp_id: string
  agent_id: string
  app_id: string
  app_secret: string
  sync_secret: string
  require_token: boolean
  visible_ratio: number
  page_size: number
  max_page_size: number
  latency_ms: number
  error_rate: number
  sync_enabled: boolean
  sync_interval_minutes: number
  sync_env_id: number | null
  creator: string
}

const allConfigs = ref<SyncConfig[]>([])
/** 后端是同一张 mock_syncs 表，两个 Tab 各自只看自己 provider 的行 */
const configs = computed(() => allConfigs.value.filter(c => c.provider === props.provider))
const loading = ref(false)
const statusMap = ref<Record<string, SyncStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 配置表对齐资源列表：本地分页（默认每页 20，可选 10/20/50）+ 视口空白行填充，仅真实数据超高才内部滚动
const pg = useLocalPaging(configs)
const pagedConfigs = computed(() => pg.pageSlice(configs.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: serverFillers, rowHeight: serverFillerH, attach: attachServerFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedConfigs.value.length),
  pg.pageSize,
)
watch(tableViewport, () => attachServerFillers())

const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref(newForm())
let pollTimer: ReturnType<typeof setInterval> | null = null
let logPollTimer: ReturnType<typeof setInterval> | null = null
let syncPollTimer: ReturnType<typeof setInterval> | null = null

function newForm() {
  const p = props.provider
  return {
    provider: p,
    name: '', host: '0.0.0.0',
    port: PROVIDER_META[p].defaultPort as number,
    description: '', keep_running: true,
    root_name: 'Mock 科技有限公司', user_count: 20, dept_count: 10, dept_depth: 3,
    multi_dept_ratio: 0.1, inactive_ratio: 0.05, seed: 20261010, edge_cases: true,
    corp_id: 'mockcorp', agent_id: '1000002', app_id: p === 'feishu' ? 'mockfeishuappid' : '',
    app_secret: 'mock-app-secret', sync_secret: 'mock-sync-secret',
    require_token: true, visible_ratio: 0.7,
    page_size: 20, max_page_size: 100, latency_ms: 0, error_rate: 0,
    sync_enabled: false, sync_interval_minutes: 0, sync_env_id: null as number | null,
  }
}

// 这些值在启动时通过 argv 交给实例，改了就必须重启实例才生效；
// 仅改名称、备注和保活开关不需要打断正在跑的同步。
const RUNTIME_FIELDS: (keyof SyncConfig)[] = [
  'host', 'port', 'root_name', 'user_count', 'dept_count', 'dept_depth',
  'multi_dept_ratio', 'inactive_ratio', 'seed', 'edge_cases',
  'corp_id', 'agent_id', 'app_id', 'app_secret', 'sync_secret', 'require_token', 'visible_ratio',
  'page_size', 'max_page_size', 'latency_ms', 'error_rate',
]

function runtimeChanged(prev: SyncConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

// ── 数量快捷按钮：需求就是「用按钮设置人数 / 部门数」 ──
const MAX_USER_COUNT = 100000
const USER_QUICK = [2, 10, 50, 200, 1000, 5000, 100000]
const DEPT_QUICK = [1, 3, 10, 30, 100]
function setUserCount(value: number) { form.value.user_count = Math.min(MAX_USER_COUNT, Math.max(0, value)) }
function setDeptCount(value: number) { form.value.dept_count = Math.max(0, value) }
function stepUserCount(delta: number) { setUserCount(form.value.user_count + delta) }
function randomUserCount() { form.value.user_count = Math.floor(Math.random() * 500) + 1 }
function randomDeptCount() { form.value.dept_count = Math.floor(Math.random() * 50) + 1 }
function randomSeed() { form.value.seed = Math.floor(Math.random() * 99999999) }

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_syncs', { headers: { Authorization: `Bearer ${token || ''}` } })
    if (res.ok) allConfigs.value = await res.json()
  } finally { loading.value = false }
}

async function refreshStatus() {
  try { statusMap.value = await getAllSyncServerStatus() } catch { /* 轮询失败不遮住已有配置 */ }
}
function startPolling() {
  if (pollTimer) return
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 3000)
}
function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

function openAdd() { editingId.value = null; form.value = newForm(); showForm.value = true }
function openEdit(row: SyncConfig) {
  editingId.value = row.id
  form.value = {
    provider: row.provider,
    name: row.name, host: row.host, port: row.port, description: row.description,
    keep_running: !!row.keep_running, root_name: row.root_name, user_count: row.user_count,
    dept_count: row.dept_count, dept_depth: row.dept_depth,
    multi_dept_ratio: row.multi_dept_ratio ?? 0, inactive_ratio: row.inactive_ratio ?? 0,
    seed: row.seed, edge_cases: !!row.edge_cases,
    corp_id: row.corp_id || '', agent_id: row.agent_id || '', app_id: row.app_id || '',
    app_secret: row.app_secret || '', sync_secret: row.sync_secret || '',
    require_token: !!row.require_token, visible_ratio: row.visible_ratio ?? 0.7,
    page_size: row.page_size, max_page_size: row.max_page_size,
    latency_ms: row.latency_ms ?? 0, error_rate: row.error_rate ?? 0,
    sync_enabled: !!row.sync_enabled, sync_interval_minutes: row.sync_interval_minutes ?? 0,
    sync_env_id: row.sync_env_id ?? null,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写 IP 地址'); return }
  // 凭证是实例生成 token 的唯一依据，缺了被测程序就换不到 token，前端直接拦下
  if (!form.value.app_secret.trim()) { notifyError('请填写 AppSecret'); return }
  if (isWecom.value) {
    if (!form.value.corp_id.trim()) { notifyError('企业微信必须填写 CorpID'); return }
    if (!form.value.agent_id.trim()) { notifyError('企业微信必须填写 AgentID'); return }
    if (!form.value.sync_secret.trim()) { notifyError('企业微信必须填写通讯录同步 Secret（拉成员用）'); return }
  } else if (!form.value.app_id.trim()) {
    notifyError('飞书必须填写 AppID'); return
  }
  const editing = editingId.value
  const prev = editing != null ? allConfigs.value.find(c => c.id === editing) : null
  const restartNeeded = !!prev && isRunning(editing!) && runtimeChanged(prev, form.value)
  const token = localStorage.getItem('token')
  try {
    const res = await fetch(editing != null ? `/api/mock_syncs/${editing}` : '/api/mock_syncs', {
      method: editing != null ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      // 后端的规模、比例与分页校验信息比前端自行翻译更准确，原样展示。
      notifyError(data.detail || '保存失败')
      return
    }
    showForm.value = false
    notifySuccess(editing != null ? '配置已保存' : '配置已新增')
    if (restartNeeded && editing != null) {
      try { await stopSyncServer(editing); await startSyncServer(editing) }
      catch (e: any) { notifyError('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e)) }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { notifyError(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  confirmAction(`确认删除此 Mock ${meta.value.label}配置？`, async () => {
    try {
      const token = localStorage.getItem('token')
      await fetch(`/api/mock_syncs/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token || ''}` } })
      await loadConfigs()
      notifySuccess('已删除')
    } catch (e: any) { notifyError(e.message || '删除失败') }
  }, '删除确认')
}
async function handleStart(row: SyncConfig) {
  actionLoading.value[row.id] = true
  try { await startSyncServer(row.id); await refreshStatus(); notifySuccess('实例已启动') }
  catch (e: any) { notifyError(e?.response?.data?.detail || e?.message || '启动失败') }
  finally { actionLoading.value[row.id] = false }
}
async function handleStop(row: SyncConfig) {
  actionLoading.value[row.id] = true
  try { await stopSyncServer(row.id); await refreshStatus(); notifySuccess('实例已停止') }
  catch (e: any) { notifyError(e?.response?.data?.detail || e?.message || '停止失败') }
  finally { actionLoading.value[row.id] = false }
}
function isRunning(id: number) { return !!statusMap.value[String(id)]?.running }
function getStatus(id: number) { return statusMap.value[String(id)] }
function canEdit(row: SyncConfig) {
  return auth.role === 'root' || auth.role === 'admin' || row.creator === auth.name
}
function baseUrl(row: SyncConfig) {
  const st = getStatus(row.id)
  if (!st?.running || !st.ip) return ''
  return st.base_url || `http://${st.ip}:${st.port || row.port}`
}

const COUNT_LABELS: Record<string, string> = {
  departments: '部门', departments_visible: '可见部门', departments_hidden: '不可见部门',
  users: '生成人员', users_synced: '预计同步', users_dropped: '预计丢弃',
  multi_dept_users: '多部门人员', root_only_users: '仅挂根部门',
  department_depth_max: '最大层级',
}
function countLabel(key: string) { return COUNT_LABELS[key] || key }

function copyText(text: string) {
  if (!text) { notifyError('没有可复制的内容'); return }
  const done = () => notifySuccess(`已复制：${text}`)
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
  else fallbackCopy(text, done)
}
function fallbackCopy(text: string, done: () => void) {
  const ta = document.createElement('textarea')
  ta.value = text
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy'); done() } catch { notifyError('复制失败，请手动复制') }
  document.body.removeChild(ta)
}

// ── 「数据」子弹窗：本次 mock 数据 + 接入说明 + 调用留痕 ──
const showData = ref(false)
const dataRow = ref<SyncConfig | null>(null)
const dataSummary = ref<SyncDataSummary | null>(null)
const dataError = ref('')
const users = ref<SyncUser[]>([])
const userTotal = ref(0)
const userPage = ref(1)
// 抽屉内人员列表默认每页 20 条（与全平台统一），表格区域高度按 20 行固定（见 table-rows-fixed）
const userSize = ref(20)
// 不足一页时用空白表格行补齐到每页行数；无数据时不补空白行（交给空状态提示）
const userFillers = computed(() => (users.value.length
  ? Math.max(0, userSize.value - users.value.length)
  : 0))
const userKeyword = ref('')
const userDept = ref('')
const guide = ref<SyncGuide | null>(null)
const guideLoading = ref(false)
const logs = ref<SyncLogEntry[]>([])
const logCounts = ref<Record<string, number>>({})
const logRunning = ref(false)
const logMessage = ref('')
const dataTab = ref<'data' | 'guide' | 'logs'>('data')

const deptTree = computed(() => {
  const list = dataSummary.value?.departments || []
  const byId = new Map<string, any>()
  list.forEach(d => byId.set(d.deptId, { ...d, children: [] as any[] }))
  const roots: any[] = []
  byId.forEach(node => {
    const parent = node.parentId ? byId.get(node.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  })
  const sortRec = (nodes: any[]) => {
    nodes.sort((a, b) => String(a.deptId).localeCompare(String(b.deptId), undefined, { numeric: true }))
    nodes.forEach(n => sortRec(n.children))
  }
  sortRec(roots)
  return roots
})

const countEntries = computed(() => Object.entries(dataSummary.value?.counts || {}))
const logCountEntries = computed(() => Object.entries(logCounts.value))
const userPageCount = computed(() => Math.max(1, Math.ceil(userTotal.value / userSize.value)))

/** 接入说明里的接口清单 */
const apis = computed<any[]>(() => (guide.value as any)?.apis || [])

/** 把部门树摊平成带缩进层级的一维列表，用于树节点渲染 */
const deptRows = computed<any[]>(() => {
  const rows: any[] = []
  const walk = (nodes: any[], depth: number) => {
    nodes.forEach((n) => {
      rows.push({ ...n, depth })
      if (n.children?.length) walk(n.children, depth + 1)
    })
  }
  walk(deptTree.value as any[], 0)
  return rows
})

async function openData(row: SyncConfig) {
  dataRow.value = row
  showData.value = true
  guide.value = null
  dataTab.value = 'data'
  userPage.value = 1
  userKeyword.value = ''
  userDept.value = ''
  selectedDeptId.value = null
  manualExpanded.value = false
  refreshData()
  refreshUsers()
  refreshLogs()
  startLogPolling()
}
function closeData() {
  showData.value = false
  dataRow.value = null
  guide.value = null
  stopLogPolling()
}
function startLogPolling() {
  if (logPollTimer) return
  logPollTimer = setInterval(refreshLogs, 3000)
}
function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null }
}
async function refreshData() {
  if (!dataRow.value) return
  try { dataSummary.value = await getSyncServerData(dataRow.value.id); dataError.value = '' }
  catch (e: any) { dataSummary.value = null; dataError.value = e?.response?.data?.detail || '读取本次 mock 数据失败' }
}
async function refreshUsers() {
  if (!dataRow.value) return
  try {
    const result = await getSyncServerUsers(dataRow.value.id, {
      page: userPage.value, size: userSize.value, keyword: userKeyword.value, deptId: userDept.value,
    })
    users.value = result.list || []
    userTotal.value = result.total || 0
  } catch { users.value = []; userTotal.value = 0 }
}
function searchUsers() { userPage.value = 1; refreshUsers() }
function setUserSize(size: number) { userSize.value = size; userPage.value = 1; refreshUsers() }
function gotoPage(page: number) {
  if (page < 1 || page > userPageCount.value) return
  userPage.value = page
  refreshUsers()
}
async function refreshLogs() {
  if (!dataRow.value) return
  try {
    const result = await getSyncServerLog(dataRow.value.id)
    logs.value = result.entries || []
    logCounts.value = result.counts || {}
    logRunning.value = result.running
    logMessage.value = result.message || ''
  } catch (e: any) { logMessage.value = e?.response?.data?.detail || e?.message || '读取日志失败' }
}
async function loadGuide() {
  if (!dataRow.value) return
  guideLoading.value = true
  try { guide.value = await getSyncServerGuide(dataRow.value.id) }
  catch (e: any) { notifyError(e?.response?.data?.detail || e?.message || '生成接入说明失败') }
  finally { guideLoading.value = false }
}

// ── 一键对接 FastGPT ──
interface EnvOption { id: number; env_ip: string }
const envOptions = ref<EnvOption[]>([])
const syncShow = ref(false)
const syncRow = ref<SyncConfig | null>(null)
const syncEnvId = ref<number | null>(null)
const syncSubmitting = ref(false)
const syncEntries = ref<ApplyLogEntry[]>([])
const syncRunning = ref(false)
const syncLast = ref<SyncLogState['last']>(null)
const syncInterval = ref(0)
const syncEnabled = ref(false)

const SYNC_FREQ_OPTIONS = [
  { label: '仅手动同步', value: 0 },
  { label: '每 5 分钟', value: 5 },
  { label: '每 15 分钟', value: 15 },
  { label: '每 30 分钟', value: 30 },
  { label: '每 1 小时', value: 60 },
  { label: '每 6 小时', value: 360 },
  { label: '每天一次', value: 1440 },
]

async function loadEnvOptions() {
  if (envOptions.value.length) return
  try { envOptions.value = await getFastGPTEnvOptions() } catch { envOptions.value = [] }
}

function openSync(row: SyncConfig) {
  syncRow.value = row
  syncEnvId.value = row.sync_env_id ?? null
  syncInterval.value = row.sync_interval_minutes ?? 0
  syncEnabled.value = !!row.sync_enabled
  syncEntries.value = []
  syncLast.value = null
  syncRunning.value = false
  syncShow.value = true
  loadEnvOptions()
  startSyncPolling()
}
function closeSync() {
  syncShow.value = false
  syncRow.value = null
  stopSyncPolling()
}
function startSyncPolling() {
  if (syncPollTimer) return
  syncPollTimer = setInterval(pollSyncLog, 1000)
  pollSyncLog()
}
function stopSyncPolling() {
  if (syncPollTimer) { clearInterval(syncPollTimer); syncPollTimer = null }
}
async function pollSyncLog() {
  if (!syncRow.value) return
  try {
    const st = await getSyncApplyLog(syncRow.value.id)
    syncEntries.value = st.entries || []
    syncRunning.value = st.running
    syncLast.value = st.last ?? null
  } catch { /* 轮询失败忽略 */ }
}
async function submitSync() {
  if (!syncRow.value) return
  if (!syncEnvId.value) { notifyError('请选择目标 FastGPT 环境'); return }
  syncSubmitting.value = true
  try {
    // 先把同步频率配置落到配置里（后端会重调度定时任务），再触发一次手动对接
    const token = localStorage.getItem('token')
    await fetch(`/api/mock_syncs/${syncRow.value.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify({ ...syncRow.value, sync_enabled: syncEnabled.value,
        sync_interval_minutes: syncInterval.value, sync_env_id: syncEnvId.value }),
    })
    await applySyncFastGPTAsync(syncRow.value.id, { env_id: syncEnvId.value })
    notifySuccess('对接任务已启动，下方日志实时输出')
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || e?.message || '启动对接失败')
  } finally { syncSubmitting.value = false }
}
function syncLevelClass(level: string) {
  if (level === 'ERROR') return 'text-red-500'
  if (level === 'WARNING') return 'text-amber-500'
  return ''
}

// ── 部门树点击联动人员列表 ──
/** 选中的树节点 deptId；null = 全部（不按部门过滤） */
const selectedDeptId = ref<string | null>(null)
/** 展开的树节点集合 */
const expandedDepts = ref<Set<string>>(new Set())
/** 用户是否手动动过展开状态（刷新数据后不再自动重置） */
const manualExpanded = ref(false)

/** deptId → 下属子部门数（用于无子部门时不渲染展开箭头） */
const childCountOf = (deptId: string): number => {
  const list = dataSummary.value?.departments || []
  return list.filter((d) => d.parentId === deptId).length
}

function toggleExpand(deptId: string) {
  manualExpanded.value = true
  const next = new Set(expandedDepts.value)
  if (next.has(deptId)) next.delete(deptId)
  else next.add(deptId)
  expandedDepts.value = next
}

function selectDept(deptId: string | null) {
  selectedDeptId.value = deptId
  userDept.value = deptId == null ? '' : deptId
  userPage.value = 1
  refreshUsers()
}

// 放在末尾，避免 immediate 回调在 setup 早期触发时命中未初始化的绑定
watch(() => props.show, (value) => {
  if (value) { loadConfigs(); startPolling() }
  else { stopPolling(); closeData() }
}, { immediate: true })
onUnmounted(() => { stopPolling(); stopLogPolling(); stopSyncPolling() })
</script>

<template>
  <div v-if="visible" class="tool-panel">
    <div class="flex min-h-0 flex-1 flex-col gap-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Button size="sm" :disabled="!auth.loggedIn" @click="openAdd">＋ 新增配置</Button>
          <Button variant="outline" size="sm" @click="loadConfigs(); refreshStatus()">刷新</Button>
        </div>
        <span class="text-xs text-muted-foreground">运行状态每 3 秒自动刷新</span>
      </div>

      <!-- 表格填满剩余高度，仅真实数据超高才内部滚动；sticky 表头/黑白条/分页与资源列表完全一致 -->
      <template v-if="!loading">
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="font-semibold">名称</TableHead>
              <TableHead class="min-w-[140px] font-semibold">监听地址</TableHead>
              <TableHead class="min-w-[90px] font-semibold">状态</TableHead>
              <TableHead class="min-w-[120px] font-semibold">规模</TableHead>
              <TableHead class="min-w-[90px] font-semibold">seed</TableHead>
              <TableHead class="min-w-[90px] font-semibold">创建人</TableHead>
              <TableHead class="min-w-[150px] font-semibold">Base URL</TableHead>
              <TableHead class="min-w-[360px] font-semibold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="row in pagedConfigs" :key="row.id">
              <TableCell class="align-top">
                <div class="font-semibold">{{ row.name }}</div>
                <div v-if="row.description" class="text-xs text-muted-foreground">{{ row.description }}</div>
              </TableCell>
              <TableCell class="align-top font-mono text-xs">{{ row.host }}:{{ row.port }}</TableCell>
              <TableCell class="align-top">
                <div class="flex items-center gap-1.5">
                  <span
                    class="inline-block size-[7px] rounded-full"
                    :class="getStatus(row.id)?.running ? 'bg-green-500' : 'bg-slate-400'"
                  />
                  <span class="text-[13px]">{{ getStatus(row.id)?.running ? '运行中' : '已停止' }}</span>
                  <span v-if="getStatus(row.id)?.running && getStatus(row.id)?.pid" class="text-[11px] text-muted-foreground">
                    pid {{ getStatus(row.id)?.pid }}
                  </span>
                </div>
              </TableCell>
              <TableCell class="align-top text-xs">{{ row.user_count }} 人 / {{ row.dept_count }} 部门 / {{ row.dept_depth }} 层</TableCell>
              <TableCell class="align-top font-mono text-xs">{{ row.seed }}</TableCell>
              <TableCell class="align-top text-xs">{{ row.creator }}</TableCell>
              <TableCell class="align-top">
                <div v-if="baseUrl(row)" class="flex items-center gap-1.5">
                  <span class="font-mono text-xs break-all">{{ baseUrl(row) }}</span>
                  <button
                    type="button"
                    title="复制"
                    class="cursor-pointer text-xs text-muted-foreground opacity-60 hover:text-primary hover:opacity-100"
                    @click="copyText(baseUrl(row))"
                  >⧉</button>
                </div>
                <span v-else class="text-xs text-muted-foreground/60">启动后可用</span>
              </TableCell>
              <TableCell class="align-top">
                <div class="flex flex-nowrap gap-1.5">
                  <Button
                    v-if="!isRunning(row.id)"
                    size="xs"
                    class="bg-green-600 text-white hover:bg-green-700"
                    :disabled="actionLoading[row.id]"
                    @click="handleStart(row)"
                  >启动</Button>
                  <Button
                    v-else
                    variant="destructive"
                    size="xs"
                    :disabled="actionLoading[row.id]"
                    @click="handleStop(row)"
                  >停止</Button>
                  <Button variant="outline" size="xs" :disabled="!canEdit(row)" @click="openEdit(row)">编辑</Button>
                  <Button variant="outline" size="xs" @click="openData(row)">数据</Button>
                  <Button
                    size="xs"
                    class="bg-violet-600 text-white hover:bg-violet-700"
                    :disabled="!isRunning(row.id)"
                    :title="isRunning(row.id) ? '把 Mock 数据一键对接到 FastGPT' : '实例未运行，无法对接'"
                    @click="openSync(row)"
                  >一键对接</Button>
                  <Button variant="outline" size="xs" class="hover:border-red-500 hover:text-red-500" :disabled="!canEdit(row)" @click="handleDelete(row.id)">删除</Button>
                </div>
              </TableCell>
            </TableRow>
            <TableRow v-for="n in serverFillers" :key="'sync-server-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: serverFillerH + 'px' }" aria-hidden="true">
              <TableCell v-for="c in 8" :key="c" class="p-2" />
            </TableRow>
            <TableEmpty v-if="!pagedConfigs.length" :colspan="8" class="table-empty-state text-sm text-muted-foreground">{{ meta.emptyText }}</TableEmpty>
          </TableBody>
        </Table>
          </div>
        </div>
        <LocalPaginationBar :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />
      </template>
      <div v-else class="text-sm text-muted-foreground">加载中…</div>
    </div>

    <!-- ── 新增 / 编辑配置 ── -->
    <Dialog v-model:open="showForm">
      <DialogContent class="mock-config-dialog mock-sync-form">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑' : '新增' }} {{ meta.appTitle }}配置</DialogTitle>
          <DialogDescription class="sr-only">{{ meta.appTitle }}配置表单</DialogDescription>
        </DialogHeader>

        <div class="mock-form-body mock-dingtalk-body">
          <div class="mock-form-section-title">实例信息</div>
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>名称 <span class="text-destructive">*</span></Label>
              <Input v-model="form.name" :placeholder="`如：${meta.label}同步压测-1000人`" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>监听端口</Label>
              <Input
                :model-value="String(form.port)"
                type="number"
                min="1"
                max="65535"
                @update:model-value="(v: any) => (form.port = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">SSO 对接时 Base URL 的端口部分；同一台机上不能与其他实例冲突（企微默认 19006，飞书默认 19007）</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>监听 IP</Label>
              <Input v-model="form.host" placeholder="0.0.0.0" />
              <p class="text-xs text-muted-foreground">填 0.0.0.0 时，界面会给出探测到的内网 IP 供同步程序使用</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>根部门名称</Label>
              <Input v-model="form.root_name" />
              <p class="text-xs text-muted-foreground">组织树的根，所有部门挂在它下面，同步到 FastGPT 后是顶级部门</p>
            </div>
          </div>

          <Separator />
          <div class="mock-form-section-title">组织规模</div>

          <div class="flex flex-col gap-1.5">
            <Label>人员数量</Label>
            <div class="flex flex-wrap items-center gap-1.5">
              <Input
                :model-value="String(form.user_count)"
                type="number"
                min="0"
                :max="MAX_USER_COUNT"
                class="w-[130px]"
                @update:model-value="(v: any) => setUserCount(Number(v) || 0)"
              />
              <Button variant="outline" size="xs" @click="stepUserCount(-10)">-10</Button>
              <Button variant="outline" size="xs" @click="stepUserCount(10)">+10</Button>
              <Button variant="secondary" size="xs" @click="randomUserCount">随机</Button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <Button
                v-for="n in USER_QUICK"
                :key="n"
                size="xs"
                :variant="form.user_count === n ? 'default' : 'secondary'"
                @click="setUserCount(n)"
              >{{ n }}</Button>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>部门数量</Label>
            <div class="flex flex-wrap items-center gap-1.5">
              <Input
                :model-value="String(form.dept_count)"
                type="number"
                min="0"
                class="w-[130px]"
                @update:model-value="(v: any) => (form.dept_count = Number(v) || 0)"
              />
              <Button variant="secondary" size="xs" @click="randomDeptCount">随机</Button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <Button
                v-for="n in DEPT_QUICK"
                :key="n"
                size="xs"
                :variant="form.dept_count === n ? 'default' : 'secondary'"
                @click="setDeptCount(n)"
              >{{ n }}</Button>
            </div>
          </div>

          <div class="mock-form-section-title">组织数据特征</div>
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>部门最大层级（{{ form.dept_depth }}）</Label>
              <input v-model.number="form.dept_depth" type="range" min="1" max="6" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">组织树深度上限；层级越深越考验同步方的父子关系还原</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>一人多部门比例（{{ Math.round(form.multi_dept_ratio * 100) }}%）</Label>
              <input v-model.number="form.multi_dept_ratio" type="range" min="0" max="1" step="0.05" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">按此比例让用户同时归属多个部门，验证 FastGPT 侧是否落到多个部门</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>离职人员比例（{{ Math.round(form.inactive_ratio * 100) }}%）</Label>
              <input v-model.number="form.inactive_ratio" type="range" min="0" max="1" step="0.05" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">按此比例生成离职/停用账号；真实接口不返回离职成员，用于验证同步侧不误报</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>随机种子 seed</Label>
              <div class="flex items-center gap-2">
                <Input
                  :model-value="String(form.seed)"
                  type="number"
                  min="0"
                  class="flex-1"
                  @update:model-value="(v: any) => (form.seed = Number(v) || 0)"
                />
                <Button variant="secondary" @click="randomSeed">随机</Button>
              </div>
              <p class="text-xs text-muted-foreground">同 seed 生成的数据完全一致，问题可复现；换 seed 即换一套数据</p>
            </div>
          </div>

          <Separator />
          <div class="mock-form-section-title">接口行为与凭证</div>

          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>单页条数</Label>
              <Input
                :model-value="String(form.page_size)"
                type="number"
                min="1"
                @update:model-value="(v: any) => (form.page_size = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">列表接口每页默认返回的条数，模拟真实{{ meta.label }}的分页行为</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>单页条数上限</Label>
              <Input
                :model-value="String(form.max_page_size)"
                type="number"
                min="1"
                @update:model-value="(v: any) => (form.max_page_size = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">客户端一次最多能要多少条，超过按上限截断</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>响应延迟 (ms)</Label>
              <Input
                :model-value="String(form.latency_ms)"
                type="number"
                min="0"
                @update:model-value="(v: any) => (form.latency_ms = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">每个接口统一延迟的毫秒数，0=不模拟；用来测同步方的超时与重试</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>错误率（{{ Math.round(form.error_rate * 100) }}%）</Label>
              <input v-model.number="form.error_rate" type="range" min="0" max="1" step="0.05" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">接口按此概率随机返回错误，0=不注入；验证同步方的容错与重试</p>
            </div>
          </div>

          <div class="mock-form-section-title">{{ meta.label }}凭证</div>
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <template v-if="isWecom">
              <div class="flex flex-col gap-1.5">
                <Label>CorpID <span class="text-destructive">*</span></Label>
                <Input v-model="form.corp_id" />
                <p class="text-xs text-muted-foreground">换 token 时的 corpid；一键对接写进 WECOM_CORPID</p>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>AgentID <span class="text-destructive">*</span></Label>
                <Input v-model="form.agent_id" />
                <p class="text-xs text-muted-foreground">应用 agentid；一键对接写进 WECOM_AGENTID</p>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>应用 Secret（AppSecret）<span class="text-destructive">*</span></Label>
                <Input v-model="form.app_secret" />
                <p class="text-xs text-muted-foreground">拉**可见部门**和登录链路用；一键对接写进 WECOM_APP_SECRET</p>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>通讯录同步 Secret <span class="text-destructive">*</span></Label>
                <Input v-model="form.sync_secret" />
                <p class="text-xs text-muted-foreground">拉**全量成员**用，与上面对应的令牌不可对调（对调会 40014/60011）；一键对接写进 WECOM_SYNC_SECRET</p>
              </div>
              <div class="flex flex-col gap-1.5 md:col-span-2">
                <Label>应用可见范围（{{ Math.round(form.visible_ratio * 100) }}%）</Label>
                <input v-model.number="form.visible_ratio" type="range" min="0.1" max="1" step="0.05" class="w-full accent-primary" />
                <p class="text-xs text-muted-foreground">按此比例随机隐藏整棵子树（与真企微按部门授权一致）：不可见部门的成员同步时会被丢弃，用于验证可见范围逻辑</p>
              </div>
            </template>
            <template v-else>
              <div class="flex flex-col gap-1.5">
                <Label>AppID <span class="text-destructive">*</span></Label>
                <Input v-model="form.app_id" />
                <p class="text-xs text-muted-foreground">换 tenant_access_token 用的 app_id；一键对接写进 FEISHU_APP_ID</p>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>AppSecret <span class="text-destructive">*</span></Label>
                <Input v-model="form.app_secret" />
                <p class="text-xs text-muted-foreground">与 AppID 配对；一键对接写进 FEISHU_APP_SECRET</p>
              </div>
              <Alert class="md:col-span-2">
                <AlertDescription>
                  飞书的通讯录接口地址在 sso-service 里写死为 open.feishu.cn，本 Mock 的部门/成员接口仅用于契约对拍；
                  一键对接只接管登录链路（授权页 / code 换 token / 取用户信息）。
                </AlertDescription>
              </Alert>
            </template>
          </div>

          <div class="mock-form-section-title">通用选项</div>
          <div class="flex flex-wrap items-center gap-5">
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none" title="开启后业务接口必须带合法凭证，更接近真实厂商">
              <Checkbox v-model="form.require_token" />
              <span>校验凭证</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none" title="勾选后额外生成边界数据（超长名称、特殊字符、空部门等），验收脏数据场景时开启">
              <Checkbox v-model="form.edge_cases" />
              <span>包含边界用例</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none" title="实例崩溃或后端重启后由平台自动拉起">
              <Checkbox v-model="form.keep_running" />
              <span>保活（后端重启后自动拉起）</span>
            </label>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>备注</Label>
            <Textarea v-model="form.description" :rows="2" placeholder="用途说明，便于团队区分实例" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="showForm = false">取消</Button>
          <Button @click="handleSave">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- ── 本次 Mock 数据 / 接入说明 / 调用留痕 ── -->
    <Sheet v-model:open="showData">
      <SheetContent class="sheet-content-no-scroll min-w-0 w-[min(96vw,1440px)] sm:max-w-[1440px]">
        <SheetHeader>
          <SheetTitle>{{ dataRow?.name ?? '' }} — 数据、接入地址与调用留痕</SheetTitle>
          <SheetDescription class="sr-only">Mock {{ meta.label }}数据与接入信息</SheetDescription>
        </SheetHeader>

        <Tabs v-model="dataTab" class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          <TabsList>
            <TabsTrigger value="data">数据</TabsTrigger>
            <TabsTrigger value="guide">接入说明</TabsTrigger>
            <TabsTrigger value="logs">调用留痕</TabsTrigger>
          </TabsList>

          <!-- 数据 -->
          <TabsContent value="data" class="flex flex-col gap-3">
            <Alert v-if="dataError">
              <AlertDescription>{{ dataError }}</AlertDescription>
            </Alert>

            <div class="rounded-lg border">
              <div class="flex items-center justify-between border-b px-3 py-2">
                <span class="text-sm font-medium">接入地址</span>
                <Badge :variant="dataSummary?.running ? 'default' : 'secondary'" class="font-normal">
                  {{ dataSummary?.running ? '运行中' : '未运行' }}
                </Badge>
              </div>
              <div class="grid grid-cols-1 gap-x-4 gap-y-2 p-3 text-sm sm:grid-cols-2">
                <div class="flex gap-2">
                  <span class="w-24 shrink-0 text-muted-foreground">实例</span>
                  <span class="min-w-0 break-all">{{ dataSummary?.instance || dataRow?.name }}</span>
                </div>
                <div class="flex gap-2">
                  <span class="w-24 shrink-0 text-muted-foreground">seed</span>
                  <span>{{ dataSummary?.seed ?? dataRow?.seed }}</span>
                </div>
                <div class="flex gap-2 sm:col-span-2">
                  <span class="w-24 shrink-0 text-muted-foreground">Base URL</span>
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span class="break-all font-mono">{{ baseUrl(dataRow as SyncConfig) || '启动后可用' }}</span>
                    <Button
                      size="xs"
                      variant="secondary"
                      :disabled="!baseUrl(dataRow as SyncConfig)"
                      @click="copyText(baseUrl(dataRow as SyncConfig))"
                    >复制</Button>
                  </div>
                </div>
                <div class="flex gap-2 sm:col-span-2">
                  <span class="w-24 shrink-0 text-muted-foreground">生成时间</span>
                  <span class="min-w-0 break-all">{{ dataSummary?.generated_at || '-' }}</span>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <Badge v-for="[k, v] in countEntries" :key="k" variant="secondary" class="font-normal">
                {{ countLabel(k) }}：{{ v }}
              </Badge>
            </div>

            <!-- 预期同步结果：直接告诉验收者「同步完应该是什么样」 -->
            <div v-if="dataSummary?.expected" class="rounded-lg border">
              <div class="border-b px-3 py-2 text-sm font-medium">预期同步结果</div>
              <div class="grid grid-cols-1 gap-x-4 gap-y-1.5 p-3 text-sm sm:grid-cols-2">
                <div class="flex gap-2">
                  <span class="w-28 shrink-0 text-muted-foreground">部门 / 人员</span>
                  <span>{{ dataSummary.expected.orgs ?? '-' }} / {{ dataSummary.expected.users ?? '-' }}</span>
                </div>
                <div class="flex gap-2">
                  <span class="w-28 shrink-0 text-muted-foreground">登录名前缀</span>
                  <span class="font-mono text-xs">{{ dataSummary.expected.username_prefix || '-' }}</span>
                </div>
                <div class="flex gap-2 sm:col-span-2">
                  <span class="w-28 shrink-0 text-muted-foreground">隐藏部门</span>
                  <span class="min-w-0 break-all font-mono text-xs">
                    {{ (dataSummary.expected.hidden_org_ids || []).join('、') || '无' }}
                  </span>
                </div>
                <div class="flex gap-2 sm:col-span-2">
                  <span class="w-28 shrink-0 text-muted-foreground">丢弃人员</span>
                  <span class="min-w-0 break-all font-mono text-xs">
                    {{ (dataSummary.expected.dropped_user_ids || []).join('、') || '无' }}
                  </span>
                </div>
                <div class="flex gap-2 sm:col-span-2 text-xs text-muted-foreground">
                  <span class="w-28 shrink-0">memberName</span>
                  <span class="min-w-0">{{ dataSummary.expected.member_name_note }}</span>
                </div>
              </div>
            </div>

            <div class="grid min-w-0 grid-cols-1 items-start gap-3 md:grid-cols-[240px_minmax(0,1fr)]">
              <!-- 左：部门树（点击筛选右侧人员） -->
              <div class="min-w-0 rounded-lg border">
                <div class="flex items-center justify-between border-b px-3 py-2">
                  <span class="text-sm font-medium">部门树</span>
                  <span class="text-xs text-muted-foreground">点击筛选</span>
                </div>
                <!-- 与右侧人员列表同高：固定为一页 20 行的表格区域高度，超出内部滚动 -->
                <div class="panel-rows-fixed p-2" style="--table-rows: 20">
                  <button
                    type="button"
                    class="mb-1 flex w-full items-center gap-1.5 rounded px-2 py-1 text-sm hover:bg-muted"
                    :class="selectedDeptId === null ? 'bg-muted font-medium' : ''"
                    @click="selectDept(null)"
                  >
                    <span>全部</span>
                    <span class="ml-auto text-xs text-muted-foreground">{{ dataSummary?.counts?.users ?? '' }}</span>
                  </button>
                  <div v-if="deptRows.length" class="flex flex-col">
                    <div
                      v-for="d in deptRows"
                      :key="d.deptId"
                      class="flex items-center gap-1 rounded py-0.5 text-sm hover:bg-muted"
                      :style="{ paddingLeft: `${8 + d.depth * 14}px` }"
                    >
                      <button
                        v-if="childCountOf(d.deptId) > 0"
                        type="button"
                        class="flex size-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground"
                        :title="expandedDepts.has(d.deptId) ? '收起' : '展开'"
                        @click.stop="toggleExpand(d.deptId)"
                      >
                        {{ expandedDepts.has(d.deptId) ? '▾' : '▸' }}
                      </button>
                      <span v-else class="inline-block size-4 shrink-0" />
                      <button
                        type="button"
                        class="min-w-0 flex-1 cursor-pointer truncate text-left"
                        :class="[
                          selectedDeptId === d.deptId ? 'font-medium text-primary' : '',
                          d.visible === false ? 'text-muted-foreground line-through' : '',
                        ]"
                        :title="d.visible === false ? '不在应用可见范围，同步时看不到' : d.name"
                        @click="selectDept(d.deptId)"
                      >
                        {{ d.name }}
                      </button>
                      <span class="shrink-0 text-xs text-muted-foreground">{{ d.total }}</span>
                    </div>
                  </div>
                  <div v-else class="py-6 text-center text-xs text-muted-foreground">暂无部门数据</div>
                </div>
              </div>

              <!-- 右：选中部门的人员列表 -->
              <div class="rounded-lg border">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                  <span class="text-sm font-medium">
                    人员列表
                    <span v-if="selectedDeptId !== null" class="ml-1 text-xs font-normal text-muted-foreground">
                      （{{ deptRows.find(d => d.deptId === selectedDeptId)?.name || `部门 ${selectedDeptId}` }}）
                    </span>
                  </span>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <Input
                      v-model="userKeyword"
                      placeholder="搜索姓名 / 手机 / 登录名"
                      class="h-8 w-[180px]"
                      @keyup.enter="searchUsers"
                    />
                    <Button variant="secondary" size="sm" @click="searchUsers">搜索</Button>
                  </div>
                </div>
                <!-- 表体高度固定为一页 20 行：空数据/不足一页也不塌陷，真实数据超高才在区域内滚动 -->
                <div class="table-rows-fixed" style="--table-rows: 20">
                  <Table class="table-fixed">
                    <TableHeader class="sticky top-0 z-10">
                      <TableRow class="bg-muted hover:bg-muted">
                        <TableHead class="w-[110px] font-semibold">姓名</TableHead>
                        <TableHead class="w-[160px] font-semibold">登录名</TableHead>
                        <TableHead class="w-[110px] font-semibold">userId</TableHead>
                        <TableHead class="w-[115px] font-semibold">手机</TableHead>
                        <TableHead class="w-[220px] font-semibold">部门</TableHead>
                        <TableHead class="w-[70px] font-semibold">同步</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow v-for="u in users" :key="u.userId">
                        <TableCell class="text-xs"><span class="block truncate" :title="u.name">{{ u.name }}</span></TableCell>
                        <TableCell class="font-mono text-[11px]"><span class="block truncate" :title="u.username">{{ u.username }}</span></TableCell>
                        <TableCell class="font-mono text-[11px]"><span class="block truncate" :title="u.userId">{{ u.userId }}</span></TableCell>
                        <TableCell class="text-xs"><span class="block truncate" :title="u.mobile">{{ u.mobile }}</span></TableCell>
                        <TableCell class="text-xs"><span class="block truncate" :title="(u.deptNames || []).join('、')">{{ (u.deptNames || []).join('、') || '-' }}</span></TableCell>
                        <TableCell class="text-xs" :class="u.will_sync ? '' : 'text-muted-foreground'">{{ u.will_sync ? '会同步' : '被丢弃' }}</TableCell>
                      </TableRow>
                      <TableRow v-for="n in userFillers" :key="'sync-filler-' + n" data-fill="1" class="pointer-events-none" aria-hidden="true"><TableCell v-for="c in 6" :key="c" class="p-2" /></TableRow>
                      <TableEmpty v-if="!users.length" :colspan="6" class="text-xs text-muted-foreground">
                        {{ selectedDeptId !== null ? '该部门下没有人员' : '暂无人员' }}
                      </TableEmpty>
                    </TableBody>
                  </Table>
                </div>
                <LocalPaginationBar :total="userTotal" :page="userPage" :page-size="userSize" @update:page="gotoPage" @update:page-size="setUserSize" />
              </div>
            </div>

            <Alert v-for="n in (dataSummary?.protocol_notes || [])" :key="n">
              <AlertDescription>{{ n }}</AlertDescription>
            </Alert>
          </TabsContent>

          <!-- 接入说明 -->
          <TabsContent value="guide" class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <Button size="sm" :disabled="guideLoading" @click="loadGuide">
                {{ guide ? '重新生成' : '生成接入说明' }}
              </Button>
              <span class="text-xs text-muted-foreground">平台只生成可复制文本，执行由人在被测环境完成</span>
            </div>

            <template v-if="guide">
              <Alert v-for="w in guide.warnings" :key="w">
                <AlertDescription>{{ w }}</AlertDescription>
              </Alert>

              <div class="rounded-lg border">
                <div class="flex items-center justify-between border-b px-3 py-2">
                  <span class="text-sm font-medium">替换规则</span>
                  <Button size="xs" variant="secondary" @click="copyText(guide.replace_hint)">复制</Button>
                </div>
                <pre class="overflow-auto bg-muted/40 p-3 text-xs"><code>{{ guide.replace_hint }}</code></pre>
              </div>

              <div class="rounded-lg border">
                <div class="flex items-center justify-between border-b px-3 py-2">
                  <span class="text-sm font-medium">{{ meta.tokenLabel }}</span>
                  <Button size="xs" variant="secondary" @click="copyText(guide.token_curl)">复制</Button>
                </div>
                <pre class="overflow-auto bg-muted/40 p-3 text-xs"><code>{{ guide.token_curl }}</code></pre>
              </div>

              <div class="rounded-lg border">
                <div class="border-b px-3 py-2 text-sm font-medium">接口清单</div>
                <div class="table-rows-fixed" style="--table-rows: 8">
                  <Table>
                    <TableHeader>
                      <TableRow class="bg-muted hover:bg-muted">
                        <TableHead class="min-w-[160px] font-semibold">名称</TableHead>
                        <TableHead class="min-w-[70px] font-semibold">方法</TableHead>
                        <TableHead class="min-w-[240px] font-semibold">路径</TableHead>
                        <TableHead class="min-w-[240px] font-semibold">说明</TableHead>
                        <TableHead class="min-w-[80px] font-semibold">curl</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow v-for="(a, i) in apis" :key="`${a.path}${a.method}-${i}`">
                        <TableCell class="text-xs">{{ a.name }}</TableCell>
                        <TableCell class="text-xs">{{ a.method }}</TableCell>
                        <TableCell class="font-mono text-[11px] break-all">{{ a.path }}</TableCell>
                        <TableCell class="text-xs">{{ a.note || '-' }}</TableCell>
                        <TableCell>
                          <Button variant="outline" size="xs" @click="copyText(a.curl)">复制</Button>
                        </TableCell>
                      </TableRow>
                      <TableEmpty v-if="!apis.length" :colspan="5" class="text-xs text-muted-foreground">暂无接口</TableEmpty>
                    </TableBody>
                  </Table>
                </div>
              </div>

              <Alert v-for="n in guide.scope_notes" :key="n">
                <AlertDescription>{{ n }}</AlertDescription>
              </Alert>
            </template>
            <div v-else class="py-8 text-center text-sm text-muted-foreground">点击「生成接入说明」产出可复制的接入文本</div>
          </TabsContent>

          <!-- 调用留痕 -->
          <TabsContent value="logs" class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <Badge :variant="logRunning ? 'default' : 'secondary'" class="font-normal">
                {{ logRunning ? '实例运行中' : '实例未运行' }}
              </Badge>
              <Badge v-for="[k, v] in logCountEntries" :key="k" variant="secondary" class="font-normal">{{ k }}：{{ v }}</Badge>
              <Button size="xs" variant="secondary" @click="refreshLogs">刷新</Button>
            </div>
            <Alert v-if="logMessage">
              <AlertDescription>{{ logMessage }}</AlertDescription>
            </Alert>
            <div class="table-rows-fixed rounded-lg border" style="--table-rows: 10">
              <Table>
                <TableHeader>
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="min-w-[110px] font-semibold">时间</TableHead>
                    <TableHead class="min-w-[170px] font-semibold">接口</TableHead>
                    <TableHead class="min-w-[70px] font-semibold">方法</TableHead>
                    <TableHead class="min-w-[240px] font-semibold">路径</TableHead>
                    <TableHead class="min-w-[160px] font-semibold">参数</TableHead>
                    <TableHead class="min-w-[70px] font-semibold">状态</TableHead>
                    <TableHead class="min-w-[70px] font-semibold">条数</TableHead>
                    <TableHead class="min-w-[80px] font-semibold">耗时</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="(r, i) in logs" :key="`${r.ts}-${i}`">
                    <TableCell class="text-xs">{{ String(r.ts || '').slice(11, 19) }}</TableCell>
                    <TableCell class="text-xs">{{ r.api }}</TableCell>
                    <TableCell class="text-xs">{{ r.method }}</TableCell>
                    <TableCell class="font-mono text-[11px] break-all">{{ r.path }}</TableCell>
                    <TableCell class="text-[11px] text-muted-foreground">{{ r.params || '-' }}</TableCell>
                    <TableCell class="text-xs">{{ r.status }}</TableCell>
                    <TableCell class="text-xs">{{ r.count == null ? '-' : String(r.count) }}</TableCell>
                    <TableCell class="text-xs">{{ r.duration_ms }} ms</TableCell>
                  </TableRow>
                  <TableEmpty v-if="!logs.length" :colspan="8" class="text-xs text-muted-foreground">同步程序还没有调用任何接口</TableEmpty>
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        </Tabs>

        <SheetFooter>
          <Button variant="outline" @click="closeData">关闭</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>

    <!-- ── 一键对接 FastGPT：目标环境 + 同步频率 + 实时日志 ── -->
    <Dialog v-model:open="syncShow">
      <DialogContent class="max-h-[92vh] overflow-y-auto sm:max-w-[880px]">
        <DialogHeader>
          <DialogTitle>一键对接 FastGPT — {{ syncRow?.name }}</DialogTitle>
          <DialogDescription>{{ meta.syncDesc }}</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3.5">
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>目标 FastGPT 环境 <span class="text-destructive">*</span></Label>
              <Select :model-value="syncEnvId == null ? '' : String(syncEnvId)" @update:model-value="(v: any) => (syncEnvId = Number(v))">
                <SelectTrigger><SelectValue placeholder="选择要对接的环境" /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="e in envOptions" :key="e.id" :value="String(e.id)">
                    {{ e.env_ip }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>同步频率</Label>
              <Select :model-value="String(syncInterval)" @update:model-value="(v: any) => (syncInterval = Number(v))">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="o in SYNC_FREQ_OPTIONS" :key="o.value" :value="String(o.value)">{{ o.label }}</SelectItem>
                </SelectContent>
              </Select>
              <p class="text-xs text-muted-foreground">非「仅手动」时按频率自动同步（可在配置编辑里开关）</p>
            </div>
          </div>

          <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
            <Checkbox v-model="syncEnabled" />
            <span>启用定时同步（按上面频率自动执行）</span>
          </label>

          <div class="rounded-lg border">
            <div class="flex items-center justify-between border-b px-3 py-2">
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium">对接日志</span>
                <Badge v-if="syncRunning" variant="default" class="font-normal">执行中…</Badge>
                <Badge v-else-if="syncLast?.success === true" variant="secondary" class="font-normal">上次成功 {{ syncLast.at.slice(11, 19) }}</Badge>
                <Badge v-else-if="syncLast?.success === false" variant="destructive" class="font-normal">上次失败</Badge>
              </div>
              <Button size="xs" variant="secondary" :disabled="syncSubmitting" @click="submitSync">
                {{ syncSubmitting ? '启动中…' : '立即对接' }}
              </Button>
            </div>
            <div class="max-h-[300px] min-h-[120px] overflow-auto bg-slate-950/95 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
              <div v-if="!syncEntries.length" class="text-slate-500">等待任务启动…</div>
              <div v-for="(e, i) in syncEntries" :key="i" :class="syncLevelClass(e.level)">
                <span class="text-slate-500">{{ e.ts.slice(11, 19) }}</span>
                {{ e.message }}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="closeSync">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
