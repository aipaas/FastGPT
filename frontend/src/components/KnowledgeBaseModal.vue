<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import {
  accessKbMcp, createKbRepo, deleteKbRepo, getKbMcp, listKbCatalog, listKbStatus, stopKbMcp,
  type KbCatalogItem, type KbMcpConnection, type KbStatusRow,
} from '../api/knowledge_base'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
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
let pollTimer: ReturnType<typeof setInterval> | null = null

// 创建同步任务表单：选目录仓 → 带出 remote + 默认分支
const form = reactive({ repoName: '', remote: '', branch: 'main', includePro: true, embeddingsEnabled: true })

// MCP 接入对话框
const showMcpDialog = ref(false)
const mcpTarget = ref<KbStatusRow | null>(null)
const mcpInfo = ref<KbMcpConnection | null>(null)
const mcpBusy = ref(false)

const RUNNING_STATUSES = new Set(['running', 'pending'])
const hasRunning = computed(() => rows.value.some((r) => RUNNING_STATUSES.has(r.last_status)))

function statusLabel(status: string) {
  return ({ success: '完成', partial: '完成', running: '增量同步中', pending: '排队中', failed: '失败', never: '未同步' } as Record<string, string>)[status] || status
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

async function loadRows() {
  loading.value = true
  try { rows.value = await listKbStatus() } catch (e: any) { error.value = e?.response?.data?.detail || '加载同步任务失败' } finally { loading.value = false }
}

async function openCreateDialog() {
  form.repoName = ''; form.remote = ''; form.branch = 'main'; form.includePro = true; form.embeddingsEnabled = true
  error.value = ''
  if (!catalog.value.length) { try { catalog.value = await listKbCatalog() } catch { catalog.value = [] } }
  showCreateDialog.value = true
}

function pickRepo(name: string) {
  form.repoName = name
  const item = catalog.value.find((c) => c.name === name)
  if (item) { form.remote = item.remote; form.branch = item.default_branch || 'main' }
}

async function submitCreate() {
  if (submitting.value || !form.repoName || !form.remote) return
  submitting.value = true
  try {
    await createKbRepo({ name: form.repoName, repo_url: form.remote, branch: form.branch.trim() || 'main', include_pro: form.includePro, embeddings_enabled: form.embeddingsEnabled }, true)
    showCreateDialog.value = false
    notifySuccess('同步任务已创建，开始首次索引')
    await loadRows()
    startPolling()
  } catch (e: any) {
    const detail = e?.response?.data?.detail || '创建同步任务失败'
    error.value = detail; notifyError(detail)
  } finally { submitting.value = false }
}

async function removeTask(row: KbStatusRow) {
  if (!window.confirm(`确定删除同步任务“${row.name}”吗？将停止其 MCP 网关并清理运行记录。`)) return
  try { await deleteKbRepo(row.id); rows.value = rows.value.filter((r) => r.id !== row.id); notifySuccess('同步任务已删除') }
  catch (e: any) { notifyError(e?.response?.data?.detail || '删除失败') }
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

function copyText(value: string, label: string) {
  if (!value) return
  navigator.clipboard?.writeText(value).then(() => notifySuccess(`${label}已复制`)).catch(() => notifyError('复制失败'))
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => { await loadRows(); if (!hasRunning.value) stopPolling() }, 2000)
}
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }

// 表格空白填充：与资源列表卡片等高，仅真实数据超高才内部滚动
// 必须先于下面的 watch(immediate) 声明，否则 attachRowFillers 触发 TDZ 引用错误
const pg = useLocalPaging(rows)
const pagedRows = computed(() => pg.pageSlice(rows.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers, rowHeight, attach: attachRowFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedRows.value.length),
  pg.pageSize,
)

watch(() => props.show, (visible) => {
  if (visible) { loadRows().then(() => { if (hasRunning.value) startPolling() }); nextTick(attachRowFillers) } else stopPolling()
}, { immediate: true })
onUnmounted(stopPolling)
</script>

