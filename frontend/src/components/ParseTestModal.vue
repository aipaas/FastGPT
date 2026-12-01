<script setup lang="ts">
/**
 * 效果测试 - 解析测试面板
 * 流水线评测：列表（各维度平均分）+ 新建流水线任务 + 详情抽屉。
 * 后端尚未实现流水线/数据集，数据来自前端内置 Mock（data/parsePipelineMock.ts）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { getFastGPTEnvOptions } from '../api/mock_ldap'
import type { FastGPTEnvOption } from '../types'
import {
  PIPELINE_RUNS, DATASET_OPTIONS, summarize, nextRunId,
  type PipelineRun, type PipelineMetricDetail,
} from '../data/parsePipelineMock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter,
} from '@/components/ui/sheet'
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from '@/components/ui/select'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty,
} from '@/components/ui/table'
import { useTableFillers } from '../utils/tableFillers'
import { notifyError } from '../utils/notify'

defineProps<{ show: boolean }>()

const rows = ref<PipelineRun[]>([...PIPELINE_RUNS])
const envOptions = ref<FastGPTEnvOption[]>([])

// 流水线表吃掉内容区剩余高度：不足一屏补空白行，真实数据超高才表体内滚
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => rows.value.length),
  computed(() => Math.max(rows.value.length, 20)),
)
watch(tableViewport, () => attachFillers())

const METRICS: { key: keyof PipelineRun; label: string }[] = [
  { key: 'textScore', label: '文本块所有页平均分数' },
  { key: 'orderScore', label: '阅读顺序所有页平均分数' },
  { key: 'formulaScore', label: '公式所有页平均分数' },
  { key: 'formulaCdm', label: '公式 CDM' },
  { key: 'tableScore', label: '表格所有页平均分数' },
  { key: 'tableTeds', label: '表格 TEDS' },
  { key: 'tableTedsS', label: '表格 TEDS-S' },
]

/** 指标列名在「所有页」前断开成两行，避免窄列里出现单字孤行 */
const metricHeads = METRICS.map((m) => {
  const i = m.label.indexOf('所有页')
  return { key: m.key, top: i > 0 ? m.label.slice(0, i) : m.label, bottom: i > 0 ? m.label.slice(i) : '' }
})

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`
}

// 分数 → 视觉等级：≥0.9 优 / ≥0.75 良 / ≥0.6 中 / 其余 差
function scoreLevel(v: number): 'good' | 'ok' | 'warn' | 'bad' {
  if (v >= 0.9) return 'good'
  if (v >= 0.75) return 'ok'
  if (v >= 0.6) return 'warn'
  return 'bad'
}

const STATUS_META: Record<PipelineRun['status'], { label: string; variant: 'default' | 'secondary' | 'destructive'; pulse?: boolean }> = {
  running: { label: '运行中', variant: 'default', pulse: true },
  done: { label: '已完成', variant: 'secondary' },
  failed: { label: '失败', variant: 'destructive' },
}

async function loadEnvs() {
  try { envOptions.value = await getFastGPTEnvOptions() } catch { envOptions.value = [] }
}

onMounted(loadEnvs)

// ── 新建流水线任务 ──
const showForm = ref(false)
const submitting = ref(false)
const form = ref({
  name: '',
  dataset: DATASET_OPTIONS[0].id,
  envId: '' as string,
  dims: { text: true, order: true, formula: true, table: true } as Record<string, boolean>,
  remark: '',
})

function openForm() {
  form.value = {
    name: `解析评测-${new Date().toISOString().slice(5, 16).replace('T', ' ')}`,
    dataset: DATASET_OPTIONS[0].id,
    envId: envOptions.value.length ? String(envOptions.value[0].id) : '',
    dims: { text: true, order: true, formula: true, table: true },
    remark: '',
  }
  showForm.value = true
}

function submitForm() {
  if (!form.value.name.trim()) { notifyError('请填写流水线名称'); return }
  const dims = form.value.dims
  if (!dims.text && !dims.order && !dims.formula && !dims.table) {
    notifyError('请至少选择一个评测维度')
    return
  }
  const ds = DATASET_OPTIONS.find(d => d.id === form.value.dataset)
  const env = envOptions.value.find(e => String(e.id) === form.value.envId)
  submitting.value = true
  const id = nextRunId()
  const run: PipelineRun = {
    id,
    name: form.value.name.trim(),
    triggeredAt: new Date().toLocaleString('sv-SE').slice(0, 19),
    dataset: ds?.name ?? '-',
    envLabel: env?.env_ip ?? '未指定',
    status: 'running',
    textScore: 0, orderScore: 0, formulaScore: 0, formulaCdm: 0,
    tableScore: 0, tableTeds: 0, tableTedsS: 0,
    detail: [],
  }
  rows.value.unshift(run)
  showForm.value = false
  submitting.value = false

  // 模拟评测耗时：3s 后补上分数与明细
  setTimeout(() => {
    const target = rows.value.find(r => r.id === id)
    if (!target) return
    const detail = genMockDetail()
    Object.assign(target, summarize(detail), { detail, status: 'done' as const })
  }, 3000)
}

function genMockDetail(): PipelineMetricDetail[] {
  const out: PipelineMetricDetail[] = []
  const pages = 5 + Math.floor(Math.random() * 6)
  for (let i = 1; i <= pages; i++) {
    const base = 0.7 + Math.random() * 0.28
    const j = () => Number(Math.min(0.99, base + (Math.random() - 0.5) * 0.1).toFixed(3))
    const ts = j(); const os = j(); const fs = j(); const tbs = j()
    out.push({
      page: i,
      textScore: ts, orderScore: os, formulaScore: fs,
      formulaCdm: Number((fs * 0.97).toFixed(3)),
      tableScore: tbs,
      tableTeds: Number((tbs * 0.95).toFixed(3)),
      tableTedsS: Number((tbs * 0.92).toFixed(3)),
      textBlocks: 3 + ((i * 5) % 12),
      tables: i % 3,
      formulas: i % 2,
      summary: '自动评测完成，各项解析指标已汇总',
    })
  }
  return out
}

// ── 详情抽屉 ──
const showDetail = ref(false)
const detailRow = ref<PipelineRun | null>(null)
const selectedFileId = ref('all')

interface ParseFileNode {
  id: string
  name: string
  depth: number
  kind: 'folder' | 'file'
  pages: PipelineMetricDetail[]
}

const parseFileGroups = computed(() => {
  const pages = detailRow.value?.detail || []
  const size = Math.max(1, Math.ceil(pages.length / 3))
  const dataset = (detailRow.value?.dataset || '解析数据').replace(/[\\/:*?"<>|]/g, '').slice(0, 18)
  return [0, 1, 2]
    .map((index) => ({
      id: `parse-file-${index + 1}`,
      name: `${String(index + 1).padStart(2, '0')}_${dataset}.pdf`,
      pages: pages.slice(index * size, (index + 1) * size),
    }))
    .filter((file) => file.pages.length || pages.length === 0)
})

const parseFileTree = computed<ParseFileNode[]>(() => [
  {
    id: 'all', name: '全部解析结果', depth: 0, kind: 'folder',
    pages: detailRow.value?.detail || [],
  },
  {
    id: 'source-folder', name: '源文件', depth: 1, kind: 'folder',
    pages: detailRow.value?.detail || [],
  },
  ...parseFileGroups.value.map((file) => ({ ...file, depth: 2, kind: 'file' as const })),
])

const selectedFile = computed(() =>
  parseFileTree.value.find((file) => file.id === selectedFileId.value) || parseFileTree.value[0],
)

const selectedFilePages = computed(() => selectedFile.value?.pages || [])

function openDetail(row: PipelineRun) {
  detailRow.value = row
  selectedFileId.value = 'all'
  showDetail.value = true
}

function selectDetailFile(id: string) {
  selectedFileId.value = id
}

</script>

<template>
  <div v-if="show" class="tool-panel">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" class="shrink-0 border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
          Mock 数据
        </Badge>
        <span class="truncate">当前解析测试使用模拟数据，结果仅用于界面演示</span>
      </div>
      <div class="toolbar">
        <Button size="sm" @click="openForm">＋ 新增流水线任务</Button>
        <Button variant="outline" size="sm" @click="rows = [...PIPELINE_RUNS]">刷新</Button>
      </div>
    </div>

    <!-- 表格填满内容区剩余高度：不再固定 560px，也不只按数据条数展示 -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-auto overflow-y-auto">
        <Table>
          <TableHeader class="sticky top-0 z-10">
            <TableRow class="bg-muted hover:bg-muted">
              <TableHead class="min-w-[180px] text-center font-semibold">流水线名称</TableHead>
              <TableHead class="min-w-[140px] text-center font-semibold">触发时间</TableHead>
              <!-- 指标列名较长，允许折行以压缩到一屏宽度，尽量避免横向滚动 -->
              <TableHead v-for="h in metricHeads" :key="h.key" class="min-w-[112px] whitespace-normal leading-tight font-semibold">
                {{ h.top }}<br v-if="h.bottom" />{{ h.bottom }}
              </TableHead>
              <TableHead class="min-w-[90px] text-center font-semibold">状态</TableHead>
              <!-- 指标列较多时会出现横向滚动，操作列钉在右侧保证始终可达（同周期部署表） -->
              <TableHead class="sticky right-0 z-20 border-l bg-muted px-2 text-center font-semibold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="r in rows" :key="r.id">
              <TableCell>
                <div class="flex flex-col">
                  <span class="text-sm font-medium">{{ r.name }}</span>
                  <span class="text-xs text-muted-foreground">{{ r.dataset }} · {{ r.envLabel }}</span>
                </div>
              </TableCell>
              <TableCell class="text-xs whitespace-nowrap">{{ r.triggeredAt }}</TableCell>
              <TableCell v-for="m in METRICS" :key="m.key" class="text-center">
                <div class="flex flex-col items-center gap-1">
                  <span class="text-sm font-semibold tabular-nums" :class="`sc-${scoreLevel(r[m.key] as number)}`">
                    {{ r.status === 'running' ? '—' : pct(r[m.key] as number) }}
                  </span>
                  <div class="h-1.5 w-[72px] overflow-hidden rounded-full bg-muted">
                    <div
                      class="h-full rounded-full transition-all"
                      :class="`bar-${scoreLevel(r[m.key] as number)}`"
                      :style="{ width: r.status === 'running' ? '0%' : `${(r[m.key] as number) * 100}%` }"
                    />
                  </div>
                </div>
              </TableCell>
              <TableCell class="text-center">
                <Badge :variant="STATUS_META[r.status].variant" class="font-normal">
                  <span v-if="STATUS_META[r.status].pulse" class="pulse-dot" />
                  {{ STATUS_META[r.status].label }}
                </Badge>
              </TableCell>
              <TableCell class="sticky right-0 z-10 border-l bg-card text-center">
                <Button variant="outline" size="xs" :disabled="r.status === 'running'" @click="openDetail(r)">详情</Button>
              </TableCell>
            </TableRow>
            <TableRow
              v-for="n in fillerRows"
              :key="'filler-' + n"
              data-fill="1"
              class="pointer-events-none"
              :style="{ height: fillerRowH + 'px' }"
              aria-hidden="true"
            >
              <TableCell
                v-for="c in 11"
                :key="c"
                :class="c === 11 ? 'sticky right-0 z-10 border-l bg-card p-2' : 'p-2'"
              />
            </TableRow>
            <TableEmpty v-if="!rows.length" :colspan="11" class="table-empty-state text-sm text-muted-foreground">
              暂无流水线任务，点击「新增流水线任务」创建
            </TableEmpty>
          </TableBody>
        </Table>
      </div>
    </div>

    <!-- 新增流水线任务 -->
    <Dialog v-model:open="showForm">
      <DialogContent class="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>新增流水线任务</DialogTitle>
          <DialogDescription>选择数据集与触发环境，配置要评测的维度。</DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3.5">
          <div class="flex flex-col gap-1.5">
            <Label>流水线名称 <span class="text-destructive">*</span></Label>
            <Input v-model="form.name" placeholder="如：金融研报 · 全维度评测" />
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>数据集</Label>
            <Select :model-value="form.dataset" @update:model-value="(v: any) => (form.dataset = v)">
              <SelectTrigger><SelectValue placeholder="选择数据集" /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="d in DATASET_OPTIONS" :key="d.id" :value="d.id">
                  {{ d.name }}（{{ d.docCount }} 份）
                </SelectItem>
              </SelectContent>
            </Select>
            <p class="text-xs text-muted-foreground">
              {{ DATASET_OPTIONS.find(d => d.id === form.dataset)?.description }}
            </p>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>触发 FastGPT 环境</Label>
            <Select :model-value="form.envId" @update:model-value="(v: any) => (form.envId = v)">
              <SelectTrigger><SelectValue placeholder="选择要触发的环境" /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="e in envOptions" :key="e.id" :value="String(e.id)">{{ e.env_ip }}</SelectItem>
              </SelectContent>
            </Select>
            <p v-if="!envOptions.length" class="text-xs text-muted-foreground">暂无可选环境</p>
          </div>

          <div class="flex flex-col gap-2">
            <Label>评测维度</Label>
            <div class="grid grid-cols-2 gap-2">
              <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
                <Checkbox v-model="form.dims.text" /> 文本块
              </label>
              <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
                <Checkbox v-model="form.dims.order" /> 阅读顺序
              </label>
              <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
                <Checkbox v-model="form.dims.formula" /> 公式
              </label>
              <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
                <Checkbox v-model="form.dims.table" /> 表格
              </label>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>备注</Label>
            <Input v-model="form.remark" placeholder="可选" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="showForm = false">取消</Button>
          <Button :disabled="submitting" @click="submitForm">开始评测</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 详情抽屉 -->
    <Sheet v-model:open="showDetail">
      <SheetContent class="sheet-content-no-scroll min-w-0 w-[min(96vw,1280px)] sm:max-w-[1280px]">
        <SheetHeader>
          <SheetTitle>{{ detailRow?.name }}</SheetTitle>
          <SheetDescription>
            {{ detailRow?.dataset }} · 触发环境 {{ detailRow?.envLabel }} · {{ detailRow?.triggeredAt }}
          </SheetDescription>
        </SheetHeader>

        <template v-if="detailRow">
          <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-1">
          <div class="mt-4 grid min-h-0 grid-cols-1 items-start gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
            <aside class="min-w-0 overflow-hidden rounded-lg border">
              <div class="border-b px-3 py-2 text-sm font-medium">文件目录</div>
              <div class="h-[52vh] overflow-y-auto overflow-x-hidden p-2">
                <button
                  v-for="file in parseFileTree"
                  :key="file.id"
                  type="button"
                  class="flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                  :class="selectedFileId === file.id || (file.id === 'source-folder' && selectedFileId !== 'all' && selectedFileId.startsWith('parse-file-')) ? 'bg-muted font-medium text-primary' : ''"
                  :style="{ paddingLeft: `${8 + file.depth * 14}px` }"
                  @click="selectDetailFile(file.id)"
                >
                  <span class="w-3 shrink-0 text-muted-foreground">{{ file.kind === 'folder' ? '▾' : '•' }}</span>
                  <span class="min-w-0 flex-1 truncate" :title="file.name">{{ file.name }}</span>
                  <span class="shrink-0 text-xs text-muted-foreground">{{ file.pages.length }}</span>
                </button>
              </div>
            </aside>

            <section class="min-w-0 overflow-hidden rounded-lg border">
              <div class="border-b px-3 py-2">
                <div class="truncate text-sm font-medium" :title="selectedFile?.name">{{ selectedFile?.name }}</div>
                <div class="mt-0.5 text-xs text-muted-foreground">{{ selectedFilePages.length }} 页评测明细</div>
              </div>
              <div class="parse-detail-table h-[52vh] overflow-y-auto overflow-x-hidden">
                <Table class="w-full table-fixed">
                  <TableHeader>
                    <TableRow class="bg-muted hover:bg-muted">
                      <TableHead class="w-[7%] text-center font-semibold">页码</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">文本块</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">阅读顺序</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">公式</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">公式 CDM</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">表格</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">TEDS</TableHead>
                      <TableHead class="w-[10%] text-center font-semibold">TEDS-S</TableHead>
                      <TableHead class="w-[23%] text-center font-semibold">说明</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow v-for="p in selectedFilePages" :key="p.page">
                      <TableCell class="truncate text-center text-xs font-medium">{{ p.page }}</TableCell>
                      <TableCell v-for="mk in ['textScore','orderScore','formulaScore','formulaCdm','tableScore','tableTeds','tableTedsS'] as const" :key="mk" class="overflow-hidden">
                        <div class="flex min-w-0 items-center justify-center gap-1">
                          <span class="truncate text-xs font-medium tabular-nums" :class="`sc-${scoreLevel(p[mk])}`">{{ pct(p[mk]) }}</span>
                          <div class="hidden h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted lg:block">
                            <div class="h-full rounded-full" :class="`bar-${scoreLevel(p[mk])}`" :style="{ width: `${p[mk] * 100}%` }" />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell class="max-w-0 overflow-hidden text-xs text-muted-foreground">
                        <span class="block truncate" :title="p.summary">{{ p.summary }}</span>
                      </TableCell>
                    </TableRow>
                    <TableEmpty v-if="!selectedFilePages.length" :colspan="9" class="text-sm text-muted-foreground">
                      当前文件暂无评测明细
                    </TableEmpty>
                  </TableBody>
                </Table>
              </div>
            </section>
          </div>
          </div>
        </template>

        <SheetFooter>
          <Button variant="outline" @click="showDetail = false">关闭</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 0;
}
.parse-detail-table :deep([data-slot="table-container"]) {
  overflow-x: hidden;
}
.parse-detail-table :deep(table) {
  table-layout: fixed;
  width: 100%;
  min-width: 100%;
}
.sc-good { color: #16a34a; }
.sc-ok { color: #2563eb; }
.sc-warn { color: #d97706; }
.sc-bad { color: #dc2626; }
.bar-good { background: #22c55e; }
.bar-ok { background: #3b82f6; }
.bar-warn { background: #f59e0b; }
.bar-bad { background: #ef4444; }
.pulse-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 4px;
  border-radius: 9999px;
  background: currentColor;
  animation: pulse-dot 1.2s ease-in-out infinite;
}
@keyframes pulse-dot {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
.metric-card {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-secondary, #f8fafc);
}
.metric-value {
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.metric-label {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-secondary, #64748b);
}
</style>
