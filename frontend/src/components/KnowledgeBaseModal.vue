<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import {
  accessKbMcp, cancelKbRun, createKbRepoBatch, deleteKbRepo, getKbGateway, getKbGroup, getKbMcp, getKbRun, getKbRunLog, listKbCatalog,
  listKbRuns, listKbStatus, restartKbGateway, startKbGateway, stopKbGateway, stopKbMcp,
  syncKbGroup, updateKbRepo, updateKbGroupSettings, runKbRepo, listEmbeddingModels, renameKbGroup,
  type EmbeddingModelOption, type KbCatalogItem, type KbCreateParams, type KbGatewayConnection, type KbGatewayGraph,
  type KbGroupEntry, type KbGroupSettings, type KbLogLine, type KbMcpConnection, type KbRun, type KbStatusRow,
} from '../api/knowledge_base'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { notifyError, notifySuccess } from '../utils/notify'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean }>()

const rows = ref<KbStatusRow[]>([])
const catalog = ref<KbCatalogItem[]>([])
const loading = ref(false)
const submitting = ref(false)
const error = ref('')
const showCreateDialog = ref(false)
const existingGroups = ref<KbGroupEntry[]>([])
const groupMode = ref<'existing' | 'new'>('new')
const editingGroupName = ref('')
const groupMembers = ref<KbStatusRow[]>([])
const groupMemberRemotes = ref<Set<string>>(new Set())
let pollTimer: ReturnType<typeof setInterval> | null = null

// 执行详情抽屉：运行历史 + 实时日志（后端 /kb/runs/{id}/log 按行增量读）
const showRunSheet = ref(false)
const runTarget = ref<KbStatusRow | null>(null)
const kbRuns = ref<KbRun[]>([])
const selectedRunId = ref(0)
const runLog = ref<KbLogLine[]>([])
const runLogOffset = ref(0)
const logViewport = ref<HTMLElement | null>(null)
let runPollTimer: ReturnType<typeof setInterval> | null = null

// 表单：创建=多选仓库批量草稿（可同库不同别名）；编辑=单条
const editingId = ref<number | null>(null)
const isEdit = computed(() => editingId.value !== null)
// 改名提示用：保存前的原名（后端改名会迁移检出/快照/注册表/组）
const editingOriginalName = ref('')
const embeddingModels = ref<EmbeddingModelOption[]>([])

// 草稿行（每行=一个待建任务，别名/地址/分支均可编辑）
interface KbDraftItem { name: string; remote: string; branch: string }
const items = ref<KbDraftItem[]>([])

// 共享设置（批量时对本批所有仓生效）
const form = reactive({
  scheduleEnabled: true,
  scheduleMode: 'daily' as 'daily' | 'interval',
  cronHour: 3, cronMinute: 0,
  intervalValue: 60, intervalUnit: 'minutes' as 'minutes' | 'hours' | 'days',
  embeddingsEnabled: true, embeddingModelId: 'none',
  includePro: true,
  crossRepo: true, groupName: '',
})

function genGroupName() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `kb-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`
}

// GitNexus 的组名同时是 groups/<name> 目录名：必须以字母/数字开头，只允许字母、数字、_、-。
// 中文/点号/空格会被 CLI 拒绝；在界面上提前挡掉，别等 sync 才发现跨库链接是 0。
const GROUP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
function groupNameError(name: string): string {
  const value = (name || '').trim()
  if (!value) return '组名不能为空'
  if (!GROUP_NAME_RE.test(value)) {
    return '组名需以字母或数字开头，只能包含字母、数字、下划线和短横线'
      + '（GitNexus 用组名做目录名，中文、点号会被拒绝，例如 release-1-6-0）'
  }
  return ''
}

// 别名同时是检出目录名与 MCP 服务名（gitnexus-<别名>），规则与后端 kb_rename.name_error 一致
function kbNameError(name: string): string {
  const value = (name || '').trim()
  if (!value) return '仓库别名不能为空'
  if (value.length > 80) return '仓库别名最长 80 个字符'
  if (value === '.' || value === '..' || value.startsWith('.')) return '仓库别名不能以点开头，也不能是 . 或 ..'
  if (value.includes('/') || value.includes('\\') || value.includes(':')) {
    return '仓库别名会被用作检出目录名与 MCP 服务名，不能包含 /、\\ 或 :'
  }
  return ''
}

function toIntervalMinutes() {
  const v = Math.max(1, Number(form.intervalValue) || 0)
  return form.intervalUnit === 'hours' ? v * 60 : form.intervalUnit === 'days' ? v * 1440 : v
}

// MCP 接入对话框
const showMcpDialog = ref(false)
const mcpTarget = ref<KbStatusRow | null>(null)
const mcpInfo = ref<KbMcpConnection | null>(null)
const mcpBusy = ref(false)

// 统一网关（一个入口聚合全部图谱）：清单里的「用途说明」就地编辑
const showGatewayDialog = ref(false)
const gatewayInfo = ref<KbGatewayConnection | null>(null)
const gatewayBusy = ref(false)
const gatewaySceneDrafts = reactive<Record<number, string>>({})
const gatewaySavingIds = reactive<Set<number>>(new Set())

const RUNNING_STATUSES = new Set(['running', 'pending'])
const hasRunning = computed(() => rows.value.some((r) => isActive(r)))

function statusLabel(status: string) {
  return ({ success: '成功', partial: '部分成功', running: '同步中', pending: '排队中', failed: '失败', never: '未同步' } as Record<string, string>)[status] || status
}

// record.phase 的细分进展（与后端 kb_pipeline 的 set_phase 阶段名 一一同步）
const PHASE_LABELS: Record<string, string> = {
  queued: '排队中',
  git_sync: '同步仓库中',
  cloning: '克隆仓库中',
  cloned: '克隆成功',
  fetching: '更新仓库中',
  fetched: '仓库已更新',
  submodule_check: '检查子模块',
  staleness: '比对索引差异',
  embedding_check: '检查 embedding 连通性',
  analyze: '正在索引',
  publish: '上传索引产物',
  cleanup: '清理本地缓存',
  // 跨库链接重建是分钟级（实测大仓 7-8 分钟），排在清理缓存之后、发布快照之前
  group_sync: '重建跨库链接',
  snapshot: '发布服务快照',
}

/** 是否在跑的唯一判据。
 *  last_run_id 只由后端给 pending/running 的 run，比 last_status 更可靠（last_status
 *  可能因旧数据/崩溃实例而停留在上一代终态）；两者任一命中就当活动任务。*/
function isActive(row: KbStatusRow): boolean {
  return row.last_run_id > 0 || RUNNING_STATUSES.has(row.last_status)
}

/** running 时按 phase（analyze 再看 mode）给出具体文案；phase 缺失则回落“同步中” */
function progressLabel(row: KbStatusRow): string {
  const p = row.last_phase || ''
  if (p === 'analyze') {
    if (row.last_mode === 'full') return '正在索引（全量重建）'
    if (row.last_mode === 'reembed') return '正在重建语义嵌入'
    return '正在索引（增量）'
  }
  return PHASE_LABELS[p] || '同步中'
}

/** 单行状态文案：活动任务走细分阶段，终态走原状态词 */
function rowStatusLabel(row: KbStatusRow): string {
  if (isActive(row)) return progressLabel(row)
  return statusLabel(row.last_status)
}

/** 进度的可读来源（悬停看原始 phase/mode，卡在哪个阶段一眼可辨） */
function rowStatusTitle(row: KbStatusRow): string {
  if (!isActive(row)) return ''
  const detail = row.last_detail ? `\n${row.last_detail}` : ''
  return `阶段：${row.last_phase || '-'}　模式：${row.last_mode || '-'}${detail}`
}

/** 进度条宽度：未开始时也给 2% 可见宽度，避免 0% 看起来像渲染坏了 */
function progressWidth(percent: number) {
  return `${Math.max(2, Math.min(100, Math.round(percent || 0)))}%`
}

/** 行内只放得下一行细进度：截断展示，全文看 title */
function progressText(percent: number, detail: string) {
  const pct = `${Math.round(percent || 0)}%`
  return detail ? `${pct} · ${detail}` : pct
}

/** 组行跟进“正在跑的那个成员”的进度条 */
function groupBusyMember(g: { members: KbStatusRow[] }) {
  return g.members.find((r) => isActive(r)) || null
}

/** 徽章颜色与文案共用同一判据，避免“文案是同步中、颜色是成功绿” */
function rowStatusVariant(row: KbStatusRow) {
  return statusVariant(isActive(row) ? 'running' : row.last_status)
}
function statusVariant(status: string) {
  if (status === 'success' || status === 'partial') return 'secondary'
  if (status === 'failed') return 'destructive'
  if (status === 'running' || status === 'pending') return 'default'
  return 'outline'
}
function formatDate(value: string) { return value ? value.replace('T', ' ') : '-' }
function shortCommit(commit: string) { return commit ? commit.slice(0, 9) : '-' }
function syncTime(row: KbStatusRow) { return row.last_run_time || row.indexed_at || '' }
function hostSourceLabel(source?: string) {
  return ({ config: '服务端配置地址', auto: '运行时自动探测的本机网卡 IP', request: '请求 Host', fallback: '本地回环（未探测到对外 IP）' } as Record<string, string>)[source || ''] || '自动'
}
function scheduleLabel(row: KbStatusRow) {
  if (!row.enabled) return '仅手动'
  if (row.schedule_mode === 'interval') {
    const m = row.interval_minutes || 0
    if (m % 1440 === 0) return `每 ${m / 1440} 天`
    if (m % 60 === 0) return `每 ${m / 60} 小时`
    return `每 ${m} 分钟`
  }
  return `每天 ${String(row.cron_hour ?? 0).padStart(2, '0')}:${String(row.cron_minute ?? 0).padStart(2, '0')}`
}

/** 组行周期：成员一致时直接显示，不一致时点明（避免以为改了没生效） */
function groupScheduleLabel(g: { members: KbStatusRow[] }) {
  const labels = [...new Set(g.members.map((m) => scheduleLabel(m)))]
  return labels.length === 1 ? labels[0] : `各仓周期不一致（${labels.join(' / ')}）`
}

