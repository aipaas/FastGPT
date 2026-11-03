<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { Download } from 'lucide-vue-next'
import {
  cancelReviewTask, createReviewConfigs, deleteReviewConfig, deleteReviewTask,
  exportReviewJson, getReviewAgent, getReviewTask, getReviewTaskLog,
  listReviewConfigs, listReviewIssues, listReviewRepos, listReviewTasks, runReviewConfigNow,
  toggleReviewConfig, updateReviewConfig, listReviewCommits,
  type ReviewAgentSettings, type ReviewCommit, type ReviewIssue,
  type ReviewLogLine, type ReviewRepoOption, type ReviewTask,
  type ReviewTaskConfig, type ReviewTaskCreatePayload, type ReviewTaskDetail,
} from '../api/code_review'
import { listApiKeys, type ApiKeyItem } from '../api/platform'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { confirmAction, errorMessage, notifyError, notifySuccess } from '../utils/notify'
import { useLocalPaging } from '../utils/localPaging'
import { useTableFillers } from '../utils/tableFillers'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean }>()

const configs = ref<ReviewTaskConfig[]>([])
const repos = ref<ReviewRepoOption[]>([])
const agent = ref<ReviewAgentSettings | null>(null)
const apiKeys = ref<ApiKeyItem[]>([])
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const showCreateDialog = ref(false)
let pollTimer: ReturnType<typeof setInterval> | null = null

/** 与后端 scan_runtime.ACTIVE_STATUSES 同集合；界面把它归成「执行中」，细分阶段看进度列 */
const ACTIVE_STATUSES = new Set(['queued', 'cloning', 'scanning', 'resolving', 'ui_testing', 'ai_analyzing', 'preparing', 'diffing', 'matching', 'agent_reviewing', 'parsing'])
const STATUS_LABELS: Record<string, string> = {
  queued: '排队中', preparing: '执行中', diffing: '执行中', agent_reviewing: '执行中', parsing: '执行中',
  success: '成功', failed: '失败', cancelled: '已取消', skipped: '已跳过', never: '未执行', running: '执行中',
}
const TRIGGER_LABELS: Record<string, string> = { manual: '手动', cron: '定时', run_now: '立即执行' }
const SURFACE_LABELS: Record<string, string> = { ui: '界面链路', backend: '后端链路', both: '界面+后端' }
const SEVERITY_LABELS: Record<string, string> = { high: '高', medium: '中', low: '低', warning: '提示' }
/** agent 工具的可选值与后端 agent_tool 校验同集合；两种 CLI 的命令形态同构 */
const AGENT_TOOLS = ['claude', 'csc']

// ---------------------------------------------------------------- 建任务 / 改任务
const editingId = ref<number | null>(null)
const isEdit = computed(() => editingId.value !== null)
interface ReviewDraftItem { name: string; repo_name: string; branch: string }
const items = ref<ReviewDraftItem[]>([])
const form = reactive({
  scheduleEnabled: true,
  scheduleMode: 'daily' as 'daily' | 'interval',
  cronHour: 2, cronMinute: 0,
  intervalValue: 6, intervalUnit: 'hours' as 'minutes' | 'hours' | 'days',
  includeSubmodule: true,
  agentTool: 'claude',
  /** 0 = 不绑定；其余为平台开放 API Key 的 id（仅归属/外部触发鉴权，不注入 CLI） */
  apiKeyId: 0,
})

function toIntervalMinutes() {
  const v = Math.max(1, Number(form.intervalValue) || 0)
  return form.intervalUnit === 'hours' ? v * 60 : form.intervalUnit === 'days' ? v * 1440 : v
}
function splitInterval(minutes: number): { value: number; unit: 'minutes' | 'hours' | 'days' } {
  const m = Math.max(1, minutes || 360)
  if (m % 1440 === 0) return { value: m / 1440, unit: 'days' }
  if (m % 60 === 0) return { value: m / 60, unit: 'hours' }
  return { value: m, unit: 'minutes' }
}

function resetForm() {
  items.value = []
  form.scheduleEnabled = true
  form.scheduleMode = 'daily'; form.cronHour = 2; form.cronMinute = 0
  form.intervalValue = 6; form.intervalUnit = 'hours'
  form.includeSubmodule = true
  form.agentTool = agent.value?.tool || 'claude'
  form.apiKeyId = 0
}

/** 建任务选的是代码仓库；每行附带图谱快照时间，未建快照的仓一眼可辨 */
function isRepoChecked(repo: ReviewRepoOption) { return items.value.some((d) => d.repo_name === repo.name) }
function toggleRepo(repo: ReviewRepoOption, checked: boolean) {
  if (checked) {
    if (!isRepoChecked(repo)) items.value.push({ name: `${repo.name} 代码 review`, repo_name: repo.name, branch: repo.branch || 'main' })
  } else {
    items.value = items.value.filter((d) => d.repo_name !== repo.name)
  }
}
function addBlankDraft() { items.value.push({ name: '', repo_name: '', branch: 'main' }) }
function removeDraft(index: number) { items.value.splice(index, 1) }
/** 手填行的仓名：从可选列表挑（凭空填的仓名后端会直接拒） */
function setDraftRepo(index: number, name: string) {
  items.value[index].repo_name = name
  const hit = repos.value.find((r) => r.name === name)
  if (hit && !items.value[index].branch) items.value[index].branch = hit.branch || 'main'
}

function buildPayload(d: ReviewDraftItem): ReviewTaskCreatePayload {
  return {
    name: d.name.trim(),
    repo_name: d.repo_name.trim(),
    scan_branch: d.branch.trim() || 'main',
    enabled: form.scheduleEnabled,
    schedule_mode: form.scheduleMode,
    cron_hour: Number(form.cronHour), cron_minute: Number(form.cronMinute),
    interval_minutes: form.scheduleMode === 'interval' ? toIntervalMinutes() : 0,
    include_submodule: form.includeSubmodule,
    agent_tool: form.agentTool as 'claude' | 'csc',
    api_key_id: form.apiKeyId || null,
  }
}

async function loadRepos() {
  try { repos.value = await listReviewRepos() } catch { repos.value = [] }
}
async function loadAgent() {
  try { agent.value = await getReviewAgent() } catch { agent.value = null }
}
async function loadApiKeys() {
  try { apiKeys.value = await listApiKeys() } catch { apiKeys.value = [] }
}

async function openCreateDialog() {
  editingId.value = null
  error.value = ''
  resetForm()
  await Promise.all([loadRepos(), loadAgent(), loadApiKeys()])
  showCreateDialog.value = true
}

async function openEditDialog(row: ReviewTaskConfig) {
  editingId.value = row.id
  error.value = ''
  resetForm()
  items.value = [{ name: row.name, repo_name: row.repo_name, branch: row.scan_branch }]
  form.scheduleEnabled = Number(row.enabled) === 1
  form.scheduleMode = row.schedule_mode === 'interval' ? 'interval' : 'daily'
  const iv = splitInterval(row.interval_minutes || 0)
  form.intervalValue = iv.value; form.intervalUnit = iv.unit
  form.cronHour = row.cron_hour ?? 2; form.cronMinute = row.cron_minute ?? 0
  form.includeSubmodule = row.include_submodule
  form.agentTool = row.agent_tool || 'claude'
  form.apiKeyId = row.api_key_id || 0
  await Promise.all([loadRepos(), loadApiKeys()])
  showCreateDialog.value = true
}

