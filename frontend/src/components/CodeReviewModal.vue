<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { Download } from 'lucide-vue-next'
import {
  cancelReviewTask, createReviewConfigs, deleteReviewConfig, deleteReviewTask,
  exportReviewJson, getReviewAgent, getReviewTask, getReviewTaskLog,
  listReviewConfigs, listReviewIssues, listReviewRepos, listReviewTasks, runReviewConfigNow,
  listReviewIssueHistory, toggleReviewConfig, updateReviewConfig, listReviewCommits, resumeReviewTask,
  type ReviewAgentSettings, type ReviewCommit, type ReviewIssue,
  type ReviewIssueHistoryEntry,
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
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
const SEVERITY_LABELS: Record<string, string> = { high: '高', medium: '中', low: '低', warning: '提示' }
/** agent 工具的可选值与后端 agent_tool 校验同集合；两种 CLI 的命令形态同构 */
const AGENT_TOOLS = ['claude', 'csc']

// ---------------------------------------------------------------- 建任务 / 改任务
const editingId = ref<number | null>(null)
const isEdit = computed(() => editingId.value !== null)
interface ReviewDraftItem { name: string; repo_name: string; branch: string }
type WindowMode = 'since_last' | 'recent_n' | 'range'
const items = ref<ReviewDraftItem[]>([])
const form = reactive({
  scheduleEnabled: true,
  scheduleMode: 'daily' as 'daily' | 'interval',
  cronHour: 2, cronMinute: 0,
  intervalValue: 6, intervalUnit: 'hours' as 'minutes' | 'hours' | 'days',
  includeSubmodule: true,
  /** commit 窗口：新建任务没有续扫基准，默认按最近 N 条；编辑时按配置回填 */
  windowMode: 'recent_n' as WindowMode,
  windowRecent: 20,
  windowFrom: '',
  windowTo: '',
  agentTool: 'claude',
  /** 0 = 不绑定；其余为平台开放 API Key 的 id（仅归属/外部触发鉴权，不注入 CLI） */
  apiKeyId: 0,
})

/** 编辑中的任务是否已有 since_last 成功基准；新建任务永远没有 */
const editHasHistory = ref(false)
const sinceLastDisabled = computed(() => (isEdit.value ? !editHasHistory.value : true))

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
  form.windowMode = 'recent_n'
  form.windowRecent = 20
  form.windowFrom = ''
  form.windowTo = ''
  form.agentTool = agent.value?.tool || 'claude'
  form.apiKeyId = 0
  editHasHistory.value = false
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
    window_mode: form.windowMode,
    window_recent: Math.max(1, Number(form.windowRecent) || 20),
    window_from_commit: form.windowFrom.trim(),
    window_to_commit: form.windowTo.trim(),
    agent_tool: form.agentTool as 'claude' | 'csc',
    api_key_id: form.apiKeyId || null,
  }
}