// 跨库组折叠：同组任务在列表里只占一行，展开后看成员明细（#4）
interface DisplayRow {
  kind: 'single' | 'group'
  key: string
  repo?: KbStatusRow
  group?: { name: string; members: KbStatusRow[] }
}
const expandedGroups = reactive(new Set<string>())

function aggregateStatus(members: KbStatusRow[]): string {
  if (members.some((r) => isActive(r))) return 'running'
  if (members.some((r) => r.last_status === 'failed')) return 'failed'
  if (members.some((r) => r.last_status === 'success' || r.last_status === 'partial')) return 'success'
  if (members.every((r) => r.last_status === 'never')) return 'never'
  return 'partial'
}

const displayRows = computed<DisplayRow[]>(() => {
  const out: DisplayRow[] = []
  const byGroup = new Map<string, KbStatusRow[]>()
  for (const r of rows.value) {
    if (r.cross_repo && r.group_name) {
      const arr = byGroup.get(r.group_name) || []
      arr.push(r); byGroup.set(r.group_name, arr)
    } else {
      out.push({ kind: 'single', key: `r-${r.id}`, repo: r })
    }
  }
  for (const [name, members] of byGroup) {
    const sorted = members.slice().sort((a, b) => a.id - b.id)
    out.push({ kind: 'group', key: `g-${name}`, group: { name, members: sorted } })
  }
  return out
})

function groupStatus(g: { members: KbStatusRow[] }) {
  const agg = aggregateStatus(g.members)
  if (agg === 'running') {
    // 组行跟进“正在跑的那个成员”的细分阶段，而不是笼统的同步中
    const busy = g.members.find((r) => isActive(r))
    return busy ? rowStatusLabel(busy) : '同步中'
  }
  return statusLabel(agg)
}
function groupStatusVariant(g: { members: KbStatusRow[] }) { return statusVariant(aggregateStatus(g.members)) }
function groupNodes(g: { members: KbStatusRow[] }) { return g.members.reduce((s, r) => s + (r.index_nodes || 0), 0) }
function groupEmbeddings(g: { members: KbStatusRow[] }) { return g.members.reduce((s, r) => s + (r.index_embeddings || 0), 0) }
function groupTime(g: { members: KbStatusRow[] }) {
  const ts = g.members.map(syncTime).filter((t) => !!t)
  return ts.length ? ts.sort().slice(-1)[0] : ''
}
function groupRunning(g: { members: KbStatusRow[] }) { return g.members.some((r) => isActive(r)) }

// 节点数与向量数来自索引 meta 的两个独立计数器，刷新时机不同：图结构在 analyze
// 提交时刷新，向量在其后逐条生成时刷新。上次运行未正常结束时，两个数可能属于
// 不同一代索引（典型：旧代的节点数 + 新代跑了一半的向量数），故需标注不可比。
const COMMITTED_STATUSES = new Set(['success', 'partial'])
function isIndexCommitted(r: KbStatusRow) { return COMMITTED_STATUSES.has(r.last_status) }
function groupIndexCommitted(g: { members: KbStatusRow[] }) { return g.members.every((r) => isIndexCommitted(r)) }
const NODES_HINT = '节点数：图谱里的符号实体（文件/类/函数等），供影响分析、调用链、重命名查询'
const EMBED_HINT = '向量数：语义嵌入条目数，供概念/语义检索；与节点数单位不同，通常略少于节点数'
const UNCOMMITTED_HINT = '向量是在图提交后逐条生成的，未正常结束时只会是半路进度，故不展示；节点数仍为上次已提交的值'
// analyze 被打断（热重载/取消/掉电）时 gitnexus 会在 meta 里留下 in-progress 标记：
// 旧行已删、新行未写，图是半份。此时节点数看起来正常，但影响分析会把“查不到”当成
// “没人用”，必须跟用户点明并给出重跑入口。
const INCOMPLETE_HINT = '上次索引未跑完就被中断，图谱只写了一半（旧行已删、新行未写）。影响分析/调用链可能把“没查到”当成“没人用”，请点“重建索引”跑一次全量。'
function groupIncomplete(g: { members: KbStatusRow[] }) { return g.members.some((r) => r.index_incomplete) }
// 同一个仓在同一个跨库组里建了两个任务（常见于两个分支）时，gitnexus 只认一个登记名：
// sync 不会报错，但把另一个成员记成 missingRepos，跨库链接静默为 0 → 必须显式报出来。
const GROUP_MISSING_HINT = '跨库组里有成员按登记名解析不到（常见于同一个仓在同一个组里建了两个任务）：跨库链接会静默为 0，看起来却像已完成。请只保留一个任务，或按分支分到不同组。'
// 服务快照 = 网关读的那一份不被 analyze 写的副本。有快照时重建索引期间 MCP 不中断；
// 没快照（首轮、或发布失败）时仍沿用“analyze 前暂停网关”，对调用方是两种语义，必须区分开。
const SNAPSHOT_HINT = 'MCP 网关读这份服务快照：仓库重建索引期间查询不中断，新快照发布完才会切到新版。'
const SNAPSHOT_FAILED_HINT = '本轮服务快照发布失败（索引结果本身不受影响）：网关仍服务上一版快照；若上一版也没有，重建索引期间会暂停 MCP 网关。具体原因见该次运行的日志。'
function missingNamesOf(members: KbStatusRow[]) {
  return [...new Set(members.flatMap((m) => m.group_missing || []))].join('、')
}
const INDEX_SCALE_HINT = `${NODES_HINT}；${EMBED_HINT}。最近一次运行未正常结束时，向量数不展示。`

function toggleGroup(key: string) {
  if (expandedGroups.has(key)) expandedGroups.delete(key)
  else expandedGroups.add(key)
}

async function manualRunGroup(g: { name: string; members: KbStatusRow[] }) {
  const idle = g.members.filter((r) => !isActive(r))
  if (!idle.length) return
  try {
    for (const r of idle) await runKbRepo(r.id, 'auto')
    notifySuccess(`已触发跨库组“${g.name}”${idle.length} 个仓库同步`)
    await loadRows(); startPolling()
  } catch (e: any) { notifyError(e?.response?.data?.detail || '触发同步失败') }
}

/** 编辑跨库组：共享设置（定时/嵌入/submodule）整组可改，已有成员显示为勾选+禁用，用户只勾新仓 */
async function editGroup(g: { name: string; members: KbStatusRow[] }) {
  editingId.value = null
  editingGroupName.value = g.name
  groupMembers.value = g.members.slice().sort((a, b) => a.id - b.id)
  resetForm()
  error.value = ''
  form.crossRepo = true
  form.groupName = g.name
  groupMode.value = 'existing'
  // 组级设置以首仓回填；保存时按同一份写全整组（成员不一致时界面会提示）
  if (groupMembers.value.length) fillSharedSettings(groupMembers.value[0])
  // 记录已在组内的仓的 remote，用于目录列表标记
  groupMemberRemotes.value = new Set(g.members.map(m => m.repo_url.trim().toLowerCase()))
  if (!catalog.value.length) { try { catalog.value = await listKbCatalog() } catch { catalog.value = [] } }
  await loadEmbeddingModels()
  try { existingGroups.value = (await getKbGroup()).groups } catch { existingGroups.value = [] }
  showCreateDialog.value = true
}

async function loadRows() {
  loading.value = true
  try { rows.value = await listKbStatus() } catch (e: any) { error.value = e?.response?.data?.detail || '加载同步任务失败' } finally { loading.value = false }
}

async function loadEmbeddingModels() {
  if (embeddingModels.value.length) return
  try { embeddingModels.value = await listEmbeddingModels() } catch { embeddingModels.value = [] }
}

function resetForm() {
  items.value = []
  form.scheduleEnabled = true
  form.scheduleMode = 'daily'; form.cronHour = 3; form.cronMinute = 0
  form.intervalValue = 60; form.intervalUnit = 'minutes'
  form.embeddingsEnabled = true; form.embeddingModelId = 'none'; form.includePro = true
  form.crossRepo = true; form.groupName = genGroupName()
}

async function openCreateDialog() {
  editingId.value = null
  editingGroupName.value = ''
  resetForm()
  error.value = ''
  if (!catalog.value.length) { try { catalog.value = await listKbCatalog() } catch { catalog.value = [] } }
  await loadEmbeddingModels()
  // 加载已有跨库组供下拉选择
  try { existingGroups.value = (await getKbGroup()).groups } catch { existingGroups.value = [] }
  groupMode.value = existingGroups.value.length ? 'existing' : 'new'
  showCreateDialog.value = true
}

function splitInterval(minutes: number): { value: number; unit: 'minutes' | 'hours' | 'days' } {
  const m = Math.max(1, minutes || 60)
  if (m % 1440 === 0) return { value: m / 1440, unit: 'days' }
  if (m % 60 === 0) return { value: m / 60, unit: 'hours' }
  return { value: m, unit: 'minutes' }
}

/** 共享设置回填：仓级编辑与跨库组编辑共用同一份来源，避免两处各写一遍 */
function fillSharedSettings(row: KbStatusRow) {
  form.scheduleEnabled = row.enabled
  form.scheduleMode = (row.schedule_mode === 'interval' ? 'interval' : 'daily')
  const iv = splitInterval(row.interval_minutes || 0)
  form.intervalValue = iv.value; form.intervalUnit = iv.unit
  form.cronHour = row.cron_hour ?? 3; form.cronMinute = row.cron_minute ?? 0
  form.embeddingsEnabled = row.embeddings_enabled
  form.embeddingModelId = row.embedding_model_id ? String(row.embedding_model_id) : 'none'
  form.includePro = row.include_pro
}

