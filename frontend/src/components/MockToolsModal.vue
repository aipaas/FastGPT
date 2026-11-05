<script setup lang="ts">
import { computed, ref, watch, onUnmounted  } from 'vue'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import LocalPaginationBar from './LocalPaginationBar.vue'
import { useAuthStore } from '../stores/auth'
import {
  startToolServer, stopToolServer, getAllToolStatus, getToolLog,
  type ToolStatus,
} from '../api/mock_tools'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { confirmAction, notifyError, notifySuccess } from '../utils/notify'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()



const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

interface ToolConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  creator: string
  enable_mcp: boolean
  enable_http: boolean
  enable_https: boolean
  mcp_auth: string
  extra_args: string
}

interface LogEntry {
  ts: string
  src: string
  tool: string
  params: string
  status: number | string
  resp_preview: string
}

const configs = ref<ToolConfig[]>([])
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
const statusMap = ref<Record<string, ToolStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 19001,
  description: '',
  enable_mcp: true,
  enable_http: true,
  enable_https: false,
  mcp_auth: 'none',
  extra_args: '',
})

// 状态轮询定时器
let pollTimer: ReturnType<typeof setInterval> | null = null

// 决定已运行实例进程的「运行时字段」：保存时若改了这些且实例在运行，须自动重启才能生效
const RUNTIME_FIELDS: (keyof ToolConfig)[] = ['host', 'port', 'enable_mcp', 'enable_http', 'enable_https', 'mcp_auth', 'extra_args']

function runtimeChanged(prev: ToolConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_tools', {
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllToolStatus()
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

// ── 新增/编辑 ──
function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19001, description: '', enable_mcp: true, enable_http: true, enable_https: false, mcp_auth: 'none', extra_args: '' }
  showForm.value = true
}

