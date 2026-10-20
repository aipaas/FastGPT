<script setup lang="ts">
import { computed, ref, watch, onUnmounted  } from 'vue'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import LocalPaginationBar from './LocalPaginationBar.vue'
import { useAuthStore } from '../stores/auth'
import {
  startSiteServer, stopSiteServer, getAllSiteStatus, getSiteLog,
  type SiteStatus,
} from '../api/mock_sites'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmAction, notifyError, notifySuccess } from '../utils/notify'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()



const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

interface SiteConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  creator: string
}

interface LogEntry {
  ts: string
  method: string
  path: string
  ua: string
  referer: string
  status: number
  bytes: number
  cost_ms: number
}

const configs = ref<SiteConfig[]>([])
const loading = ref(false)

// 主配置表对齐资源管理：本地分页 + 视口空白行填充，仅真实数据超高才滚动
const pg = useLocalPaging(configs)
const pagedConfigs = computed(() => pg.pageSlice(configs.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedConfigs.value.length),
  pg.pageSize,
)
watch(tableViewport, () => attachFillers())
const statusMap = ref<Record<string, SiteStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 19003,
  description: '',
})

let pollTimer: ReturnType<typeof setInterval> | null = null

// 保存时若改了这些且实例在运行，须自动重启才能生效（配置经 argv 透传，不热更新）
const RUNTIME_FIELDS: (keyof SiteConfig)[] = ['host', 'port']

function runtimeChanged(prev: SiteConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_sites', {
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllSiteStatus()
  } catch { /* ignore */ }
}

function startPolling() {
  if (pollTimer) return
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 3000)
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19003, description: '' }
  showForm.value = true
}

