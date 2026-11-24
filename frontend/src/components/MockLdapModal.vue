<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startLdapServer, stopLdapServer, getAllLdapStatus, getLdapLog, getLdapData,
  getLdapChecklist, getFastGPTEnvOptions,
  applyLdapFastGPTAsync, getLdapSyncLog,
  type LdapStatus, type LdapLogEntry, type LdapDataSummary, type LdapChecklist,
  type LdapMembershipMode, type SyncLogEntry, type SyncLogState,
} from '../api/mock_ldap'
import { applyLdapToFastgpt } from '../api/probes'
import { waitForTask } from '../api/tasks'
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
  Accordion, AccordionItem, AccordionTrigger, AccordionContent,
} from '@/components/ui/accordion'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty,
} from '@/components/ui/table'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

interface LdapConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  keep_running: boolean
  base_dn: string
  bind_dn: string
  bind_password: string
  user_count: number
  org_count: number
  org_depth: number
  seed: number
  edge_cases: boolean
  multi_dept_ratio: number
  inactive_ratio: number
  latency_ms: number
  error_rate: number
  enable_tls: boolean
  sync_enabled: boolean
  sync_interval_minutes: number
  sync_env_id: number | null
  sync_mode: string
  creator: string
}

const configs = ref<LdapConfig[]>([])
const loading = ref(false)
const statusMap = ref<Record<string, LdapStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 服务器配置表对齐资源列表：本地分页（默认每页 20，可选 10/20/50）+ 视口空白行填充，仅真实数据超高才内部滚动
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
  return {
    name: '', host: '0.0.0.0', port: 19004, description: '', keep_running: true,
    base_dn: 'dc=example,dc=com', bind_dn: 'cn=fastgpt-sync,dc=example,dc=com', bind_password: '',
    user_count: 20, org_count: 0, org_depth: 3, seed: 20260930, edge_cases: true,
    multi_dept_ratio: 0.1, inactive_ratio: 0.05, latency_ms: 0, error_rate: 0,
    enable_tls: false,
    sync_enabled: false, sync_interval_minutes: 0, sync_env_id: null as number | null,
    sync_mode: 'user_attribute',
  }
}

// 这些值在启动时通过 argv 交给实例；仅改名称、备注和保活开关不需要打断已有连接。
const RUNTIME_FIELDS: (keyof LdapConfig)[] = [
  'host', 'port', 'base_dn', 'bind_dn', 'bind_password', 'user_count', 'org_count',
  'org_depth', 'seed', 'edge_cases', 'enable_tls',
]

function runtimeChanged(prev: LdapConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

const MAX_USER_COUNT = 100000
const USER_QUICK = [2, 10, 50, 200, 1000, 5000, 100000]
const ORG_QUICK = [0, 1, 3, 10, 30, 100]
function setUserCount(value: number) { form.value.user_count = Math.min(MAX_USER_COUNT, Math.max(0, value)) }
function setOrgCount(value: number) { form.value.org_count = Math.max(0, value) }
function randomSeed() { form.value.seed = Math.floor(Math.random() * 99999999) }

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_ldaps', { headers: { Authorization: `Bearer ${token || ''}` } })
    if (res.ok) configs.value = await res.json()
  } finally { loading.value = false }
}