function openEdit(row: ToolConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    description: row.description,
    enable_mcp: !!row.enable_mcp,
    enable_http: !!row.enable_http,
    enable_https: !!row.enable_https,
    mcp_auth: row.mcp_auth || 'none',
    extra_args: row.extra_args || '',
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写 IP 地址'); return }
  if (!form.value.enable_mcp && !form.value.enable_http) {
    notifyError('MCP 与 HTTP 形态至少开启一个')
    return
  }
  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const wasRunning = prev != null && isRunning(editing!)
  const restartNeeded = wasRunning && prev != null && runtimeChanged(prev, { ...form.value } as any)
  const token = localStorage.getItem('token')
  const url = editing != null ? `/api/mock_tools/${editing}` : '/api/mock_tools'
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
    // 运行中的实例改了「运行时字段」→ 配置不会热更新已 spawn 的进程，需自动重启才生效
    if (restartNeeded && editing != null) {
      try {
        await stopToolServer(editing)
        const st = await startToolServer(editing)
        if (st?.ip) {
          statusMap.value = { ...statusMap.value, [String(editing)]: { running: true, pid: st.pid, ip: st.ip, port: st.port || form.value.port, scheme: st.scheme || (form.value.enable_https ? 'https' : 'http'), enable_mcp: form.value.enable_mcp, enable_http: form.value.enable_http, enable_https: !!form.value.enable_https, mcp_auth: form.value.mcp_auth } }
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
  confirmAction('确认删除此 Mock 工具配置？', async () => {
    const token = localStorage.getItem('token')
    try {
      await fetch(`/api/mock_tools/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token || ''}` },
      })
      loadConfigs()
    } catch (e: any) { notifyError(e.message || '删除失败') }
  })
}

// ── 启停 ──
async function handleStart(row: ToolConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startToolServer(row.id)
    if (st?.ip) {
      // start 即返回探测 IP，回填到 statusMap 供立即展示地址
      statusMap.value = { ...statusMap.value, [String(row.id)]: { running: true, pid: st.pid, ip: st.ip, port: row.port, scheme: st.scheme || (row.enable_https ? 'https' : 'http'), enable_mcp: row.enable_mcp, enable_http: row.enable_http, enable_https: !!row.enable_https, mcp_auth: row.mcp_auth || 'none' } }
    }
    await refreshStatus()
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: ToolConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopToolServer(row.id)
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

function getStatus(id: number): ToolStatus | undefined {
  return statusMap.value[String(id)]
}

function canEdit(row: ToolConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function schemeOf(row: ToolConfig): string {
  const st = getStatus(row.id)
  if (st?.scheme) return st.scheme
  return row.enable_https ? 'https' : 'http'
}

function baseUrl(row: ToolConfig): string {
  const st = getStatus(row.id)
  const ip = st?.running && st?.ip ? st.ip : ''
  const port = st?.port || row.port
  if (!ip) return ''
  return `${schemeOf(row)}://${ip}:${port}`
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

// ── 连接地址 + 最近调用日志 ──
const showExample = ref(false)
const exampleRow = ref<ToolConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LogEntry[]>([])
const logMessage = ref('')
const logLoading = ref(false)
let logPollTimer: ReturnType<typeof setInterval> | null = null

function openExample(row: ToolConfig) {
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
    const r = await getToolLog(exampleRow.value.id)
    logs.value = r.entries || []
    logRunning.value = !!r.running
    logMessage.value = r.message || ''
  } catch (e: any) {
    logMessage.value = e?.message || '读取日志失败'
  } finally {
    logLoading.value = false
  }
}

function exampleBase(): string {
  return exampleRow.value ? baseUrl(exampleRow.value) : ''
}

function isHttpsExample(): boolean {
  return schemeOf(exampleRow.value!) === 'https'
}

/** HTTP 工具集接入方式：FastGPT 是「新建 HTTP 工具集 → 批量/逐条导入」。
 *  下方 9 条 curl 覆盖因子：GET/POST/PUT/PATCH/DELETE × query/JSON/x-www-form-urlencoded/
 *  form-data/xml/raw-text/none × 无/Bearer/Basic 鉴权（curl 里的 Authorization 头导入时
 *  会被 FastGPT 自动识别为该工具「鉴权配置」；后端校验端点要求，缺/错 → 401）。
 *
 *  关于「导入后 body 为什么是空」的真相（FastGPT 限制，非本 Mock 问题；已用 FastGPT 同款
 *  @bany/curl-to-json@1.2.8 实测）：
 *    - OpenAPI 批量导入（SchemaConfigModal→pathData2ToolList）只把 application/json 请求体
 *      抄成工具入参，且从不生成请求体配置(staticBody)。故批量导入 = 纯骨架，body 必空。
 *    - curl 导入（CurlImportModal）的解析链路：parseCurl = JSON.stringify(parsed.data)，且只有
 *      body 非空且非 '{}' 才判成 json。而 @bany/curl-to-json 对「非 JSON 对象」的 -d 一律给
 *      data={}，-F 给 data=undefined。因此：json 的 -d 能带内容(→ json 类型)；xml/raw-text 的
 *      -d → data={} → FastGPT 判 bodyType=none，bodyContent 不设 → 导入后完全无 body；
 *      form-data 的 -F → 无任何 body；urlencoded 的 a=1&b=hello 会被 JSON.parse 成对象 → 带的是
 *      json 文本而非表单字段。
 *    - 执行器 http.ts：form/x-www 只吃 key/value 行(formData)，不吃 content 文本。
 *  结论：只有 json 端点能靠 curl「导入即带 body」；xml/raw-text/form 三种都带不进任何默认数据
 *  （这是 FastGPT curl 导入器能力上限，改它才能解决）。见各条 step 徽标 + 行内可复制的 body 示例。 */
function toolCurls(): { name: string; kind: string; step: string; ok?: boolean; body?: string; curl: string }[] {
  const base = exampleBase()
  if (!base) return []
  const k = isHttpsExample() ? '-k ' : ''  // 自签 https 时本地 curl 加 -k 关校验
  const mk = (s: string) => 'curl ' + k + s
  const B = 'fastgpt-test-token'
  const B64 = 'bW9ja3VzZXI6bW9ja3Bhc3M='
  return [
    { name: 'get_server_time', kind: 'GET · 无 body · 无鉴权', step: '导入即用', ok: true, curl: mk(`"${base}/http/get_server_time"`) },
    { name: 'json_echo', kind: 'POST · json · 无鉴权', step: '导入即带 body', ok: true, curl: mk(`-X POST -H "Content-Type: application/json" -d '{"note":"hi"}' "${base}/http/json_echo"`) },
    { name: 'put_echo', kind: 'PUT · json · Basic', step: '导入即带 body', ok: true, curl: mk(`-X PUT -H "Content-Type: application/json" -H "Authorization: Basic ${B64}" -d '{"x":1}' "${base}/http/put_echo"`) },
    { name: 'patch_echo', kind: 'PATCH · json · 无鉴权', step: '导入即带 body', ok: true, curl: mk(`-X PATCH -H "Content-Type: application/json" -d '{"field":"patched"}' "${base}/http/patch_echo"`) },
    { name: 'xml_echo', kind: 'POST · xml · Bearer', step: '切 xml · body 需粘贴', body: '<note><to>fastgpt</to><msg>hi</msg></note>', curl: mk(`-X POST -H "Content-Type: application/xml" -H "Authorization: Bearer ${B}" -d '<note><to>fastgpt</to><msg>hi</msg></note>' "${base}/http/xml_echo"`) },
    { name: 'raw_echo', kind: 'POST · raw-text · 无鉴权', step: '切 raw-text · body 需粘贴', body: 'plain raw text line', curl: mk(`-X POST -H "Content-Type: text/plain" -d 'plain raw text line' "${base}/http/raw_echo"`) },
    { name: 'form_echo', kind: 'POST · x-www-form-urlencoded · Bearer', step: '需手填 2 字段', curl: mk(`-X POST -H "Content-Type: application/x-www-form-urlencoded" -H "Authorization: Bearer ${B}" -d 'a=1&b=hello' "${base}/http/form_echo"`) },
    { name: 'formdata_echo', kind: 'POST · form-data(multipart) · Basic', step: '需手填 2 字段', curl: mk(`-X POST -H "Authorization: Basic ${B64}" -F "name=alice" -F "job=dev" "${base}/http/formdata_echo"`) },
    { name: 'delete_echo', kind: 'DELETE · query(none) · Bearer', step: '导入即用', ok: true, curl: mk(`-X DELETE -H "Authorization: Bearer ${B}" "${base}/http/delete_echo?id=7"`) },
  ]
}

function truncate(s: string | undefined, n = 60): string {
  if (!s) return '-'
  return s.length > n ? s.slice(0, n) + '…' : s
}

// 放在末尾并 immediate：进页即加载，避免刷新后进面板列表为空
watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else {
    stopPolling()
    closeExample()
  }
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
                  <TableHead class="font-semibold">形态</TableHead>
                  <TableHead class="font-semibold">状态</TableHead>
                  <TableHead class="font-semibold">备注</TableHead>
                  <TableHead class="font-semibold">创建人</TableHead>
                  <TableHead class="w-[300px] font-semibold">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="row in pagedConfigs" :key="row.id">
                  <TableCell><strong>{{ row.name || '-' }}</strong></TableCell>
                  <TableCell class="mono">
                    {{ row.host }}:{{ row.port }}
                    <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
                  </TableCell>
                  <TableCell>
                    <span class="mode-tag" :class="{ on: row.enable_mcp }">MCP{{ row.enable_mcp && row.mcp_auth && row.mcp_auth !== 'none' ? '·' + row.mcp_auth : '' }}</span>
                    <span class="mode-tag" :class="{ on: row.enable_http }">HTTP</span>
                    <span class="mode-tag https-on" v-if="row.enable_https">HTTPS</span>
                  </TableCell>
                  <TableCell>
                    <span v-if="isRunning(row.id)" class="badge badge-running">
                      运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                    </span>
                    <span v-else class="badge badge-stopped">已停止</span>
                  </TableCell>
                  <TableCell>{{ row.description || '-' }}</TableCell>
                  <TableCell>{{ row.creator || '-' }}</TableCell>
                  <TableCell>
                    <div class="actions">
                      <button v-if="!isRunning(row.id)" type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-green-600 transition-colors hover:border-green-500 hover:text-green-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStart(row)">{{ actionLoading[row.id] ? '启动中…' : '启动' }}</button>
                      <button v-else type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-red-600 transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStop(row)">{{ actionLoading[row.id] ? '停止中…' : '停止' }}</button>
                      <button type="button" :disabled="!canEdit(row)" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && openEdit(row)">编辑</button>
                      <button type="button" title="查看可复制给 FastGPT 的地址与最近调用" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary" @click="openExample(row)">连接</button>
                      <button type="button" :disabled="!canEdit(row) || isRunning(row.id)" :title="isRunning(row.id) ? '请先停止服务再删除' : ''" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && !isRunning(row.id) && handleDelete(row.id)">删除</button>
                    </div>
                  </TableCell>
                </TableRow>
                <TableRow v-for="n in fillerRows" :key="'filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
                  <TableCell v-for="c in 7" :key="c" class="p-2" />
                </TableRow>
                <TableEmpty v-if="!pagedConfigs.length" :colspan="7" class="table-empty-state text-sm text-muted-foreground">暂无配置，点击「新增配置」创建</TableEmpty>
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
          <h3>{{ editingId ? '编辑 Mock 工具配置' : '新增 Mock 工具配置' }}</h3>
          <div class="form-section-label">实例信息</div>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <Input v-model="form.name" placeholder="如：工具联调 Mock" />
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
            <small>默认 19001。启动前请确认未被占用。</small>
          </div>
          <div class="form-section-label">协议与鉴权</div>
          <div class="form-group">
            <label>启用的形态 <span style="color:var(--danger)">*</span></label>
            <label class="chk-line">
              <Checkbox v-model="form.enable_mcp" />
              <span>开启 <strong>MCP</strong> 形态（FastGPT 填 …/mcp 地址拉取工具）</span>
            </label>
            <label class="chk-line">
              <Checkbox v-model="form.enable_http" />
              <span>开启 <strong>HTTP 工具</strong> 形态（FastGPT HTTP 工具集接入）</span>
            </label>
            <small :style="{ color: form.enable_mcp || form.enable_http ? 'transparent' : 'var(--danger)' }">
              至少开启一种形态才能保存。
            </small>
          </div>
          <div class="form-group">
            <label>传输协议</label>
            <label class="chk-line">
              <Checkbox v-model="form.enable_https" />
              <span>开启 <strong>HTTPS</strong>（自签 TLS，同端口服务，地址自动切 https://）</span>
            </label>
            <small v-if="form.enable_https">
              需部署侧已生成自签证书；FastGPT/浏览器连该 https 需放行自签（FastGPT 侧
              <code>NODE_TLS_REJECT_UNAUTHORIZED=0</code> 或信任该证书），本地验证 curl -k。
            </small>
            <small v-else>演示用默认 http 即可；需要验证 FastGPT 走 https 协议时再开启。</small>
          </div>
          <div class="form-section-label">MCP 鉴权</div>
          <div class="form-group">
            <label>MCP 鉴权形态</label>
            <select v-model="form.mcp_auth" :disabled="!form.enable_mcp">
              <option value="none">none（无鉴权）</option>
              <option value="bearer">bearer（Authorization: Bearer fastgpt-test-token）</option>
              <option value="basic">basic（Authorization: Basic 账号 mockuser/密码 mockpass）</option>
            </select>
            <small>仅约束 MCP 端点 /mcp（HTTP 端点的鉴权见各端点说明）。bearer/basic 缺/错凭证连接时报鉴权失败(401)。</small>
          </div>
          <div class="form-section-label">额外启动参数</div>
          <div class="form-group">
            <label>extra_args</label>
            <Input v-model="form.extra_args" placeholder="如：--mcp-transport sse" />
            <small>
              仅白名单内的参数可透传，按 <code>--flag value</code> 成对书写、空格分隔；留空即用默认变体。
              可用：<code>--mcp-transport streamable|sse|none</code>（MCP 传输协议，none=不暴露 MCP 协议）、
              <code>--mcp-catalog default|empty|five</code>（工具目录规模）、
              <code>--bearer-token</code> / <code>--basic-user</code> / <code>--basic-pass</code>
              （覆盖 MCP 鉴权的内置演示凭证）。
            </small>
          </div>
          <div class="form-section-label">说明</div>
          <div class="form-group">
            <label>备注</label>
            <Input v-model="form.description" placeholder="可选说明" />
          </div>
          <small class="restart-hint">运行中的实例：保存将自动重启以应用「端口 / 形态 / HTTPS / MCP 鉴权 / 额外启动参数」改动；仅改名称或备注不重启。</small>
          <div class="modal-actions">
            <Button variant="outline" @click="showForm = false">取消</Button>
            <Button @click="handleSave">保存</Button>
          </div>
        </div>
      </div>

      <!-- 连接地址 + 最近调用日志 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" tabindex="-1" @keydown.esc="closeExample" @click.self="closeExample">
        <div class="modal modal-detail" role="dialog" aria-modal="true">
          <h3>{{ exampleRow.name }} — 连接地址与调用留痕</h3>
          <p class="subtitle">MCP 覆盖「入参因子」（类型 × 数量 × 混合，独立目录见下）；HTTP 提供 9 条 curl + OpenAPI 批量导入 URL，覆盖 GET/POST/PUT/PATCH/DELETE × 6 种 body × 无/Bearer/Basic 鉴权。</p>

          <div v-if="exampleBase()" class="addr-grid">
            <div class="addr-card" v-if="exampleRow.enable_mcp">
              <div class="addr-title">MCP 工具 · 入参因子独立目录</div>
              <div class="addr-value mono">{{ exampleBase() }}/mcp</div>
              <Button variant="outline" size="sm" @click="copyText(exampleBase() + '/mcp')">复制</Button>
              <div class="addr-note">
                FastGPT → 工具 → MCP 服务器：填入此 URL，连接后自动拉出全部工具（scheme 随实例 http/https）。
                <template v-if="exampleRow.mcp_auth && exampleRow.mcp_auth !== 'none'">
                  <br><strong>本实例 MCP 已要求 {{ exampleRow.mcp_auth }} 鉴权</strong>：在 FastGPT MCP 工具「鉴权配置」里
                  <template v-if="exampleRow.mcp_auth === 'bearer'">类型选 Bearer、填 token
                    <code class="mono">fastgpt-test-token</code>（等价头 Authorization: Bearer fastgpt-test-token）</template>
                  <template v-else>类型选 Basic、填
                    <code class="mono">bW9ja3VzZXI6bW9ja3Bhc3M=</code>（账号 mockuser / 密码 mockpass 的 base64）</template>；
                  缺/错凭证会报鉴权失败(401)。
                </template>
                <template v-if="isHttpsExample()">
                  <br><strong>自签 https 提醒</strong>：FastGPT 需 <code class="mono">NODE_TLS_REJECT_UNAUTHORIZED=0</code>
                  或先信任本实例自签证书，否则连接报 TLS 错误。
                </template>
                <br>工具按「入参因子」排布（独立目录，去重后每种因子一个，共 16 个）：<br>
                0 参：<code class="mono">get_server_time</code><br>
                1 参（基础类型）：<code class="mono">echo_string</code>(string) · <code class="mono">echo_int</code>(integer) ·
                <code class="mono">echo_number</code>(number) · <code class="mono">echo_bool</code>(boolean) ·
                <code class="mono">echo_array</code>(array) · <code class="mono">echo_object</code>(object) ·
                <code class="mono">echo_nullable</code>(string 可空，可传 null)<br>
                枚举：<code class="mono">echo_enum_string</code>(color 限定 red/green/blue) ·
                <code class="mono">echo_enum_int</code>(level 限定 1/2/3)<br>
                带类型数组：<code class="mono">echo_array_int</code>(array&lt;integer&gt;) ·
                <code class="mono">echo_array_str</code>(array&lt;string&gt;) ·
                <code class="mono">echo_array_obj</code>(array&lt;object&gt;)<br>
                结构化对象：<code class="mono">echo_obj_struct</code>(object，字段 user_id integer / name string / tags array&lt;string&gt; /
                active boolean / contact{city,zip}，必填 user_id、name)<br>
                多参：<code class="mono">echo_mixed</code>(2 参 string+integer) · <code class="mono">echo_multi</code>(3 参 string+integer+array)<br>
                工具会把收到的参数与<strong>解码类型 value_types</strong> 原样回显；枚举取值、数组元素类型、嵌套结构为 schema 约束
                且<strong>服务端校验</strong>（越界/类型错 → 报错回传），用于核对 AI 是否按正确类型/取值/结构传参。
              </div>
            </div>
            <div class="addr-card" v-if="exampleRow.enable_http">
              <div class="addr-title">HTTP 工具集 · curl 逐条 / OpenAPI 批量导入</div>
              <div class="addr-block">
                <div class="addr-label">方式 A · OpenAPI Schema 批量创建（推荐）：</div>
                <div class="addr-value mono">{{ exampleBase() }}/openapi.json</div>
                <Button variant="outline" size="sm" @click="copyText(exampleBase() + '/openapi.json')">复制 URL</Button>
                <div class="addr-note">
                  FastGPT → 工具 → 新建 <strong>HTTP 工具集</strong>（baseUrl 可留空）→ 打开「OpenAPI Schema」，
                  粘贴本 URL 批量解析，自动用 servers[0].url 作为工具集 baseUrl、逐个 path 建工具
                  （含 PATCH、各 body 形态端点）。<br>
                  <strong class="warn-text">⚠ 想看到空 body 的根因在 FastGPT 侧，且本 URL 批量导入也无法改善：</strong>
                  FastGPT 批量导入器（pathData2ToolList）只把 <strong>application/json</strong> 请求体字段抄成工具「入参」，
                  且<strong>从不生成请求体配置 staticBody</strong> —— json 之外（form-data/x-www-form-urlencoded/xml/raw-text）
                  的端点连入参都没有，导入后每个工具的「请求体/body」一定是空的。
                  要工具<strong>自带默认 body</strong>，请改用下方「方式 B · 逐条 curl 导入」——但也只有 json 能带进
                  （xml/raw/form 连 curl 也带不进，见方式 B 说明）。
                </div>
              </div>
              <div class="addr-block">
                <div class="addr-label">方式 B · 逐条 curl 导入（想让工具自带默认 body 就选这个）：</div>
                <div class="curl-item" v-for="t in toolCurls()" :key="t.name">
                  <div class="curl-name">{{ t.name }}<span class="curl-step" :class="{ ok: t.ok }">{{ t.step }}</span><span class="curl-kind">{{ t.kind }}</span></div>
                  <div class="curl-main">
                    <div class="addr-value mono">{{ t.curl }}</div>
                    <div class="curl-body" v-if="t.body">
                      <span class="cbody mono">导入后切到 xml/raw-text 时粘这段：{{ t.body }}</span>
                      <Button variant="outline" size="sm" @click="copyText(t.body!)">复制 body</Button>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" @click="copyText(t.curl)">复制 curl</Button>
                </div>
                <div class="addr-note">
                  FastGPT → 新建 <strong>HTTP 工具集</strong>（baseUrl 填 <code class="mono">{{ exampleBase() }}</code>）
                  → 逐个「curl 导入」。curl 的 <strong>Authorization 头</strong>导入时自动识别成该工具「鉴权配置」；
                  无/Bearer/Basic 已分布在不同 URL（带鉴权端点缺/错凭证 → 401）。<br>
                  <strong>导入后还要不要手填，取决于 body 形态</strong>（用 FastGPT 同款 @bany/curl-to-json 实测）：
                  <br>· <strong class="ok-text">json</strong>（json_echo / put_echo / patch_echo）：<code class="mono">-d</code> 是 JSON 对象，解析后
                  判成 json 且<strong>自动带内容</strong>，改完 url/鉴权即可调用（导入即用）；<br>
                  · <strong>xml / raw-text</strong>（xml_echo / raw_echo）：curl 导入器不认非 JSON 的 <code class="mono">-d</code>
                  （解析成空 → FastGPT 判成「无 body」，内容<strong>不会</strong>带进去），需在工具 Body 里把类型切成
                  <code class="mono">xml</code> / <code class="mono">raw-text</code> 后，粘贴上面行内的示例 body（已提供「复制 body」）；<br>
                  · <strong>x-www-form-urlencoded / form-data</strong>（form_echo / formdata_echo）：导入器也不生成表单字段，需切到对应类型后
                  在表格里各加 2 行：urlencoded → <code class="mono">a=1</code>、<code class="mono">b=hello</code>；form-data → <code class="mono">name=alice</code>、<code class="mono">job=dev</code>。
                  <br><strong>这就是 FastGPT curl 导入的能力上限（只有 json 能带数据）</strong>；上面「复制 body / 字段示例」只为把手工粘贴降到最低。
                  {{ isHttpsExample() ? '自签 https 下本地用上方已带 -k 的 curl；FastGPT 侧同理需放行自签。' : '' }}
                  需核对「AI 传参类型/数量/结构」请用上方 MCP 形态（工具自动回显收到参数与解码类型）。
                </div>
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行，无法获取具体地址。请先在列表中「启动」，页面会自动展示平台所在内网 IP 拼出的地址。
          </div>

          <h4 class="log-title">最近调用日志
            <Button variant="outline" size="sm" @click="refreshLogs">刷新</Button>
            <span v-if="!logRunning" class="log-hint">（实例未运行）</span>
          </h4>
          <div class="log-message" v-if="logMessage">{{ logMessage }}</div>
          <div class="log-wrap" v-if="logs.length">
            <table>
              <thead>
                <tr>
                  <th style="width:120px">时间</th>
                  <th style="width:64px">来源</th>
                  <th style="width:110px">工具</th>
                  <th>参数</th>
                  <th style="width:180px">结果预览</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(l, i) in logs.slice().reverse()" :key="i">
                  <td class="mono">{{ l.ts }}</td>
                  <td><span class="src-tag" :class="l.src">{{ l.src }}</span></td>
                  <td class="mono">{{ l.tool }}</td>
                  <td class="mono">{{ truncate(l.params) }}</td>
                  <td class="mono"><span :class="String(l.status).startsWith('2') || l.status === 'ok' ? 'ok-text' : 'err-text'">{{ l.status }}</span> {{ truncate(l.resp_preview) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="loading" style="text-align:center;padding:16px">暂无调用记录 —— 用 FastGPT 触发一次工具调用后这里会实时出现。</div>

          <div class="modal-actions">
            <Button variant="outline" @click="closeExample">关闭</Button>
          </div>
        </div>
      </div>
    </div>
</template>

<style scoped>
.subtitle {
  color: #888;
  font-size: 13px;
  margin: -8px 0 16px;
}
.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 0;
}
/* 主列表外观统一交由平台全局样式（.tool-table-region + 原生 table 规则）接管 */
.mono { font-family: var(--font-mono); }
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: nowrap;
}
.ip-hint {
  font-size: 11px;
  color: #16a34a;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
}
.badge-running { background: #dcfce7; color: #16a34a; }
.badge-stopped { background: var(--bg-secondary); color: #888; }
.pid { font-size: 11px; opacity: 0.75; }
.mode-tag {
  display: inline-block;
  margin-right: 4px;
  margin-bottom: 2px;
  padding: 1px 7px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
  background: var(--bg-secondary);
  color: #999;
}
.mode-tag.on { background: #dbeafe; color: #2563eb; }
.mode-tag.https-on { background: #dcfce7; color: #16a34a; }
.loading {
  text-align: center;
  padding: 24px;
  color: #888;
}
.restart-hint {
  display: block;
  color: #b45309;
  font-size: 11px;
  line-height: 1.5;
  margin: 2px 0 10px;
}
.form-group small {
  display: block;
  color: #888;
  font-size: 11px;
  margin-top: 3px;
  line-height: 1.5;
}
.form-group small code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.form-group select {
  width: 100%;
  padding: 7px 8px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  font-size: 13px;
  background: #fff;
}
.form-group select:disabled { background: var(--bg-secondary); color: #999; }
.chk-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0;
  font-size: 13px;
  cursor: pointer;
  user-select: none;
  line-height: 1.4;
}
.chk-input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  margin: 0;
}
.chk-box {
  flex: none;
  width: 15px;
  height: 15px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  background: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  transition: background 0.15s, border-color 0.15s;
}
.chk-line:hover .chk-box {
  border-color: #2563eb;
}
.chk-input:focus-visible + .chk-box {
  outline: 2px solid rgba(37, 99, 235, 0.5);
  outline-offset: 1px;
}
.chk-input:checked + .chk-box {
  background: #2563eb;
  border-color: #2563eb;
}
.chk-input:checked + .chk-box::after {
  content: '';
  width: 7px;
  height: 4px;
  border-left: 1.8px solid #fff;
  border-bottom: 1.8px solid #fff;
  transform: rotate(-45deg) translate(1px, -1px);
}
.addr-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}
.addr-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}
.addr-title {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 6px;
}
.addr-value {
  font-size: 13px;
  background: var(--bg-secondary);
  padding: 6px 8px;
  border-radius: 4px;
  margin-bottom: 6px;
  word-break: break-all;
}
.addr-block {
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--border);
}
.addr-block:last-child { border-bottom: none; margin-bottom: 0; }
.addr-label {
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  margin-bottom: 4px;
}
.curl-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 8px;
}
.curl-name {
  flex: none;
  width: 230px;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: #7c3aed;
  line-height: 1.3;
}
.curl-step {
  display: inline-block;
  margin-left: 6px;
  font-size: 10px;
  font-weight: 600;
  color: #b45309;
  background: #fef3c7;
  border: 1px solid #fcd34d;
  border-radius: 3px;
  padding: 0 4px;
  line-height: 1.5;
  vertical-align: middle;
  white-space: nowrap;
}
.curl-step.ok {
  color: #15803d;
  background: #dcfce7;
  border-color: #86efac;
}
.curl-kind {
  display: block;
  font-weight: normal;
  font-size: 11px;
  color: #94a3b8;
  white-space: normal;
  margin-top: 2px;
}
.curl-item .addr-value {
  flex: none;
  margin-bottom: 0;
}
.curl-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.curl-body {
  font-size: 11px;
  color: #9a3412;
  background: #fff7ed;
  border: 1px dashed #fdba74;
  border-radius: 6px;
  padding: 4px 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.curl-body .cbody {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.curl-item .btn {
  flex: none;
}
.addr-note {
  font-size: 12px;
  color: #777;
  line-height: 1.6;
  margin-top: 4px;
}
.addr-note code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; }
.addr-empty {
  background: #fff7ed;
  border: 1px dashed #fdba74;
  color: #9a3412;
  padding: 12px 14px;
  border-radius: 8px;
  font-size: 13px;
  margin-bottom: 16px;
}
.log-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px 0 8px;
  font-size: 14px;
}
.log-hint { font-size: 12px; color: #999; font-weight: normal; }
.log-message { color: #b45309; font-size: 12px; margin-bottom: 8px; }
.log-wrap {
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}
.log-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.log-wrap th,
.log-wrap td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
}
.log-wrap th { background: var(--bg-secondary); font-weight: 500; }
.log-wrap td.mono { word-break: break-all; }
.src-tag {
  display: inline-block;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
}
.src-tag.http { background: #dbeafe; color: #2563eb; }
.src-tag.mcp { background: #ede9fe; color: #7c3aed; }
.ok-text { color: #16a34a; font-weight: 600; }
.err-text { color: #dc2626; font-weight: 600; }
.warn-text { color: #b45309; font-weight: 600; }
</style>