<template>
  <div v-if="show" class="kb-page flex min-h-0 flex-1 flex-col min-w-0 overflow-x-hidden">
    <div class="mb-4 flex shrink-0 flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-2"><h3 class="text-base font-semibold">代码知识库索引</h3><Badge variant="outline">多仓 GitNexus 图谱 + 语义嵌入</Badge></div>
        <p class="mt-1 text-xs text-muted-foreground">从内置仓库目录创建同步任务，平台自动增量同步并重建图谱与语义索引，可按仓接入 MCP。</p>
      </div>
      <div class="flex gap-2"><Button size="sm" @click="openCreateDialog">创建同步任务</Button><Button variant="outline" size="sm" @click="loadRows">刷新</Button></div>
    </div>

    <div v-if="error && !showCreateDialog" class="mb-3 shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <div ref="tableViewport" class="min-h-0 flex-1 overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="w-[120px] text-center font-semibold">状态</TableHead>
              <TableHead class="w-[240px] text-center font-semibold">同步仓库及分支</TableHead>
              <TableHead class="w-[150px] text-center font-semibold">当前索引数</TableHead>
              <TableHead class="w-[190px] text-center font-semibold">最近同步时间</TableHead>
              <TableHead class="w-[230px] text-center font-semibold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="row in pagedRows" :key="row.id">
              <TableCell class="text-center"><Badge :variant="statusVariant(row.last_status) as any">{{ statusLabel(row.last_status) }}</Badge></TableCell>
              <TableCell class="text-center">
                <div class="font-medium">{{ row.name }}</div>
                <div class="text-xs text-muted-foreground">{{ row.branch }} · {{ shortCommit(row.indexed_commit) }}</div>
              </TableCell>
              <TableCell class="text-center">
                <div class="font-medium tabular-nums">{{ row.index_nodes.toLocaleString() }}</div>
                <div class="text-xs text-muted-foreground">嵌入 {{ row.index_embeddings.toLocaleString() }}</div>
              </TableCell>
              <TableCell class="text-center text-xs">{{ syncTime(row) ? formatDate(syncTime(row)) : '-' }}</TableCell>
              <TableCell class="text-center">
                <div class="flex justify-center gap-1">
                  <Button variant="outline" size="xs" @click="openMcpDialog(row)">MCP接入</Button>
                  <Button variant="destructive" size="xs" @click="removeTask(row)">删除同步任务</Button>
                </div>
              </TableCell>
            </TableRow>
            <TableRow v-for="n in fillers" :key="'kb-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: rowHeight + 'px' }" aria-hidden="true"><TableCell v-for="c in 5" :key="c" class="p-0" /></TableRow>
            <TableEmpty v-if="!loading && !pagedRows.length" :colspan="5" class="py-12 text-sm text-muted-foreground">暂无同步任务，点击上方“创建同步任务”从仓库目录添加</TableEmpty>
          </TableBody>
        </Table>
      </div>
    </div>
    <LocalPaginationBar class="shrink-0" :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />

    <!-- 创建同步任务 -->
    <Dialog v-model:open="showCreateDialog">
      <DialogContent class="sm:max-w-[560px]">
        <DialogHeader><DialogTitle>创建同步任务</DialogTitle><DialogDescription>从内置仓库目录选择仓库并指定分支，创建后立即触发首次索引。</DialogDescription></DialogHeader>
        <div class="grid gap-4 py-2">
          <div class="grid gap-1.5">
            <Label>仓库</Label>
            <Select :model-value="form.repoName" @update:model-value="(v: any) => pickRepo(String(v))">
              <SelectTrigger class="w-full"><SelectValue placeholder="选择仓库" /></SelectTrigger>
              <SelectContent><SelectItem v-for="item in catalog" :key="item.name" :value="item.name">{{ item.name }}</SelectItem></SelectContent>
            </Select>
          </div>
          <div class="grid gap-1.5"><Label for="kb-remote">仓库地址</Label><Input id="kb-remote" v-model="form.remote" placeholder="git@..." /></div>
          <div class="grid gap-1.5"><Label for="kb-branch">同步分支</Label><Input id="kb-branch" v-model="form.branch" placeholder="main" /></div>
          <div class="grid gap-2 rounded-lg border p-3">
            <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.embeddingsEnabled" @update:model-value="(v: any) => form.embeddingsEnabled = v === true" />启用语义嵌入（analyze --embeddings，走平台 embedding 服务）</label>
            <label class="flex items-center gap-2 text-sm"><Checkbox :model-value="form.includePro" @update:model-value="(v: any) => form.includePro = v === true" />同步嵌套 submodule（如 agent-builder 的 FastGPT + pro）</label>
          </div>
        </div>
        <DialogFooter><Button variant="outline" @click="showCreateDialog = false">取消</Button><Button :disabled="submitting || !form.repoName || !form.remote" @click="submitCreate">{{ submitting ? '正在创建...' : '创建并开始同步' }}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- MCP 接入 -->
    <Dialog v-model:open="showMcpDialog">
      <DialogContent class="sm:max-w-[600px]">
        <DialogHeader><DialogTitle>MCP 接入 · {{ mcpTarget?.name }}</DialogTitle><DialogDescription>为该仓拉起 GitNexus MCP HTTP 网关，返回远程可达地址与 Bearer，供任意机器上的客户端接入。</DialogDescription></DialogHeader>
        <div class="grid gap-4 py-2">
          <div class="flex items-center gap-2 text-sm"><span class="text-muted-foreground">网关状态：</span><Badge :variant="mcpInfo?.status === 'running' ? 'secondary' : 'outline'">{{ mcpInfo?.status === 'running' ? '运行中' : '已停止' }}</Badge></div>
          <template v-if="mcpInfo?.status === 'running'">
            <div class="grid gap-1.5"><Label>Streamable HTTP 端点</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.messages_endpoint" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.messages_endpoint, '端点')">复制</Button></div></div>
            <div class="grid gap-1.5"><Label>Authorization 头</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.headers?.Authorization || ''" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.headers?.Authorization || '', '鉴权头')">复制</Button></div></div>
            <div class="grid gap-1.5"><Label>SSE 端点（遗留）</Label><div class="flex gap-2"><Input readonly :model-value="mcpInfo.sse_endpoint" /><Button variant="outline" size="sm" @click="copyText(mcpInfo!.sse_endpoint, 'SSE 端点')">复制</Button></div></div>
            <p class="text-xs text-muted-foreground">客户端配置：type=streamable-http，url 填上面端点，请求头带上 Authorization。若跨网段访问，请在服务端配置 KB_MCP_PUBLIC_BASE。</p>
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
  </div>
</template>

<style scoped>
.kb-page :deep(table) { width: 100%; table-layout: fixed; }
.kb-page :deep(th), .kb-page :deep(td) { text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
.kb-page :deep([data-slot="table-container"]) { max-width: 100%; overflow-x: auto !important; }
</style>
