<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { AlertTriangle, Check, Copy, Loader2, Radar, X } from 'lucide-vue-next'
import {
  HoverCardRoot,
  HoverCardTrigger,
  HoverCardPortal,
  HoverCardContent,
} from 'reka-ui'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { naKeysOf } from '../utils/probe'
import { probeSingle, probeCapabilitiesSingle } from '../api/probes'
import { notifySuccess, notifyError, errorMessage } from '../utils/notify'
import { writeClipboard } from '../utils/clipboard'
import { useTableFillers } from '../utils/tableFillers'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty } from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'

const auth = useAuthStore()
const table = useTableStore()

const emit = defineEmits<{
  edit: [row: Record<string, any>]
  detail: [row: Record<string, any>]
  'configure-model': [row: Record<string, any>]
  'update-env': [row: Record<string, any>]
  'configure-monitor': [row: Record<string, any>]
  'configure-schedule': [row: Record<string, any>]
  'apply-license': [row: Record<string, any>]
  'power-env': [row: Record<string, any>]
  'release-env': [row: Record<string, any>]
}>()

// ---- 单行探测状态（连接 + 能力合并为一个按钮，共用一套状态） ----
interface ProbeState { loading: boolean; ok: null | boolean; msg: string }
const probeStates = reactive<Record<number, ProbeState>>({})

function getState(map: Record<number, ProbeState>, id: number): ProbeState {
  if (!map[id]) map[id] = { loading: false, ok: null, msg: '' }
  return map[id]
}

/**
 * 手动探测单行：databases 只探连通性；models 先探连接，连接在线后顺带探能力
 * （vision/function_call/reasoning 或 embedding 最大上下文 / rerank 最大 tokens）。
 * 两步合并到一个按钮，结果一起落库并原地更新当前行。
 */
async function handleProbe(row: Record<string, any>) {
  const tab = table.activeTab
  if (tab !== 'models' && tab !== 'databases') return
  const state = getState(probeStates, row.id)
  state.loading = true
  state.ok = null
  state.msg = ''
  try {
    const res = await probeSingle(tab, row.id)
    const online = res.probe_status === 'online'
    let ok = online
    const msgs = [`连接: ${online ? '在线' : res.probe_status === 'offline' ? '离线' : res.probe_status}`]
    // 后端已落库，原地更新当前行，避免整表刷新闪烁
    const target = table.rows.find((r: any) => r.id === row.id)
    if (target) {
      target.probe_status = res.probe_status
      if (res.latency_ms !== undefined) target.latency_ms = res.latency_ms
      target.probed_at = new Date().toLocaleString('sv-SE').replace('T', ' ')
    }
    // models：连接在线才继续探能力（离线时探能力必然失败，跳过）
    if (tab === 'models' && online && ['LLM', 'embedding', 'rerank'].includes(row.model_type) && row.api) {
      try {
        const cres = await probeCapabilitiesSingle('models', row.id)
        const capStr = Object.entries(cres.capabilities || {})
          .map(([k, v]) => `${k}=${v}`)
          .join('，')
        msgs.push(`能力: ${capStr || '无'}`)
        if (target) {
          Object.assign(target, cres.capabilities || {})
          target.capabilities_probed_at = new Date().toLocaleString('sv-SE').replace('T', ' ')
        }
      } catch (e: any) {
        ok = false
        msgs.push(`能力探测失败: ${errorMessage(e, '')}`)
      }
    }
    state.ok = ok
    state.msg = msgs.join(' | ')
  } catch (e: any) {
    state.ok = false
    state.msg = errorMessage(e, '探测失败')
  } finally {
    state.loading = false
  }
}

/** 镜像清单：接口返回数组；兼容老数据里的 JSON 字符串 */
function imageList(value: any): string[] {
  if (Array.isArray(value)) return value.map((x) => String(x))
  if (typeof value === 'string' && value.trim()) {
    try {
      const data = JSON.parse(value)
      return Array.isArray(data) ? data.map((x) => String(x)) : []
    } catch {
      return []
    }
  }
  return []
}

/** 镜像名称：取地址最后一段的仓库名（不含 tag） */
function imageName(ref: string): string {
  const last = String(ref).split('/').pop() || ''
  return last.split(':')[0]
}