const validDraftCount = computed(() => items.value.filter((d) => d.name.trim() && d.repo_name.trim()).length)
const canSubmit = computed(() => validDraftCount.value > 0)

async function submitForm(runNow = true) {
  if (busy.value) return
  error.value = ''
  const valid = items.value.filter((d) => d.name.trim() && d.repo_name.trim())
  if (!valid.length) { error.value = '请至少选择一个仓库（任务名与仓库都不能为空）'; return }
  busy.value = true
  try {
    if (isEdit.value && editingId.value != null) {
      await updateReviewConfig(editingId.value, buildPayload(valid[0]))
      showCreateDialog.value = false
      notifySuccess('扫描任务已更新，下次执行时间已按新周期重排')
      await loadConfigs()
      return
    }
    const res = await createReviewConfigs(valid.map(buildPayload), runNow)
    const notes: string[] = []
    if (res.created.length) {
      notes.push(`已创建 ${res.created.length} 个扫描任务`)
      if (runNow) notes.push(`开始 agent 检视${res.run_skipped.length ? `（${res.run_skipped.length} 个未起跑）` : ''}`)
    }
    if (res.skipped.length) notes.push(`跳过 ${res.skipped.length}：${res.skipped.map((s) => `${s.name}——${s.reason}`).join('；').slice(0, 200)}`)
    if (res.failed.length) notes.push(`失败 ${res.failed.length}：${res.failed.map((f) => `${f.name}——${f.error}`).join('；').slice(0, 200)}`)
    if (!res.created.length) {
      // 一个都没建成就是失败：留在对话框里让用户改，不要把错误一闪而过
      error.value = res.failed[0]?.error || (res.skipped.length ? '所选仓库分支已有同名任务' : '未创建任何任务')
      notifyError(error.value)
      await loadConfigs()
      return
    }
    showCreateDialog.value = false
    notifySuccess(notes.join('；'))
    await loadConfigs()
    startPolling()
  } catch (e: any) {
    const detail = errorMessage(e, isEdit.value ? '更新扫描任务失败' : '创建扫描任务失败')
    error.value = detail; notifyError(detail)
  } finally { busy.value = false }
}

// ---------------------------------------------------------------- 列表与行内动作

async function loadConfigs() {
  loading.value = true
  try { configs.value = await listReviewConfigs() } catch (e: any) { error.value = errorMessage(e, '加载扫描任务失败') } finally { loading.value = false }
}
const hasActive = computed(() => configs.value.some((row) => isActive(row)))