/** 组成员设置不一致：保存会统一为当前表单值，得先告知，否则会静默覆盖个别仓的自定义周期 */
const groupMembersDiffer = computed(() => {
  if (groupMembers.value.length < 2) return false
  const sig = (r: KbStatusRow) => [r.enabled, r.schedule_mode, r.interval_minutes, r.cron_hour, r.cron_minute,
    r.embeddings_enabled, r.embedding_model_id, r.include_pro].join('|')
  return new Set(groupMembers.value.map(sig)).size > 1
})

async function openEditDialog(row: KbStatusRow) {
  editingId.value = row.id
  editingOriginalName.value = row.name
  editingGroupName.value = ''
  groupMembers.value = []
  resetForm()
  error.value = ''
  items.value = [{ name: row.name, remote: row.repo_url, branch: row.branch }]
  fillSharedSettings(row)
  form.crossRepo = row.cross_repo && !!row.group_name
  form.groupName = row.group_name || ''
  await loadEmbeddingModels()
  try { existingGroups.value = (await getKbGroup()).groups } catch { existingGroups.value = [] }
  groupMode.value = row.group_name && existingGroups.value.some(g => g.group === row.group_name) ? 'existing' : 'new'
  showCreateDialog.value = true
}

function isCatalogChecked(item: KbCatalogItem) { return items.value.some((d) => d.remote === item.remote) || isGroupMember(item) }
function isGroupMember(item: KbCatalogItem) { return groupMemberRemotes.value.has(item.remote.trim().toLowerCase()) }

// 别名全库唯一（后端 create 重名只会算进 skipped，不报错）。目录里的仓往往已被别的组/单库任务
// 占用同名，直接照搬会在保存时被静默跳过——组行仓数不变，看起来“点了没反应”。选入时先避让。
const takenAliases = computed(() => new Set(rows.value.map((r) => r.name)))
function nextFreeAlias(base: string): string {
  const name = (base || '').trim()
  if (!name) return name
  const used = new Set([...takenAliases.value, ...items.value.map((d) => d.name.trim())])
  if (!used.has(name)) return name
  for (let i = 2; i <= 99; i++) {
    const candidate = `${name}-${i}`
    if (!used.has(candidate)) return candidate
  }
  return `${name}-${Date.now()}`
}

function toggleCatalog(item: KbCatalogItem, checked: boolean) {
  if (isGroupMember(item)) return  // 已有组成员不可取消
  if (checked) {
    if (!isCatalogChecked(item)) {
      // 用下一个空闲别名：同库里同名仓建第二个任务（如加入另一个组）是常态
      items.value.push({ name: nextFreeAlias(item.name), remote: item.remote, branch: item.default_branch || 'main' })
    }
  } else {
    items.value = items.value.filter((d) => d.remote !== item.remote)
  }
}

function addBlankDraft() { items.value.push({ name: '', remote: '', branch: 'main' }) }

function removeDraft(index: number) { items.value.splice(index, 1) }

/** 共享设置（定时/嵌入/submodule）：仓级与组级同一份语义，跨库组保存时整组一次写全 */
// 返回类型收窄：这两个字段建仓时必填，扩散进 KbCreateParams 才不会被判成 boolean | undefined
function buildGroupSettings(): KbGroupSettings & { include_pro: boolean; embeddings_enabled: boolean } {
  return {
    enabled: form.scheduleEnabled,
    schedule_mode: form.scheduleMode,
    interval_minutes: form.scheduleMode === 'interval' ? toIntervalMinutes() : 0,
    cron_hour: Number(form.cronHour), cron_minute: Number(form.cronMinute),
    include_pro: form.includePro, embeddings_enabled: form.embeddingsEnabled,
    embedding_model_id: (!form.embeddingModelId || form.embeddingModelId === 'none') ? null : Number(form.embeddingModelId),
  }
}

function buildPayload(d: KbDraftItem): KbCreateParams {
  return {
    name: d.name.trim(), repo_url: d.remote.trim(), branch: d.branch.trim() || 'main',
    ...buildGroupSettings(),
    group_name: form.crossRepo ? form.groupName.trim() : '',
    cross_repo: form.crossRepo,
  }
}

async function submitForm() {
  if (submitting.value) return
  error.value = ''
  const valid = items.value.filter((d) => d.name.trim() && d.remote.trim())
  // 仓级编辑：只改这一条（含别名/定时/嵌入），走单条 update
  if (isEdit.value && editingId.value != null) {
    const draft = items.value[0]
    const newName = (draft?.name || '').trim()
    const nameErr = kbNameError(newName)
    if (nameErr) { error.value = nameErr; return }
    // 改名 = 迁移检出/快照/注册表，且 MCP 服务名跟着变；重名先挡，别等后端 409
    const taken = rows.value.some((r) => r.id !== editingId.value && r.name === newName)
    if (taken) {
      error.value = `别名「${newName}」已被其他同步任务占用（别名全库唯一，同时决定 MCP 服务名）`
      return
    }
    submitting.value = true
    try {
      await updateKbRepo(editingId.value, buildPayload(draft))
      const oldName = editingOriginalName.value
      const renamed = !!oldName && newName !== oldName
      showCreateDialog.value = false
      notifySuccess(renamed
        ? `已把「${oldName}」改名为「${newName}」：本地检出、服务快照与 GitNexus 注册表已迁移，`
          + `MCP 服务名现为 gitnexus-${newName}（已接入的客户端需更新服务名配置）`
        : '同步任务已更新')
      // 若属跨库组，触发 sync 更新跨库链接（无需重跑流水线）；分钟级重活，后台跑不阻塞保存
      if (form.crossRepo && form.groupName.trim()) {
        runGroupSyncInBackground(form.groupName.trim())
      }
      await loadRows()
    } catch (e: any) {
      const detail = e?.response?.data?.detail || '更新同步任务失败'
      error.value = detail; notifyError(detail)
    } finally { submitting.value = false }
    return
  }
  const groupName = editingGroupName.value.trim()
  // 组编辑里组名可直接改（rename）；新建/加入时它就是本批仓落库的组名
  const targetGroup = form.crossRepo ? form.groupName.trim() : ''
  if (!groupName && !valid.length) { error.value = '请至少选择一个仓库（或手填别名与地址）'; return }
  // 组编辑里清空组名 = 想把组解散成单库，不支持；改名必须给一个合法名
  if (form.crossRepo && !targetGroup) { error.value = '跨库模式需填写组名'; return }
  if (form.crossRepo && targetGroup) {
    const nameErr = groupNameError(targetGroup)
    if (nameErr) { error.value = nameErr; return }
  }
  // 别名全库唯一：后端遇到重名只算 skipped（不建、不报错）。这里先挡一道并点名，
  // 否则用户只会看到组行仓数没变。
  const dupInBatch = [...new Set(valid.map((d) => d.name.trim())
    .filter((n, i, arr) => arr.indexOf(n) !== i))]
  const takenByOther = valid.map((d) => d.name.trim()).filter((n) => takenAliases.value.has(n))
  if (dupInBatch.length || takenByOther.length) {
    const parts: string[] = []
    if (takenByOther.length) parts.push(`已被其他任务占用：${takenByOther.join('、')}`)
    if (dupInBatch.length) parts.push(`本次选择里重复：${dupInBatch.join('、')}`)
    error.value = `别名全库唯一，${parts.join('；')}。请改名后再保存。`
    return
  }
  submitting.value = true
  try {
    const notes: string[] = []
    // 改名必须先于其它写操作：后两步行/设置都按新组名落库
    const renamed = !!groupName && !!targetGroup && targetGroup !== groupName
    let effectiveGroup = groupName
    if (renamed) {
      const r = await renameKbGroup(groupName, targetGroup)
      effectiveGroup = r.group
      notes.push(`组「${groupName}」已改名为「${r.group}」（${r.renamed} 个仓随组迁移）`)
    }
    // 跨库组在列表里只有一行，组级配置没有逐仓入口：共享设置按组一次写全
    if (effectiveGroup) {
      const g = await updateKbGroupSettings(effectiveGroup, buildGroupSettings())
      notes.push(`已更新组「${g.group}」${g.updated.length} 个仓的设置`)
    }
    if (valid.length) {
      const r = await createKbRepoBatch(valid.map(buildPayload), true)
      // 逐条失败原因必须递到脸上：同组同仓/同名检出这类校验失败只剩“失败 N”的话，用户无从改起
      const skipNote = r.skipped.length ? `，跳过重名 ${r.skipped.length}（${r.skipped.join('、')}）` : ''
      const failNote = r.failed.length
        ? `，失败 ${r.failed.length}：${r.failed.map((f) => `${f.name}——${f.error}`).join('；').slice(0, 200)}`
        : ''
      if (r.created.length) {
        notes.push(`已创建 ${r.created.length} 个同步任务${skipNote}${failNote}，开始索引`)
        startPolling()
      } else if (!effectiveGroup) {
        // 纯新建：一个都没建成就是失败，留在对话框里让用户改
        error.value = r.failed[0]?.error
          || (r.skipped.length ? `别名已存在：${r.skipped.join('、')}，请改名` : '未创建任何任务')
        notifyError(error.value)
        await loadRows()
        return
      } else {
        // 组设置已保存，但新仓一个都没进来：必须留在对话框里报错，
        // 否则用户只看到组行仓数没变，以为是“点了没反应”。
        const why = r.failed.length
          ? r.failed.map((f) => `${f.name}——${f.error}`).join('；')
          : `别名已被其他任务占用：${r.skipped.join('、')}（别名全库唯一，改名后再保存）`
        error.value = `新增仓库未创建：${why}。组「${effectiveGroup}」的共享设置已保存，该仓未加入。`
        notifyError(`新增仓库未创建：${why}`)
        await loadRows()
        return
      }
    }
    // 组名变了或往组里加了新仓，都要按（新）组名重建跨库链接。
    // gitnexus group sync 是分钟级的重活（10 个仓要 2~5 分钟），以前这里 await 它，
    // 保存按钮就一直是“正在保存...”，用户以为卡死；改成后台跑，先把对话框关掉。
    if (effectiveGroup && (valid.length || renamed)) {
      notes.push('跨库链接正在后台重建（约 1~5 分钟，完成后会单独提示）')
      runGroupSyncInBackground(effectiveGroup)
    }
    showCreateDialog.value = false
    notifySuccess(notes.join('；'))
    await loadRows()
  } catch (e: any) {
    const detail = e?.response?.data?.detail || (groupName ? '更新组设置失败' : '创建同步任务失败')
    error.value = detail; notifyError(detail)
  } finally { submitting.value = false }
}

