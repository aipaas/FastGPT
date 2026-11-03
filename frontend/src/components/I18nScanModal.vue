<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Download, FileCode2, FolderOpen } from 'lucide-vue-next'
import {
  cancelI18nScanTask, createI18nScanTask, deleteI18nScanTask, exportI18nScanYaml,
  getI18nScanConfig, listI18nScanIssues, listI18nScanPages, listI18nScanTargets,
  listI18nScanTasks, type I18nScanConfig, type I18nScanIssue, type I18nScanPageGroup,
  type I18nScanTargetGroup, type I18nScanTask,
} from '../api/i18n_scan'
import { fetchModelOptions as fetchModels, type ModelOption } from '../api/model_config'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { notifyError, notifySuccess } from '../utils/notify'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean }>()
const config = ref<I18nScanConfig | null>(null)
const tasks = ref<I18nScanTask[]>([])
const issues = ref<I18nScanIssue[]>([])
const pageGroups = ref<I18nScanPageGroup[]>([])
const targetGroups = ref<I18nScanTargetGroup[]>([])
const selectedTarget = ref('')
const selectedTask = ref<I18nScanTask | null>(null)
const selectedPagePath = ref('')
const selectedPagePaths = ref<string[]>([])
const issueTotal = ref(0)
const issuePage = ref(0)
const issuePageSize = 20
const loading = ref(false)
const submitting = ref(false)
const error = ref('')
const showConfigDialog = ref(false)
const showDetailSheet = ref(false)
const llmModels = ref<ModelOption[]>([])
let pollTimer: ReturnType<typeof setInterval> | null = null

const activeStatuses = new Set(['queued', 'cloning', 'scanning', 'resolving', 'ui_testing', 'ai_analyzing'])
const languageOptions = [{ value: 'zh-CN', label: '简体中文' }, { value: 'zh-Hant', label: '繁體中文' }, { value: 'en', label: 'English' }]
const ruleLabels = ['中文硬编码', '英文硬编码', '中文 key 缺英文', '英文为空', '英文仍是中文', '资源 key 不匹配', '插值变量不一致']
const form = reactive({ taskName: '', branch: 'main', languages: ['zh-CN', 'zh-Hant', 'en'], aiEnabled: false, aiModelId: '', exclusions: [] as string[] })

interface PageTreeNode { id: string; label: string; count: number; children: PageTreeNode[]; filterPaths: string[] }
const pageTree = computed<PageTreeNode[]>(() => {
  const root: PageTreeNode = { id: '', label: '全部页面', count: pageGroups.value.reduce((sum, item) => sum + item.count, 0), children: [], filterPaths: [] }
  for (const group of pageGroups.value) {
    const parts = group.path.split(/\s*→\s*/).flatMap((section) => {
      if (!section.trim().startsWith('/')) return [section.trim()]
      return section.split(/\s+\/\s+/).flatMap((route) => {
        const segments = route.split('/').filter(Boolean)
        return segments.map((_, index) => `/${segments.slice(0, index + 1).join('/')}`)
      })
    }).filter(Boolean)
    // Keep the tree readable while preserving the complete group path on the
    // selectable leaf used by the server-side filter.
    const treeParts = parts.length > 3 ? [...parts.slice(0, 2), parts.slice(2).join(' / ')] : parts
    let cursor = root
    let id = ''
    treeParts.forEach((part) => {
      id = id ? `${id}/${part}` : part
      let child = cursor.children.find(item => item.label === part)
      if (!child) { child = { id, label: part, count: 0, children: [], filterPaths: [] }; cursor.children.push(child) }
      child.count += group.count
      if (!child.filterPaths.includes(group.path)) child.filterPaths.push(group.path)
      cursor = child
    })
  }
  return [root]
})
const pageFilterMap = computed(() => {
  const map = new Map<string, string[]>()
  const walk = (nodes: PageTreeNode[]) => nodes.forEach((node) => { map.set(node.id, node.filterPaths); walk(node.children) })
  walk(pageTree.value)
  return map
})
const targetLabelMap = computed(() => {
  const map: Record<string, string> = {}
  for (const group of targetGroups.value) map[group.target] = group.label
  return map
})
const totalAcrossTargets = computed(() => targetGroups.value.reduce((sum, group) => sum + group.count, 0))
const issueTotalPages = computed(() => Math.max(1, Math.ceil(issueTotal.value / issuePageSize)))
const issuePageList = computed<(number | '...')[]>(() => {
  const total = issueTotalPages.value; const current = issuePage.value + 1
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const result: (number | '...')[] = [1]; const start = Math.max(2, current - 1); const end = Math.min(total - 1, current + 1)
  if (start > 2) result.push('...'); for (let i = start; i <= end; i++) result.push(i); if (end < total - 1) result.push('...'); result.push(total); return result
})