/** 列表口径的窗口摘要：一眼看出这次任务扫哪段 commit */
function windowSummary(row: ReviewTaskConfig) {
  if (row.window_mode === 'recent_n') return `最近 ${row.window_recent || 20} 条 commit`
  if (row.window_mode === 'range') {
    return `${row.window_from_commit || '?'} → ${row.window_to_commit || '最新'}`
  }
  return '上一任务截止 → 最新'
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
  form.windowMode = (row.window_mode || 'since_last') as WindowMode
  form.windowRecent = Number(row.window_recent) || 20
  form.windowFrom = row.window_from_commit || ''
  form.windowTo = row.window_to_commit || ''
  editHasHistory.value = row.has_history === true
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
  if (form.windowMode === 'range' && !form.windowFrom.trim()) {
    error.value = '指定 commit 区间时必须填写起始 commit（可用短 sha 前缀）'; return
  }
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
// ── 跨字段去重：agent 报告常把同一段话同时塞进详情和结构化字段
function normDup(value?: string | null) { return String(value || '').replace(/\s+/g, '') }
// ── 详情正文结构化：agent 报告常写成「· 一句话：…/- 业务影响：…」的标签行，
//    直接渲染会和右侧结构化字段重复且风格不统一。解析成标签段后：
//    已有同名字段承载的段跳过，剩下的用统一的徽标+正文栅格展示。
const LABEL_LINE_RE = /^\s*(?:[-·•*→]\s*)?([^：:]{1,8})[：:]\s*(.+)$/
/** agent 常把多个「- 标签：内容」挤在同一行：按「空格+短横线+短标签+冒号」切开 */
const INLINE_SEG_SPLIT_RE = /\s+[-·•]\s+(?=[^：:]{1,6}[：:])/
function parseLabeled(text?: string | null): Array<{ label: string; text: string }> {
  const out: Array<{ label: string; text: string }> = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^(?:[-·•*→]\s+)?/, '').replace(/^[：:]\s*/, '')
    if (!line) continue
    for (const part of line.split(INLINE_SEG_SPLIT_RE)) {
      const match = LABEL_LINE_RE.exec(part)
      if (match) out.push({ label: match[1], text: match[2] })
      else out.push({ label: '', text: part })
    }
  }
  return out
}
// 问题根因：详情/依据里标签为「根因/原因」等的段单独抽出来展示
const ROOT_CAUSE_LABELS = new Set(['根因', '问题根因', '根本原因', '原因'])
const REPRO_LABELS = /^(?:操作步骤|复现步骤|复现路径|重现步骤)$/
/** 受影响入口类标签：内容进「复现路径」行，不再在详情里重复出现 */
const ENTRY_LABELS = /^(?:受影响入口|受影响接口|受影响流程|影响入口|涉及入口)$/
/** 「问题1/问题2」是 agent 给自己报告段编的号，对用户没含义：并入「问题详情」行 */
const ISSUE_NO_LABELS = /^问题\d*$/
/** 详情里只保留带标签的段；无标签正文并入「问题详情」行，复现步骤/根因单独成行 */
function labeledSegs(issue: ReviewIssue, text?: string | null, excludeRootCause = false) {
  return parseLabeled(text).filter((seg) => {
    if (!seg.label) return false
    if (excludeRootCause && ROOT_CAUSE_LABELS.has(seg.label)) return false
    if ((seg.label === '一句话' || seg.label === '概述') && issue.plain_summary) return false
    if (ISSUE_NO_LABELS.test(seg.label)) return false
    if (REPRO_LABELS.test(seg.label) || ENTRY_LABELS.test(seg.label)) return false
    return true
  })
}
function detailSegs(issue: ReviewIssue) { return labeledSegs(issue, issue.detail, true) }
function rootCauseSegs(issue: ReviewIssue) {
  return [...labeledSegs(issue, issue.detail), ...labeledSegs(issue, issue.evidence)]
    .filter((seg) => seg.label && ROOT_CAUSE_LABELS.has(seg.label))
}
/** 无标签的详情正文：并入「问题详情」行，保证该标签不缺席 */
function unlabeledDetail(issue: ReviewIssue): string {
  return parseLabeled(issue.detail).filter((seg) => !seg.label).map((seg) => seg.text).join('\n')
}
/** 「问题详情」行内容：白话摘要 + 无标签正文 + 问题N 段（单换行，不留空行） */
function detailLead(issue: ReviewIssue): string {
  const parts = [String(issue.plain_summary || '').trim(), unlabeledDetail(issue)]
  parts.push(...parseLabeled(issue.detail)
    .filter((seg) => seg.label && ISSUE_NO_LABELS.test(seg.label))
    .map((seg) => seg.text))
  return parts.filter(Boolean).join('\n')
}
/** 复现路径回退链：字段本体 → 详情/依据里的操作步骤段 → 受影响入口（字段或段）。
 *  占位符（见 agent 报告详情等）视同缺失；全都没有才留空显示 -。 */
function reproText(issue: ReviewIssue): string {
  const field = String(issue.repro_path || '').trim()
  if (field && !isFiller(field)) return field
  const segs = [...parseLabeled(issue.detail), ...parseLabeled(issue.evidence)]
  const step = segs.find((seg) => seg.label && REPRO_LABELS.test(seg.label))
  if (step) return step.text
  const entry = String(issue.affected_entries || '').trim()
  if (entry && !isFiller(entry)) return entry
  const entrySeg = segs.find((seg) => seg.label && ENTRY_LABELS.test(seg.label))
  return entrySeg ? entrySeg.text : ''
}
function reproLines(issue: ReviewIssue) { return reproSteps(reproText(issue)) }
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