function cellText(row: Record<string, any>, col: any): string {
  if (col.type === 'fk_bare_metal') return table.getBareMetalLabel(row[col.key]) || '-'
  if (col.type === 'fk_hci') return table.getHciLabel(row[col.key]) || '-'
  if (col.type === 'image_list') {
    const n = imageList(row[col.key]).length
    return n ? String(n) : '-'
  }
  // embedding/rerank 不涉及的字段：展示层直接标注（无需等待后端 na 落库）
  if (naKeysOf(row.model_type).includes(col.key)) return '不涉及'
  if (col.type === 'cap') {
    const v = row[col.key]
    if (v === 'yes') return '是'
    if (v === 'no') return '否'
    if (v === 'na') return '不涉及'
    return '-'
  }
  const v = row[col.key]
  return v === undefined || v === null || v === '' ? '-' : String(v)
}

function probeBadge(row: Record<string, any>): { text: string; cls: string } {
  const s = row.probe_status
  if (s === 'online')
    return { text: '在线', cls: 'bg-green-100 text-green-700 border-green-300' }
  if (s === 'offline')
    return { text: '离线', cls: 'bg-red-100 text-red-700 border-red-300' }
  return { text: '未探测', cls: 'bg-muted text-muted-foreground border-border' }
}

function defaultColumnWidth(col: any): number {
  const base = col.multiline ? 220 : col.nowrap ? 130 : 150
  // Key and 所属裸金属 start at the same width; users can resize them independently afterward.
  return table.activeTab === 'models' && col.key === 'key'
    ? table.columnWidth('bare_metal_id', 150)
    : base
}

function isIndexCapacityAlert(row: Record<string, any>): boolean {
  return table.activeTab === 'fastgpt_envs'
    && Number(row.memory ?? 24) === 24
    && Number(row.index_count ?? 0) >= 450000
}

function columnWidth(col: any): number {
  return table.columnWidth(col.key, defaultColumnWidth(col))
}

const probeColumnWidth = computed(() =>
  table.activeTab === 'models' || table.activeTab === 'databases' ? 92 : 0)
// 操作列：三键一行约 166px（详情/编辑/删除），fastgpt_envs 多一个「更多操作」下拉
// 资源管理免登录（2026-11-06）：未登录也要能增删改，故不再按登录态收起这一列
const actionColumnWidth = computed(() =>
  table.activeTab === 'fastgpt_envs' ? 200 : 172)
const fixedColumnWidth = computed(() => probeColumnWidth.value + actionColumnWidth.value)
const dataColumnTotal = computed(() => table.visibleColumns.reduce((sum, col) => sum + columnWidth(col), 0))

/**
 * 数据列瓜分「100% 扣掉固定列」后的余量：固定列（探测/操作）给真 px，数据列按比例分剩下的宽度。
 *
 * 以前两类列共用一个分母缩百分比，窗口一窄操作列就跟着变窄，按钮被挤成两行。
 */
function columnWidthPercent(width: number): string {
  const pct = (width / Math.max(1, dataColumnTotal.value)) * 100
  return `calc(${pct.toFixed(4)}% - ${((pct / 100) * fixedColumnWidth.value).toFixed(2)}px)`
}

const resizing = ref<{ key: string; startX: number; startWidth: number } | null>(null)

function stopResize() {
  resizing.value = null
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', handleResize)
  window.removeEventListener('pointerup', stopResize)
}

function handleResize(event: PointerEvent) {
  const state = resizing.value
  if (!state) return
  table.setColumnWidth(state.key, state.startWidth + event.clientX - state.startX)
}

function startResize(event: PointerEvent, col: any) {
  event.preventDefault()
  event.stopPropagation()
  const head = (event.currentTarget as HTMLElement).parentElement
  resizing.value = {
    key: col.key,
    startX: event.clientX,
    startWidth: head?.getBoundingClientRect().width || columnWidth(col),
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', handleResize)
  window.addEventListener('pointerup', stopResize)
}

onUnmounted(stopResize)
onUnmounted(() => { if (copiedTimer) clearTimeout(copiedTimer) })

const totalCols = computed(() => table.visibleColumns.length)

// 不足一页时用空白表格行补齐，空行只填到容器可视底部（不因空行产生滚动）；
// 仅当真实数据行超出容器最大高度时表体才纵向滚动；空列表时 TableEmpty 提示行占一格
const totalCellCount = computed(() =>
  table.visibleColumns.length
  + ((table.activeTab === 'models' || table.activeTab === 'databases') ? 1 : 0)
  + 1,
)
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, update: updateFillers } = useTableFillers(
  tableViewport,
  computed(() => table.pagedRows.length),
  computed(() => table.pageSize),
)
watch(() => [table.activeTab, table.pagedRows] as const, () => nextTick(updateFillers))