function resetForm() { form.taskName = `FastGPT 中英文扫描 - ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`; form.branch = 'main'; form.languages = ['zh-CN', 'zh-Hant', 'en']; form.aiEnabled = false; form.aiModelId = ''; form.exclusions = (config.value?.exclusion_rules || []).map(rule => rule.id) }
function openConfigDialog() { resetForm(); error.value = ''; showConfigDialog.value = true; fetchModels().then(options => { llmModels.value = options.LLM || [] }).catch(() => { llmModels.value = [] }) }
function toggleLanguage(value: string, checked: boolean | 'indeterminate') { if (checked === true && !form.languages.includes(value)) form.languages.push(value); if (checked === false) form.languages = form.languages.filter(item => item !== value) }
function toggleExclusion(id: string, checked: boolean | 'indeterminate') { if (checked === true && !form.exclusions.includes(id)) form.exclusions.push(id); if (checked === false) form.exclusions = form.exclusions.filter(item => item !== id) }
function statusLabel(status: string) { return ({ queued: '排队中', cloning: '获取代码', scanning: '扫描中', resolving: '页面定位', ui_testing: '静态语言检查', ai_analyzing: 'AI 分析', success: '已完成', failed: '失败', cancelled: '已取消' } as Record<string, string>)[status] || status }
function statusVariant(status: string) { return status === 'success' ? 'secondary' : status === 'failed' ? 'destructive' : status === 'cancelled' ? 'outline' : 'default' }
function scanResultClass(result: string) { return result === '确认问题' ? 'text-destructive' : result === '疑似问题' ? 'text-amber-600' : result === '非问题' ? 'text-emerald-600' : 'text-muted-foreground' }
function formatDate(value: string) { return value ? value.replace('T', ' ') : '-' }