async function manualRun(row: ReviewTaskConfig, force = false) {
  if (isActive(row)) return
  error.value = ''
  try {
    await runReviewConfigNow(row.id, force)
    notifySuccess(force ? `已强制重扫「${row.name}」` : `已下发「${row.name}」一次 agent 检视`)
    await loadConfigs(); startPolling()
  } catch (e: any) {
    // 跳过原因（快照未就绪 / 已有任务在跑 / 无合入内容 / 窗口已扫过）直接落错误条：409 不是异常，是判据
    const message = errorMessage(e, '立即执行失败')
    error.value = message
    await loadConfigs()
    // 同一窗口已扫过：给一次显式强制重扫的机会，避免用户只能去改配置绕开
    if (!force && message.includes('已由任务')) {
      confirmAction(`${message}。\n\n仍要按当前 agent 重新检视这个窗口吗？`, () => manualRun(row, true), '强制重扫')
    }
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
/** 历史问题：该扫描任务历次运行的问题按内容去重后的汇总（昨天的问题不会因今天又跑而消失） */
const historyItems = ref<ReviewIssueHistoryEntry[]>([])
const historyTotal = ref(0)
const historyRuns = ref(0)
const historyLoading = ref(false)
/** 详情 TAB：问题清单 / 历史问题 / 提交进度 / 运行日志 / 任务配置信息 */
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
const historyPg = useLocalPaging(historyTotal, 20)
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
/** 失败父任务且仍有未成功提交单元时才值得续跑；全成功还失败=覆盖度缺口，续跑也补不上 */
const canResume = computed(() => {
  const task = taskDetail.value
  if (!task || task.status !== 'failed' || task.parent_task_id) return false
  return !commits.value.length || commits.value.some((item) => item.status !== 'success')
})
const resumeDoneCount = computed(() => commits.value.filter((item) => item.status === 'success').length)

async function openDetail(row: ReviewTaskConfig) {
  detailTarget.value = row
  activeDetailTab.value = 'issues'
  selectedTaskId.value = 0
  issuePg.setPage(1)
  historyPg.setPage(1)
  historyItems.value = []
  historyTotal.value = 0
  historyRuns.value = 0
  showDetailSheet.value = true
  await refreshDetail(true)
  await loadIssueHistory()
}

/** 拉一次该任务的执行历史；选中的任务不在列表里（首次进入）就落到最新一条 */
async function refreshDetail(reset = false) {
  const target = detailTarget.value
  if (!target) return
  try {
    detailTasks.value = await listReviewTasks({ config_id: target.id, limit: 100 })
    if (!selectedTaskId.value) {
      selectedTaskId.value = detailTasks.value.length ? detailTasks.value[0].id : 0
      reset = true
    }
    if (!selectedTaskId.value) return
    taskDetail.value = await getReviewTask(selectedTaskId.value)
    // 「历史问题」里点进很早以前的一次运行：它可能不在最近 100 条列表里，
    // 单独补进下拉，避免选中的执行与列表对不上
    if (taskDetail.value && !detailTasks.value.some((t) => t.id === selectedTaskId.value)) {
      detailTasks.value = [taskDetail.value as unknown as ReviewTask, ...detailTasks.value]
    }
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

async function loadIssueHistory() {
  const target = detailTarget.value
  if (!target) return
  historyLoading.value = true
  try {
    const result = await listReviewIssueHistory(
      target.id,
      (historyPg.page.value - 1) * historyPg.pageSize.value,
      historyPg.pageSize.value,
    )
    historyItems.value = result.items
    historyTotal.value = result.total
    historyRuns.value = result.runs
  } catch (e: any) {
    error.value = errorMessage(e, '加载历史问题失败')
  } finally {
    historyLoading.value = false
  }
}

/** 历史问题里点「查看该次运行」：切到那次运行的清单，看清当时的样子 */
async function openHistoryRun(taskId: number) {
  activeDetailTab.value = 'issues'
  await selectTask(taskId)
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

async function resumeDetailTask() {
  const task = taskDetail.value
  if (!task) return
  try {
    await resumeReviewTask(task.id)
    notifySuccess(resumeDoneCount.value
      ? `已开始续跑：跳过 ${resumeDoneCount.value} 个已成功的提交单元`
      : '已开始续跑，从断点重新执行')
    await refreshDetail()
    await loadConfigs()
    startPolling()
  } catch (e: any) { error.value = errorMessage(e, '续跑失败') }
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
watch([historyPg.page, historyPg.pageSize], () => { if (showDetailSheet.value) loadIssueHistory() })
/** TAB 内容是懒挂载的：切回来要重新挂 ResizeObserver / 把日志滚到最新 */
watch(activeDetailTab, async (tab) => {
  await nextTick()
  if (tab === 'issues') attachIssueFillers()
  if (tab === 'history' && showDetailSheet.value) await loadIssueHistory()
  if (tab === 'logs') {
    const el = logViewport.value
    if (el) el.scrollTop = el.scrollHeight
  }
})
watch(showDetailSheet, (open) => {
  if (open) nextTick(attachIssueFillers)
  else { stopDetailPolling(); detailTarget.value = null; selectedTaskId.value = 0; commits.value = []; historyItems.value = [] }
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
                <div class="text-muted-foreground">窗口规则：{{ windowSummary(row) }}</div>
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
      <DialogContent class="sm:max-w-[680px]" :show-close-button="!busy"
        @escape-key-down="(e: any) => { if (busy) e.preventDefault() }"
        @pointer-down-outside="(e: any) => { if (busy) e.preventDefault() }">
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

              <!-- commit 窗口：三种取 base..head 的方式；首次创建没有续扫基准，第一个选项置灰 -->
              <div class="grid gap-2 rounded-lg border p-3">
                <div class="flex flex-wrap items-center gap-2 text-sm">
                  <span class="font-medium">Commit 窗口</span>
                  <span class="text-xs text-muted-foreground">决定本次 review 分析的 base..head</span>
                </div>
                <RadioGroup :model-value="form.windowMode" @update:model-value="(v: any) => form.windowMode = String(v) as WindowMode" class="gap-2">
                  <div class="flex flex-wrap items-center gap-2 text-sm">
                    <RadioGroupItem id="win-since-last" value="since_last" :disabled="sinceLastDisabled" />
                    <Label for="win-since-last" :class="sinceLastDisabled ? 'text-muted-foreground' : ''">从上一个任务截止 commit 开始至最新</Label>
                    <span v-if="sinceLastDisabled" class="text-xs text-muted-foreground">
                      {{ isEdit ? '（尚无成功运行基准，执行时回落最近 50 条）' : '（首次创建无续扫基准，跑成功一次后可用）' }}
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 text-sm">
                    <RadioGroupItem id="win-recent" value="recent_n" />
                    <Label for="win-recent">最近</Label>
                    <Input v-model.number="form.windowRecent" type="number" min="1" max="5000" class="h-8 w-20 text-center" :disabled="form.windowMode !== 'recent_n'" />
                    <Label for="win-recent">条 commit</Label>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 text-sm">
                    <RadioGroupItem id="win-range" value="range" />
                    <Label for="win-range">指定区间</Label>
                    <Input v-model="form.windowFrom" placeholder="起始 commit（短 sha 可用）" class="h-8 w-52 font-mono" :disabled="form.windowMode !== 'range'" />
                    <span class="text-muted-foreground">→</span>
                    <Input v-model="form.windowTo" placeholder="结束 commit（空=最新）" class="h-8 w-52 font-mono" :disabled="form.windowMode !== 'range'" />
                  </div>
                </RadioGroup>
                <p v-if="form.windowMode === 'range'" class="text-xs text-muted-foreground">支持短 sha 前缀（如 abc1234），建任务时解析成唯一提交；区间为「起始..结束」，包含结束提交。</p>
              </div>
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
          <Button variant="outline" :disabled="busy" :title="busy ? '任务正在创建，提交后无法取消' : ''" @click="showCreateDialog = false">{{ busy ? '创建中…' : '取消' }}</Button>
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
            <TabsTrigger value="history">历史问题{{ historyTotal ? `（${historyTotal}）` : '' }}</TabsTrigger>
            <TabsTrigger value="commits">提交进度（{{ commits.length }}）</TabsTrigger>
            <TabsTrigger value="logs">运行日志</TabsTrigger>
            <TabsTrigger value="config">任务配置信息</TabsTrigger>
          </TabsList>

          <TabsContent value="issues" class="mt-2 flex min-h-0 flex-1 flex-col">
            <div ref="issuesViewport" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-lg border">
              <Table class="min-w-[1080px] table-fixed">
                <colgroup>
                  <col style="width: 8%" />
                  <col style="width: 50%" />
                  <col style="width: 42%" />
                </colgroup>
                <TableHeader class="sticky top-0 z-10">
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="text-center font-semibold">序号</TableHead>
                    <TableHead class="text-center font-semibold">问题详情</TableHead>
                    <TableHead class="text-center font-semibold">涉及代码及文件</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="issue in issues" :key="issue.id" class="align-top">
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs">
                      <div class="flex flex-col items-start gap-1">
                        <span class="tabular-nums">{{ issue.seq_no || issue.id }}</span>
                        <Badge v-if="issue.history_occurrences > 1" variant="outline"
                               class="whitespace-nowrap px-1.5 py-0 text-[10px] font-normal"
                               :title="`首次发现于 ${issue.history_first_task_no || '#' + issue.history_first_run_id}`">
                          第 {{ issue.history_occurrences }} 次
                        </Badge>
                        <span v-else class="whitespace-nowrap text-[10px] text-muted-foreground">首次</span>
                      </div>
                    </TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs">
                      <div class="space-y-1.5">
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">涉及仓库</span>
                          <p class="min-w-0 break-words leading-relaxed">{{ issue.target || '-' }}</p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题等级</span>
                          <p class="min-w-0 leading-relaxed">
                            <Badge :variant="issue.severity === 'high' ? 'destructive' : 'secondary'" class="font-normal">{{ SEVERITY_LABELS[issue.severity] || issue.severity }}</Badge>
                          </p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题详情</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words font-medium leading-relaxed">{{ detailLead(issue) || '-' }}</p>
                        </div>
                        <div v-for="(seg, i) in detailSegs(issue)" :key="'seg-' + i" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">{{ seg.label }}</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{{ seg.text }}</p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">复现路径</span>
                          <div class="min-w-0">
                            <ol v-if="reproLines(issue).length" class="list-decimal space-y-0.5 pl-4 leading-relaxed">
                              <li v-for="(step, i) in reproLines(issue)" :key="i">{{ step }}</li>
                            </ol>
                            <p v-else class="whitespace-pre-wrap break-words leading-relaxed" :class="reproText(issue) ? '' : 'text-muted-foreground'">{{ reproText(issue) || '-' }}</p>
                          </div>
                        </div>
                        <div v-for="(seg, i) in rootCauseSegs(issue)" :key="'rc-' + i" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题根因</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed">{{ seg.text }}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs [overflow-wrap:anywhere]">
                      <div class="space-y-1.5">
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">代码位置</span>
                          <code class="min-w-0 break-all rounded bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] leading-5"><span class="text-muted-foreground">{{ splitPath(issue.code_location).dir }}</span>{{ splitPath(issue.code_location).base || '-' }}</code>
                        </div>
                        <div v-if="issue.code_snippet" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">代码详情</span>
                          <pre class="min-w-0 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border bg-muted/30 p-2 font-mono text-[11px] leading-5">{{ issue.code_snippet }}</pre>
                        </div>
                        <div v-if="issue.confidence" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">置信度</span>
                          <p class="min-w-0 leading-relaxed" :class="issue.confidence === '待证' ? 'text-amber-600' : ''">{{ issue.confidence }}</p>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                  <TableRow v-for="n in issueFillers" :key="'issue-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: issueRowH + 'px' }" aria-hidden="true">
                    <TableCell v-for="c in 3" :key="c" class="p-0" />
                  </TableRow>
                  <TableEmpty v-if="!issues.length" :colspan="3" class="py-12 text-sm text-muted-foreground">本次检视暂无问题</TableEmpty>
                </TableBody>
              </Table>
            </div>
            <LocalPaginationBar class="shrink-0" :total="issuePg.total.value" :page="issuePg.page.value" :page-size="issuePg.pageSize.value" @update:page="issuePg.setPage" @update:page-size="issuePg.setPageSize" />
          </TabsContent>

          <TabsContent value="history" class="mt-2 flex min-h-0 flex-1 flex-col">
            <div class="mb-1.5 shrink-0 text-xs text-muted-foreground">
              该扫描任务共执行 {{ historyRuns }} 次，历次发现的问题按内容归并后共 {{ historyTotal }} 条（同一问题在不同运行里只算一条，显示首次/最近发现时间与出现次数）。
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-lg border">
              <Table class="min-w-[1080px] table-fixed">
                <colgroup>
                  <col style="width: 5%" />
                  <col style="width: 52%" />
                  <col style="width: 43%" />
                </colgroup>
                <TableHeader class="sticky top-0 z-10">
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="text-center font-semibold">序号</TableHead>
                    <TableHead class="text-center font-semibold">问题详情</TableHead>
                    <TableHead class="text-center font-semibold">发现记录</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="(entry, index) in historyItems" :key="entry.fingerprint" class="align-top">
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs tabular-nums">{{ (historyPg.page.value - 1) * historyPg.pageSize.value + index + 1 }}</TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs">
                      <div class="space-y-1.5">
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">涉及仓库</span>
                          <p class="min-w-0 break-words leading-relaxed">{{ entry.issue.target || '-' }}</p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题等级</span>
                          <p class="min-w-0 leading-relaxed">
                            <Badge :variant="entry.issue.severity === 'high' ? 'destructive' : 'secondary'" class="font-normal">{{ SEVERITY_LABELS[entry.issue.severity] || entry.issue.severity }}</Badge>
                          </p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题详情</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words font-medium leading-relaxed">{{ detailLead(entry.issue) || '-' }}</p>
                        </div>
                        <div v-for="(seg, i) in detailSegs(entry.issue)" :key="'h-seg-' + i" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">{{ seg.label }}</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{{ seg.text }}</p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">复现路径</span>
                          <div class="min-w-0">
                            <ol v-if="reproLines(entry.issue).length" class="list-decimal space-y-0.5 pl-4 leading-relaxed">
                              <li v-for="(step, i) in reproLines(entry.issue)" :key="i">{{ step }}</li>
                            </ol>
                            <p v-else class="whitespace-pre-wrap break-words leading-relaxed" :class="reproText(entry.issue) ? '' : 'text-muted-foreground'">{{ reproText(entry.issue) || '-' }}</p>
                          </div>
                        </div>
                        <div v-for="(seg, i) in rootCauseSegs(entry.issue)" :key="'h-rc-' + i" class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">问题根因</span>
                          <p class="min-w-0 whitespace-pre-wrap break-words leading-relaxed">{{ seg.text }}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell class="whitespace-normal py-3 text-left align-top text-xs [overflow-wrap:anywhere]">
                      <div class="space-y-1.5">
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">代码位置</span>
                          <code class="min-w-0 break-all rounded bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] leading-5"><span class="text-muted-foreground">{{ splitPath(entry.issue.code_location).dir }}</span>{{ splitPath(entry.issue.code_location).base || '-' }}</code>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">首次发现</span>
                          <p class="min-w-0 leading-relaxed">
                            {{ formatTime(entry.first_seen.time) || '-' }}
                            <span class="text-muted-foreground">· #{{ entry.first_seen.task_id }}（{{ TRIGGER_LABELS[entry.first_seen.trigger] || entry.first_seen.trigger }}）</span>
                          </p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">最近发现</span>
                          <p class="min-w-0 leading-relaxed">
                            {{ formatTime(entry.last_seen.time) || '-' }}
                            <span class="text-muted-foreground">· #{{ entry.last_seen.task_id }}（{{ TRIGGER_LABELS[entry.last_seen.trigger] || entry.last_seen.trigger }}）</span>
                          </p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">出现次数</span>
                          <p class="min-w-0 leading-relaxed">{{ entry.occurrences }} / {{ historyRuns }} 次运行</p>
                        </div>
                        <div class="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-2">
                          <span class="field-chip text-center">操作</span>
                          <div class="min-w-0">
                            <Button variant="outline" size="xs" @click="openHistoryRun(entry.last_seen.task_id)">查看该次运行</Button>
                          </div>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                  <TableEmpty v-if="!historyItems.length" :colspan="3" class="py-12 text-sm text-muted-foreground">{{ historyLoading ? '加载中…' : '暂无历史问题' }}</TableEmpty>
                </TableBody>
              </Table>
            </div>
            <LocalPaginationBar class="shrink-0" :total="historyPg.total.value" :page="historyPg.page.value" :page-size="historyPg.pageSize.value" @update:page="historyPg.setPage" @update:page-size="historyPg.setPageSize" />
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
          <template v-else-if="taskDetail">
            <Button v-if="canResume" variant="default" @click="resumeDetailTask">
              {{ resumeDoneCount ? `续跑未完成单元（跳过 ${resumeDoneCount} 个已成功）` : '续跑未完成单元' }}
            </Button>
            <Button variant="destructive" @click="deleteDetailTask">删除本次记录</Button>
          </template>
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
</style>