function isActive(row: ReviewTaskConfig) { return !!row.last_task && ACTIVE_STATUSES.has(row.last_task.status) }
function statusLabel(status: string) { return STATUS_LABELS[status] || status }
function rowStatusLabel(row: ReviewTaskConfig) {
  if (isActive(row)) return '执行中'
  if (row.last_task) return statusLabel(row.last_task.status)
  return row.last_run_status === 'skipped' ? '已跳过' : statusLabel(row.last_run_status || 'never')
}
function rowStatusVariant(row: ReviewTaskConfig) {
  const status = row.last_task ? row.last_task.status : row.last_run_status
  if (isActive(row)) return 'default'
  if (status === 'success') return 'secondary'
  if (status === 'failed') return 'destructive'
  return 'outline'
}
function progressWidth(percent: number) { return `${Math.max(2, Math.min(100, Math.round(percent || 0)))}%` }
/** 实时进度：活动任务把后端 stage 原文递到脸上（agent 检视中 · 已检视 N 处），终态只说结论 */
function progressText(row: ReviewTaskConfig) {
  const task = row.last_task
  if (!task) return row.enabled ? '等待首次执行' : '仅手动执行'
  if (ACTIVE_STATUSES.has(task.status)) return `${task.stage || '执行中'} · ${task.progress}%`
  if (task.status === 'success') return `已完成 · ${task.issue_count} 条问题`
  return task.error_message || task.stage || statusLabel(task.status)
}
function formatTime(value: string) { return value ? value.replace('T', ' ') : '-' }
function shortSha(value: string) { return value ? value.slice(0, 8) : '-' }
/** 操作步骤按行拆成有序列表；单行/空值返回空数组，走纯文本展示 */
function reproSteps(value: string): string[] {
  const lines = String(value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  return lines.length > 1 ? lines : []
}
// ── 长文本折叠：问题详情/依据等大段文字默认只露前几行，点「展开全文」看完整内容。
//    不折叠的话 agent 报告里动辄十几行的段落会把一行问题撑到整屏高。
const LONG_TEXT_LIMIT = 170
const expandedFields = ref<Set<string>>(new Set())
function isLongText(value?: string | null): boolean {
  const text = String(value || '')
  return text.length > LONG_TEXT_LIMIT || text.split(/\r?\n/).length > 5
}
function clampClass(key: string, value?: string | null): string {
  return !expandedFields.value.has(key) && isLongText(value) ? 'line-clamp-5' : ''
}
function toggleField(key: string) {
  const next = new Set(expandedFields.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedFields.value = next
}
// ── 跨列去重：agent 报告经常把同一段话同时塞进详情、技术影响、依据，三处原文重复
//    会把一行撑到整屏。内容（压缩空白后）与先展示的字段互为包含时，后者只留一句提示。
const DUP_MIN = 40
function normDup(value?: string | null) { return String(value || '').replace(/\s+/g, '') }
function dupLabel(value?: string | null, against: Array<[string, string | null | undefined]> = []): string {
  const v = normDup(value)
  if (v.length < DUP_MIN) return ''
  for (const [label, other] of against) {
    const o = normDup(other)
    if (o.length >= DUP_MIN && (o.includes(v) || v.includes(o))) return label
  }
  return ''
}
function dupLabels(issue: ReviewIssue) {
  const base: Array<[string, string | null | undefined]> = [['问题详情', issue.detail]]
  return {
    impact: dupLabel(issue.impact, [...base, ['业务影响', issue.business_impact]]),
    evidence: dupLabel(issue.evidence, base),
  }
}
// ── 详情正文结构化：agent 报告常写成「· 一句话：…/- 业务影响：…」的标签行，
//    直接渲染会和右侧结构化字段重复且风格不统一。解析成标签段后：
//    已有同名字段承载的段跳过，剩下的用统一的徽标+正文栅格展示。
const LABEL_LINE_RE = /^\s*(?:[-·•*→]\s*)?([^：:]{1,8})[：:]\s*(.+)$/
function parseLabeled(text?: string | null): Array<{ label: string; text: string }> {
  const out: Array<{ label: string; text: string }> = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = LABEL_LINE_RE.exec(line)
    if (match) out.push({ label: match[1], text: match[2] })
    else out.push({ label: '', text: line })
  }
  return out
}
// 标签 → 已有的结构化字段；字段有值时详情里的同名段不再重复渲染
const SEG_FIELD: Record<string, string> = {
  业务影响: 'business_impact', 受影响入口: 'affected_entries', 预期现象: 'expected_symptom',
  操作步骤: 'repro_path', 技术影响: 'impact', 页面: 'page_path', 后端入口: 'backend_entry',
}
function labeledSegs(issue: ReviewIssue, text?: string | null) {
  const record = issue as unknown as Record<string, string | null | undefined>
  return parseLabeled(text).filter((seg) => {
    if (!seg.label) return true
    if ((seg.label === '一句话' || seg.label === '概述') && issue.plain_summary) return false
    const field = SEG_FIELD[seg.label]
    if (!field) return true
    const fieldValue = normDup(record[field])
    const segText = normDup(seg.text)
    if (!fieldValue) return true
    return !(segText.length >= 20 && (segText.includes(fieldValue) || fieldValue.includes(segText)))
  })
}
function detailSegs(issue: ReviewIssue) { return labeledSegs(issue, issue.detail) }
function evidenceSegs(issue: ReviewIssue) { return labeledSegs(issue, issue.evidence) }
// agent 用「见 agent 报告详情」或「---」之类占位的话按空值处理，弱化显示
const FILLER_NORMS = new Set(['按agent报告描述的现象观察', '见agent报告详情', '详见agent报告详情'])
function isFiller(value?: string | null) {
  const text = normDup(value)
  return !text || FILLER_NORMS.has(text) || /^(?:-{2,}|—+|\/+)$/.test(text)
}
/** 位置路径拆成 目录（弱化） + 文件名（正常），长路径断行不再糊成一片 */
function splitPath(value?: string | null) {
  const text = String(value || '')
  const index = text.lastIndexOf('/')
  return index > 0 ? { dir: text.slice(0, index + 1), base: text.slice(index + 1) } : { dir: '', base: text }
}
function windowText(task: ReviewTaskConfig['last_task']) {
  if (!task) return ''
  return `${shortSha(task.base_commit)}..${shortSha(task.head_commit)}`
}
function nextRunText(row: ReviewTaskConfig) {
  if (!Number(row.enabled)) return '定时未启用'
  return row.next_run_time ? formatTime(row.next_run_time) : '调度器尚未挂载任务'
}
function lastAutoRunText(row: ReviewTaskConfig) {
  if (!row.last_run_time) return '尚无自动执行'
  return `${statusLabel(row.last_run_status)} · ${formatTime(row.last_run_time)}`
}

async function manualRun(row: ReviewTaskConfig) {
  if (isActive(row)) return
  error.value = ''
  try {
    await runReviewConfigNow(row.id)
    notifySuccess(`已下发「${row.name}」一次 agent 检视`)
    await loadConfigs(); startPolling()
  } catch (e: any) {
    // 跳过原因（快照未就绪 / 已有任务在跑 / 无合入内容）直接落错误条：409 不是异常，是判据
    error.value = errorMessage(e, '立即执行失败')
    await loadConfigs()
  }
}

async function toggleSchedule(row: ReviewTaskConfig) {
  try {
    const next = await toggleReviewConfig(row.id, !Number(row.enabled))
    configs.value = configs.value.map((item) => (item.id === next.id ? next : item))
    notifySuccess(Number(next.enabled) ? '定时已启用，下次执行时间见列表' : '定时已暂停，仍可手动立即执行')
  } catch (e: any) { error.value = errorMessage(e, '切换定时失败') }
}

async function cancelRowTask(row: ReviewTaskConfig) {
  const task = row.last_task
  if (!task) return
  try {
    await cancelReviewTask(task.id)
    notifySuccess('已发送取消，正在终止 agent 子进程')
    await loadConfigs(); startPolling()
  } catch (e: any) { error.value = errorMessage(e, '取消任务失败') }
}

function deleteConfig(row: ReviewTaskConfig) {
  if (isActive(row)) { error.value = '任务正在执行，请先取消后再删除'; return }
  confirmAction(
    `删除扫描任务「${row.name}」后，历史扫描记录与报告保留（只解除归属）。确定吗？`,
    async () => {
      try {
        await deleteReviewConfig(row.id)
        configs.value = configs.value.filter((item) => item.id !== row.id)
        if (detailTarget.value?.id === row.id) showDetailSheet.value = false
        notifySuccess('扫描任务已删除（历史报告保留）')
      } catch (e: any) { error.value = errorMessage(e, '删除扫描任务失败') }
    },
    '删除扫描任务',
  )
}

// ---------------------------------------------------------------- agent 预检

/** 未找到 CLI 要看得见；配置入口统一在右上角平台设置，这里只提示 */
const agentHint = computed(() => {
  if (!agent.value) return ''
  return agent.value.detected_path ? '' : `未找到 ${agent.value.tool} 可执行文件：到右上角“平台设置”一键探测（含登录态）或填写本机绝对路径`
})

// ---------------------------------------------------------------- 详情抽屉
const showDetailSheet = ref(false)
const detailTarget = ref<ReviewTaskConfig | null>(null)
const detailTasks = ref<ReviewTask[]>([])
const selectedTaskId = ref(0)
const taskDetail = ref<ReviewTaskDetail | null>(null)
const commits = ref<ReviewCommit[]>([])
const logLines = ref<ReviewLogLine[]>([])
const logOffset = ref(0)
const logViewport = ref<HTMLElement | null>(null)
const issues = ref<ReviewIssue[]>([])
const issueTotal = ref(0)
/** 详情 TAB：问题清单 / 运行日志 / 任务配置信息 */
const activeDetailTab = ref('issues')
let detailPollTimer: ReturnType<typeof setInterval> | null = null
// 抽屉只留尾部这么多行：一次 agent 检视输出上千行 stream-json，全渲染会卡住
const LOG_TAIL_KEEP = 1500

function apiKeyLabel(id: number | null | undefined) {
  if (!id) return '不绑定（任何有效开放密钥都可触发）'
  const hit = apiKeys.value.find((item) => item.id === id)
  return hit ? `${hit.name}（${hit.prefix}…）` : `#${id}`
}

const issuePg = useLocalPaging(issueTotal, 20)
const tableViewport = ref<HTMLElement | null>(null)
const issuesViewport = ref<HTMLElement | null>(null)
const {
  fillers: taskFillers, rowHeight: taskRowH, attach: attachTaskFillers,
} = useTableFillers(tableViewport, computed(() => configs.value.length), computed(() => Math.max(configs.value.length, 20)))
const {
  fillers: issueFillers, rowHeight: issueRowH, attach: attachIssueFillers,
} = useTableFillers(issuesViewport, computed(() => issues.value.length), issuePg.pageSize)

const detailActive = computed(() => !!taskDetail.value && ACTIVE_STATUSES.has(taskDetail.value.status))
const detailGraphTime = computed(() => taskDetail.value?.graph_updated_at || detailTarget.value?.graph_updated_at || '')
const coveragePercent = computed(() => {
  const total = Number(taskDetail.value?.coverage_total || 0)
  if (!total) return 0
  return Math.round((Number(taskDetail.value?.coverage_files || 0) / total) * 100)
})

async function openDetail(row: ReviewTaskConfig) {
  detailTarget.value = row
  activeDetailTab.value = 'issues'
  issuePg.setPage(1)
  showDetailSheet.value = true
  await refreshDetail(true)
}

/** 拉一次该任务的执行历史；选中的任务不在列表里（首次进入）就落到最新一条 */
async function refreshDetail(reset = false) {
  const target = detailTarget.value
  if (!target) return
  try {
    detailTasks.value = await listReviewTasks({ config_id: target.id, limit: 20 })
    if (!detailTasks.value.some((t) => t.id === selectedTaskId.value)) {
      selectedTaskId.value = detailTasks.value.length ? detailTasks.value[0].id : 0
      reset = true
    }
    if (!selectedTaskId.value) return
    taskDetail.value = await getReviewTask(selectedTaskId.value)
    // 抽屉打开时 config 行可能已被轮询刷新过，四字段以最新一行为准
    detailTarget.value = configs.value.find((row) => row.id === target.id) || target
  } catch (e: any) { error.value = errorMessage(e, '加载执行记录失败') }
  await loadTaskLog(reset)
  await loadIssues()
  await loadCommits()
  if (detailActive.value) startDetailPolling()
  else stopDetailPolling()
}

async function selectTask(id: number) {
  selectedTaskId.value = Number(id) || 0
  issuePg.setPage(1)
  await refreshDetail(true)
}

/** 增量取日志：失败只吞掉（日志是辅助信息，不该把抽屉打成错误页） */
async function loadTaskLog(reset = false) {
  const id = selectedTaskId.value
  if (!id) return
  try {
    if (reset) {
      // 冷启动：接口只能从 offset 往后读，先翻到末尾再只留尾部
      const all: ReviewLogLine[] = []
      let offset = 0
      for (let page = 0; page < 40; page += 1) {
        const chunk = await getReviewTaskLog(id, offset, 2000)
        all.push(...chunk.lines)
        offset = chunk.offset
        if (chunk.lines.length < 2000) break
      }
      logLines.value = all.slice(-LOG_TAIL_KEEP)
      logOffset.value = offset
    } else {
      const chunk = await getReviewTaskLog(id, logOffset.value, 2000)
      if (chunk.lines.length) {
        logLines.value = logLines.value.concat(chunk.lines).slice(-LOG_TAIL_KEEP)
        logOffset.value = chunk.offset
      }
    }
    await nextTick()
    const el = logViewport.value
    if (el) el.scrollTop = el.scrollHeight
  } catch { /* 忽略 */ }
}

async function loadIssues() {
  if (!selectedTaskId.value) return
  try {
    const result = await listReviewIssues(selectedTaskId.value, (issuePg.page.value - 1) * issuePg.pageSize.value, issuePg.pageSize.value)
    issues.value = result.items
    issueTotal.value = result.total
  } catch (e: any) { error.value = errorMessage(e, '加载问题详情失败') }
}

async function loadCommits() {
  if (!selectedTaskId.value) { commits.value = []; return }
  try {
    commits.value = await listReviewCommits(selectedTaskId.value)
  } catch { commits.value = [] /* 提交清单是辅助信息，失败不把抽屉打成错误页 */ }
}

async function cancelDetailTask() {
  const task = taskDetail.value
  if (!task) return
  try {
    await cancelReviewTask(task.id)
    notifySuccess('已发送取消，正在终止 agent 子进程')
    await refreshDetail()
    await loadConfigs()
    startPolling()
  } catch (e: any) { error.value = errorMessage(e, '取消任务失败') }
}

function deleteDetailTask() {
  const task = taskDetail.value
  if (!task) return
  if (ACTIVE_STATUSES.has(task.status)) { error.value = '任务正在执行，请先取消后再删除'; return }
  confirmAction(`删除执行记录 ${task.task_no} 会连同本次的 ${task.issue_count} 条问题一起清除，确定吗？`, async () => {
    try {
      await deleteReviewTask(task.id)
      showDetailSheet.value = false
      notifySuccess('执行记录已删除')
      await loadConfigs()
    } catch (e: any) { error.value = errorMessage(e, '删除执行记录失败') }
  }, '删除执行记录')
}

async function exportJson() {
  if (!selectedTaskId.value) return
  try {
    const blob = await exportReviewJson(selectedTaskId.value)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `code-review-${taskDetail.value?.repo_name || 'agent-builder'}-${taskDetail.value?.task_no || selectedTaskId.value}-${(taskDetail.value?.finished_at || '').slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
    notifySuccess('本次检视已导出 JSON')
  } catch (e: any) { error.value = errorMessage(e, 'JSON 导出失败') }
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => {
    await loadConfigs()
    if (!hasActive.value) stopPolling()
  }, 1500)
}
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }

function startDetailPolling() {
  if (detailPollTimer) return
  detailPollTimer = setInterval(() => { refreshDetail() }, 1500)
}
function stopDetailPolling() { if (detailPollTimer) { clearInterval(detailPollTimer); detailPollTimer = null } }

watch([issuePg.page, issuePg.pageSize], () => { if (selectedTaskId.value) loadIssues() })
/** TAB 内容是懒挂载的：切回来要重新挂 ResizeObserver / 把日志滚到最新 */
watch(activeDetailTab, async (tab) => {
  await nextTick()
  if (tab === 'issues') attachIssueFillers()
  if (tab === 'logs') {
    const el = logViewport.value
    if (el) el.scrollTop = el.scrollHeight
  }
})
watch(showDetailSheet, (open) => {
  if (open) nextTick(attachIssueFillers)
  else { stopDetailPolling(); detailTarget.value = null; selectedTaskId.value = 0; commits.value = [] }
})
watch(() => props.show, (visible) => {
  if (visible) {
    error.value = ''
    showDetailSheet.value = false
    loadAgent()
    loadConfigs().then(() => { if (hasActive.value) startPolling() })
    nextTick(attachTaskFillers)
  } else stopPolling()
}, { immediate: true })
onUnmounted(() => { stopPolling(); stopDetailPolling() })
</script>

<template>
  <div v-if="show" class="code-review-page flex min-h-0 flex-1 flex-col min-w-0 overflow-x-hidden">
    <div class="mb-4 flex shrink-0 flex-wrap items-start justify-between gap-3">
      <div class="flex gap-2">
        <Button size="sm" @click="openCreateDialog">创建扫描任务</Button>
        <Button variant="outline" size="sm" @click="loadConfigs">刷新</Button>
      </div>
    </div>

    <div v-if="agentHint" class="mb-3 shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-700">
      <span class="whitespace-pre-wrap break-words">{{ agentHint }}</span>
    </div>

    <div v-if="error && !showCreateDialog" class="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <span class="whitespace-pre-wrap break-words">{{ error }}</span>
      <Button variant="outline" size="xs" @click="error = ''">关闭</Button>
    </div>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <div ref="tableViewport" class="min-h-0 flex-1 overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="w-[240px] text-center font-semibold">扫描任务</TableHead>
              <TableHead class="w-[110px] text-center font-semibold">状态</TableHead>
              <TableHead class="w-[250px] text-center font-semibold">实时进度</TableHead>
              <TableHead class="w-[170px] text-center font-semibold">最近扫描时间</TableHead>
              <TableHead class="w-[220px] text-center font-semibold">扫描范围</TableHead>
              <TableHead class="w-[90px] text-center font-semibold">问题数量</TableHead>
              <TableHead class="w-[260px] text-center font-semibold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="row in configs" :key="row.id">
              <TableCell class="min-w-0 text-center">
                <div class="font-medium">{{ row.name }}</div>
                <div class="text-xs text-muted-foreground">{{ row.repo_name }} · {{ row.scan_branch }}</div>
                <div class="mt-0.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                  <Badge variant="outline" class="font-normal">{{ Number(row.enabled) ? row.schedule_desc : '仅手动' }}</Badge>
                  <span>{{ row.agent_tool }}</span>
                </div>
              </TableCell>
              <TableCell class="text-center">
                <Badge :variant="rowStatusVariant(row) as any">{{ rowStatusLabel(row) }}</Badge>
                <div v-if="!Number(row.enabled)" class="mt-1 text-[11px] text-muted-foreground">定时未启用</div>
              </TableCell>
              <TableCell class="text-center">
                <div class="flex items-center justify-center gap-2">
                  <div class="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                    <div class="h-full bg-primary transition-all" :style="{ width: progressWidth(row.last_task?.progress || 0) }" />
                  </div>
                  <span class="w-10 shrink-0 text-center text-xs tabular-nums">{{ row.last_task?.progress || 0 }}%</span>
                </div>
                <div class="mt-1 truncate text-[11px] text-muted-foreground" :title="progressText(row)">{{ progressText(row) }}</div>
              </TableCell>
              <TableCell class="text-center text-xs">
                <div>{{ row.last_scan_time ? formatTime(row.last_scan_time) : '-' }}</div>
                <div v-if="row.last_task" class="text-[11px] text-muted-foreground">{{ TRIGGER_LABELS[row.last_task.trigger] || row.last_task.trigger }}</div>
              </TableCell>
              <TableCell class="text-center text-[11px]">
                <div>{{ row.scan_branch }} · {{ row.include_submodule ? '含 submodule' : '不含 submodule' }}</div>
                <div class="break-all font-mono">{{ windowText(row.last_task) || '尚未确定窗口' }}</div>
                <div v-if="row.graph_updated_at" class="text-muted-foreground">快照 {{ formatTime(row.graph_updated_at) }}</div>
              </TableCell>
              <TableCell class="text-center">
                <button class="font-medium underline-offset-2 hover:underline" :disabled="!row.last_task?.issue_count" @click="openDetail(row)">{{ row.last_task?.issue_count ?? 0 }}</button>
              </TableCell>
              <TableCell class="text-center">
                <div class="flex flex-wrap items-center justify-center gap-1">
                  <Button variant="outline" size="xs" @click="openDetail(row)">详情</Button>
                  <Button variant="outline" size="xs" :disabled="isActive(row)" @click="manualRun(row)">立即执行</Button>
                  <Button v-if="isActive(row)" variant="outline" size="xs" @click="cancelRowTask(row)">取消</Button>
                  <Button variant="outline" size="xs" @click="openEditDialog(row)">编辑</Button>
                  <Button variant="destructive" size="xs" :disabled="isActive(row)" :title="isActive(row) ? '运行中的任务需先取消' : ''" @click="deleteConfig(row)">删除</Button>
                </div>
              </TableCell>
            </TableRow>
            <TableRow v-for="n in taskFillers" :key="'task-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: taskRowH + 'px' }" aria-hidden="true">
              <TableCell v-for="c in 7" :key="c" class="p-0" />
            </TableRow>
            <TableEmpty v-if="!loading && !configs.length" :colspan="7" class="py-12 text-sm text-muted-foreground">暂无扫描任务，点击左上角「创建扫描任务」从代码仓库添加</TableEmpty>
          </TableBody>
        </Table>
      </div>
    </div>

    <!-- 创建 / 编辑扫描任务 -->
    <Dialog v-model:open="showCreateDialog">
      <DialogContent class="sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>{{ isEdit ? '编辑扫描任务' : '创建扫描任务' }}</DialogTitle>
          <DialogDescription>{{ isEdit ? '调整该任务的仓库、分支、执行周期与检视工具。' : '从代码仓库多选（一个仓库=一个任务，可改任务名与分支）；执行时后端会结合该仓代码图谱识别关联场景。尚无图谱快照的仓也可建任务，但执行会以「快照不可用」跳过。' }}</DialogDescription>
        </DialogHeader>
        <div class="max-h-[70vh] overflow-y-auto pr-1">
          <div class="grid gap-4 py-2">
            <div v-if="error" class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>

            <!-- 仓库多选：选项是代码仓库；图谱快照时间只作执行可行性的提示 -->
            <div v-if="!isEdit" class="grid gap-1.5">
              <Label>从代码仓库选择（可多选）</Label>
              <div class="max-h-40 overflow-y-auto rounded-lg border p-2">
                <label v-for="repo in repos" :key="repo.name" class="flex items-center gap-2 py-1 text-sm">
                  <Checkbox :model-value="isRepoChecked(repo)" @update:model-value="(v: any) => toggleRepo(repo, v === true)" />
                  <span class="font-medium">{{ repo.name }}</span>
                  <span class="shrink-0 text-xs text-muted-foreground">{{ repo.branch }}</span>
                  <span class="truncate text-xs text-muted-foreground">{{ repo.graph_updated_at ? '快照 ' + formatTime(repo.graph_updated_at) : (repo.in_kb ? '快照未发布' : '无快照') }}</span>
                  <Badge v-if="!repo.has_graph" variant="outline" class="ml-auto shrink-0 text-[10px] text-amber-700">无快照</Badge>
                </label>
                <div v-if="!repos.length" class="py-2 text-sm text-muted-foreground">仓库列表为空，可手动填写任务名与仓库名。</div>
              </div>
            </div>

            <div class="grid gap-2">
              <div class="flex items-center justify-between">
                <Label>{{ isEdit ? '任务明细' : `待建任务（${items.length}）` }}</Label>
                <Button v-if="!isEdit" variant="outline" size="xs" @click="addBlankDraft">手动添加任务</Button>
              </div>
              <div v-for="(d, i) in items" :key="i" class="grid gap-2 rounded-lg border p-3">
                <div class="flex items-center gap-2">
                  <Input v-model="d.name" placeholder="任务名（唯一，如 agent-builder 代码 review）" class="flex-1" />
                  <Button v-if="!isEdit" variant="ghost" size="xs" @click="removeDraft(i)">删除</Button>
                </div>
                <div class="flex items-center gap-2">
                  <Select v-if="!isEdit" :model-value="d.repo_name" @update:model-value="(v: any) => setDraftRepo(i, String(v))">
                    <SelectTrigger class="flex-1"><SelectValue placeholder="选择仓库" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="repo in repos" :key="repo.name" :value="repo.name">{{ repo.name }}（{{ repo.branch }}）</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input v-else :model-value="d.repo_name" readonly class="flex-1" />
                  <Input v-model="d.branch" placeholder="扫描分支（默认 main）" class="w-48" />
                </div>
              </div>
              <p v-if="!items.length" class="text-sm text-muted-foreground">尚未选择仓库。</p>
            </div>

            <!-- 共享设置：执行周期 / submodule / 检视工具 -->
            <div class="grid gap-2 rounded-lg border p-3">
              <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.scheduleEnabled" @update:model-value="(v: any) => form.scheduleEnabled = v === true" />定时执行（到点自动检视）</label>
              <div v-if="form.scheduleEnabled" class="flex flex-wrap items-center gap-2 pl-6 text-sm">
                <Select :model-value="form.scheduleMode" @update:model-value="(v: any) => form.scheduleMode = String(v) as 'daily' | 'interval'">
                  <SelectTrigger class="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">每天固定时刻</SelectItem>
                    <SelectItem value="interval">按间隔</SelectItem>
                  </SelectContent>
                </Select>
                <template v-if="form.scheduleMode === 'daily'">
                  <Input v-model.number="form.cronHour" type="number" min="0" max="23" class="h-8 w-16 text-center" />
                  <span class="text-muted-foreground">时</span>
                  <Input v-model.number="form.cronMinute" type="number" min="0" max="59" class="h-8 w-16 text-center" />
                  <span class="text-muted-foreground">分</span>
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
                </template>
              </div>
              <label class="flex items-start gap-2 text-sm"><Checkbox class="mt-0.5" :model-value="form.includeSubmodule" @update:model-value="(v: any) => form.includeSubmodule = v === true" /><span>包含 submodule（把 submodule pin 变更带入的上游 diff 一并纳入合入窗口）</span></label>
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span class="shrink-0 text-muted-foreground">检视工具</span>
                <Select :model-value="form.agentTool" @update:model-value="(v: any) => form.agentTool = String(v)">
                  <SelectTrigger class="w-28"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="tool in AGENT_TOOLS" :key="tool" :value="tool">{{ tool }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span class="shrink-0 text-muted-foreground">检视 API Key</span>
                <Select :model-value="String(form.apiKeyId)" @update:model-value="(v: any) => form.apiKeyId = Number(v) || 0">
                  <SelectTrigger class="w-64"><SelectValue placeholder="不绑定" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">不绑定</SelectItem>
                    <SelectItem v-for="key in apiKeys" :key="key.id" :value="String(key.id)">{{ key.name }}（{{ key.prefix }}…）</SelectItem>
                  </SelectContent>
                </Select>
                <span class="text-xs text-muted-foreground">绑定后只允许该密钥外部触发；执行仍用本机 CLI 登录态</span>
              </div>
              <p v-if="!apiKeys.length" class="pl-6 text-xs text-muted-foreground">平台尚无开放 API Key，可先不绑定；需要外部触发时在右上角「平台设置」创建。</p>
              <p v-if="agentHint" class="pl-6 text-xs text-amber-700">{{ agentHint }}</p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="showCreateDialog = false">取消</Button>
          <Button variant="outline" :disabled="busy || !canSubmit || isEdit" @click="submitForm(false)">仅创建</Button>
          <Button v-if="!isEdit" :disabled="busy || !canSubmit" @click="submitForm(true)">{{ busy ? '正在创建...' : '创建并立即执行' }}</Button>
          <Button v-else :disabled="busy || !canSubmit" @click="submitForm(true)">{{ busy ? '正在保存...' : '保存' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 执行详情：四字段 + agent 来源 + 实时日志 + 问题报表 -->
    <Sheet v-model:open="showDetailSheet">
      <SheetContent class="sheet-content-no-scroll min-w-0 w-[min(96vw,1700px)] sm:max-w-[1700px]">
        <SheetHeader>
          <div class="flex items-center justify-between gap-3 pr-8">
            <div>
              <SheetTitle>执行详情 · {{ detailTarget?.name || '' }}</SheetTitle>
              <SheetDescription>
                {{ detailTarget?.repo_name }} · {{ detailTarget?.scan_branch }}
                <template v-if="taskDetail"> · {{ taskDetail.task_no }} · {{ taskDetail.issue_count }} 条问题</template>
              </SheetDescription>
            </div>
            <Button variant="outline" size="sm" :disabled="!selectedTaskId" @click="exportJson"><Download class="mr-1 size-4" />导出 JSON</Button>
          </div>
        </SheetHeader>

        <div class="mt-3 flex shrink-0 flex-wrap items-center gap-2 text-xs">
          <Badge :variant="detailActive ? 'default' : (taskDetail?.status === 'failed' ? 'destructive' : 'secondary')">{{ taskDetail ? statusLabel(taskDetail.status) : '无执行记录' }}</Badge>
          <span class="text-muted-foreground">{{ taskDetail?.stage || '-' }}</span>
          <span class="text-muted-foreground">检视工具：{{ taskDetail?.agent_tool || detailTarget?.agent_tool || '-' }}（模型由本机 CLI 配置决定）</span>
          <span class="text-muted-foreground">窗口 {{ shortSha(taskDetail?.base_commit || '') }}..{{ shortSha(taskDetail?.commit_hash || '') }} · {{ Number(taskDetail?.diff_upstream) ? '含 submodule' : '不含 submodule' }}</span>
          <span v-if="taskDetail?.coverage_total" class="text-muted-foreground">覆盖度 {{ taskDetail.coverage_files }}/{{ taskDetail.coverage_total }}（{{ coveragePercent }}%）</span>
          <Button v-if="detailTarget" variant="outline" size="xs" @click="toggleSchedule(detailTarget)">{{ Number(detailTarget.enabled) ? '暂停定时' : '启用定时' }}</Button>
        </div>

        <div v-if="detailTasks.length > 1" class="mt-2 flex shrink-0 items-center gap-2 text-sm">
          <Label class="shrink-0">历史执行</Label>
          <Select :model-value="String(selectedTaskId)" @update:model-value="(v: any) => selectTask(Number(v))">
            <SelectTrigger class="w-[520px]"><SelectValue placeholder="选择一次执行" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="t in detailTasks" :key="t.id" :value="String(t.id)">
                #{{ t.id }} · {{ formatTime(t.finished_at || t.started_at || t.created_at) }} · {{ statusLabel(t.status) }} · {{ t.issue_count }} 条（{{ TRIGGER_LABELS[t.trigger] || t.trigger }}）
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div v-if="taskDetail?.error_message" class="mt-2 shrink-0 whitespace-pre-wrap rounded-md bg-destructive/5 px-2 py-1 text-xs text-destructive">{{ taskDetail.error_message }}</div>
        <div v-if="agentHint" class="mt-2 shrink-0 whitespace-pre-wrap rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700">{{ agentHint }}</div>

        <Tabs v-model="activeDetailTab" class="mt-3 flex min-h-0 flex-1 flex-col">
          <TabsList class="shrink-0">
            <TabsTrigger value="issues">问题清单（{{ issueTotal }}）</TabsTrigger>
            <TabsTrigger value="commits">提交进度（{{ commits.length }}）</TabsTrigger>
            <TabsTrigger value="logs">运行日志</TabsTrigger>
            <TabsTrigger value="config">任务配置信息</TabsTrigger>
          </TabsList>

          <TabsContent value="issues" class="mt-2 flex min-h-0 flex-1 flex-col">
            <div ref="issuesViewport" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-lg border">
              <Table class="min-w-[1180px] table-fixed">
                <colgroup>
                  <col style="width: 4.5%" />
                  <col style="width: 24.5%" />
                  <col style="width: 34%" />
                  <col style="width: 37%" />
                </colgroup>
                <TableHeader class="sticky top-0 z-10">
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="text-center font-semibold">序号</TableHead>
                    <TableHead class="text-center font-semibold">问题详情</TableHead>
                    <TableHead class="text-center font-semibold">业务影响及操作步骤</TableHead>
                    <TableHead class="text-center font-semibold">涉及代码及文件</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="issue in issues" :key="issue.id" class="align-top">
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs tabular-nums">{{ issue.seq_no || issue.id }}</TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs">
                      <div class="mb-1.5 flex flex-wrap gap-1">
                        <Badge :variant="issue.severity === 'high' ? 'destructive' : 'secondary'" class="font-normal">{{ SEVERITY_LABELS[issue.severity] || issue.severity }}</Badge>
                        <Badge variant="outline" class="font-normal">{{ issue.issue_type }}</Badge>
                        <Badge variant="outline" class="font-normal">{{ SURFACE_LABELS[issue.surface_kind] || issue.surface_kind || '未分类' }}</Badge>
                        <Badge v-if="issue.target" variant="outline" class="font-normal text-muted-foreground">{{ issue.target }}</Badge>
                        <Badge v-if="issue.confidence === '待证'" variant="outline" class="font-normal text-amber-600">证据待补</Badge>
                      </div>
                      <div v-if="issue.plain_summary" class="mb-2 border-b border-dashed border-border/70 pb-1.5 font-medium leading-relaxed">
                        {{ issue.plain_summary }}
                      </div>
                      <div v-if="detailSegs(issue).length" class="space-y-1.5" :class="clampClass(`detail-${issue.id}`, issue.detail)">
                        <template v-for="(seg, i) in detailSegs(issue)" :key="i">
                          <div v-if="seg.label" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                            <span class="field-chip text-center">{{ seg.label }}</span>
                            <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{{ seg.text }}</p>
                          </div>
                          <p v-else class="whitespace-pre-wrap break-words leading-relaxed">{{ seg.text }}</p>
                        </template>
                      </div>
                      <button v-if="issue.detail && isLongText(issue.detail)" class="mt-1 text-[11px] text-primary hover:underline" @click="toggleField(`detail-${issue.id}`)">
                        {{ expandedFields.has(`detail-${issue.id}`) ? '收起' : '展开全文' }}
                      </button>
                    </TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs">
                      <div v-if="issue.business_impact" class="mb-2.5 grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2 border-b border-dashed border-border/70 pb-2.5">
                        <dt class="field-chip text-center">业务影响</dt>
                        <dd class="min-w-0">
                          <p class="whitespace-pre-wrap break-words leading-relaxed" :class="clampClass(`bi-${issue.id}`, issue.business_impact)">{{ issue.business_impact }}</p>
                          <button v-if="isLongText(issue.business_impact)" class="mt-0.5 text-[11px] text-primary hover:underline" @click="toggleField(`bi-${issue.id}`)">
                            {{ expandedFields.has(`bi-${issue.id}`) ? '收起' : '展开全文' }}
                          </button>
                        </dd>
                      </div>
                      <div v-else class="mb-2.5 grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2 border-b border-dashed border-border/70 pb-2.5">
                        <dt class="field-chip text-center">业务影响</dt>
                        <dd class="min-w-0 leading-relaxed text-muted-foreground">该报告未包含业务影响解读（历史报告或 agent 未提供）</dd>
                      </div>
                      <dl class="space-y-2">
                        <div v-if="issue.expected_symptom" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">预期现象</dt>
                          <dd class="min-w-0 whitespace-pre-wrap break-words leading-relaxed" :class="isFiller(issue.expected_symptom) ? 'text-muted-foreground' : ''">{{ issue.expected_symptom }}</dd>
                        </div>
                        <div v-if="issue.affected_entries" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">受影响入口</dt>
                          <dd class="min-w-0 break-words leading-relaxed">{{ issue.affected_entries }}</dd>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">操作步骤</dt>
                          <dd class="min-w-0">
                            <ol v-if="reproSteps(issue.repro_path).length" class="list-decimal space-y-0.5 pl-4 leading-relaxed">
                              <li v-for="(step, i) in reproSteps(issue.repro_path)" :key="i">{{ step }}</li>
                            </ol>
                            <span v-else class="whitespace-pre-wrap break-words leading-relaxed" :class="isFiller(issue.repro_path) ? 'text-muted-foreground' : ''">{{ issue.repro_path || '-' }}</span>
                          </dd>
                        </div>
                        <div v-if="issue.backend_entry" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">后端入口</dt>
                          <dd class="min-w-0 break-words leading-relaxed">{{ issue.backend_entry }}</dd>
                        </div>
                        <div v-if="issue.page_path" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">页面</dt>
                          <dd class="min-w-0 break-words font-mono leading-relaxed">{{ issue.page_path }}</dd>
                        </div>
                        <div v-if="issue.impact && !dupLabels(issue).impact" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <dt class="field-chip text-center">技术影响</dt>
                          <dd class="min-w-0">
                            <p class="whitespace-pre-wrap break-words leading-relaxed" :class="[isFiller(issue.impact) ? 'text-muted-foreground' : '', clampClass(`impact-${issue.id}`, issue.impact)]">{{ issue.impact }}</p>
                            <button v-if="isLongText(issue.impact)" class="mt-0.5 text-[11px] text-primary hover:underline" @click="toggleField(`impact-${issue.id}`)">
                              {{ expandedFields.has(`impact-${issue.id}`) ? '收起' : '展开全文' }}
                            </button>
                          </dd>
                        </div>
                      </dl>
                    </TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs [overflow-wrap:anywhere]">
                      <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                        <span class="field-chip field-chip-code text-center">位置</span>
                        <code class="min-w-0 break-all rounded bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] leading-5"><span class="text-muted-foreground">{{ splitPath(issue.code_location).dir }}</span>{{ splitPath(issue.code_location).base || '-' }}</code>
                      </div>
                      <pre v-if="issue.code_snippet" class="mt-2 max-h-60 w-full overflow-auto whitespace-pre-wrap break-all rounded border bg-muted/30 p-2 font-mono text-[11px] leading-5">{{ issue.code_snippet }}</pre>
                      <div v-if="issue.evidence && !dupLabels(issue).evidence && evidenceSegs(issue).length" class="mt-2 border-l-2 border-primary/30 pl-2">
                        <div class="space-y-1.5" :class="clampClass(`ev-${issue.id}`, issue.evidence)">
                          <template v-for="(seg, i) in evidenceSegs(issue)" :key="i">
                            <div v-if="seg.label" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                              <span class="field-chip field-chip-code text-center">{{ seg.label }}</span>
                              <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed">{{ seg.text }}</p>
                            </div>
                            <p v-else class="whitespace-pre-wrap break-words leading-relaxed">{{ seg.text }}</p>
                          </template>
                        </div>
                        <button v-if="isLongText(issue.evidence)" class="mt-0.5 text-[11px] text-primary hover:underline" @click="toggleField(`ev-${issue.id}`)">
                          {{ expandedFields.has(`ev-${issue.id}`) ? '收起' : '展开全文' }}
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                  <TableRow v-for="n in issueFillers" :key="'issue-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: issueRowH + 'px' }" aria-hidden="true">
                    <TableCell v-for="c in 4" :key="c" class="p-0" />
                  </TableRow>
                  <TableEmpty v-if="!issues.length" :colspan="4" class="py-12 text-sm text-muted-foreground">本次检视暂无问题</TableEmpty>
                </TableBody>
              </Table>
            </div>
            <LocalPaginationBar class="shrink-0" :total="issuePg.total.value" :page="issuePg.page.value" :page-size="issuePg.pageSize.value" @update:page="issuePg.setPage" @update:page-size="issuePg.setPageSize" />
          </TabsContent>

          <TabsContent value="commits" class="mt-2 min-h-0 flex-1 overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader class="sticky top-0 z-10">
                <TableRow class="bg-muted hover:bg-muted">
                  <TableHead class="w-[80px] text-center font-semibold">序号</TableHead>
                  <TableHead class="font-semibold">提交</TableHead>
                  <TableHead class="w-[100px] text-center font-semibold">状态</TableHead>
                  <TableHead class="w-[110px] text-center font-semibold">覆盖</TableHead>
                  <TableHead class="w-[80px] text-center font-semibold">问题</TableHead>
                  <TableHead class="font-semibold">说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="item in commits" :key="item.id">
                  <TableCell class="text-left text-xs">{{ item.commit_index }}/{{ item.commit_total }}</TableCell>
                  <TableCell class="min-w-0 text-left">
                    <div class="font-mono text-xs">{{ shortSha(item.commit_hash) }}</div>
                    <div class="truncate text-xs text-muted-foreground" :title="item.commit_subject">{{ item.commit_subject || '-' }}</div>
                  </TableCell>
                  <TableCell class="text-left">
                    <Badge :variant="item.status === 'success' ? 'secondary' : (item.status === 'failed' ? 'destructive' : 'outline')">{{ statusLabel(item.status) }}</Badge>
                  </TableCell>
                  <TableCell class="text-left text-xs" :class="item.coverage_files < item.coverage_total ? 'text-destructive' : ''">
                    {{ item.coverage_files }}/{{ item.coverage_total }}
                  </TableCell>
                  <TableCell class="text-left text-xs">{{ item.issue_count }}</TableCell>
                  <TableCell class="whitespace-pre-wrap break-words text-left text-xs text-muted-foreground">{{ item.error_message || item.stage || '-' }}</TableCell>
                </TableRow>
                <TableEmpty v-if="!commits.length" :colspan="6" class="py-12 text-sm text-muted-foreground">该执行没有提交单元（历史任务或旧版本记录）</TableEmpty>
              </TableBody>
            </Table>
          </TabsContent>

          <TabsContent value="logs" class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
            <Label>运行日志（最新在底部）</Label>
            <div ref="logViewport" class="min-h-0 flex-1 overflow-auto rounded-lg border bg-muted/30 p-2 font-mono text-[11px] leading-5">
              <div v-for="(line, i) in logLines" :key="i" class="whitespace-pre-wrap break-all">
                <span class="text-muted-foreground">{{ (line.ts || '').replace('T', ' ').slice(5) }}</span>
                <span class="ml-1" :class="line.level === 'ERROR' ? 'text-destructive' : line.level === 'WARN' ? 'text-amber-600' : ''">{{ line.message }}</span>
              </div>
              <div v-if="!logLines.length" class="py-4 text-center text-muted-foreground">暂无日志</div>
            </div>
          </TabsContent>

          <TabsContent value="config" class="mt-2 min-h-0 flex-1 overflow-y-auto">
            <dl class="grid gap-x-6 gap-y-4 rounded-lg border bg-muted/20 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt class="text-muted-foreground">任务名称</dt>
                <dd class="mt-0.5 break-words font-medium">{{ detailTarget?.name || '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">仓库 / 扫描分支</dt>
                <dd class="mt-0.5 break-all">{{ detailTarget?.repo_name || '-' }} / {{ detailTarget?.scan_branch || '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">定时执行</dt>
                <dd class="mt-0.5">{{ Number(detailTarget?.enabled) ? (detailTarget?.schedule_desc || '已启用') : '未启用（仅手动）' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">下次预计执行时间</dt>
                <dd class="mt-0.5">{{ detailTarget ? nextRunText(detailTarget) : '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">包含 submodule</dt>
                <dd class="mt-0.5">{{ detailTarget?.include_submodule ? '是' : '否' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">检视工具</dt>
                <dd class="mt-0.5 font-mono">{{ detailTarget?.agent_tool || '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">检视 API Key</dt>
                <dd class="mt-0.5 break-words">{{ apiKeyLabel(detailTarget?.api_key_id) }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">最近一次自动执行</dt>
                <dd class="mt-0.5">{{ detailTarget ? lastAutoRunText(detailTarget) : '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">图谱快照时间</dt>
                <dd class="mt-0.5">{{ detailGraphTime ? formatTime(detailGraphTime) : '无快照' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">执行窗口</dt>
                <dd class="mt-0.5 break-all font-mono">{{ shortSha(taskDetail?.base_commit || '') }}..{{ shortSha(taskDetail?.commit_hash || '') }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">触发方式</dt>
                <dd class="mt-0.5">{{ TRIGGER_LABELS[taskDetail?.trigger || ''] || taskDetail?.trigger || '-' }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">创建人 / 创建时间</dt>
                <dd class="mt-0.5">{{ detailTarget?.creator || taskDetail?.creator || '-' }}<span class="text-muted-foreground"> · {{ formatTime(detailTarget?.created_at || '') }}</span></dd>
              </div>
              <div class="sm:col-span-2 lg:col-span-3">
                <dt class="text-muted-foreground">最近错误</dt>
                <dd class="mt-0.5 whitespace-pre-wrap break-words" :class="detailTarget?.last_error ? 'text-destructive' : ''">{{ detailTarget?.last_error || '无' }}</dd>
              </div>
              <div class="sm:col-span-2 lg:col-span-3">
                <dt class="text-muted-foreground">备注</dt>
                <dd class="mt-0.5 whitespace-pre-wrap break-words">{{ detailTarget?.remark || '-' }}</dd>
              </div>
            </dl>
          </TabsContent>
        </Tabs>

        <SheetFooter>
          <Button variant="outline" @click="showDetailSheet = false">关闭</Button>
          <Button v-if="detailActive" variant="destructive" @click="cancelDetailTask">取消本次执行</Button>
          <Button v-else-if="taskDetail" variant="destructive" @click="deleteDetailTask">删除本次记录</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
.code-review-page :deep(table) { width: 100%; table-layout: fixed; }
.code-review-page :deep(th), .code-review-page :deep(td) { text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
.code-review-page :deep([data-slot="table-container"]) { max-width: 100%; overflow-x: auto !important; }
:global([data-slot="sheet-content"].sheet-content-no-scroll) { width: min(99vw, 1800px) !important; max-width: 1800px !important; }
:global([data-slot="sheet-content"].sheet-content-no-scroll [data-slot="table-container"]) { overflow-x: hidden !important; }
/* 执行详情里的表体一律向左对齐，表头保持居中（Sheet 传送挂在 body 上，须用 :global 才够得着） */
:global([data-slot="sheet-content"].sheet-content-no-scroll td[data-slot="table-cell"]) {
  text-align: left; vertical-align: top; white-space: normal;
}
:global([data-slot="sheet-content"].sheet-content-no-scroll th[data-slot="table-head"]) {
  text-align: center; vertical-align: middle;
}
/* 字段标签徽标：业务描述组（现象/步骤/影响）用中性灰，代码证据组（位置/依据）用主题色 */
:global([data-slot="sheet-content"].sheet-content-no-scroll .field-chip) {
  display: inline-block;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  background: var(--muted);
  color: var(--muted-foreground);
}
:global([data-slot="sheet-content"].sheet-content-no-scroll .field-chip-code) {
  background: color-mix(in oklch, var(--primary) 12%, transparent);
  color: var(--primary);
}
</style>