async function loadTasks() { loading.value = true; try { const [configData, taskData] = await Promise.all([getI18nScanConfig(), listI18nScanTasks()]); config.value = configData; tasks.value = taskData; if (selectedTask.value) { const current = taskData.find(task => task.id === selectedTask.value?.id); if (current) selectedTask.value = current } } catch (e: any) { error.value = e?.response?.data?.detail || '加载扫描任务失败' } finally { loading.value = false } }
async function createTask() { if (submitting.value || !form.taskName.trim() || !form.languages.length) return; submitting.value = true; try { const task = await createI18nScanTask({ task_name: form.taskName.trim(), branch: form.branch.trim() || 'main', languages: [...form.languages], ai_enabled: form.aiEnabled, ai_model_id: form.aiEnabled && form.aiModelId ? Number(form.aiModelId) : null, exclusion_rules: [...form.exclusions] }); tasks.value = [task, ...tasks.value]; showConfigDialog.value = false; notifySuccess('扫描任务已下发'); startPolling() } catch (e: any) { error.value = e?.response?.data?.detail || '下发扫描任务失败'; notifyError(error.value) } finally { submitting.value = false } }
async function openDetail(task: I18nScanTask) { selectedTask.value = task; selectedTarget.value = ''; targetGroups.value = await listI18nScanTargets(task.id).catch(() => []); selectedPagePath.value = ''; selectedPagePaths.value = []; issuePage.value = 0; issues.value = []; issueTotal.value = 0; pageGroups.value = await listI18nScanPages(task.id, '').catch(() => []); showDetailSheet.value = true; await loadIssues(task.id, 0, '', []) }
async function loadIssues(taskId: number, page = issuePage.value, pagePath = selectedPagePath.value, pagePaths = selectedPagePaths.value) { try { const result = await listI18nScanIssues(taskId, page * issuePageSize, issuePageSize, pagePath, pagePaths, selectedTarget.value); issues.value = result.items; issueTotal.value = result.total; issuePage.value = page } catch (e: any) { error.value = e?.response?.data?.detail || '加载问题详情失败' } }
async function selectTarget(target: string) { if (!selectedTask.value) return; selectedTarget.value = target; selectedPagePath.value = ''; selectedPagePaths.value = []; issuePage.value = 0; issues.value = []; issueTotal.value = 0; pageGroups.value = await listI18nScanPages(selectedTask.value.id, target).catch(() => []); await loadIssues(selectedTask.value.id, 0, '', []) }
function selectPage(path: string) { selectedPagePath.value = path; selectedPagePaths.value = pageFilterMap.value.get(path) || []; if (selectedTask.value) loadIssues(selectedTask.value.id, 0, '', selectedPagePaths.value) }
function goIssuePage(page: number) { if (selectedTask.value && page >= 1 && page <= issueTotalPages.value) loadIssues(selectedTask.value.id, page - 1, '', selectedPagePaths.value) }
async function cancelTask(task: I18nScanTask) { try { await cancelI18nScanTask(task.id); await loadTasks(); notifySuccess('扫描任务已停止') } catch (e: any) { notifyError(e?.response?.data?.detail || '停止任务失败') } }
async function deleteTask(task: I18nScanTask) { if (!window.confirm(`确定删除任务“${task.pipeline_name}”吗？`)) return; try { await deleteI18nScanTask(task.id); tasks.value = tasks.value.filter(item => item.id !== task.id); if (selectedTask.value?.id === task.id) { showDetailSheet.value = false; selectedTask.value = null }; notifySuccess('任务已删除') } catch (e: any) { notifyError(e?.response?.data?.detail || '删除任务失败') } }
async function exportYaml() { if (!selectedTask.value) return; try { const blob = await exportI18nScanYaml(selectedTask.value.id); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${selectedTask.value.task_no}.yaml`; link.click(); URL.revokeObjectURL(url); notifySuccess('YAML 已导出') } catch (e: any) { notifyError(e?.response?.data?.detail || 'YAML 导出失败') } }
function startPolling() { if (pollTimer) return; pollTimer = setInterval(async () => { await loadTasks(); const running = tasks.value.some(task => activeStatuses.has(task.status)); if (selectedTask.value) { const current = tasks.value.find(task => task.id === selectedTask.value?.id); if (current && (current.status === 'success' || activeStatuses.has(current.status))) await loadIssues(current.id, issuePage.value, '', selectedPagePaths.value) }; if (!running) stopPolling() }, 1500) }
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }
watch(() => props.show, visible => { if (visible) { selectedTask.value = null; showDetailSheet.value = false; loadTasks().then(() => { if (tasks.value.some(task => activeStatuses.has(task.status))) startPolling() }); nextTick(() => attachTaskFillers()) } else stopPolling() }, { immediate: true })
onUnmounted(stopPolling)

// 表格空白填充（统一 useTableFillers 策略）：
// - 问题表每页 20 条，空行只填到容器可视底部，不因空行产生滚动，真实数据超高才内滚；
// - 无分页的任务表按视口高度补齐，与 FastGPT 环境页卡片等高
// 任务表对齐资源列表：本地分页（默认每页 20，可选 10/20/50）+ 视口空白行填充，仅真实数据超高才内部滚动
const taskPg = useLocalPaging(tasks)
const pagedTasks = computed(() => taskPg.pageSlice(tasks.value))
const tasksViewport = ref<HTMLElement | null>(null)
const issuesViewport = ref<HTMLElement | null>(null)
const { fillers: taskFillers, rowHeight: taskRowH, attach: attachTaskFillers } = useTableFillers(
  tasksViewport,
  computed(() => pagedTasks.value.length),
  taskPg.pageSize,
)
const { fillers: issueFillers, rowHeight: issueRowH, attach: attachIssueFillers } = useTableFillers(
  issuesViewport,
  computed(() => issues.value.length),
  computed(() => issuePageSize),
)
watch(showDetailSheet, open => { if (open) nextTick(attachIssueFillers) })
</script>

<template>
  <div v-if="show" class="i18n-scan-page flex min-h-0 flex-1 flex-col min-w-0 overflow-x-hidden">
    <div class="mb-4 flex shrink-0 flex-wrap items-start justify-between gap-3"><div><div class="flex items-center gap-2"><h3 class="text-base font-semibold">FastGPT 中英文扫描</h3><Badge variant="outline">代码静态扫描</Badge></div><p class="mt-1 text-xs text-muted-foreground">扫描 agent-builder 自有层与上游 FastGPT UI / 引擎层 / pro 商业后台的代码和语言资源，不执行真实页面测试。</p></div><div class="flex gap-2"><Button size="sm" @click="openConfigDialog">配置扫描任务</Button><Button variant="outline" size="sm" @click="loadTasks">刷新</Button></div></div>
    <div v-if="config" class="mb-4 grid gap-3 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4"><div><div class="text-muted-foreground">仓库</div><div class="mt-1 font-medium">{{ config.code }}</div></div><div><div class="text-muted-foreground">仓库地址</div><code class="mt-1 block break-all">{{ config.repository }}</code></div><div><div class="text-muted-foreground">扫描来源</div><div class="mt-1 font-medium">{{ (config?.scan_scopes || []).length }} 个目标</div></div><div><div class="text-muted-foreground">语言</div><div class="mt-1 font-medium">{{ (config?.languages || []).join(' / ') }}</div></div></div>
    <div v-if="error" class="mb-3 shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border"><div ref="tasksViewport" class="min-h-0 flex-1 overflow-y-auto"><Table><TableHeader class="sticky top-0 z-10"><TableRow class="bg-muted hover:bg-muted"><TableHead class="w-[230px] text-center font-semibold">扫描任务</TableHead><TableHead class="w-[155px] text-center font-semibold">创建时间</TableHead><TableHead class="w-[100px] text-center font-semibold">状态</TableHead><TableHead class="w-[230px] text-center font-semibold">扫描进度</TableHead><TableHead class="w-[100px] text-center font-semibold">发现问题</TableHead><TableHead class="w-[105px] text-center font-semibold">代码版本</TableHead><TableHead class="w-[190px] text-center font-semibold">操作</TableHead></TableRow></TableHeader><TableBody><TableRow v-for="task in pagedTasks" :key="task.id"><TableCell class="text-center"><div class="font-medium">{{ task.pipeline_name }}</div><div class="text-xs text-muted-foreground">{{ task.task_no }}</div></TableCell><TableCell class="text-center text-xs">{{ formatDate(task.created_at) }}</TableCell><TableCell class="text-center"><Badge :variant="statusVariant(task.status) as any">{{ statusLabel(task.status) }}</Badge></TableCell><TableCell><div class="flex items-center justify-center gap-2"><div class="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"><div class="h-full bg-primary transition-all" :style="{ width: `${task.progress}%` }" /></div><span class="w-10 text-center text-xs tabular-nums">{{ task.progress }}%</span></div></TableCell><TableCell class="text-center font-medium">{{ task.issue_count }}</TableCell><TableCell class="text-center text-xs">{{ task.commit_hash || '-' }}</TableCell><TableCell class="text-center"><div class="flex justify-center gap-1"><Button variant="outline" size="xs" @click="openDetail(task)">详情</Button><Button v-if="activeStatuses.has(task.status)" variant="outline" size="xs" @click="cancelTask(task)">停止</Button><Button variant="destructive" size="xs" @click="deleteTask(task)">删除</Button></div></TableCell></TableRow><TableRow v-for="n in taskFillers" :key="'task-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: taskRowH + 'px' }" aria-hidden="true"><TableCell v-for="c in 7" :key="c" class="p-0" /></TableRow><TableEmpty v-if="!loading && !pagedTasks.length" :colspan="7" class="py-12 text-sm text-muted-foreground">暂无扫描任务，请先配置并下发任务</TableEmpty></TableBody></Table></div></div>
    <LocalPaginationBar class="shrink-0" :total="taskPg.total.value" :page="taskPg.page.value" :page-size="taskPg.pageSize.value" @update:page="taskPg.setPage" @update:page-size="taskPg.setPageSize" />

    <Dialog v-model:open="showConfigDialog"><DialogContent class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-[640px]"><DialogHeader><DialogTitle>配置 FastGPT 中英文扫描任务</DialogTitle><DialogDescription>仓库和页面目录已固定，填写任务参数后确认下发。</DialogDescription></DialogHeader><div class="grid min-h-0 gap-4 overflow-y-auto overscroll-contain py-2 pr-1"><div class="grid gap-1.5"><Label for="i18n-task-name">任务名称</Label><Input id="i18n-task-name" v-model="form.taskName" placeholder="例如：FastGPT中英文扫描-本次回归" /></div><div class="grid gap-1.5"><Label for="i18n-branch">扫描分支</Label><Input id="i18n-branch" v-model="form.branch" placeholder="main" /></div><div class="grid gap-1.5"><Label>扫描范围</Label><div class="grid gap-2 rounded-lg border bg-muted/20 p-3 text-xs"><div class="flex items-start gap-2"><span class="shrink-0 text-muted-foreground">仓库：</span><span class="break-all">{{ config?.repository }}</span></div><div class="grid gap-2"><div v-for="scope in config?.scan_scopes || []" :key="scope.target" class="grid gap-1 rounded-md border bg-muted/30 px-2.5 py-2"><div class="flex flex-wrap items-center gap-1.5"><span class="font-medium text-foreground">{{ scope.label }}</span><Badge :variant="scope.mode.startsWith('完整') ? 'secondary' : 'outline'" class="shrink-0 font-normal">{{ scope.mode }}</Badge><Badge v-if="scope.is_upstream" variant="outline" class="shrink-0 border-amber-500/40 font-normal text-amber-600">上游 submodule·仅参考</Badge></div><div class="grid gap-0.5"><div v-for="dir in scope.source_dirs" :key="dir"><code class="break-all font-mono text-[11px]">{{ dir }}</code></div></div><div class="flex items-start gap-1"><span class="shrink-0 text-muted-foreground">i18n 资源根：</span><code class="break-all font-mono text-[11px]">{{ scope.i18n_root }}</code></div><span class="text-muted-foreground">{{ scope.note }}</span></div></div><div class="flex items-start gap-2"><span class="shrink-0 text-muted-foreground">语言资源：</span><code class="break-all font-mono text-[11px]">{{ config?.locale_root }}</code></div><div v-if="!config?.scan_scopes?.length" class="text-muted-foreground">（未提供扫描范围）</div></div></div><div class="grid gap-2"><Label>扫描语言</Label><div class="grid gap-2 sm:grid-cols-3"><label v-for="language in languageOptions" :key="language.value" class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.languages.includes(language.value)" @update:model-value="value => toggleLanguage(language.value, value)" />{{ language.label }}</label></div></div><div class="grid gap-3 rounded-lg border p-3"><label class="flex items-center gap-2 text-sm font-medium"><Checkbox :model-value="form.aiEnabled" @update:model-value="value => form.aiEnabled = value === true" />启用 AI 分析</label><div class="grid gap-1.5"><Label>分析模型</Label><Select v-model="form.aiModelId" :disabled="!form.aiEnabled || !llmModels.length"><SelectTrigger class="w-full"><SelectValue placeholder="选择环境中的大模型" /></SelectTrigger><SelectContent><SelectItem v-for="model in llmModels" :key="model.id" :value="String(model.id)">{{ model.model_name }}</SelectItem></SelectContent></Select><p v-if="form.aiEnabled && !llmModels.length" class="text-xs text-destructive">环境中暂无 LLM 模型，请先在模型管理中配置。</p></div></div><div class="grid gap-2"><Label>确定性规则</Label><div class="flex flex-wrap gap-1.5"><Badge v-for="rule in ruleLabels" :key="rule" variant="secondary" class="font-normal">{{ rule }}</Badge></div></div><div class="grid gap-2"><div class="flex items-center justify-between"><Label>排除规则（降噪）</Label><span class="text-[11px] text-muted-foreground">已选 {{ form.exclusions.length }}/{{ (config?.exclusion_rules || []).length }}</span></div><div class="grid gap-2 rounded-lg border bg-muted/20 p-3"><label v-for="rule in config?.exclusion_rules || []" :key="rule.id" class="flex cursor-pointer items-start gap-2 text-xs"><Checkbox class="mt-0.5" :model-value="form.exclusions.includes(rule.id)" @update:model-value="value => toggleExclusion(rule.id, value)" /><div class="grid gap-0.5"><div class="flex flex-wrap items-center gap-1.5"><span class="font-medium">{{ rule.name }}</span><Badge variant="outline" class="font-normal">{{ rule.action_label }}</Badge><span class="break-all font-mono text-[11px] text-muted-foreground">{{ rule.patterns.join('   ') }}</span></div><span class="text-muted-foreground">{{ rule.reason }}</span></div></label><p v-if="!config?.exclusion_rules?.length" class="text-xs text-muted-foreground">（无排除规则）</p></div><p class="text-[11px] text-muted-foreground">勾选=本次启用该排除（对应文件降噪）；取消勾选=该类文件照常扫描并计入结果。</p></div></div><DialogFooter><Button variant="outline" @click="showConfigDialog = false">取消</Button><Button :disabled="submitting || !form.taskName.trim() || !form.languages.length || (form.aiEnabled && !form.aiModelId)" @click="createTask">{{ submitting ? '正在下发...' : '确定并下发' }}</Button></DialogFooter></DialogContent></Dialog>

    <Sheet v-model:open="showDetailSheet"><SheetContent class="sheet-content-no-scroll min-w-0 w-[min(96vw,1440px)] sm:max-w-[1440px]"><SheetHeader><div class="flex items-center justify-between gap-3 pr-8"><div><SheetTitle>{{ selectedTask?.pipeline_name || '扫描任务详情' }}</SheetTitle><SheetDescription>{{ selectedTask?.task_no }} · {{ selectedTask?.issue_count || 0 }} 条问题 · {{ selectedTask?.ai_enabled ? '已启用 AI 分析' : '未启用 AI 分析' }}</SheetDescription></div><Button variant="outline" size="sm" @click="exportYaml"><Download class="mr-1 size-4" />导出 YAML</Button></div></SheetHeader><div v-if="targetGroups.length > 1" class="mt-4 flex shrink-0 flex-wrap items-center gap-1.5 text-xs"><span class="text-muted-foreground">来源：</span><button class="rounded-full border px-3 py-1 font-medium transition-colors" :class="selectedTarget === '' ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'" @click="selectTarget('')">全部 {{ totalAcrossTargets }}</button><button v-for="group in targetGroups" :key="group.target" class="rounded-full border px-3 py-1 font-medium transition-colors" :class="selectedTarget === group.target ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'" @click="selectTarget(group.target)">{{ group.label }} · {{ group.count }}</button></div><div v-if="selectedTask" class="mt-3 flex min-h-0 flex-1 gap-3 overflow-hidden"><aside class="w-[220px] shrink-0 overflow-y-auto overflow-x-hidden rounded-lg border"><div class="border-b px-3 py-2 text-sm font-medium">页面位置筛选</div><div class="p-2"><template v-for="root in pageTree" :key="root.id"><button class="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted" :class="selectedPagePath === root.id ? 'bg-primary/10 text-primary' : ''" @click="selectPage(root.id)"><FolderOpen class="size-4 shrink-0" /><span class="min-w-0 flex-1 truncate">{{ root.label }}</span><span class="text-xs text-muted-foreground">{{ root.count }}</span></button><div v-for="node in root.children" :key="node.id"><button class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted" :class="selectedPagePath === node.id ? 'bg-primary/10 text-primary' : ''" :style="{ paddingLeft: `${12 + node.id.split('/').length * 10}px` }" @click="selectPage(node.id)"><component :is="node.children.length ? FolderOpen : FileCode2" class="size-3.5 shrink-0" /><span class="min-w-0 flex-1 truncate">{{ node.label }}</span><span class="text-xs text-muted-foreground">{{ node.count }}</span></button><button v-for="leaf in node.children" :key="leaf.id" class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted" :class="selectedPagePath === leaf.id ? 'bg-primary/10 text-primary' : ''" :style="{ paddingLeft: `${22 + leaf.id.split('/').length * 10}px` }" @click="selectPage(leaf.id)"><FileCode2 class="size-3.5 shrink-0" /><span class="min-w-0 flex-1 truncate">{{ leaf.label }}</span><span class="text-xs text-muted-foreground">{{ leaf.count }}</span></button></div></template></div></aside><section class="min-w-0 flex min-h-0 flex-1 flex-col overflow-hidden"><div class="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="outline">{{ selectedPagePath || '全部页面' }}</Badge><span>{{ issueTotal }} 条问题</span></div><div ref="issuesViewport" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-lg border"><Table><TableHeader><TableRow class="bg-muted hover:bg-muted"><TableHead class="w-[72px] text-center font-semibold">来源</TableHead><TableHead class="w-[88px] text-center font-semibold">问题类型</TableHead><TableHead class="text-center font-semibold">问题详情</TableHead><TableHead class="w-[68px] text-center font-semibold">扫描结果</TableHead><TableHead class="w-[150px] text-center font-semibold">页面位置</TableHead><TableHead class="w-[130px] text-center font-semibold">代码位置</TableHead></TableRow></TableHeader><TableBody><TableRow v-for="issue in issues" :key="issue.id"><TableCell class="align-top text-center text-xs truncate">{{ targetLabelMap[issue.target] || issue.target || 'agent-builder' }}</TableCell><TableCell class="align-top text-center font-medium text-xs">{{ issue.issue_type }}</TableCell><TableCell class="align-top text-sm"><div class="whitespace-pre-wrap break-words">{{ issue.detail }}</div><div v-if="issue.translation_key" class="mt-1 break-all text-xs text-muted-foreground">Key：{{ issue.translation_key }}</div><div v-if="issue.zh_value || issue.en_value || issue.zh_hant_value" class="mt-1 grid gap-0.5 text-xs text-muted-foreground"><span>中：{{ issue.zh_value || '不存在' }}</span><span>英：{{ issue.en_value || '不存在' }}</span><span>繁：{{ issue.zh_hant_value || '不存在' }}</span></div><div class="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">AI：{{ issue.ai_result || '待分析' }}</div></TableCell><TableCell class="align-top text-center"><span :class="scanResultClass(issue.scan_result)" class="whitespace-nowrap text-xs">{{ issue.scan_result || '疑似问题' }}</span></TableCell><TableCell class="align-top text-center break-words text-xs">{{ issue.page_path || '无法静态确定页面' }}<div v-if="issue.import_chain" class="mt-1 text-left text-xs text-muted-foreground">链路：{{ issue.import_chain }}</div></TableCell><TableCell class="align-top break-all text-center text-xs">{{ issue.code_location || '-' }}</TableCell></TableRow><TableRow v-for="n in issueFillers" :key="'issue-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: issueRowH + 'px' }" aria-hidden="true"><TableCell v-for="c in 6" :key="c" class="p-0" /></TableRow><TableEmpty v-if="!issues.length" :colspan="6" class="py-12 text-sm text-muted-foreground">当前筛选暂无问题</TableEmpty></TableBody></Table></div><div class="mt-3 flex flex-wrap items-center justify-end gap-1.5 text-xs text-muted-foreground"><span class="mr-2">共 {{ issueTotal }} 条</span><Button variant="outline" size="icon" class="size-8" :disabled="issuePage <= 0" @click="goIssuePage(issuePage)"><ChevronLeft class="size-4" /></Button><template v-for="(page, index) in issuePageList" :key="`${page}-${index}`"><span v-if="page === '...'" class="min-w-8 text-center">...</span><Button v-else :variant="page === issuePage + 1 ? 'default' : 'outline'" size="sm" class="h-8 min-w-8 px-2" @click="goIssuePage(page as number)">{{ page }}</Button></template><Button variant="outline" size="icon" class="size-8" :disabled="issuePage + 1 >= issueTotalPages" @click="goIssuePage(issuePage + 2)"><ChevronRight class="size-4" /></Button><span class="ml-2">每页 {{ issuePageSize }} 条</span></div></section></div></SheetContent></Sheet>
  </div>
</template>

<style scoped>
.i18n-scan-page > div:first-child { justify-content: flex-start !important; }
.i18n-scan-page > div:first-child > div:first-child { display: none; }
.i18n-scan-page > div:nth-child(2) { display: none; }
.i18n-scan-page :deep(table) { width: 100%; table-layout: fixed; }
.i18n-scan-page :deep(th), .i18n-scan-page :deep(td) { text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
.i18n-scan-page :deep([data-slot="table-container"]) { max-width: 100%; overflow-x: auto !important; }
:global([data-slot="sheet-content"].sheet-content-no-scroll) { width: min(99vw, 1800px) !important; max-width: 1800px !important; }
:global([data-slot="sheet-content"].sheet-content-no-scroll [data-slot="table-container"]) { overflow-x: hidden !important; }
</style>