/**
 * 组同步（gitnexus group sync）是分钟级的 CPU 重活：10 个仓要 2~5 分钟。
 * 以前在保存流程里 await 它，保存按钮一直停在“正在保存...”，看起来像卡死；
 * 这里改成后台执行，完成/失败后再单独提示，对话框可以立刻关掉。
 */
function runGroupSyncInBackground(group: string) {
  void syncKbGroup(group)
    .then((res) => {
      const failed = res.groups?.[0]?.error
      if (failed) notifyError(`组「${group}」跨库链接重建失败：${failed}`)
      else notifySuccess(`组「${group}」跨库链接已重建`)
    })
    .catch((e: any) => {
      notifyError(`组「${group}」跨库链接重建请求失败：${e?.response?.data?.detail || '可稍后在组行点“同步”重试'}`)
    })
    .finally(() => { void loadRows() })
}

const validDraftCount = computed(() => items.value.filter((d) => d.name.trim() && d.remote.trim()).length)
/** 跨库组即使不加新仓也能保存（共享设置要能落库），仓级编辑/新建仍需至少一个有效仓 */
const canSubmit = computed(() => !!editingGroupName.value || validDraftCount.value > 0)
const submitLabel = computed(() => {
  if (submitting.value) return '正在保存...'
  if (isEdit.value) return '保存'
  if (editingGroupName.value) {
    const willRename = form.groupName.trim() && form.groupName.trim() !== editingGroupName.value
    if (validDraftCount.value) return `保存组设置并加入 ${validDraftCount.value} 仓`
    return willRename ? '保存组设置并改名' : '保存组设置'
  }
  return '创建并开始同步'
})

async function manualRun(row: KbStatusRow, mode: 'auto' | 'full' = 'auto') {
  if (isActive(row)) return
  try {
    await runKbRepo(row.id, mode)
    notifySuccess(mode === 'full' ? `已触发“${row.name}”全量重建索引` : `已触发“${row.name}”同步`)
    await loadRows(); startPolling()
  } catch (e: any) { notifyError(e?.response?.data?.detail || '触发同步失败') }
}

async function removeTask(row: KbStatusRow) {
  // 运行中也能删：先取消（僵尸 run 由后端兜底终结），等落终态再删
  const active = isActive(row) && row.last_run_id > 0
  const tip = active
    ? `“${row.name}”正在同步中。删除将先取消当前任务，再清理 MCP 网关、运行记录与平台托管的本地检出。确定继续吗？`
    : `确定删除同步任务“${row.name}”吗？将停止其 MCP 网关、清理运行记录与平台托管的本地检出（指向外部目录的检出不删）。`
  if (!window.confirm(tip)) return
  try {
    if (active) {
      await cancelKbRun(row.last_run_id)
      // 真取消是异步的（子进程退出才落终态）；僵尸兜底是同步的。最长等 30s
      for (let i = 0; i < 30; i += 1) {
        const r = await getKbRun(row.last_run_id)
        if (!RUNNING_STATUSES.has(r.status)) break
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    const res = await deleteKbRepo(row.id)
    rows.value = rows.value.filter((r) => r.id !== row.id)
    // 检出清理结果要可见：托管目录删干净 / 外部目录保留 / 残留需用户知晓
    const purge = res?.checkout_purge || ''
    if (purge === 'partial_kept' || purge === 'error') {
      notifyError('同步任务已删除，但本地检出未能完全清理（文件被占用），可手动删除该目录')
    } else if (purge === 'external_kept') {
      notifySuccess('同步任务已删除（外部检出保留）')
    } else {
      notifySuccess('同步任务已删除')
    }
  } catch (e: any) { notifyError(e?.response?.data?.detail || '删除失败') }
  finally { await loadRows() }
}

async function openMcpDialog(row: KbStatusRow) {
  mcpTarget.value = row; mcpInfo.value = null; mcpBusy.value = true; showMcpDialog.value = true
  try {
    // 未启动则拉起网关；已启动直接复用
    const live = await getKbMcp(row.id)
    mcpInfo.value = live.status === 'running' ? live : await accessKbMcp(row.id)
    if (mcpInfo.value?.status === 'running') notifySuccess('MCP 网关已就绪')
  } catch (e: any) { notifyError(e?.response?.data?.detail || '接入 MCP 网关失败') }
  finally { mcpBusy.value = false }
}

async function restartMcp() {
  if (!mcpTarget.value) return
  mcpBusy.value = true
  try { mcpInfo.value = await accessKbMcp(mcpTarget.value.id); notifySuccess('MCP 网关已启动') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '启动网关失败') }
  finally { mcpBusy.value = false }
}

async function stopMcp() {
  if (!mcpTarget.value) return
  mcpBusy.value = true
  try { await stopKbMcp(mcpTarget.value.id); mcpInfo.value = await getKbMcp(mcpTarget.value.id); notifySuccess('MCP 网关已停止') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '停止网关失败') }
  finally { mcpBusy.value = false }
}

// ---------------------------------------------------------------- 统一网关

function applyGatewayInfo(info: KbGatewayConnection) {
  gatewayInfo.value = info
  // 清单重载时重置草稿：否则会把旧行上的未保存内容带到一个已改名/已删除的仓上
  for (const key of Object.keys(gatewaySceneDrafts)) delete gatewaySceneDrafts[Number(key)]
  for (const g of info.graphs) gatewaySceneDrafts[g.id] = g.scene || ''
}

async function openGatewayDialog() {
  showGatewayDialog.value = true
  gatewayBusy.value = true
  try { applyGatewayInfo(await getKbGateway()) }
  catch (e: any) { notifyError(e?.response?.data?.detail || '读取统一网关失败') }
  finally { gatewayBusy.value = false }
}

async function loadGateway() {
  gatewayBusy.value = true
  try { applyGatewayInfo(await getKbGateway()) }
  catch (e: any) { notifyError(e?.response?.data?.detail || '读取统一网关失败') }
  finally { gatewayBusy.value = false }
}

async function startGateway() {
  gatewayBusy.value = true
  try { applyGatewayInfo(await startKbGateway()); notifySuccess('统一网关已启动') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '启动统一网关失败') }
  finally { gatewayBusy.value = false }
}

async function restartGateway() {
  gatewayBusy.value = true
  try { applyGatewayInfo(await restartKbGateway()); notifySuccess('统一网关已重启') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '重启统一网关失败') }
  finally { gatewayBusy.value = false }
}

async function stopGateway() {
  gatewayBusy.value = true
  try { await stopKbGateway(); await loadGateway(); notifySuccess('统一网关已停止') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '停止统一网关失败') }
  finally { gatewayBusy.value = false }
}

/** 保存某图谱的用途说明：改完写回 KB 配置，后端顺手刷新 catalog（网关热读，无需重启）。 */
async function saveScene(g: KbGatewayGraph) {
  const next = (gatewaySceneDrafts[g.id] ?? '').trim()
  gatewaySceneDrafts[g.id] = next
  if (next === (g.scene || '').trim()) return
  gatewaySavingIds.add(g.id)
  try {
    await updateKbRepo(g.id, { scene: next })
    g.scene = next
    gatewaySceneDrafts[g.id] = next
    notifySuccess(`「${g.name}」的用途说明已保存`)
  } catch (e: any) {
    gatewaySceneDrafts[g.id] = g.scene || ''
    notifyError(e?.response?.data?.detail || '保存用途说明失败')
  } finally {
    gatewaySavingIds.delete(g.id)
  }
}

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
  } finally {
    document.body.removeChild(ta)
  }
}

function copyText(value: string, label: string) {
  if (!value) return
  // 以 http:// 访问属 insecure context，navigator.clipboard 为 undefined：
  // `navigator.clipboard?.writeText(..).then(..)` 会被可选链整体短路，点了无任何反应。
  // 与 DataTable.copyCell 一致：安全上下文走 clipboard API，否则回退 execCommand。
  const done = () => notifySuccess(`${label}已复制`)
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(value).then(done).catch(() => { fallbackCopy(value); done() })
  } else {
    fallbackCopy(value)
    done()
  }
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => { await loadRows(); if (!hasRunning.value) stopPolling() }, 2000)
}
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }

// ---------------------------------------------------------------- 执行详情抽屉

const currentRun = computed(() => kbRuns.value.find((r) => r.id === selectedRunId.value) || null)
const currentRunActive = computed(() => !!currentRun.value && RUNNING_STATUSES.has(currentRun.value.status))
// 抽屉只留尾部这么多行：一次一小时 analyze 的日志上万行，全渲染会卡住且没人往回滚
const LOG_TAIL_KEEP = 1500

function runPhaseLabel(run: KbRun) {
  const p = run.phase || ''
  if (p === 'analyze') {
    if (run.mode === 'full') return '正在索引（全量重建）'
    if (run.mode === 'reembed') return '正在重建语义嵌入'
    return '正在索引（增量）'
  }
  return PHASE_LABELS[p] || (p || '排队中')
}

function runDuration(run: KbRun) {
  const sec = run.duration_sec || 0
  if (!sec) return RUNNING_STATUSES.has(run.status) ? '运行中' : '-'
  const m = Math.floor(sec / 60)
  return m ? `${m} 分 ${sec % 60} 秒` : `${sec} 秒`
}

async function openRunSheet(row: KbStatusRow) {
  runTarget.value = row
  kbRuns.value = []
  selectedRunId.value = 0
  runLog.value = []
  runLogOffset.value = 0
  showRunSheet.value = true
  await refreshRuns(true)
}