async function refreshStatus() {
  try { statusMap.value = await getAllLdapStatus() } catch { /* 轮询失败不遮住已有配置 */ }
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
function openEdit(row: LdapConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name, host: row.host, port: row.port, description: row.description,
    keep_running: !!row.keep_running, base_dn: row.base_dn, bind_dn: row.bind_dn,
    bind_password: row.bind_password || '', user_count: row.user_count, org_count: row.org_count,
    org_depth: row.org_depth, seed: row.seed, edge_cases: !!row.edge_cases,
    multi_dept_ratio: row.multi_dept_ratio ?? 0.1, inactive_ratio: row.inactive_ratio ?? 0.05,
    latency_ms: row.latency_ms ?? 0, error_rate: row.error_rate ?? 0,
    enable_tls: !!row.enable_tls,
    sync_enabled: !!row.sync_enabled, sync_interval_minutes: row.sync_interval_minutes ?? 0,
    sync_env_id: row.sync_env_id ?? null, sync_mode: row.sync_mode || 'user_attribute',
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写 IP 地址'); return }
  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const restartNeeded = !!prev && isRunning(editing!) && runtimeChanged(prev, form.value)
  const token = localStorage.getItem('token')
  try {
    const res = await fetch(editing != null ? `/api/mock_ldaps/${editing}` : '/api/mock_ldaps', {
      method: editing != null ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      // 后端的 DN、规模和 host:port 校验信息比前端自行翻译更准确，原样展示。
      notifyError(data.detail || '保存失败')
      return
    }
    showForm.value = false
    notifySuccess(editing != null ? '配置已保存' : '配置已新增')
    if (restartNeeded && editing != null) {
      try { await stopLdapServer(editing); await startLdapServer(editing) }
      catch (e: any) { notifyError('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e)) }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { notifyError(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  confirmAction('确认删除此 Mock LDAP 配置？', async () => {
    try {
      const token = localStorage.getItem('token')
      await fetch(`/api/mock_ldaps/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token || ''}` } })
      await loadConfigs()
      notifySuccess('已删除')
    } catch (e: any) { notifyError(e.message || '删除失败') }
  }, '删除确认')
}
async function handleStart(row: LdapConfig) {
  actionLoading.value[row.id] = true
  try { await startLdapServer(row.id); await refreshStatus(); notifySuccess('实例已启动') }
  catch (e: any) { notifyError(e?.response?.data?.detail || e?.message || '启动失败') }
  finally { actionLoading.value[row.id] = false }
}
async function handleStop(row: LdapConfig) {
  actionLoading.value[row.id] = true
  try { await stopLdapServer(row.id); await refreshStatus(); notifySuccess('实例已停止') }
  catch (e: any) { notifyError(e?.response?.data?.detail || e?.message || '停止失败') }
  finally { actionLoading.value[row.id] = false }
}
function isRunning(id: number) { return !!statusMap.value[String(id)]?.running }
function getStatus(id: number) { return statusMap.value[String(id)] }
function canEdit(row: LdapConfig) {
  return auth.role === 'root' || auth.role === 'admin' || row.creator === auth.name
}
function ldapUrl(row: LdapConfig) {
  const st = getStatus(row.id)
  if (!st?.running || !st.ip) return ''
  return st.ldap_url || `${st.scheme || (row.enable_tls ? 'ldaps' : 'ldap')}://${st.ip}:${st.port || row.port}`
}

// 两组计数的键都是后端直接给的机器名。它们正是"要不要接着往下做"的依据，
// 显示原始 snake_case（orgs_real / entries_skipped）等于让人自己猜。
// 两份字典而不是一份：同名键在两处含义不同（快照的 users=目录里的用户，
// 预览的 users=预计导入成 FastGPT 用户），合并会写出一个骗人的标签。
const DATA_COUNT_LABELS: Record<string, string> = {
  users: '目录用户', users_importable: '可导入用户', users_without_department: '无部门用户',
  departments: '部门', department_depth_max: '最大层级', department_max_users: '最大部门人数',
  groups: '组', groups_without_member: '空组',
  directory_entries: '骨架条目', total_entries: '条目总数',
}
const PREVIEW_COUNT_LABELS: Record<string, string> = {
  ldap_org_entries: 'LDAP 部门条目', orgs: 'FastGPT 部门', orgs_real: '实际部门',
  virtual_root: '虚拟根', org_depth: '原始层级', fastgpt_depth: 'FastGPT 层级',
  ldap_user_entries: 'LDAP 用户条目', users: '导入用户',
  users_without_org: '无部门用户', memberships: '成员归属',
  entries_skipped: '被跳过', membership_unresolved: '归属未匹配',
}
function dataCountLabel(key: string) { return DATA_COUNT_LABELS[key] || key }
function previewCountLabel(key: string) { return PREVIEW_COUNT_LABELS[key] || key }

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

// ── 目录快照与人工接入清单（并入「数据」抽屉） ──
const connectionRow = ref<LdapConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LdapLogEntry[]>([])
const counts = ref<Record<string, number>>({})
const logMessage = ref('')
const dataSummary = ref<LdapDataSummary | null>(null)
const checklist = ref<LdapChecklist | null>(null)
const checklistLoading = ref(false)
const envOptions = ref<Array<{ id: number; env_ip: string }>>([])
const checklistMode = ref<LdapMembershipMode>('user_attribute')
const checklistEnvId = ref<number | null>(null)
const checklistImage = ref('')

const membershipModes: Array<{ value: LdapMembershipMode; label: string }> = [
  { value: 'user_attribute', label: '用户属性（部门=OU，用户的 ou 列出部门名）' },
  { value: 'group_member_dn', label: '组（部门=组，组的 member 是成员 DN）' },
  { value: 'user_member_of', label: '用户组（部门=组，用户的 memberOf 列出组 DN）' },
  { value: 'posix_member_uid', label: 'POSIX（部门=组，组的 memberUid 是用户名）' },
]

const modeOptions = computed(() => membershipModes.map((m) => ({ label: m.label, value: m.value })))
const envSelectOptions = computed(() => [
  { label: '不指定（仅生成文本）', value: 0 },
  ...envOptions.value.map((o) => ({ label: o.env_ip, value: o.id })),
])
const dataCountEntries = computed(() => Object.entries(dataSummary.value?.counts || {}))
const previewCountEntries = computed(() => Object.entries(checklist.value?.preview?.counts || {}))
const logCountEntries = computed(() => Object.entries(counts.value))

/** 部门快照：后端字段随版本变化，模板里按需取用 */
const departments = computed<any[]>(() => (dataSummary.value as any)?.departments || [])

// ── 人员列表分页：与资源列表同款分页条（默认每页 20，可选 10/20/50），详见下方 userPg ──

// ── 「数据」右侧抽屉：目录数据 / 快照 / 接入清单 / 协议留痕 ──
const showData = ref(false)
const dataTab = ref('data')
const dataRowId = ref<number | null>(null)
/** 选中的部门 DN；null = 全部 */
const selectedDeptDn = ref<string | null>(null)
const expandedDns = ref<Set<string>>(new Set())

/** dept_dns 含选中部门 DN（含子树）的用户 */
const dataUsers = computed<any[]>(() => {
  const list = (dataSummary.value as any)?.users || []
  if (selectedDeptDn.value == null) return list
  return list.filter((u: any) => (u.dept_dns || []).some((dn: string) =>
    dn === selectedDeptDn.value || dn.endsWith(',' + selectedDeptDn.value)))
})
// 人员表分页统一走 useLocalPaging：页码越界自动收拢，分页条与资源列表完全一致
const userPg = useLocalPaging(dataUsers)
const pagedDataUsers = computed(() => userPg.pageSlice(dataUsers.value))
// 不足一页时用空白表格行补齐到每页行数；无数据时不补空白行（交给空状态提示）
const ldapUserFillers = computed(() => (pagedDataUsers.value.length
  ? userPg.pageSize.value - pagedDataUsers.value.length
  : 0))

/** LDAP 部门树：org_entries 带 parent_dn，直接建树 */
const ldapDeptTree = computed<any[]>(() => {
  const list = departments.value.filter((d) => d.dn)
  const byDn = new Map<string, any>()
  list.forEach((d) => byDn.set(d.dn, { ...d, children: [] as any[] }))
  const roots: any[] = []
  byDn.forEach((node) => {
    const parent = byDn.get(node.parent_dn || '')
    if (parent && node.dn !== node.parent_dn) parent.children.push(node)
    else roots.push(node)
  })
  const sortRec = (nodes: any[]) => {
    nodes.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'))
    nodes.forEach(n => sortRec(n.children))
  }
  sortRec(roots)
  return roots
})

/** 树摊平渲染；只展开 expandedDns 里的节点 */
const ldapDeptRows = computed(() => {
  const rows: Array<{ dn: string; name: string; depth: number; user_count: number; hasChildren: boolean }> = []
  const walk = (nodes: any[], depth: number) => {
    nodes.forEach((n) => {
      rows.push({ dn: n.dn, name: n.name, depth, user_count: n.user_count ?? 0, hasChildren: n.children?.length > 0 })
      if (n.children?.length && expandedDns.value.has(n.dn)) walk(n.children, depth + 1)
    })
  }
  walk(ldapDeptTree.value, 0)
  return rows
})

function toggleLdapExpand(dn: string) {
  const next = new Set(expandedDns.value)
  if (next.has(dn)) next.delete(dn)
  else next.add(dn)
  expandedDns.value = next
}

function selectLdapDept(dn: string | null) {
  selectedDeptDn.value = dn
  userPg.setPage(1)
}

function openData(row: LdapConfig) {
  // 抽屉内同时承载：目录数据 / 目录快照 / 接入清单 / 协议留痕
  connectionRow.value = row
  dataRowId.value = row.id
  dataTab.value = 'data'
  selectedDeptDn.value = null
  userPg.setPage(1)
  expandedDns.value = new Set()
  checklist.value = null
  showData.value = true
  if (!envOptions.value.length) {
    getFastGPTEnvOptions().then(o => (envOptions.value = o)).catch(() => {})
  }
  refreshLogs()
  refreshData()
  refreshDataFor(row.id)
  startLogPolling()
}

function closeData() {
  showData.value = false
  dataRowId.value = null
  connectionRow.value = null
  checklist.value = null
  stopLogPolling()
}

/** 边界用例徽标的悬停说明：从快照的 edge_cases 里按 kind 取 note */
function edgeNote(kind: string): string {
  const list = (dataSummary.value as any)?.edge_cases || []
  const hit = list.find((e: any) => (e?.kind || e) === kind)
  return hit?.note || 'FastGPT 成员名取 displayName（上限 20 字，超限回落为用户名）；联系方式取 mail'
}

/** 独立数据弹窗读取快照（不影响连接弹窗里的 dataSummary） */
async function refreshDataFor(configId: number) {
  dataSummary.value = null
  userPg.setPage(1)
  try { dataSummary.value = await getLdapData(configId) }
  catch (e: any) { dataSummary.value = { running: false, message: e?.response?.data?.detail || '读取目录快照失败' } }
}
/** 接入清单里的 LDAP_* 环境变量行 */
const envRows = computed<any[]>(() => (checklist.value as any)?.ldap?.env || [])
function startLogPolling() {
  if (logPollTimer) return
  logPollTimer = setInterval(refreshLogs, 3000)
}
function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null }
}
async function refreshLogs() {
  if (!connectionRow.value) return
  try {
    const result = await getLdapLog(connectionRow.value.id)
    logs.value = result.entries || []
    counts.value = result.counts || {}
    logRunning.value = result.running
    logMessage.value = result.message || ''
  } catch (e: any) { logMessage.value = e?.response?.data?.detail || e?.message || '读取日志失败' }
}
async function refreshData() {
  if (!connectionRow.value) return
  try { dataSummary.value = await getLdapData(connectionRow.value.id) }
  catch (e: any) { dataSummary.value = { running: false, message: e?.response?.data?.detail || '读取目录快照失败' } }
}
async function generateChecklist() {
  if (!connectionRow.value) return
  checklistLoading.value = true
  try {
    checklist.value = await getLdapChecklist(connectionRow.value.id, checklistMode.value, checklistEnvId.value, checklistImage.value)
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || e?.message || '生成清单失败')
  } finally { checklistLoading.value = false }
}

