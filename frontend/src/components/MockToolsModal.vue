<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startToolServer, stopToolServer, getAllToolStatus, getToolLog,
  type ToolStatus,
} from '../api/mock_tools'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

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
})

// 状态轮询定时器
let pollTimer: ReturnType<typeof setInterval> | null = null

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

watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else {
    stopPolling()
    closeExample()
  }
})

onUnmounted(() => { stopPolling(); stopLogPolling() })

// ── 新增/编辑 ──
function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19001, description: '', enable_mcp: true, enable_http: true }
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
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { alert('请填写名称'); return }
  if (!form.value.host.trim()) { alert('请填写 IP 地址'); return }
  if (!form.value.enable_mcp && !form.value.enable_http) {
    alert('MCP 与 HTTP 形态至少开启一个')
    return
  }
  const token = localStorage.getItem('token')
  const url = editingId.value ? `/api/mock_tools/${editingId.value}` : '/api/mock_tools'
  const method = editingId.value ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (res.ok) { showForm.value = false; loadConfigs() }
    else { const d = await res.json().catch(() => ({})); alert(d.detail || '保存失败') }
  } catch (e: any) { alert(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  if (!confirm('确认删除此 Mock 工具配置？')) return
  const token = localStorage.getItem('token')
  try {
    await fetch(`/api/mock_tools/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    loadConfigs()
  } catch (e: any) { alert(e.message || '删除失败') }
}

// ── 启停 ──
async function handleStart(row: ToolConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startToolServer(row.id)
    if (st?.ip) {
      // start 即返回探测 IP，回填到 statusMap 供立即展示地址
      statusMap.value = { ...statusMap.value, [String(row.id)]: { running: true, pid: st.pid, ip: st.ip, port: row.port, enable_mcp: row.enable_mcp, enable_http: row.enable_http } }
    }
    await refreshStatus()
  } catch (e: any) {
    alert(e?.response?.data?.detail || e?.message || '启动失败')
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
    alert(e?.message || '停止失败')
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

function baseUrl(row: ToolConfig): string {
  const st = getStatus(row.id)
  const ip = st?.running && st?.ip ? st.ip : ''
  const port = st?.port || row.port
  if (!ip) return ''
  return `http://${ip}:${port}`
}

function copyText(text: string) {
  const done = () => alert(`已复制：${text}`)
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
  try { document.execCommand('copy'); done() } catch { alert('复制失败，请手动复制') }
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

function truncate(s: string | undefined, n = 60): string {
  if (!s) return '-'
  return s.length > n ? s.slice(0, n) + '…' : s
}
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 980px">
      <h3>Mock 工具管理</h3>
      <p class="subtitle">
        管理 Mock 工具 Server 实例，供 FastGPT 的 <strong>MCP 工具</strong> 与
        <strong>HTTP 工具</strong> 接入做调用验证（HTTP/MCP 形态可按实例选择开启）。
      </p>

      <div class="toolbar">
        <button class="btn btn-primary btn-sm" @click="openAdd">新增配置</button>
        <button class="btn btn-outline btn-sm" @click="loadConfigs(); refreshStatus()">刷新</button>
      </div>

      <div class="table-wrap" v-if="!loading">
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>绑定 / 端口</th>
              <th>形态</th>
              <th>状态</th>
              <th>备注</th>
              <th>创建人</th>
              <th style="width: 230px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="configs.length === 0">
              <td colspan="7" class="empty-cell">暂无配置，点击「新增配置」创建</td>
            </tr>
            <tr v-for="row in configs" :key="row.id">
              <td><strong>{{ row.name || '-' }}</strong></td>
              <td class="mono">
                {{ row.host }}:{{ row.port }}
                <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
              </td>
              <td>
                <span class="mode-tag" :class="{ on: row.enable_mcp }">MCP</span>
                <span class="mode-tag" :class="{ on: row.enable_http }">HTTP</span>
              </td>
              <td>
                <span v-if="isRunning(row.id)" class="badge badge-running">
                  运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                </span>
                <span v-else class="badge badge-stopped">已停止</span>
              </td>
              <td>{{ row.description || '-' }}</td>
              <td>{{ row.creator || '-' }}</td>
              <td>
                <div class="actions">
                  <button
                    class="btn btn-sm btn-success"
                    v-if="!isRunning(row.id)"
                    :disabled="actionLoading[row.id]"
                    @click="handleStart(row)"
                  >
                    {{ actionLoading[row.id] ? '启动中…' : '启动' }}
                  </button>
                  <button
                    class="btn btn-sm btn-danger"
                    v-else
                    :disabled="actionLoading[row.id]"
                    @click="handleStop(row)"
                  >
                    {{ actionLoading[row.id] ? '停止中…' : '停止' }}
                  </button>
                  <button
                    class="btn btn-sm btn-outline"
                    :disabled="!canEdit(row)"
                    @click="openEdit(row)"
                  >编辑</button>
                  <button
                    class="btn btn-sm btn-primary"
                    title="查看可复制给 FastGPT 的地址与最近调用"
                    @click="openExample(row)"
                  >连接</button>
                  <button
                    class="btn btn-sm btn-danger"
                    :disabled="!canEdit(row) || isRunning(row.id)"
                    :title="isRunning(row.id) ? '请先停止服务再删除' : ''"
                    @click="handleDelete(row.id)"
                  >删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="loading">加载中...</div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">关闭</button>
      </div>

      <!-- 新增/编辑表单 -->
      <div class="modal-overlay" v-if="showForm" @click.self="showForm = false">
        <div class="modal" style="width: 440px">
          <h3>{{ editingId ? '编辑 Mock 工具配置' : '新增 Mock 工具配置' }}</h3>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <input v-model="form.name" placeholder="如：工具联调Mock" />
          </div>
          <div class="form-group">
            <label>绑定 IP</label>
            <input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）" />
            <small>默认 0.0.0.0 即可；提供给 FastGPT 的地址会自动使用探测到的具体内网 IP。</small>
          </div>
          <div class="form-group">
            <label>端口</label>
            <input type="number" v-model.number="form.port" min="1024" max="65535" />
            <small>默认 19001。启动前请确认未被占用。</small>
          </div>
          <div class="form-group">
            <label>启用的形态 <span style="color:var(--danger)">*</span></label>
            <label class="chk-line">
              <input type="checkbox" v-model="form.enable_mcp" /> 开启 <strong>MCP</strong> 形态（FastGPT 填 …/mcp 地址拉取工具）
            </label>
            <label class="chk-line">
              <input type="checkbox" v-model="form.enable_http" /> 开启 <strong>HTTP 工具</strong> 形态（FastGPT HTTP 工具集接入）
            </label>
            <small :style="{ color: form.enable_mcp || form.enable_http ? 'transparent' : 'var(--danger)' }">
              至少开启一种形态才能保存。
            </small>
          </div>
          <div class="form-group">
            <label>备注</label>
            <input v-model="form.description" placeholder="可选说明" />
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="showForm = false">取消</button>
            <button class="btn btn-primary" @click="handleSave">保存</button>
          </div>
        </div>
      </div>

      <!-- 连接地址 + 最近调用日志 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" @click.self="closeExample">
        <div class="modal" style="width: 900px">
          <h3>{{ exampleRow.name }} — 连接地址与调用留痕</h3>
          <p class="subtitle">在 FastGPT 里把这些地址填进去即可拉取/调用内置工具（get_server_time / echo / add）。</p>

          <div v-if="exampleBase()" class="addr-grid">
            <div class="addr-card" v-if="exampleRow.enable_mcp">
              <div class="addr-title">MCP 工具</div>
              <div class="addr-value mono">{{ exampleBase() }}/mcp</div>
              <button class="btn btn-outline btn-sm" @click="copyText(exampleBase() + '/mcp')">复制</button>
              <div class="addr-note">FastGPT → 工具 → MCP 服务器：填入此 URL，连接后会自动拉出 3 个工具。</div>
            </div>
            <div class="addr-card" v-if="exampleRow.enable_http">
              <div class="addr-title">HTTP 工具集 · baseUrl</div>
              <div class="addr-value mono">{{ exampleBase() }}</div>
              <button class="btn btn-outline btn-sm" @click="copyText(exampleBase())">复制</button>
              <div class="addr-note">
                FastGPT → 工具 → HTTP 工具集：baseUrl 填此根地址，再导入
                <code class="mono">{{ exampleBase() }}/openapi.json</code> 生成工具。
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行，无法获取具体地址。请先在列表中「启动」，页面会自动展示平台所在内网 IP 拼出的地址。
          </div>

          <h4 class="log-title">最近调用日志
            <button class="btn btn-outline btn-sm" @click="refreshLogs">刷新</button>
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
            <button class="btn btn-outline" @click="closeExample">关闭</button>
          </div>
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
  margin-bottom: 16px;
}
.table-wrap {
  max-height: 400px;
  overflow-y: auto;
}
.table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.table-wrap th,
.table-wrap td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: middle;
}
.table-wrap th {
  background: var(--bg-secondary);
  font-weight: 500;
}
.empty-cell {
  text-align: center;
  color: #888;
  padding: 24px;
}
.mono { font-family: monospace; }
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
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
  padding: 1px 7px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
  background: var(--bg-secondary);
  color: #999;
}
.mode-tag.on { background: #dbeafe; color: #2563eb; }
.loading {
  text-align: center;
  padding: 24px;
  color: #888;
}
.form-group small {
  display: block;
  color: #888;
  font-size: 11px;
  margin-top: 3px;
}
.chk-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 4px 0;
  font-size: 13px;
}
.addr-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
</style>