/** 拉一次运行历史；选中的 run 不在列表里（首次进入/被清理）就重新选最新一条 */
async function refreshRuns(reset = false) {
  const target = runTarget.value
  if (!target) return
  try {
    const list = await listKbRuns(target.id, 20)
    kbRuns.value = list
    if (!list.some((r) => r.id === selectedRunId.value)) {
      selectedRunId.value = list.length ? list[0].id : 0
      reset = true
    }
  } catch (e: any) {
    error.value = e?.response?.data?.detail || '加载执行记录失败'
  }
  await loadRunLog(reset)
  if (kbRuns.value.some((r) => RUNNING_STATUSES.has(r.status))) startRunPolling()
  else stopRunPolling()
}

async function selectRun(id: number) {
  selectedRunId.value = Number(id) || 0
  await loadRunLog(true)
}

/** 增量取日志；失败只吞掉（日志是辅助信息，不该把抽屉打成错误页） */
async function loadRunLog(reset = false) {
  const id = selectedRunId.value
  if (!id) return
  try {
    if (reset) {
      // 冷启动：接口只能从 offset 往后读，先翻到末尾再只留尾部
      // （否则看历史 run 只能看到最早那 500 行，反而看不到出错处）
      const all: KbLogLine[] = []
      let offset = 0
      for (let page = 0; page < 40; page += 1) {
        const chunk = await getKbRunLog(id, offset, 2000)
        all.push(...chunk.lines)
        offset = chunk.offset
        if (chunk.lines.length < 2000) break
      }
      runLog.value = all.slice(-LOG_TAIL_KEEP)
      runLogOffset.value = offset
    } else {
      const chunk = await getKbRunLog(id, runLogOffset.value, 2000)
      if (chunk.lines.length) {
        runLog.value = runLog.value.concat(chunk.lines).slice(-LOG_TAIL_KEEP)
        runLogOffset.value = chunk.offset
      }
    }
    await nextTick()
    const el = logViewport.value
    if (el) el.scrollTop = el.scrollHeight
  } catch { /* 忽略 */ }
}

function startRunPolling() {
  if (runPollTimer) return
  // 与 /kb/status 的 2s 轮询错开：抽屉里看的是单次 run 的阶段/百分比与日志尾
  runPollTimer = setInterval(() => { refreshRuns() }, 1500)
}
function stopRunPolling() { if (runPollTimer) { clearInterval(runPollTimer); runPollTimer = null } }

async function cancelSelectedRun() {
  const run = currentRun.value
  if (!run) return
  try {
    const res = await cancelKbRun(run.id)
    notifySuccess(res.message || '已请求取消')
    await refreshRuns()
    await loadRows()
  } catch (e: any) { notifyError(e?.response?.data?.detail || '取消失败') }
}

watch(showRunSheet, (open) => { if (!open) { stopRunPolling(); runTarget.value = null } })

// 表格空白填充：与资源列表卡片等高，仅真实数据超高才内部滚动
// 必须先于下面的 watch(immediate) 声明，否则 attachRowFillers 触发 TDZ 引用错误
const pg = useLocalPaging(displayRows)
const pagedRows = computed(() => pg.pageSlice(displayRows.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers, rowHeight, attach: attachRowFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedRows.value.length),
  pg.pageSize,
)

watch(() => props.show, (visible) => {
  if (visible) { loadRows().then(() => { if (hasRunning.value) startPolling() }); nextTick(attachRowFillers) } else stopPolling()
}, { immediate: true })
watch(showCreateDialog, (v) => { if (!v) { editingGroupName.value = ''; editingOriginalName.value = ''; groupMembers.value = []; groupMemberRemotes.value = new Set() } })
onUnmounted(() => { stopPolling(); stopRunPolling() })
</script>