// ── 一键对接 FastGPT ──
const applyLoading = ref(false)
const applyResult = ref<{ ok: boolean; text: string } | null>(null)

async function applyToFastgpt() {
  if (!connectionRow.value || checklistEnvId.value === null) return
  applyLoading.value = true
  applyResult.value = null
  try {
    // 后台任务：提交后立刻返回，执行日志统一在右下角「操作审计」看
    const started = await applyLdapToFastgpt(connectionRow.value.id, {
      env_id: checklistEnvId.value,
      mode: checklistMode.value,
      sso_image: checklistImage.value || undefined,
    })
    notifySuccess('LDAP 对接已提交，进度和日志见右下角「操作审计」')
    applyResult.value = { ok: true, text: '任务已提交；执行进度与完整日志见右下角「操作审计」。' }
    // 后台等结果，只用来补完成提示，不再占住界面
    void waitForTask(started.task_id)
      .then((task) => {
        if (task.status === 'success') notifySuccess('LDAP 配置已应用到目标环境')
        else notifyError(task.error || task.message || '一键对接失败，日志见右下角「操作审计」')
      })
      .catch(() => { /* 网络抖动不影响任务本身 */ })
  } catch (e: any) {
    const detail = e?.response?.data?.detail || e?.message || '一键对接失败'
    applyResult.value = { ok: false, text: typeof detail === 'string' ? detail : '一键对接失败' }
    notifyError(typeof detail === 'string' ? detail : '一键对接失败')
  } finally { applyLoading.value = false }
}