async function copyCell(row: Record<string, any>, col: any) {
  const text = cellText(row, col)
  if (text === '-') return
  if (await writeClipboard(text)) notifySuccess('已复制')
  else notifyError('浏览器拒绝写入剪贴板，请手动选中复制')
}

/** 悬浮镜像清单里的复制：真的写进剪贴板才打勾 1.5s，浮层不因点击而收起 */
const copiedImage = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | null = null

async function copyImageText(text: string, label: string) {
  if (!text) return
  if (!(await writeClipboard(text))) {
    notifyError('浏览器拒绝写入剪贴板，请手动选中复制')
    return
  }
  notifySuccess(label)
  copiedImage.value = text
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copiedImage.value = '' }, 1500)
}

</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- 表体内部滚动：表格高度受外层视口约束，不随实际数据量变化；
         数据不足一页时区域保持填充，超过可视行数时在表体内纵向滚动，整页不出现上下滚动 -->
    <div
      ref="tableViewport"
      class="table-scroll data-table min-h-0 flex-1 overflow-x-hidden overflow-y-auto rounded-lg border"
    >
      <Table>
        <TableHeader class="sticky top-0 z-10">
          <TableRow class="bg-muted hover:bg-muted">
            <TableHead
              v-for="col in table.visibleColumns"
              :key="col.key"
              :style="{ width: columnWidthPercent(columnWidth(col)), minWidth: '0' }"
              class="relative min-w-0 font-semibold whitespace-nowrap"
            >
              <span class="block truncate" :title="col.label">{{ col.label }}</span>
              <span
                class="column-resize-handle"
                title="拖动调整列宽"
                aria-label="拖动调整列宽"
                @pointerdown="startResize($event, col)"
              />
            </TableHead>
            <TableHead
              v-if="table.activeTab === 'models' || table.activeTab === 'databases'"
              :style="{ width: probeColumnWidth + 'px', minWidth: '0' }"
              class="text-center font-semibold"
            >探测</TableHead>
            <TableHead
              :style="{ width: actionColumnWidth + 'px', minWidth: '0' }"
              class="font-semibold"
            >操作</TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          <TableRow v-for="row in table.pagedRows" :key="row.id" class="group">
            <TableCell
              v-for="col in table.visibleColumns"
              :key="col.key"
              :style="{ width: columnWidthPercent(columnWidth(col)), minWidth: '0' }"
              class="align-middle text-center"
            >
              <div class="relative flex w-full min-w-0 items-center justify-center gap-1.5">
                <span
                  v-if="col.type === 'probe_status' && isIndexCapacityAlert(row)"
                  class="inline-flex shrink-0 items-center gap-1 rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
                  title="24G 内存环境索引数量已达到 45 万"
                >
                  <AlertTriangle class="size-3" aria-hidden="true" />容量告警
                </span>
                <span
                  v-if="col.type === 'probe_status'"
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
                  :class="probeBadge(row).cls"
                  :title="row.probe_detail ? `探测详情: ${row.probe_detail}` : ''"
                >
                  <span
                    class="inline-block size-1.5 rounded-full"
                    :class="row.probe_status === 'online' ? 'bg-green-500' : row.probe_status === 'offline' ? 'bg-red-500' : 'bg-muted-foreground'"
                  />
                  {{ probeBadge(row).text }}
                </span>
                <a
                  v-else-if="col.link && row[col.key]"
                  :href="col.link.replace('{value}', row[col.key])"
                  target="_blank"
                  rel="noopener"
                  class="block w-full min-w-0 truncate text-center text-primary hover:underline"
                  :title="String(row[col.key])"
                >
                  {{ row[col.key] }}
                </a>
                <HoverCardRoot
                  v-else-if="col.type === 'image_list' && imageList(row[col.key]).length"
                  :open-delay="100"
                  :close-delay="80"
                >
                  <HoverCardTrigger as-child>
                    <span
                      class="cursor-default border-b border-dashed border-muted-foreground/50 font-medium text-primary"
                      :title="`共 ${imageList(row[col.key]).length} 个镜像，悬停查看清单`"
                    >
                      {{ imageList(row[col.key]).length }}
                    </span>
                  </HoverCardTrigger>
                  <HoverCardPortal>
                    <HoverCardContent
                      side="bottom"
                      align="center"
                      :side-offset="6"
                      class="z-50 w-[560px] rounded-md border bg-popover p-0 text-popover-foreground shadow-md"
                    >
                      <div class="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs font-semibold">
                        <span>镜像清单（{{ imageList(row[col.key]).length }}）</span>
                        <button
                          type="button"
                          class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
                          title="复制全部镜像地址（每行一个）"
                          @click="copyImageText(imageList(row[col.key]).join('\n'), '全部镜像地址已复制')"
                        >
                          <Check v-if="copiedImage === imageList(row[col.key]).join('\n')" class="size-3.5 text-green-600" />
                          <Copy v-else class="size-3.5" />
                          复制全部
                        </button>
                      </div>
                      <div class="max-h-64 overflow-y-auto">
                        <table class="w-full table-fixed text-left text-xs">
                          <thead class="sticky top-0 bg-muted">
                            <tr>
                              <th class="w-40 px-3 py-1.5 font-medium">镜像名称</th>
                              <th class="px-3 py-1.5 font-medium">镜像地址</th>
                              <th class="w-12 px-2 py-1.5 font-medium text-right">复制</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr
                              v-for="(img, idx) in imageList(row[col.key])"
                              :key="idx"
                              class="border-t border-border/60"
                            >
                              <td class="px-3 py-1.5 align-top font-medium break-all">{{ imageName(img) }}</td>
                              <td class="px-3 py-1.5 align-top break-all text-muted-foreground">{{ img }}</td>
                              <td class="px-2 py-1.5 text-right align-top">
                                <button
                                  type="button"
                                  class="inline-flex items-center justify-center rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
                                  :title="`复制 ${imageName(img)} 的镜像地址`"
                                  @click="copyImageText(img, '镜像地址已复制')"
                                >
                                  <Check v-if="copiedImage === img" class="size-3.5 text-green-600" />
                                  <Copy v-else class="size-3.5" />
                                </button>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </HoverCardContent>
                  </HoverCardPortal>
                </HoverCardRoot>
                <span
                  v-else
                  class="block w-full min-w-0 truncate text-center"
                  :class="col.key === 'index_count' && isIndexCapacityAlert(row) ? 'font-semibold text-red-600 dark:text-red-400' : ''"
                  :title="row[col.key] !== undefined && row[col.key] !== null && row[col.key] !== '' ? String(row[col.key]) : undefined"
                >
                  <AlertTriangle v-if="col.key === 'index_count' && isIndexCapacityAlert(row)" class="mr-1 inline-block size-3.5 align-[-2px]" aria-hidden="true" />
                  {{ cellText(row, col) }}
                </span>
                <button
                  v-if="col.type !== 'image_list' && cellText(row, col) !== '-' && row[col.key]"
                  type="button"
                  title="复制"
                  class="absolute right-0 top-1/2 -translate-y-1/2 cursor-pointer bg-background text-xs leading-6 opacity-0 transition-opacity group-hover:opacity-70 hover:text-primary hover:opacity-100"
                  @click="copyCell(row, col)"
                >
                  <Copy class="size-3.5" />
                </button>
              </div>
            </TableCell>

            <!-- 手动探测：models（状态+能力）/ databases（连通性） -->
            <TableCell
              v-if="table.activeTab === 'models' || table.activeTab === 'databases'"
              :style="{ width: probeColumnWidth + 'px', minWidth: '0' }"
            >
              <div class="flex items-center justify-center gap-1">
                <button
                  type="button"
                  :disabled="getState(probeStates, row.id).loading || (table.activeTab === 'models' && !row.api)"
                  :title="getState(probeStates, row.id).msg || (table.activeTab === 'databases' ? '探测数据库连通性' : '探测模型连接与能力（图片识别/工具调用/思考/最大上下文等）')"
                  class="inline-flex size-6 items-center justify-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                  :class="
                    getState(probeStates, row.id).ok === true
                      ? 'border-green-500 text-green-500'
                      : getState(probeStates, row.id).ok === false
                        ? 'border-red-500 text-red-500'
                        : 'hover:border-primary hover:text-primary'
                  "
                  @click="handleProbe(row)"
                >
                  <Loader2 v-if="getState(probeStates, row.id).loading" class="size-3.5 animate-spin" />
                  <Radar v-else class="size-3.5" />
                </button>
                <Check
                  v-if="getState(probeStates, row.id).ok === true"
                  class="size-3.5 text-green-500"
                  :title="getState(probeStates, row.id).msg"
                />
                <X
                  v-else-if="getState(probeStates, row.id).ok === false"
                  class="size-3.5 text-red-500"
                  :title="getState(probeStates, row.id).msg"
                />
              </div>
            </TableCell>

            <!-- 操作 -->
            <TableCell
              :style="{ width: actionColumnWidth + 'px', minWidth: '0' }"
            >
              <div class="flex w-full flex-nowrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary"
                  title="查看详情"
                  @click="emit('detail', row)"
                >
                  详情
                </button>
                <button
                  type="button"
                  :disabled="auth.canEditStyle(row).disabled"
                  :title="auth.canEditStyle(row).title || '编辑'"
                  class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  @click="!auth.canEditStyle(row).disabled && emit('edit', row)"
                >
                  编辑
                </button>
                <DropdownMenu v-if="table.activeTab === 'fastgpt_envs'">
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary"
                      title="更多操作"
                    >
                      更多操作
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" class="w-44">
                    <DropdownMenuItem @select="emit('configure-model', row)">配置模型</DropdownMenuItem>
                    <DropdownMenuItem @select="emit('update-env', row)">更新环境</DropdownMenuItem>
                    <DropdownMenuItem @select="emit('configure-monitor', row)">配置监控</DropdownMenuItem>
                    <DropdownMenuItem @select="emit('configure-schedule', row)">配置升级定时任务</DropdownMenuItem>
                    <DropdownMenuItem @select="emit('apply-license', row)">申请授权</DropdownMenuItem>
                    <DropdownMenuItem class="text-red-500 focus:text-red-500" :disabled="auth.canEditStyle(row).disabled" @select="!auth.canEditStyle(row).disabled && table.removeRow(row.id)">删除</DropdownMenuItem>
                    <!-- HCI 虚拟机操作：与「删除记录」用分割线区分，均为不可逆操作 -->
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      class="text-red-500 focus:text-red-500"
                      :disabled="auth.canEditStyle(row).disabled"
                      :title="row.hci_id ? '' : '该环境未关联 HCI'"
                      @select="!auth.canEditStyle(row).disabled && emit('power-env', row)"
                    >
                      关机/开机
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      class="text-red-500 focus:text-red-500"
                      :disabled="auth.canEditStyle(row).disabled"
                      :title="row.hci_id ? '' : '该环境未关联 HCI'"
                      @select="!auth.canEditStyle(row).disabled && emit('release-env', row)"
                    >
                      释放环境
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <button
                  v-if="table.activeTab !== 'fastgpt_envs'"
                  type="button"
                  :disabled="auth.canEditStyle(row).disabled"
                  :title="auth.canEditStyle(row).title || '删除'"
                  class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                  @click="!auth.canEditStyle(row).disabled && table.removeRow(row.id)"
                >
                  删除
                </button>
              </div>
            </TableCell>
          </TableRow>

          <TableRow v-for="n in fillerRows" :key="'row-filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
            <TableCell v-for="c in totalCellCount" :key="c" class="p-2" />
          </TableRow>
          <TableEmpty v-if="!table.pagedRows.length" :colspan="totalCols + 2" class="table-empty-state text-sm text-muted-foreground">
            暂无数据
          </TableEmpty>
        </TableBody>
      </Table>
    </div>
  </div>
</template>

<style scoped>
.data-table :deep(table) {
  table-layout: fixed;
  width: 100%;
  min-width: 100%;
}
.data-table :deep([data-slot="table-container"]) {
  overflow-x: hidden;
}
</style>