<template>
  <div v-if="show" class="kb-page flex min-h-0 flex-1 flex-col min-w-0 overflow-x-hidden">
    <div class="mb-4 flex shrink-0 flex-wrap items-start justify-between gap-3">
      <div class="flex gap-2"><Button size="sm" @click="openCreateDialog">创建同步任务</Button><Button variant="outline" size="sm" title="把全部已开启 MCP 的图谱并成一个 MCP 入口，客户端只配这一条" @click="openGatewayDialog">统一网关</Button><Button variant="outline" size="sm" @click="loadRows">刷新</Button></div>
    </div>

    <div v-if="error && !showCreateDialog" class="mb-3 shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <div ref="tableViewport" class="min-h-0 flex-1 overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="w-[150px] text-center font-semibold">状态</TableHead>
              <TableHead class="w-[240px] text-center font-semibold">同步仓库及分支</TableHead>
              <TableHead class="w-[150px] text-center font-semibold" :title="INDEX_SCALE_HINT">索引规模</TableHead>
              <TableHead class="w-[190px] text-center font-semibold">最近同步时间</TableHead>
              <TableHead class="w-[380px] text-center font-semibold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <template v-for="row in pagedRows" :key="row.key">
              <!-- 跨库组：折叠为一行 -->
              <TableRow v-if="row.kind === 'group' && row.group">
                <TableCell class="text-center">
                  <Badge :variant="groupStatusVariant(row.group) as any">{{ groupStatus(row.group) }}</Badge>
                  <!-- 组行跟随正在跑的那个成员的进度条，否则组里谁在跑、跑到哪都要展开才知道 -->
                  <div v-if="groupBusyMember(row.group)" class="mt-1 px-1">
                    <div class="h-1 w-full overflow-hidden rounded bg-muted">
                      <div class="h-full rounded bg-primary transition-all" :style="{ width: progressWidth(groupBusyMember(row.group)!.last_percent) }" />
                    </div>
                    <div class="mt-0.5 truncate text-[10px] text-muted-foreground" :title="groupBusyMember(row.group)!.last_detail || ''">
                      {{ groupBusyMember(row.group)!.name }} · {{ progressText(groupBusyMember(row.group)!.last_percent, groupBusyMember(row.group)!.last_detail) }}
                    </div>
                  </div>
                </TableCell>
                <TableCell class="min-w-0 text-center">
                  <button type="button" class="inline-flex items-center gap-1 font-medium hover:underline" @click="toggleGroup(row.key)">
                    <span class="text-xs text-muted-foreground">{{ expandedGroups.has(row.key) ? '▾' : '▸' }}</span>
                    <span>跨库组·{{ row.group.name }}</span>
                    <Badge variant="outline" class="font-normal">{{ row.group.members.length }} 仓</Badge>
                  </button>
                  <!-- 组名就是 gitnexus 的目录名：中文/点号等会让 CLI 拒绝建组，跨库链接永远 0 -->
                  <div v-if="groupNameError(row.group.name)" class="mt-0.5 text-xs text-destructive" :title="groupNameError(row.group.name)">组名不合法，跨库链接无法建立（编辑组名可修复）</div>
                  <!-- 仓名拼接可能超长：限定宽度 + truncate 省略号，hover 看全量（列宽 240px，内边距留 ~20px） -->
                  <div
                    class="mx-auto mt-0.5 block max-w-[220px] truncate text-xs text-muted-foreground"
                    :title="row.group.members.map((r) => r.name).join('、')"
                  >{{ row.group.members.map((r) => r.name).join('、') }}</div>
                  <div class="mt-0.5 text-xs text-muted-foreground">{{ groupScheduleLabel(row.group) }}</div>
                </TableCell>
                <TableCell class="text-center">
                  <div class="font-medium tabular-nums" :title="NODES_HINT">{{ groupNodes(row.group).toLocaleString() }} <span class="text-xs font-normal text-muted-foreground">节点</span></div>
                  <div v-if="groupIndexCommitted(row.group)" class="text-xs text-muted-foreground" :title="EMBED_HINT">{{ groupEmbeddings(row.group).toLocaleString() }} 向量</div>
                  <div v-else class="text-xs text-amber-600" :title="UNCOMMITTED_HINT">向量未提交</div>
                  <div v-if="groupIncomplete(row.group)" class="text-xs text-destructive" :title="INCOMPLETE_HINT">索引不完整</div>
                  <div v-if="missingNamesOf(row.group.members)" class="text-xs text-destructive" :title="GROUP_MISSING_HINT">跨库成员未解析</div>
                </TableCell>
                <TableCell class="text-center text-xs">{{ groupTime(row.group) ? formatDate(groupTime(row.group)) : '-' }}</TableCell>
                <TableCell class="text-center">
                  <div class="flex flex-nowrap items-center justify-center gap-1">
                    <Button variant="outline" size="xs" @click="openRunSheet(groupBusyMember(row.group) || row.group.members[0])">详情</Button>
                    <Button variant="outline" size="xs" :disabled="groupRunning(row.group)" @click="manualRunGroup(row.group)">同步</Button>
                    <Button variant="outline" size="xs" @click="editGroup(row.group!)">编辑</Button>
                    <Button variant="outline" size="xs" @click="openMcpDialog(row.group.members[0])">MCP接入</Button>
                  </div>
                </TableCell>
              </TableRow>
              <TableRow v-for="m in (row.kind === 'group' && row.group && expandedGroups.has(row.key) ? row.group.members : [])" :key="row.key + '-m-' + m.id" class="bg-muted/30">
                <TableCell class="text-center">
                  <Badge :variant="rowStatusVariant(m) as any" :title="rowStatusTitle(m)">{{ rowStatusLabel(m) }}</Badge>
                  <div v-if="isActive(m)" class="mt-1 px-1">
                    <div class="h-1 w-full overflow-hidden rounded bg-muted">
                      <div class="h-full rounded bg-primary transition-all" :style="{ width: progressWidth(m.last_percent) }" />
                    </div>
                    <div class="mt-0.5 truncate text-[10px] text-muted-foreground" :title="m.last_detail || ''">{{ progressText(m.last_percent, m.last_detail) }}</div>
                  </div>
                </TableCell>
                <TableCell class="text-center">
                  <div class="pl-4 text-sm">└ {{ m.name }}<span v-if="m.stale" class="ml-1 text-xs text-amber-600">过期</span></div>
                  <div class="text-xs text-muted-foreground">{{ m.branch }} · {{ shortCommit(m.indexed_commit) }} · {{ scheduleLabel(m) }}</div>
                </TableCell>
                <TableCell class="text-center">
                  <div class="font-medium tabular-nums" :title="NODES_HINT">{{ (m.index_nodes || 0).toLocaleString() }} <span class="text-xs font-normal text-muted-foreground">节点</span></div>
                  <div v-if="isIndexCommitted(m)" class="text-xs text-muted-foreground" :title="EMBED_HINT">{{ (m.index_embeddings || 0).toLocaleString() }} 向量</div>
                  <div v-else class="text-xs text-amber-600" :title="UNCOMMITTED_HINT">向量未提交</div>
                  <div v-if="m.index_incomplete" class="text-xs text-destructive" :title="INCOMPLETE_HINT">索引不完整</div>
                  <div v-if="m.group_missing?.length" class="text-xs text-destructive" :title="GROUP_MISSING_HINT">跨库成员未解析</div>
                  <div v-if="m.snapshot_status === 'failed'" class="text-xs text-destructive" :title="SNAPSHOT_FAILED_HINT">快照未更新</div>
                  <div v-else-if="m.snapshot_commit" class="text-xs text-muted-foreground" :title="SNAPSHOT_HINT">快照 {{ m.snapshot_commit.slice(0, 9) }}</div>
                </TableCell>
                <TableCell class="text-center text-xs">{{ syncTime(m) ? formatDate(syncTime(m)) : '-' }}</TableCell>
                <TableCell class="text-center">
                  <div class="flex flex-nowrap items-center justify-center gap-1">
                    <Button variant="outline" size="xs" @click="openRunSheet(m)">详情</Button>
                    <Button variant="outline" size="xs" :disabled="isActive(m)" @click="manualRun(m)">同步</Button>
                    <Button v-if="m.index_incomplete" variant="outline" size="xs" class="text-destructive border-destructive/40" :disabled="isActive(m)" @click="manualRun(m, 'full')">重建索引</Button>
                    <Button variant="outline" size="xs" @click="openEditDialog(m)">编辑</Button>
                    <Button variant="destructive" size="xs" @click="removeTask(m)">删除</Button>
                  </div>
                </TableCell>
              </TableRow>
              <!-- 单库任务 -->
              <TableRow v-if="row.kind === 'single' && row.repo">
                <TableCell class="text-center">
                  <Badge :variant="rowStatusVariant(row.repo) as any" :title="rowStatusTitle(row.repo)">{{ rowStatusLabel(row.repo) }}</Badge>
                  <div v-if="isActive(row.repo)" class="mt-1 px-1">
                    <div class="h-1 w-full overflow-hidden rounded bg-muted">
                      <div class="h-full rounded bg-primary transition-all" :style="{ width: progressWidth(row.repo.last_percent) }" />
                    </div>
                    <div class="mt-0.5 truncate text-[10px] text-muted-foreground" :title="row.repo.last_detail || ''">{{ progressText(row.repo.last_percent, row.repo.last_detail) }}</div>
                  </div>
                </TableCell>
                <TableCell class="text-center">
                  <div class="font-medium">{{ row.repo.name }}</div>
                  <div class="text-xs text-muted-foreground">{{ row.repo.branch }} · {{ shortCommit(row.repo.indexed_commit) }}</div>
                  <div class="mt-0.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                    <Badge variant="outline" class="font-normal">单库</Badge>
                    <span>{{ scheduleLabel(row.repo) }}</span>
                  </div>
                </TableCell>
                <TableCell class="text-center">
                  <div class="font-medium tabular-nums" :title="NODES_HINT">{{ row.repo.index_nodes.toLocaleString() }} <span class="text-xs font-normal text-muted-foreground">节点</span></div>
                  <div v-if="isIndexCommitted(row.repo)" class="text-xs text-muted-foreground" :title="EMBED_HINT">{{ row.repo.index_embeddings.toLocaleString() }} 向量</div>
                  <div v-else class="text-xs text-amber-600" :title="UNCOMMITTED_HINT">向量未提交</div>
                  <div v-if="row.repo.index_incomplete" class="text-xs text-destructive" :title="INCOMPLETE_HINT">索引不完整</div>
                  <div v-if="row.repo.group_missing?.length" class="text-xs text-destructive" :title="GROUP_MISSING_HINT">跨库成员未解析</div>
                  <div v-if="row.repo.snapshot_status === 'failed'" class="text-xs text-destructive" :title="SNAPSHOT_FAILED_HINT">快照未更新</div>
                  <div v-else-if="row.repo.snapshot_commit" class="text-xs text-muted-foreground" :title="SNAPSHOT_HINT">快照 {{ row.repo.snapshot_commit.slice(0, 9) }}</div>
                </TableCell>
                <TableCell class="text-center text-xs">{{ syncTime(row.repo) ? formatDate(syncTime(row.repo)) : '-' }}</TableCell>
                <TableCell class="text-center">
                  <div class="flex flex-nowrap items-center justify-center gap-1">
                    <Button variant="outline" size="xs" @click="openRunSheet(row.repo)">详情</Button>
                    <Button variant="outline" size="xs" :disabled="isActive(row.repo)" @click="manualRun(row.repo)">同步</Button>
                    <Button v-if="row.repo.index_incomplete" variant="outline" size="xs" class="text-destructive border-destructive/40" :disabled="isActive(row.repo)" @click="manualRun(row.repo, 'full')">重建索引</Button>
                    <Button variant="outline" size="xs" @click="openEditDialog(row.repo)">编辑</Button>
                    <Button variant="outline" size="xs" @click="openMcpDialog(row.repo)">MCP接入</Button>
                    <Button variant="destructive" size="xs" title="删除同步任务" @click="removeTask(row.repo)">删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            </template>
            <TableRow v-for="n in fillers" :key="'kb-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: rowHeight + 'px' }" aria-hidden="true"><TableCell v-for="c in 5" :key="c" class="p-0" /></TableRow>
            <TableEmpty v-if="!loading && !pagedRows.length" :colspan="5" class="py-12 text-sm text-muted-foreground">暂无同步任务，点击上方“创建同步任务”从仓库目录添加</TableEmpty>
          </TableBody>
        </Table>
      </div>
    </div>
    <LocalPaginationBar class="shrink-0" :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />

    <!-- 创建/编辑同步任务 -->
    <Dialog v-model:open="showCreateDialog">
      <DialogContent class="sm:max-w-[680px]">
        <DialogHeader><DialogTitle>{{ isEdit ? '编辑同步任务' : (editingGroupName ? `编辑跨库组 · ${editingGroupName}` : '创建同步任务') }}</DialogTitle><DialogDescription>{{ isEdit ? '调整该仓的分支、定时、嵌入模型与跨库参与。' : (editingGroupName ? `组内 ${groupMembers.length} 个仓的定时/嵌入等共享设置会一次写全；勾选新仓库可增量加入组“${editingGroupName}”并自动建立跨库链接；改组名会把全部成员迁到新组并重建跨库链接。` : '从目录多选仓库（支持同一仓库多行不同别名）；选跨库则本批共建一个命名组并互建跨库链接，选单库则各自独立索引。创建后立即触发首次索引。') }}</DialogDescription></DialogHeader>
        <div class="max-h-[70vh] overflow-y-auto pr-1">
          <div class="grid gap-4 py-2">
            <div v-if="error" class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>
            <div v-if="editingGroupName && groupMembersDiffer" class="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-700">组内成员当前设置不一致（下表以首个仓库回填），保存后将统一为下表设置。</div>
            <!-- 仓库选择（仅创建）：目录多选 + 手动添加 -->
            <div v-if="!isEdit" class="grid gap-1.5">
              <Label>从仓库目录选择（可多选）</Label>
              <div class="max-h-40 overflow-y-auto rounded-lg border p-2">
                <label v-for="item in catalog" :key="item.name" class="flex items-center gap-2 py-1 text-sm" :class="{ 'opacity-60': isGroupMember(item) }">
                  <Checkbox :model-value="isCatalogChecked(item)" :disabled="isGroupMember(item)" @update:model-value="(v: any) => toggleCatalog(item, v === true)" />
                  <span class="font-medium">{{ item.name }}</span>
                  <span class="truncate text-xs text-muted-foreground">{{ item.remote }}</span>
                  <Badge v-if="isGroupMember(item)" variant="outline" class="ml-auto shrink-0 text-[10px]">已在组内</Badge>
                  <!-- 别名全库唯一：同名已被别的组/单库任务占用时，选入会自动加后缀，这里先点明 -->
                  <span v-else-if="takenAliases.has(item.name)" class="ml-auto shrink-0 text-[10px] text-amber-600" :title="`别名「${item.name}」已被其他任务占用（别名全库唯一）`">
                    别名已占用 → {{ nextFreeAlias(item.name) }}
                  </span>
                </label>
                <div v-if="!catalog.length" class="py-2 text-sm text-muted-foreground">目录为空，可手动添加任意 git 仓库。</div>
              </div>
              <p class="text-xs text-muted-foreground">别名全库唯一（跨库组、单库任务共用一份）：已被占用的仓选入时自动加 -2 / -3 后缀，可在下方“新增仓库”里改。</p>
            </div>

            <!-- 已选仓库明细（别名/地址/分支均可编辑） -->
            <div class="grid gap-2">
              <div class="flex items-center justify-between">
                <Label>{{ editingGroupName ? `新增仓库（${items.length}）` : `待建任务（${items.length}）` }}</Label>
                <Button v-if="!isEdit" variant="outline" size="xs" @click="addBlankDraft">手动添加仓库</Button>
              </div>
              <div v-for="(d, i) in items" :key="i" class="grid gap-2 rounded-lg border p-3">
                <div class="flex items-center gap-2">
                  <Input v-model="d.name" placeholder="仓库别名（唯一，如 agent-builder）" class="flex-1" />
                  <Button v-if="!isEdit" variant="ghost" size="xs" @click="removeDraft(i)">删除</Button>
                </div>
                <p v-if="isEdit" class="text-xs text-muted-foreground">
                  别名同时是 MCP 服务名：<span class="font-mono">gitnexus-{{ (d.name || '').trim() || '…' }}</span>。
                  改名会同步迁移本地检出、服务快照与 GitNexus 注册表（地址与 token 不变）；已接入的 MCP 客户端需更新服务名。
                </p>
                <Input v-model="d.remote" placeholder="git clone 地址（SSH 或 HTTPS 均可）" />
                <Input v-model="d.branch" placeholder="同步分支（默认 main）" class="w-56" />
              </div>
              <p v-if="!items.length" class="text-sm text-muted-foreground">尚未选择仓库。</p>
            </div>

            <!-- 索引模式：跨库命名组 vs 单库 -->
            <div class="grid gap-2 rounded-lg border p-3">
              <label class="flex items-center gap-2 text-sm" :title="editingGroupName ? '组编辑里不能把单个仓摘出组，请到仓级编辑里改' : ''">
                <Checkbox :model-value="form.crossRepo" :disabled="!!editingGroupName" @update:model-value="(v: any) => { form.crossRepo = v === true; if (form.crossRepo && !form.groupName) form.groupName = genGroupName() }" />跨库索引（多个仓库建跨库链接）
              </label>
              <!-- 组编辑：组名可直接改，组内全部仓随组迁移（后端 /kb/group/rename） -->
              <div v-if="form.crossRepo && editingGroupName" class="grid gap-1.5 pl-6">
                <Label>组名（改名会迁移组内全部仓，并重建跨库链接）</Label>
                <Input v-model="form.groupName" :placeholder="editingGroupName" class="max-w-sm" />
                <p class="text-xs text-muted-foreground">当前：{{ editingGroupName }}。组名是 GitNexus 的目录名：以字母或数字开头，只能含字母、数字、_、-（如 release-1-6-0），中文和点号会被拒绝。</p>
                <p v-if="groupNameError(editingGroupName)" class="text-xs text-destructive">{{ groupNameError(editingGroupName) }}。当前名字在 GitNexus 侧建不了组，跨库链接一直是 0，改成合法名字保存即可修复。</p>
              </div>
              <div v-else-if="form.crossRepo" class="grid gap-1.5 pl-6">
                <Label>跨库组（本批仓库加入的命名组）</Label>
                <div class="flex items-center gap-2">
                  <Select :model-value="groupMode" @update:model-value="(v: any) => { groupMode = v as 'existing' | 'new'; if (groupMode === 'new') form.groupName = genGroupName(); else if (existingGroups.length) form.groupName = existingGroups[0].group }">
                    <SelectTrigger class="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="existing" :disabled="!existingGroups.length">加入已有组</SelectItem>
                      <SelectItem value="new">新建组</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select v-if="groupMode === 'existing'" :model-value="form.groupName" @update:model-value="(v: any) => form.groupName = String(v)">
                    <SelectTrigger class="flex-1"><SelectValue placeholder="选择跨库组" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="g in existingGroups" :key="g.group" :value="g.group">{{ g.group }}（{{ g.members.length }} 仓）</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input v-else v-model="form.groupName" placeholder="新组名（自动生成可改）" class="flex-1" />
                </div>
                <p class="text-xs text-muted-foreground">加入已有组不会破坏原有索引，sync 会重建全组跨库链接。组名需以字母或数字开头，只能含字母、数字、_、-。</p>
              </div>
              <p v-else class="pl-6 text-xs text-muted-foreground">单库模式：每个仓库各自独立索引，不建跨库链接。</p>
            </div>

            <!-- 定时：每天 / 每隔 -->
            <div class="grid gap-2 rounded-lg border p-3">
              <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.scheduleEnabled" @update:model-value="(v: any) => form.scheduleEnabled = v === true" />定时同步（自动重建索引）</label>
              <div v-if="form.scheduleEnabled" class="flex flex-wrap items-center gap-2 pl-6 text-sm">
                <Select :model-value="form.scheduleMode" @update:model-value="(v: any) => form.scheduleMode = String(v) as 'daily' | 'interval'">
                  <SelectTrigger class="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">每天</SelectItem>
                    <SelectItem value="interval">每隔</SelectItem>
                  </SelectContent>
                </Select>
                <template v-if="form.scheduleMode === 'daily'">
                  <span class="text-muted-foreground">每日</span>
                  <Input v-model.number="form.cronHour" type="number" min="0" max="23" class="h-8 w-16 text-center" />
                  <span class="text-muted-foreground">时</span>
                  <Input v-model.number="form.cronMinute" type="number" min="0" max="59" class="h-8 w-16 text-center" />
                  <span class="text-muted-foreground">分触发</span>
                </template>
                <template v-else>
                  <span class="text-muted-foreground">每隔</span>
                  <Input v-model.number="form.intervalValue" type="number" min="1" class="h-8 w-20 text-center" />
                  <Select :model-value="form.intervalUnit" @update:model-value="(v: any) => form.intervalUnit = String(v) as 'minutes' | 'hours' | 'days'">
                    <SelectTrigger class="w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="minutes">分钟</SelectItem>
                      <SelectItem value="hours">小时</SelectItem>
                      <SelectItem value="days">天</SelectItem>
                    </SelectContent>
                  </Select>
                  <span class="text-muted-foreground">自动重建一次</span>
                </template>
              </div>
            </div>

            <!-- 嵌入与 submodule -->
            <div class="grid gap-2 rounded-lg border p-3">
              <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.embeddingsEnabled" @update:model-value="(v: any) => form.embeddingsEnabled = v === true" />启用语义嵌入（analyze --embeddings）</label>
              <div v-if="form.embeddingsEnabled" class="grid gap-1.5 pl-6">
                <Label for="kb-emb-model">Embedding 模型（平台线上服务）</Label>
                <Select :model-value="form.embeddingModelId" @update:model-value="(v: any) => form.embeddingModelId = String(v)">
                  <SelectTrigger id="kb-emb-model" class="w-full"><SelectValue placeholder="选择 embedding 模型" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">平台默认（未指定端点时走本地 ONNX）</SelectItem>
                    <SelectItem v-for="mm in embeddingModels" :key="mm.id" :value="String(mm.id)">{{ mm.model_name || ('模型 #' + mm.id) }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.includePro" @update:model-value="(v: any) => form.includePro = v === true" />同步嵌套 submodule（如 agent-builder 的 FastGPT + pro）</label>
            </div>
          </div>
        </div>
        <DialogFooter><Button variant="outline" @click="showCreateDialog = false">取消</Button><Button :disabled="submitting || !canSubmit" @click="submitForm">{{ submitLabel }}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- MCP 接入 -->
    <Dialog v-model:open="showMcpDialog">
      <DialogContent class="sm:max-w-[600px]">
        <DialogHeader><DialogTitle>MCP 接入 · {{ mcpTarget?.name }}</DialogTitle><DialogDescription>为该仓拉起 GitNexus MCP HTTP 网关，返回远程可达地址与 Bearer，供任意机器上的客户端接入。</DialogDescription></DialogHeader>
        <div class="grid gap-4 py-2">
          <div class="flex items-center gap-2 text-sm"><span class="text-muted-foreground">网关状态：</span><Badge :variant="mcpInfo?.status === 'running' ? 'secondary' : 'outline'">{{ mcpInfo?.status === 'running' ? '运行中' : '已停止' }}</Badge></div>
          <!-- 服务来源不是实现细节：它决定“这仓重建索引时我的调用会不会断”，得在地址旁边说清楚 -->
          <div v-if="mcpInfo" class="flex items-start gap-2 text-sm">
            <span class="text-muted-foreground shrink-0">数据来源：</span>
            <Badge :variant="mcpInfo.serves_snapshot ? 'secondary' : 'outline'">
              {{ mcpInfo.serves_snapshot ? `服务快照 ${(mcpInfo.snapshot_commit || '').slice(0, 9)}` : '构建槽' }}
            </Badge>
            <span class="text-xs leading-6 text-muted-foreground">{{ mcpInfo.serve_note }}</span>
          </div>
          <template v-if="mcpInfo?.status === 'running'">
            <div class="grid gap-1.5"><Label>Streamable HTTP 端点</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.messages_endpoint" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.messages_endpoint, '端点')">复制</Button></div></div>
            <div class="grid gap-1.5"><Label>Authorization 头</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.headers?.Authorization || ''" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.headers?.Authorization || '', '鉴权头')">复制</Button></div></div>
            <div class="grid gap-1.5"><Label>SSE 端点（遗留）</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.sse_endpoint" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.sse_endpoint, 'SSE 端点')">复制</Button></div></div>
            <div class="grid gap-1.5">
              <div class="flex items-center justify-between">
                <Label>MCP 配置 JSON（发给 Agent 接入）</Label>
                <Button variant="outline" size="sm" @click="copyText(mcpInfo!.json_config, 'JSON 配置')">复制 JSON</Button>
              </div>
              <pre class="max-h-52 overflow-auto rounded-lg border bg-muted/40 p-3 text-left font-mono text-xs whitespace-pre">{{ mcpInfo.json_config }}</pre>
            </div>
            <p class="text-xs text-muted-foreground">客户端配置：type=streamable-http，url 填上面端点，请求头带上 Authorization。当前端点主机为{{ hostSourceLabel(mcpInfo?.host_source) }}；若跨网段访问，请在服务端配置 KB_MCP_PUBLIC_BASE 为云主机对外 IP/域名。</p>
          </template>
          <p v-else class="text-sm text-muted-foreground">网关未运行。点击下方“启动网关”为该仓拉起 MCP 服务（需该仓已完成索引）。</p>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="showMcpDialog = false">关闭</Button>
          <Button v-if="mcpInfo?.status === 'running'" variant="destructive" :disabled="mcpBusy" @click="stopMcp">停止网关</Button>
          <Button v-else :disabled="mcpBusy" @click="restartMcp">{{ mcpBusy ? '正在启动...' : '启动网关' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 统一网关：一个 MCP 入口聚合全部图谱，先 list_graphs 再按 repo 路由 -->
    <Dialog v-model:open="showGatewayDialog">
      <DialogContent class="sm:max-w-[880px]">
        <DialogHeader>
          <DialogTitle>统一网关 · {{ gatewayInfo?.server_name || 'gitnexus-all' }}</DialogTitle>
          <DialogDescription>
            把全部已开启 MCP 的图谱并成<strong>一个</strong> MCP 入口：客户端只配这一条，
            模型先调 list_graphs 看清单（名字/分支/图谱版本/用途说明），选定后带 repo 参数调用。
            不再是每个图谱各配一条、靠 key 猜版本。
          </DialogDescription>
        </DialogHeader>
        <div class="grid gap-4 py-2">
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <span class="text-muted-foreground">网关状态：</span>
            <Badge :variant="gatewayInfo?.status === 'running' ? 'secondary' : 'outline'">{{ gatewayInfo?.status === 'running' ? '运行中' : '已停止' }}</Badge>
            <span class="text-muted-foreground">·</span>
            <span class="text-muted-foreground">清单里 {{ gatewayInfo?.graphs?.length || 0 }} 个图谱（仅统计已开 MCP 且已建索引的仓）</span>
          </div>
          <p v-if="gatewayInfo && !gatewayInfo.global_enabled" class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            服务端配置已关闭统一网关（KB_GATEWAY_ENABLED=false），此处的启动/重启不会被允许。
          </p>

          <template v-if="gatewayInfo?.status === 'running'">
            <div class="grid gap-1.5"><Label>Streamable HTTP 端点（客户端只配这一条）</Label><div class="flex gap-2"><Input readonly :model-value="gatewayInfo.endpoint" /><Button variant="outline" size="sm" @click="copyText(gatewayInfo!.endpoint, '端点')">复制</Button></div></div>
            <div class="grid gap-1.5"><Label>Authorization 头</Label><div class="flex gap-2"><Input readonly :model-value="gatewayInfo.headers?.Authorization || ''" /><Button variant="outline" size="sm" @click="copyText(gatewayInfo!.headers?.Authorization || '', '鉴权头')">复制</Button></div></div>
            <div class="grid gap-1.5">
              <div class="flex items-center justify-between">
                <Label>MCP 配置 JSON（发给 Agent 接入）</Label>
                <Button variant="outline" size="sm" @click="copyText(gatewayInfo!.json_config, 'JSON 配置')">复制 JSON</Button>
              </div>
              <pre class="max-h-40 overflow-auto rounded-lg border bg-muted/40 p-3 text-left font-mono text-xs whitespace-pre">{{ gatewayInfo.json_config }}</pre>
            </div>
            <p class="text-xs text-muted-foreground">
              当前端点主机为{{ hostSourceLabel(gatewayInfo?.host_source) }}；跨网段访问请把服务端 KB_GATEWAY_PUBLIC_BASE 配成云主机对外 IP/域名。
              改下面的用途说明、启停某个仓的网关、重建索引都会即时反映到清单里，<strong>不需要重启统一网关</strong>。
            </p>
          </template>
          <p v-else class="text-sm text-muted-foreground">统一网关未运行。点击下方“启动统一网关”拉起（它把各仓已有网关聚合起来，不重复建索引）。</p>

          <!-- 图谱清单：用途说明是模型选图的唯一依据，必须能在这一页直接改 -->
          <div class="grid gap-2">
            <Label>图谱清单与用途说明</Label>
            <div class="max-h-[320px] overflow-auto rounded-lg border">
              <Table>
                <TableHeader class="sticky top-0 z-10">
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="w-[150px] font-semibold">图谱 / 分支</TableHead>
                    <TableHead class="w-[130px] font-semibold">图谱版本</TableHead>
                    <TableHead class="w-[80px] font-semibold">网关</TableHead>
                    <TableHead class="font-semibold">用途说明（模型据此选图）</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="g in gatewayInfo?.graphs || []" :key="g.name">
                    <TableCell>
                      <div class="text-sm font-medium">{{ g.name }}</div>
                      <div class="text-xs text-muted-foreground">{{ g.branch || '—' }}</div>
                    </TableCell>
                    <TableCell>
                      <div class="font-mono text-xs">{{ (g.indexed_commit || '').slice(0, 9) || '—' }}</div>
                      <div v-if="g.head_commit && g.indexed_commit && !g.indexed_commit.startsWith(g.head_commit)" class="text-xs text-destructive" title="构建槽 HEAD 已前进：图谱落后，重建索引后才会包含新提交">落后 HEAD {{ g.head_commit }}</div>
                      <div v-else-if="g.indexed_at" class="text-xs text-muted-foreground">{{ g.indexed_at }}</div>
                    </TableCell>
                    <TableCell class="text-center">
                      <Badge :variant="g.status === 'running' ? 'secondary' : 'outline'">{{ g.status === 'running' ? '运行中' : '未运行' }}</Badge>
                    </TableCell>
                    <TableCell>
                      <Input
                        v-model="gatewaySceneDrafts[g.id]"
                        class="h-8"
                        :disabled="gatewaySavingIds.has(g.id)"
                        placeholder="如：1.6 分支线上问题排查（含 pro）；点外面或回车保存"
                        @blur="saveScene(g)"
                        @keyup.enter="saveScene(g)"
                      />
                    </TableCell>
                  </TableRow>
                  <TableEmpty v-if="!(gatewayInfo?.graphs || []).length" :colspan="4" class="py-8 text-sm text-muted-foreground">
                    还没有可聚合的图谱：先创建同步任务并完成索引，再到「MCP接入」把网关启动起来。
                  </TableEmpty>
                </TableBody>
              </Table>
            </div>
            <p class="text-xs text-muted-foreground">
              用途说明会原样出现在 list_graphs 里，写成“做什么 / 哪一版 / 适用场景”最好用；
              空着的图谱模型只能凭名字和分支猜。
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="showGatewayDialog = false">关闭</Button>
          <Button variant="outline" :disabled="gatewayBusy" @click="loadGateway">刷新清单</Button>
          <template v-if="gatewayInfo?.status === 'running'">
            <Button variant="outline" :disabled="gatewayBusy" @click="restartGateway">重启</Button>
            <Button variant="destructive" :disabled="gatewayBusy" @click="stopGateway">停止网关</Button>
          </template>
          <Button v-else :disabled="gatewayBusy" @click="startGateway">{{ gatewayBusy ? '正在启动...' : '启动统一网关' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 执行详情：阶段 + 真实进度 + 实时日志（后端 JSONL 按行增量读） -->
    <Sheet v-model:open="showRunSheet">
      <SheetContent class="sm:max-w-[760px]">
        <SheetHeader>
          <SheetTitle>执行详情 · {{ runTarget?.name || '' }}</SheetTitle>
          <SheetDescription>阶段与进度来自流水线实际执行的 run；日志为后端 JSONL 原文，运行中每 1.5 秒自动刷新，关掉抽屉即停。</SheetDescription>
        </SheetHeader>
        <div class="grid gap-3">
          <div v-if="currentRun" class="grid gap-2 rounded-lg border p-3">
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <Badge :variant="statusVariant(currentRun.status) as any">{{ statusLabel(currentRun.status) }}</Badge>
              <span class="text-muted-foreground">#{{ currentRun.id }}</span>
              <span class="text-muted-foreground">{{ runPhaseLabel(currentRun) }}</span>
              <span class="text-muted-foreground">{{ runDuration(currentRun) }}</span>
              <span v-if="currentRun.submodule_partial" class="text-xs text-amber-600">子模块同步降级</span>
              <span v-if="currentRun.retry_count" class="text-xs text-muted-foreground">第 {{ currentRun.retry_count }} 次重试</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded bg-muted">
              <div class="h-full rounded bg-primary transition-all" :style="{ width: progressWidth(currentRun.percent) }" />
            </div>
            <div class="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span class="truncate" :title="currentRun.detail">{{ currentRun.detail || runPhaseLabel(currentRun) }}</span>
              <span class="shrink-0 tabular-nums">{{ currentRun.percent || 0 }}%</span>
            </div>
            <div v-if="currentRun.error_message" class="whitespace-pre-wrap rounded-md bg-destructive/5 px-2 py-1 text-xs text-destructive">{{ currentRun.error_message }}</div>
          </div>
          <div v-else class="rounded-lg border px-3 py-6 text-center text-sm text-muted-foreground">该任务还没有执行记录</div>

          <div v-if="kbRuns.length > 1" class="flex items-center gap-2 text-sm">
            <Label class="shrink-0">历史执行</Label>
            <Select :model-value="String(selectedRunId)" @update:model-value="(v: any) => selectRun(Number(v))">
              <SelectTrigger class="flex-1"><SelectValue placeholder="选择一次执行" /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="r in kbRuns" :key="r.id" :value="String(r.id)">
                  #{{ r.id }} · {{ formatDate(r.started_at) }} · {{ statusLabel(r.status) }} · {{ runPhaseLabel(r) }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="grid gap-1.5">
            <Label>运行日志（最新在底部）</Label>
            <div ref="logViewport" class="h-[42vh] overflow-auto rounded-lg border bg-muted/30 p-2 font-mono text-[11px] leading-5">
              <div v-for="(line, i) in runLog" :key="i" class="whitespace-pre-wrap break-all">
                <span class="text-muted-foreground">{{ (line.ts || '').replace('T', ' ').slice(5) }}</span>
                <span class="ml-1" :class="line.level === 'ERROR' ? 'text-destructive' : line.level === 'WARN' ? 'text-amber-600' : ''">{{ line.message }}</span>
              </div>
              <div v-if="!runLog.length" class="py-4 text-center text-muted-foreground">暂无日志</div>
            </div>
          </div>
        </div>
        <SheetFooter>
          <Button variant="outline" @click="showRunSheet = false">关闭</Button>
          <Button v-if="currentRunActive" variant="destructive" @click="cancelSelectedRun">取消本次执行</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
.kb-page :deep(table) { width: 100%; table-layout: fixed; }
.kb-page :deep(th), .kb-page :deep(td) { text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
.kb-page :deep([data-slot="table-container"]) { max-width: 100%; overflow-x: auto !important; }
</style>