function openEdit(row: SiteConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    description: row.description,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写 IP 地址'); return }

  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const wasRunning = prev != null && isRunning(editing!)
  const restartNeeded = wasRunning && prev != null && runtimeChanged(prev, { ...form.value } as any)
  const token = localStorage.getItem('token')
  const url = editing != null ? `/api/mock_sites/${editing}` : '/api/mock_sites'
  const method = editing != null ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      notifyError(d.detail || '保存失败')
      return
    }
    showForm.value = false
    if (restartNeeded && editing != null) {
      try {
        await stopSiteServer(editing)
        const st = await startSiteServer(editing)
        if (st?.ip) {
          statusMap.value = { ...statusMap.value, [String(editing)]: {
            running: true, pid: st.pid, ip: st.ip, port: st.port || form.value.port,
            scheme: 'http', home_url: st.home_url, pages: st.pages,
          } }
        }
      } catch (e: any) {
        notifyError('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e))
      }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { notifyError(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  confirmAction('确认删除此 Mock 站点配置？', async () => {
    const token = localStorage.getItem('token')
    try {
      await fetch(`/api/mock_sites/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token || ''}` },
      })
      loadConfigs()
    } catch (e: any) { notifyError(e.message || '删除失败') }
  })
}

async function handleStart(row: SiteConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startSiteServer(row.id)
    if (st?.ip) {
      statusMap.value = { ...statusMap.value, [String(row.id)]: {
        running: true, pid: st.pid, ip: st.ip, port: row.port, scheme: 'http',
        home_url: st.home_url, pages: st.pages,
      } }
    }
    await refreshStatus()
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: SiteConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopSiteServer(row.id)
    await refreshStatus()
  } catch (e: any) {
    notifyError(e?.message || '停止失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

function isRunning(id: number): boolean {
  return !!statusMap.value[String(id)]?.running
}

function getStatus(id: number): SiteStatus | undefined {
  return statusMap.value[String(id)]
}

function canEdit(row: SiteConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function homeUrl(row: SiteConfig): string {
  const st = getStatus(row.id)
  if (st?.running && st?.home_url) return st.home_url
  const ip = st?.running && st?.ip ? st.ip : ''
  if (!ip) return ''
  return `http://${ip}:${st?.port || row.port}/`
}

function copyText(text: string) {
  const done = () => notifySuccess(`已复制：${text}`)
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
  } else {
    fallbackCopy(text, done)
  }
}

function fallbackCopy(text: string, done: () => void) {
  const ta = document.createElement('textarea')
  ta.value = text
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy'); done() } catch { notifyError('复制失败，请手动复制') }
  document.body.removeChild(ta)
}

// ── 网页链接配置 + 最近抓取 ──
const showExample = ref(false)
const exampleRow = ref<SiteConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LogEntry[]>([])
const logMessage = ref('')
const logLoading = ref(false)
const counts = ref<Record<string, number>>({})
let logPollTimer: ReturnType<typeof setInterval> | null = null

function openExample(row: SiteConfig) {
  exampleRow.value = row
  showExample.value = true
  refreshLogs()
  startLogPolling()
}

function closeExample() {
  showExample.value = false
  exampleRow.value = null
  stopLogPolling()
}

function startLogPolling() {
  if (logPollTimer) return
  logPollTimer = setInterval(refreshLogs, 3000)
}

function stopLogPolling() {
  if (logPollTimer) { clearInterval(logPollTimer); logPollTimer = null }
}

async function refreshLogs() {
  if (!exampleRow.value) return
  logLoading.value = true
  try {
    const r = await getSiteLog(exampleRow.value.id)
    logs.value = r.entries || []
    counts.value = r.counts || {}
    logRunning.value = !!r.running
    logMessage.value = r.message || ''
  } catch (e: any) {
    logMessage.value = e?.message || '读取日志失败'
  } finally {
    logLoading.value = false
  }
}

/** 页面清单：优先用轮询拿到的状态，其次用「连接」弹窗打开时的那一份 */
function examplePages() {
  const row = exampleRow.value
  if (!row) return []
  return getStatus(row.id)?.pages || []
}

// 放在末尾并 immediate：进页即加载，避免刷新后进面板列表为空
watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else { stopPolling(); closeExample() }
}, { immediate: true })

onUnmounted(() => { stopPolling(); stopLogPolling() })
</script>

<template>
  <div v-if="visible" class="tool-panel">
      <div class="toolbar">
        <Button size="sm" @click="openAdd">新增配置</Button>
        <Button variant="outline" size="sm" @click="loadConfigs(); refreshStatus()">刷新</Button>
      </div>

      <template v-if="!loading">
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <Table>
              <TableHeader class="sticky top-0 z-10">
                <TableRow class="bg-muted hover:bg-muted">
                  <TableHead class="font-semibold">名称</TableHead>
                  <TableHead class="font-semibold">绑定 / 端口</TableHead>
                  <TableHead class="font-semibold">目录首页</TableHead>
                  <TableHead class="font-semibold">状态</TableHead>
                  <TableHead class="font-semibold">创建人</TableHead>
                  <TableHead class="w-[300px] font-semibold">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="row in pagedConfigs" :key="row.id">
                  <TableCell>
                    <strong>{{ row.name || '-' }}</strong>
                    <div class="ip-hint">{{ row.description || '' }}</div>
                  </TableCell>
                  <TableCell class="mono">
                    {{ row.host }}:{{ row.port }}
                    <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
                  </TableCell>
                  <TableCell class="mono">
                    <span v-if="isRunning(row.id) && homeUrl(row)" class="home-url">{{ homeUrl(row) }}</span>
                    <span v-else>-</span>
                  </TableCell>
                  <TableCell>
                    <span v-if="isRunning(row.id)" class="badge badge-running">
                      运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                    </span>
                    <span v-else class="badge badge-stopped">已停止</span>
                  </TableCell>
                  <TableCell>{{ row.creator || '-' }}</TableCell>
                  <TableCell>
                    <div class="actions">
                      <button v-if="!isRunning(row.id)" type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-green-600 transition-colors hover:border-green-500 hover:text-green-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStart(row)">{{ actionLoading[row.id] ? '启动中…' : '启动' }}</button>
                      <button v-else type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-red-600 transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStop(row)">{{ actionLoading[row.id] ? '停止中…' : '停止' }}</button>
                      <button type="button" :disabled="!canEdit(row)" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && openEdit(row)">编辑</button>
                      <button type="button" title="查看可复制给 FastGPT 的网页链接与最近抓取" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary" @click="openExample(row)">连接</button>
                      <button type="button" :disabled="!canEdit(row) || isRunning(row.id)" :title="isRunning(row.id) ? '请先停止服务再删除' : ''" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && !isRunning(row.id) && handleDelete(row.id)">删除</button>
                    </div>
                  </TableCell>
                </TableRow>
                <TableRow v-for="n in fillerRows" :key="'filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
                  <TableCell v-for="c in 6" :key="c" class="p-2" />
                </TableRow>
                <TableEmpty v-if="!pagedConfigs.length" :colspan="6" class="table-empty-state text-sm text-muted-foreground">暂无配置，点击「新增配置」创建</TableEmpty>
              </TableBody>
            </Table>
          </div>
        </div>
        <LocalPaginationBar :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />
      </template>
      <div v-else class="loading">加载中...</div>

      <!-- 新增/编辑表单 -->
      <div class="modal-overlay" v-if="showForm" tabindex="-1" @keydown.esc="showForm = false" @click.self="showForm = false">
        <div class="modal modal-form" role="dialog" aria-modal="true">
          <h3>{{ editingId ? '编辑 Mock 站点配置' : '新增 Mock 站点配置' }}</h3>
          <div class="form-section-label">站点信息</div>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <Input v-model="form.name" placeholder="如：网页链接验证站点" />
            <small>同时作为站点首页的标题，便于在浏览器里确认端口归属。</small>
          </div>
          <div class="form-group">
            <label>绑定 IP</label>
            <Input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）" />
            <small>默认 0.0.0.0 即可；提供给 FastGPT 的地址会自动使用探测到的具体内网 IP。</small>
          </div>
          <div class="form-group">
            <label>端口</label>
            <Input
              :model-value="String(form.port)"
              type="number"
              min="1024"
              max="65535"
              @update:model-value="(v: any) => (form.port = Number(v) || 0)"
            />
            <small>默认 19003。启动前请确认未被占用。</small>
          </div>
          <div class="form-section-label">说明</div>
          <div class="form-group">
            <label>备注</label>
            <Input v-model="form.description" placeholder="可选说明" />
          </div>
          <small class="restart-hint">运行中的实例：保存将自动重启以应用「端口 / 绑定 IP」改动；仅改名称或备注不重启。</small>
          <div class="modal-actions">
            <Button variant="outline" @click="showForm = false">取消</Button>
            <Button @click="handleSave">保存</Button>
          </div>
        </div>
      </div>

      <!-- 网页链接配置 + 最近抓取 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" tabindex="-1" @keydown.esc="closeExample" @click.self="closeExample">
        <div class="modal modal-detail" role="dialog" aria-modal="true">
          <h3>{{ exampleRow.name }} — FastGPT 网页链接配置与抓取留痕</h3>
          <p class="subtitle">
            在 FastGPT 里新建 <strong>通用知识库 → 新建集合 → 网页链接</strong>，
            把下表某一行的「完整 URL」粘进去即可；「建议选择器」列填进选择器输入框（写（留空）的就不填）。
          </p>

          <div v-if="examplePages().length" class="addr-grid">
            <div class="addr-card">
              <div class="addr-title">验证页清单（逐行复制到 FastGPT 的「网页链接」）</div>
              <div class="page-item" v-for="p in examplePages()" :key="p.path">
                <div class="page-head">
                  <span class="page-title">{{ p.title }}</span>
                  <a class="page-open" :href="p.url" target="_blank" rel="noreferrer">打开</a>
                </div>
                <div class="page-row">
                  <div class="kv-label mono">完整 URL</div>
                  <div class="kv-value mono">{{ p.url }}</div>
                  <Button variant="outline" size="sm" @click="copyText(p.url)">复制</Button>
                </div>
                <div class="page-row">
                  <div class="kv-label mono">建议选择器</div>
                  <div class="kv-value mono">{{ p.suggest_selector || '（留空）' }}</div>
                  <Button variant="outline" size="sm" :disabled="!p.suggest_selector" @click="p.suggest_selector && copyText(p.suggest_selector)">复制</Button>
                </div>
                <div class="page-meta">
                  <span class="page-verify">{{ p.verify }}</span>
                  <span class="page-marker mono">{{ p.marker }}</span>
                </div>
              </div>
              <div class="addr-note">
                每页正文里都嵌了上表列出的 <code class="mono">MOCK-WEB-MARKER</code> 标记，
                可在 FastGPT 知识库的分块结果里检索它，确认这一页确实被抓到并切成了块。
              </div>
            </div>

            <div class="addr-card">
              <div class="addr-title">站点入口（可直接 curl 自测，无需等 FastGPT）</div>
              <div class="kv">
                <div class="kv-label mono">目录首页</div>
                <div class="kv-value mono">{{ homeUrl(exampleRow) || '(实例未运行)' }}</div>
                <Button variant="outline" size="sm" @click="copyText(homeUrl(exampleRow))">复制</Button>
              </div>
              <div class="kv">
                <div class="kv-label mono">健康检查</div>
                <div class="kv-value mono">{{ homeUrl(exampleRow) }}health</div>
                <Button variant="outline" size="sm" @click="copyText(homeUrl(exampleRow) + 'health')">复制</Button>
              </div>
              <div class="addr-note">
                首页地址由请求时的 Host 推出，因此用哪个 IP 访问、页面上就显示哪个 IP。
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行（或页面清单尚未取回），无法获取具体地址。请先在列表中「启动」，
            页面会自动展示平台所在内网 IP 拼出的完整 URL。
          </div>

          <h4 class="log-title">最近抓取
            <Button variant="outline" size="sm" @click="refreshLogs">刷新</Button>
            <span v-if="!logRunning" class="log-hint">（实例未运行）</span>
          </h4>
          <div class="log-message" v-if="logMessage">{{ logMessage }}</div>
          <div class="log-message" v-if="Object.keys(counts).length">
            按路径计数：<span class="mono">{{ Object.entries(counts).map(([k, v]) => `${k} × ${v}`).join('　') }}</span>
          </div>
          <div class="log-wrap" v-if="logs.length">
            <table>
              <thead>
                <tr>
                  <th style="width:70px">时间</th>
                  <th style="width:50px">方法</th>
                  <th style="width:150px">路径</th>
                  <th>User-Agent</th>
                  <th style="width:60px">状态</th>
                  <th style="width:70px">字节</th>
                  <th style="width:70px">耗时</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(l, i) in logs.slice().reverse()" :key="i">
                  <td class="mono">{{ l.ts }}</td>
                  <td class="mono">{{ l.method }}</td>
                  <td class="mono">{{ l.path }}</td>
                  <td class="mono">{{ l.ua }}</td>
                  <td class="mono">
                    <span :class="String(l.status).startsWith('2') ? 'ok-text' : 'err-text'">{{ l.status }}</span>
                  </td>
                  <td class="mono">{{ l.bytes }}</td>
                  <td class="mono">{{ l.cost_ms }}ms</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="loading" style="text-align:center;padding:16px">
            暂无抓取记录 —— 在 FastGPT 里导入一次网页链接、或用上方 curl 打一次后这里会实时出现。
          </div>
          <div class="addr-note" style="margin-top:8px">
            <strong>User-Agent</strong> 列是识别抓取端身份的关键：它能回答「抓取是 FastGPT 主服务发起的，
            还是某个独立解析服务发起的」，这一条信息无法从页面内容反推出来。
          </div>

          <div class="modal-actions">
            <Button variant="outline" @click="closeExample">关闭</Button>
          </div>
        </div>
      </div>
    </div>
</template>

<style scoped>
.subtitle { color: #888; font-size: 13px; margin: -8px 0 16px; }
.toolbar { display: flex; gap: 8px; margin-bottom: 0; }
/* 主列表外观统一交由平台全局样式（.tool-table-region + 原生 table 规则）接管 */
.mono { font-family: var(--font-mono); }
.actions { display: flex; gap: 6px; flex-wrap: nowrap; }
.ip-hint { font-size: 11px; color: #16a34a; }
.home-url { font-size: 11px; color: #2563eb; word-break: break-all; }
.badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.badge-running { background: #dcfce7; color: #16a34a; }
.badge-stopped { background: var(--bg-secondary); color: #888; }
.pid { font-size: 11px; opacity: 0.75; }
.loading { text-align: center; padding: 24px; color: #888; }
.restart-hint { display: block; color: #b45309; font-size: 11px; line-height: 1.5; margin: 2px 0 10px; }
.form-group small { display: block; color: #888; font-size: 11px; margin-top: 3px; line-height: 1.5; }
.form-group small code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-grid { display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px; }
.addr-card { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.addr-title { font-weight: 600; font-size: 13px; margin-bottom: 6px; }
.addr-value { font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; margin-bottom: 6px; word-break: break-all; }
.kv { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.kv-label { flex: none; width: 110px; font-size: 12px; font-weight: 600; color: #334155; }
.kv-value { flex: 1; min-width: 0; font-size: 13px; background: var(--bg-secondary); padding: 6px 8px; border-radius: 4px; word-break: break-all; }
.page-item { border-top: 1px dashed var(--border); padding: 8px 0; }
.page-item:first-of-type { border-top: none; }
.page-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.page-title { font-weight: 600; font-size: 12px; color: #7c3aed; }
.page-open { font-size: 11px; color: #2563eb; text-decoration: none; }
.page-open:hover { text-decoration: underline; }
.page-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.page-meta { font-size: 11px; color: #777; line-height: 1.6; padding-left: 118px; }
.page-verify { display: block; }
.page-marker { display: block; color: #94a3b8; }
.addr-note { font-size: 12px; color: #777; line-height: 1.6; margin-top: 4px; }
.addr-note code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-empty { background: #fff7ed; border: 1px dashed #fdba74; color: #9a3412; padding: 12px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
.log-title { display: flex; align-items: center; gap: 10px; margin: 12px 0 8px; font-size: 14px; }
.log-hint { font-size: 12px; color: #999; font-weight: normal; }
.log-message { color: #b45309; font-size: 12px; margin-bottom: 8px; }
.log-wrap { max-height: 240px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; }
.log-wrap table { width: 100%; border-collapse: collapse; font-size: 12px; }
.log-wrap th,
.log-wrap td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: left; }
.log-wrap th { background: var(--bg-secondary); font-weight: 500; }
.log-wrap td.mono { word-break: break-all; }
.ok-text { color: #16a34a; font-weight: 600; }
.err-text { color: #dc2626; font-weight: 600; }
</style>