// ── 一键对接（异步 + 实时日志）与同步频率 ──
const syncShow = ref(false)
const syncRow = ref<LdapConfig | null>(null)
const syncEnvId = ref<number | null>(null)
const syncMode = ref<LdapMembershipMode>('user_attribute')
const syncSubmitting = ref(false)
const syncEntries = ref<SyncLogEntry[]>([])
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

function openSync(row: LdapConfig) {
  syncRow.value = row
  syncEnvId.value = row.sync_env_id ?? null
  syncMode.value = (row.sync_mode as LdapMembershipMode) || 'user_attribute'
  syncInterval.value = row.sync_interval_minutes ?? 0
  syncEnabled.value = !!row.sync_enabled
  syncEntries.value = []
  syncLast.value = null
  syncRunning.value = false
  syncShow.value = true
  if (!envOptions.value.length) {
    getFastGPTEnvOptions().then(o => (envOptions.value = o)).catch(() => {})
  }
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
    const st = await getLdapSyncLog(syncRow.value.id)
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
    // 先把频率配置落库（后端会重调度定时任务），再触发一次手动对接
    const token = localStorage.getItem('token')
    await fetch(`/api/mock_ldaps/${syncRow.value.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify({ ...syncRow.value, sync_enabled: syncEnabled.value,
        sync_interval_minutes: syncInterval.value, sync_env_id: syncEnvId.value,
        sync_mode: syncMode.value }),
    })
    await applyLdapFastGPTAsync(syncRow.value.id, {
      env_id: syncEnvId.value, mode: syncMode.value,
      sso_image: checklistImage.value || undefined,
    })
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

// 放在末尾，避免 immediate 回调在 setup 早期触发时命中未初始化的绑定
watch(() => props.show, (value) => {
  if (value) { loadConfigs(); startPolling() }
  else { stopPolling(); stopLogPolling() }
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
        <span class="text-xs text-muted-foreground">实例把 LDAP 与 HTTP 控制面放在同一端口，「端口通」即「能连 LDAP」</span>
      </div>

      <!-- 表格填满剩余高度，仅真实数据超高才内部滚动；sticky 表头/黑白条/分页与资源列表完全一致 -->
      <template v-if="!loading">
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="font-semibold">名称</TableHead>
              <TableHead class="min-w-[130px] font-semibold">监听地址</TableHead>
              <TableHead class="min-w-[90px] font-semibold">状态</TableHead>
              <TableHead class="min-w-[120px] font-semibold">规模</TableHead>
              <TableHead class="min-w-[130px] font-semibold">Base DN</TableHead>
              <TableHead class="min-w-[90px] font-semibold">创建人</TableHead>
              <TableHead class="min-w-[150px] font-semibold">LDAP URL</TableHead>
              <TableHead class="min-w-[340px] font-semibold">操作</TableHead>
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
              <TableCell class="align-top text-xs">{{ row.user_count }} 用户 / {{ row.org_count }} 组织 / {{ row.org_depth }} 层</TableCell>
              <TableCell class="align-top font-mono text-xs break-all">{{ row.base_dn }}</TableCell>
              <TableCell class="align-top text-xs">{{ row.creator }}</TableCell>
              <TableCell class="align-top">
                <div v-if="ldapUrl(row)" class="flex items-center gap-1.5">
                  <span class="font-mono text-xs break-all">{{ ldapUrl(row) }}</span>
                  <button
                    type="button"
                    title="复制"
                    class="cursor-pointer text-xs text-muted-foreground opacity-60 hover:text-primary hover:opacity-100"
                    @click="copyText(ldapUrl(row))"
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
                    :title="isRunning(row.id) ? '把目录数据一键对接到 FastGPT' : '实例未运行，无法对接'"
                    @click="openSync(row)"
                  >一键对接</Button>
                  <Button variant="outline" size="xs" class="hover:border-red-500 hover:text-red-500" :disabled="!canEdit(row)" @click="handleDelete(row.id)">删除</Button>
                </div>
              </TableCell>
            </TableRow>
            <TableRow v-for="n in serverFillers" :key="'ldap-server-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: serverFillerH + 'px' }" aria-hidden="true">
              <TableCell v-for="c in 8" :key="c" class="p-2" />
            </TableRow>
            <TableEmpty v-if="!pagedConfigs.length" :colspan="8" class="table-empty-state text-sm text-muted-foreground">还没有 Mock LDAP 配置，点「新增配置」创建</TableEmpty>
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
      <DialogContent class="mock-config-dialog mock-ldap-form">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑 Mock LDAP 配置' : '新增 Mock LDAP 配置' }}</DialogTitle>
          <DialogDescription class="sr-only">Mock LDAP 配置表单</DialogDescription>
        </DialogHeader>

        <div class="mock-form-body mock-ldap-body">
          <div class="mock-form-section-title">连接与目录绑定</div>
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>名称 <span class="text-destructive">*</span></Label>
              <Input v-model="form.name" placeholder="如：SSO 同步验证-200人" />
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
              <p class="text-xs text-muted-foreground">LDAP 服务端口（默认 389 的 mock 替身）；同一台机上不能与其他实例冲突</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>监听 IP</Label>
              <Input v-model="form.host" placeholder="0.0.0.0" />
              <p class="text-xs text-muted-foreground">填 0.0.0.0 时，界面会给出探测到的内网 IP 供目标环境使用</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Base DN</Label>
              <Input v-model="form.base_dn" placeholder="dc=example,dc=com" />
              <p class="text-xs text-muted-foreground">目录树根，所有用户/部门都挂在它下面；同步方从这里开始搜索。有真实域就照抄（如 dc=corp,dc=example,dc=com）</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Bind DN</Label>
              <Input v-model="form.bind_dn" />
              <p class="text-xs text-muted-foreground">同步方的服务账号（先「绑定」鉴权再搜索），对应 FastGPT 的 LDAP_BIND_DN；须落在 Base DN 下</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Bind 密码</Label>
              <Input v-model="form.bind_password" type="password" />
              <p class="text-xs text-muted-foreground">服务账号口令，对应 LDAP_BIND_PASSWORD；两边都留空 = 允许匿名绑定</p>
            </div>
          </div>

          <Separator />
          <div class="mock-form-section-title">目录规模</div>

          <div class="flex flex-col gap-1.5">
            <Label>用户数量</Label>
            <Input
              :model-value="String(form.user_count)"
              type="number"
              min="0"
              :max="MAX_USER_COUNT"
              class="w-[140px]"
              @update:model-value="(v: any) => setUserCount(Number(v) || 0)"
            />
            <p class="text-xs text-muted-foreground">随机生成的普通用户数；边界用例（勾选后另加 6 条）不占此数</p>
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
            <Label>组织数量</Label>
            <Input
              :model-value="String(form.org_count)"
              type="number"
              min="0"
              class="w-[140px]"
              @update:model-value="(v: any) => (form.org_count = Number(v) || 0)"
            />
            <div class="flex flex-wrap gap-1.5">
              <Button
                v-for="n in ORG_QUICK"
                :key="n"
                size="xs"
                :variant="form.org_count === n ? 'default' : 'secondary'"
                @click="setOrgCount(n)"
              >{{ n }}</Button>
            </div>
            <p class="text-xs text-muted-foreground">部门数量，0 = 全部用户直属根（验证「无部门用户」链路）；部门会自动生成树形结构</p>
          </div>

          <div class="mock-form-section-title">目录数据特征</div>
          <div class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div class="flex flex-col gap-1.5">
              <Label>组织最大层级（{{ form.org_depth }}）</Label>
              <input v-model.number="form.org_depth" type="range" min="1" max="6" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">部门树的深度上限；层级越深越考验同步方的父子关系还原</p>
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
              <p class="text-xs text-muted-foreground">同 seed 生成的目录完全一致，问题可复现；换 seed 即换一套数据</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>多部门兼任比例（{{ Math.round(form.multi_dept_ratio * 100) }}%）</Label>
              <input v-model.number="form.multi_dept_ratio" type="range" min="0" max="1" step="0.05" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">按此比例让用户同时归属两个部门；user_attribute 模式下表现为一个用户有两个 ou 值</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>离职/停用比例（{{ Math.round(form.inactive_ratio * 100) }}%）</Label>
              <input v-model.number="form.inactive_ratio" type="range" min="0" max="1" step="0.05" class="w-full accent-primary" />
              <p class="text-xs text-muted-foreground">按此比例生成 enabled=false 的账号，验证同步侧的过滤规则（LDAP_USER_FILTER）</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>模拟延迟（ms）</Label>
              <Input
                :model-value="String(form.latency_ms)"
                type="number"
                min="0"
                class="w-[140px]"
                @update:model-value="(v: any) => (form.latency_ms = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">每个请求统一延迟的毫秒数，0=不模拟；用来测超时与重试</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>故障注入比例（{{ Math.round(form.error_rate * 100) }}%）</Label>
              <Input
                :model-value="String(form.error_rate)"
                type="number"
                min="0"
                max="100"
                class="w-[140px]"
                @update:model-value="(v: any) => (form.error_rate = Number(v) || 0)"
              />
              <p class="text-xs text-muted-foreground">绑定/搜索请求按此概率直接返回错误（unavailable/busy），0=不注入</p>
            </div>
          </div>

          <div class="mock-form-section-title">服务行为</div>
          <div class="flex flex-wrap items-center gap-5">
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none" title="勾选后额外生成 6 条固定边界用户：无部门、多部门、特殊字符名、超长显示名、无邮箱、重复邮箱">
              <Checkbox v-model="form.edge_cases" />
              <span>包含边界用例</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none" title="先 TLS 握手再走 LDAP 协议（ldaps://），需自签证书；不支持 StartTLS（FastGPT 的 ldapjs 客户端不支持协商）">
              <Checkbox v-model="form.enable_tls" />
              <span>启用 LDAPS</span>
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

    <!-- ── 数据抽屉：目录数据 / 目录快照 / 接入清单 / 协议留痕 ── -->
    <Sheet v-model:open="showData">
      <SheetContent class="sheet-content-no-scroll min-w-0 w-[min(96vw,1440px)] sm:max-w-[1440px]">
        <SheetHeader>
          <SheetTitle>{{ connectionRow?.name ?? '' }} — 数据与接入</SheetTitle>
          <SheetDescription class="sr-only">Mock LDAP 目录数据、快照、接入清单与协议留痕</SheetDescription>
        </SheetHeader>

        <Tabs v-model="dataTab" class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          <TabsList>
            <TabsTrigger value="data">目录数据</TabsTrigger>
            <TabsTrigger value="snapshot">目录快照</TabsTrigger>
            <TabsTrigger value="checklist">接入清单</TabsTrigger>
            <TabsTrigger value="logs">协议留痕</TabsTrigger>
          </TabsList>

          <!-- 目录数据 -->
          <TabsContent value="data" class="flex flex-col gap-3">
            <div v-if="!dataSummary" class="py-10 text-center text-sm text-muted-foreground">读取目录快照中…</div>
            <template v-else-if="!dataSummary.running">
              <Alert>
                <AlertDescription>{{ dataSummary.message || '实例未运行，无法读取目录快照（启动后可见）' }}</AlertDescription>
              </Alert>
            </template>
            <template v-else>
              <div class="flex flex-wrap gap-1.5">
                <Badge v-for="[k, v] in dataCountEntries" :key="k" variant="secondary" class="font-normal">
                  {{ dataCountLabel(k) }}：{{ v }}
                </Badge>
              </div>

              <div class="grid min-w-0 grid-cols-[240px_minmax(0,1fr)] items-start gap-3">
                <!-- 部门树（左） -->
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
                      :class="selectedDeptDn === null ? 'bg-muted font-medium' : ''"
                      @click="selectLdapDept(null)"
                    >
                      <span>全部</span>
                      <span class="ml-auto text-xs text-muted-foreground">{{ dataSummary.counts?.users ?? '' }}</span>
                    </button>
                    <div v-if="ldapDeptRows.length" class="flex flex-col">
                      <div
                        v-for="d in ldapDeptRows"
                        :key="d.dn"
                        class="flex items-center gap-1 rounded py-0.5 text-sm hover:bg-muted"
                        :style="{ paddingLeft: `${8 + d.depth * 14}px` }"
                      >
                        <button
                          v-if="d.hasChildren"
                          type="button"
                          class="flex size-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground"
                          :title="expandedDns.has(d.dn) ? '收起' : '展开'"
                          @click.stop="toggleLdapExpand(d.dn)"
                        >{{ expandedDns.has(d.dn) ? '▾' : '▸' }}</button>
                        <span v-else class="inline-block size-4 shrink-0" />
                        <button
                          type="button"
                          class="min-w-0 flex-1 cursor-pointer truncate text-left"
                          :class="selectedDeptDn === d.dn ? 'font-medium text-primary' : ''"
                          :title="d.dn"
                          @click="selectLdapDept(d.dn)"
                        >{{ d.name }}</button>
                        <span class="shrink-0 text-xs text-muted-foreground">{{ d.user_count }}</span>
                      </div>
                    </div>
                    <div v-else class="py-6 text-center text-xs text-muted-foreground">暂无部门数据</div>
                  </div>
                </div>

                <!-- 人员列表（右） -->
                <div class="rounded-lg border">
                  <div class="border-b px-3 py-2 text-sm font-medium">
                    人员列表
                    <span v-if="selectedDeptDn !== null" class="ml-1 text-xs font-normal text-muted-foreground">
                      （{{ departments.find(d => d.dn === selectedDeptDn)?.name || '所选部门（含子部门）' }}）
                    </span>
                    <p class="mt-1 text-xs font-normal text-muted-foreground">
                      FastGPT 成员名取 displayName（上限 20 字，超限或为空时回落为用户名 ldap-&lt;uid&gt;）；
                      联系方式取 mail；「边界用例」悬停可看说明
                    </p>
                  </div>
                  <!-- 表体高度固定为一页 20 行：空数据/不足一页也不塌陷，真实数据超高才在区域内滚动 -->
                  <div class="table-rows-fixed" style="--table-rows: 20">
                    <Table class="table-fixed">
                      <TableHeader class="sticky top-0 z-10">
                        <TableRow class="bg-muted hover:bg-muted">
                          <TableHead class="w-[145px] font-semibold">用户名</TableHead>
                          <TableHead class="w-[120px] font-semibold">姓名</TableHead>
                          <TableHead class="w-[230px] font-semibold">邮箱</TableHead>
                          <TableHead class="w-[190px] font-semibold">部门</TableHead>
                          <TableHead class="w-[110px] font-semibold">边界用例</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow v-for="u in pagedDataUsers" :key="u.dn">
                          <TableCell class="font-mono text-xs"><span class="block truncate" :title="u.uid">{{ u.uid }}</span></TableCell>
                          <TableCell class="text-xs"><span class="block truncate" :title="u.cn">{{ u.cn }}</span></TableCell>
                          <TableCell class="text-xs"><span class="block truncate" :title="u.mail || '-'">{{ u.mail || '-' }}</span></TableCell>
                          <TableCell class="text-xs"><span class="block truncate" :title="(u.departments || []).join('、')">{{ (u.departments || []).join('、') || '-' }}</span></TableCell>
                          <TableCell class="text-xs">
                            <span v-if="u.edge" :title="edgeNote(u.edge)" class="cursor-help underline decoration-dotted underline-offset-2">
                              <Badge variant="secondary" class="font-normal">{{ u.edge }}</Badge>
                            </span>
                            <span v-else>-</span>
                          </TableCell>
                        </TableRow>
                        <TableRow v-for="n in ldapUserFillers" :key="'ldap-filler-' + n" data-fill="1" class="pointer-events-none" aria-hidden="true"><TableCell v-for="c in 5" :key="c" class="p-2" /></TableRow>
                        <TableEmpty v-if="!pagedDataUsers.length" :colspan="5" class="text-xs text-muted-foreground">
                          {{ selectedDeptDn !== null ? '该部门（含子部门）没有人员' : '暂无人员' }}
                        </TableEmpty>
                      </TableBody>
                    </Table>
                  </div>
                  <LocalPaginationBar :total="userPg.total.value" :page="userPg.page.value" :page-size="userPg.pageSize.value" @update:page="userPg.setPage" @update:page-size="userPg.setPageSize" />
                </div>
              </div>
            </template>
          </TabsContent>

          <!-- 目录快照 -->
          <TabsContent value="snapshot" class="flex flex-col gap-3">
            <Alert v-if="dataSummary?.message">
              <AlertDescription>{{ dataSummary.message }}</AlertDescription>
            </Alert>

            <div class="grid grid-cols-1 gap-x-4 gap-y-2 rounded-lg border p-3 text-sm sm:grid-cols-2">
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">Base DN</span>
                <span class="min-w-0 break-all">{{ dataSummary?.base_dn || connectionRow?.base_dn }}</span>
              </div>
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">Bind DN</span>
                <span class="min-w-0 break-all">{{ dataSummary?.bind_dn || connectionRow?.bind_dn }}</span>
              </div>
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">用户 Base DN</span>
                <span class="min-w-0 break-all">{{ dataSummary?.user_base_dn || '-' }}</span>
              </div>
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">组织容器 DN</span>
                <span class="min-w-0 break-all">{{ dataSummary?.org_container_dn || '-' }}</span>
              </div>
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">seed</span>
                <span>{{ dataSummary?.seed ?? connectionRow?.seed }}</span>
              </div>
              <div class="flex gap-2">
                <span class="w-28 shrink-0 text-muted-foreground">LDAP URL</span>
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="break-all font-mono">{{ connectionRow ? ldapUrl(connectionRow) || '启动后可用' : '-' }}</span>
                  <Button
                    size="xs"
                    variant="secondary"
                    :disabled="!connectionRow || !ldapUrl(connectionRow)"
                    @click="copyText(connectionRow ? ldapUrl(connectionRow) : '')"
                  >复制</Button>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <Badge v-for="[k, v] in dataCountEntries" :key="k" variant="secondary" class="font-normal">
                {{ dataCountLabel(k) }}：{{ v }}
              </Badge>
            </div>

            <div class="rounded-lg border">
              <div class="border-b px-3 py-2 text-sm font-medium">部门</div>
              <div class="table-rows-fixed" style="--table-rows: 8">
                <Table>
                  <TableHeader>
                    <TableRow class="bg-muted hover:bg-muted">
                      <TableHead class="min-w-[160px] font-semibold">名称</TableHead>
                      <TableHead class="min-w-[280px] font-semibold">DN</TableHead>
                      <TableHead class="min-w-[70px] font-semibold">层级</TableHead>
                      <TableHead class="min-w-[100px] font-semibold">类型</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow v-for="r in departments" :key="r.dn">
                      <TableCell class="text-xs">{{ r.name }}</TableCell>
                      <TableCell class="font-mono text-[11px] break-all">{{ r.dn }}</TableCell>
                      <TableCell class="text-xs">{{ r.depth }}</TableCell>
                      <TableCell class="text-xs">{{ r.kind }}</TableCell>
                    </TableRow>
                    <TableEmpty v-if="!departments.length" :colspan="4" class="text-xs text-muted-foreground">暂无部门数据</TableEmpty>
                  </TableBody>
                </Table>
              </div>
            </div>
          </TabsContent>

          <!-- 接入清单 -->
          <TabsContent value="checklist" class="flex flex-col gap-3">
            <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div class="flex flex-col gap-1.5">
                <Label>成员关系模式</Label>
                <Select
                  :model-value="checklistMode"
                  @update:model-value="(v: any) => (checklistMode = v as LdapMembershipMode)"
                >
                  <SelectTrigger class="w-full">
                    <SelectValue placeholder="请选择模式" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="o in modeOptions" :key="o.value" :value="o.value">{{ o.label }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>目标 FastGPT 环境</Label>
                <Select
                  :model-value="checklistEnvId === null ? 0 : checklistEnvId"
                  @update:model-value="(v: any) => (checklistEnvId = Number(v) || null)"
                >
                  <SelectTrigger class="w-full">
                    <SelectValue placeholder="请选择环境" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="o in envSelectOptions" :key="String(o.value)" :value="o.value">{{ o.label }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="flex flex-col gap-1.5">
                <Label>sso-service 镜像</Label>
                <Input v-model="checklistImage" placeholder="留空用平台默认" />
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <Button size="sm" :disabled="checklistLoading" @click="generateChecklist">
                {{ checklist ? '重新生成' : '生成接入清单' }}
              </Button>
              <Button
                size="sm"
                variant="outline"
                :disabled="checklistLoading || applyLoading || checklistEnvId === null"
                @click="applyToFastgpt"
              >
                <span v-if="applyLoading" class="animate-spin">◌</span>
                {{ applyLoading ? '对接中...' : '一键对接 FastGPT' }}
              </Button>
              <span class="text-xs text-muted-foreground">
                清单改动也可由人在目标环境手动完成；一键对接将自动 helm upgrade
              </span>
            </div>

            <Alert v-if="applyResult" :variant="applyResult.ok ? 'default' : 'destructive'">
              <AlertDescription>
                <pre class="max-h-40 overflow-auto whitespace-pre-wrap text-xs">{{ applyResult.text }}</pre>
              </AlertDescription>
            </Alert>
            <span class="text-xs text-muted-foreground">平台只生成可复制文本与执行清单，改动由人在目标环境完成</span>

            <template v-if="checklist">
              <Alert v-for="w in checklist.warnings" :key="w">
                <AlertDescription>{{ w }}</AlertDescription>
              </Alert>

              <div class="flex flex-wrap gap-1.5">
                <Badge v-for="[k, v] in previewCountEntries" :key="k" variant="secondary" class="font-normal">
                  {{ previewCountLabel(k) }}：{{ v }}
                </Badge>
              </div>

              <div class="rounded-lg border">
                <div class="flex items-center justify-between border-b px-3 py-2">
                  <span class="text-sm font-medium">LDAP_* 环境变量</span>
                  <Button size="xs" variant="secondary" @click="copyText(checklist.ldap.env_text)">复制 env 文本</Button>
                </div>
                <div class="table-rows-fixed" style="--table-rows: 7">
                  <Table>
                    <TableHeader>
                      <TableRow class="bg-muted hover:bg-muted">
                        <TableHead class="min-w-[200px] font-semibold">变量</TableHead>
                        <TableHead class="min-w-[240px] font-semibold">值</TableHead>
                        <TableHead class="min-w-[70px] font-semibold">必填</TableHead>
                        <TableHead class="min-w-[200px] font-semibold">说明</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow v-for="r in envRows" :key="r.key">
                        <TableCell class="font-mono text-xs">{{ r.key }}</TableCell>
                        <TableCell class="font-mono text-xs break-all">{{ r.value }}</TableCell>
                        <TableCell class="text-xs">{{ r.required ? '是' : '否' }}</TableCell>
                        <TableCell class="text-xs">{{ r.note || '-' }}</TableCell>
                      </TableRow>
                      <TableEmpty v-if="!envRows.length" :colspan="4" class="text-xs text-muted-foreground">暂无环境变量</TableEmpty>
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div class="rounded-lg border">
                <div class="flex items-center justify-between border-b px-3 py-2">
                  <span class="text-sm font-medium">SSO values.yaml 片段</span>
                  <Button size="xs" variant="secondary" @click="copyText(checklist.values_yaml)">复制</Button>
                </div>
                <pre class="max-h-[320px] overflow-auto bg-muted/40 p-3 text-xs"><code>{{ checklist.values_yaml }}</code></pre>
              </div>

              <div class="rounded-lg border">
                <div class="border-b px-3 py-2 text-sm font-medium">执行步骤</div>
                <Accordion type="single" collapsible class="px-3">
                  <AccordionItem v-for="(step, i) in checklist.steps" :key="i" :value="`step-${i}`">
                    <AccordionTrigger class="text-sm">{{ i + 1 }}. {{ step.title }}</AccordionTrigger>
                    <AccordionContent>
                      <p class="text-xs text-muted-foreground">{{ step.detail }}</p>
                      <div v-for="(cmd, j) in step.commands" :key="j" class="mt-2 flex flex-col gap-1">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-xs font-semibold">{{ cmd.label }}</span>
                          <Button size="xs" variant="secondary" @click="copyText(cmd.cmd)">复制</Button>
                        </div>
                        <pre class="overflow-auto rounded bg-muted/40 p-2 text-xs"><code>{{ cmd.cmd }}</code></pre>
                        <span v-if="cmd.expect" class="text-[11px] text-muted-foreground">期望：{{ cmd.expect }}</span>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>

              <Alert v-for="n in checklist.notes" :key="n">
                <AlertDescription>{{ n }}</AlertDescription>
              </Alert>
            </template>
            <div v-else class="py-8 text-center text-sm text-muted-foreground">选择模式后点「生成接入清单」</div>
          </TabsContent>

          <!-- 协议留痕 -->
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
                    <TableHead class="w-[110px] font-semibold">时间</TableHead>
                    <TableHead class="w-[130px] font-semibold">类型</TableHead>
                    <TableHead class="min-w-[320px] font-semibold">明细</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="(r, i) in logs" :key="`${r.ts}-${i}`">
                    <TableCell class="text-xs">{{ String(r.ts || '').slice(11, 19) }}</TableCell>
                    <TableCell class="text-xs">{{ r.kind }}</TableCell>
                    <TableCell class="font-mono text-[11px] break-all">{{ r.detail }}</TableCell>
                  </TableRow>
                  <TableEmpty v-if="!logs.length" :colspan="3" class="text-xs text-muted-foreground">还没有任何 bind / search 请求</TableEmpty>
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

    <!-- ── 一键对接 FastGPT：目标环境 + 成员模式 + 同步频率 + 实时日志 ── -->
    <Dialog v-model:open="syncShow">
      <DialogContent class="max-h-[92vh] overflow-y-auto sm:max-w-[880px]">
        <DialogHeader>
          <DialogTitle>一键对接 FastGPT — {{ syncRow?.name }}</DialogTitle>
          <DialogDescription>
            平台把 Mock LDAP 作为成员/组织源写入目标环境 fastgpt-sso（provider: ldapsync）并执行 helm upgrade，
            全程日志在下方实时输出。
          </DialogDescription>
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
              <Label>成员关系模式</Label>
              <Select :model-value="syncMode" @update:model-value="(v: any) => (syncMode = v as LdapMembershipMode)">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="o in modeOptions" :key="o.value" :value="o.value">{{ o.label }}</SelectItem>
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
              <p class="text-xs text-muted-foreground">非「仅手动」时按频率自动同步（可随时改回仅手动）</p>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>sso-service 镜像（可选）</Label>
              <Input v-model="checklistImage" placeholder="留空用平台默认" />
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
