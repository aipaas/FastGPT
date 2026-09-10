<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  startFileServer, stopFileServer, getAllFileStatus, getFileLog,
  type FileStatus,
} from '../api/mock_files'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()

interface FileConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  creator: string
  auth_token: string
  base_path: string
  preview_url_base: string
}

interface LogEntry {
  ts: string
  src: string
  endpoint: string
  params: string
  status: number | string
  resp_preview: string
}

const configs = ref<FileConfig[]>([])
const loading = ref(false)
const statusMap = ref<Record<string, FileStatus>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 19002,
  auth_token: 'test123',
  base_path: '',
  preview_url_base: 'http://10.57.1.91:9998',
  description: '',
})

let pollTimer: ReturnType<typeof setInterval> | null = null

// 保存时若改了这些且实例在运行，须自动重启才能生效（配置经 argv 透传，不热更新）
const RUNTIME_FIELDS: (keyof FileConfig)[] = ['host', 'port', 'auth_token', 'base_path', 'preview_url_base']

function runtimeChanged(prev: FileConfig, cur: Record<string, any>): boolean {
  return RUNTIME_FIELDS.some(k => String(prev[k]) !== String(cur[k]))
}

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_files', {
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllFileStatus()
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
  else { stopPolling(); closeExample() }
})

onUnmounted(() => { stopPolling(); stopLogPolling() })

function openAdd() {
  editingId.value = null
  form.value = { name: '', host: '0.0.0.0', port: 19002, auth_token: 'test123',
                 base_path: '', preview_url_base: 'http://10.57.1.91:9998', description: '' }
  showForm.value = true
}

function openEdit(row: FileConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    auth_token: row.auth_token || 'test123',
    base_path: row.base_path || '',
    preview_url_base: row.preview_url_base || 'http://10.57.1.91:9998',
    description: row.description,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { alert('请填写名称'); return }
  if (!form.value.host.trim()) { alert('请填写 IP 地址'); return }
  if (!form.value.auth_token.trim()) { alert('请填写 Bearer Token（对应 FastGPT 的 authorization）'); return }
  // 此项留空会让 previewURL 退化成 "/xxx.xlsx" 被 FastGPT 解析到 baseUrl 根上 → 404，
  // 即 previewURL 场景静默失效；后端也有同样的 400 校验，这里同步挡一道。
  if (!/^https?:\/\/.+/.test(form.value.preview_url_base.trim())) {
    alert('previewURL 前缀必须以 http:// 或 https:// 开头（留空会让 previewURL 场景静默失效）')
    return
  }

  const editing = editingId.value
  const prev = editing != null ? configs.value.find(c => c.id === editing) : null
  const wasRunning = prev != null && isRunning(editing!)
  const restartNeeded = wasRunning && prev != null && runtimeChanged(prev, { ...form.value } as any)
  const token = localStorage.getItem('token')
  const url = editing != null ? `/api/mock_files/${editing}` : '/api/mock_files'
  const method = editing != null ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      alert(d.detail || '保存失败')
      return
    }
    showForm.value = false
    if (restartNeeded && editing != null) {
      try {
        await stopFileServer(editing)
        const st = await startFileServer(editing)
        if (st?.ip) {
          statusMap.value = { ...statusMap.value, [String(editing)]: {
            running: true, pid: st.pid, ip: st.ip, port: st.port || form.value.port,
            scheme: 'http', auth_token: form.value.auth_token, base_path: form.value.base_path,
          } }
        }
      } catch (e: any) {
        alert('配置已保存，但实例重启失败（改动需「启动」后才生效）：' + (e?.response?.data?.detail || e?.message || e))
      }
    }
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) { alert(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  if (!confirm('确认删除此 Mock 文件库配置？')) return
  const token = localStorage.getItem('token')
  try {
    await fetch(`/api/mock_files/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token || ''}` },
    })
    loadConfigs()
  } catch (e: any) { alert(e.message || '删除失败') }
}

async function handleStart(row: FileConfig) {
  actionLoading.value[row.id] = true
  try {
    const st = await startFileServer(row.id)
    if (st?.ip) {
      statusMap.value = { ...statusMap.value, [String(row.id)]: {
        running: true, pid: st.pid, ip: st.ip, port: row.port, scheme: 'http',
        auth_token: row.auth_token, base_path: row.base_path,
      } }
    }
    await refreshStatus()
  } catch (e: any) {
    alert(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: FileConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopFileServer(row.id)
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

function getStatus(id: number): FileStatus | undefined {
  return statusMap.value[String(id)]
}

function canEdit(row: FileConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function baseUrl(row: FileConfig): string {
  const st = getStatus(row.id)
  const ip = st?.running && st?.ip ? st.ip : ''
  if (!ip) return ''
  return `http://${ip}:${st?.port || row.port}`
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

// ── 连接配置 + 最近调用日志 ──
const showExample = ref(false)
const exampleRow = ref<FileConfig | null>(null)
const logRunning = ref(false)
const logs = ref<LogEntry[]>([])
const logMessage = ref('')
const logLoading = ref(false)
let logPollTimer: ReturnType<typeof setInterval> | null = null

function openExample(row: FileConfig) {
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
    const r = await getFileLog(exampleRow.value.id)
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

/** FastGPT 侧「API 知识库」的 4 个契约端点，可直接 curl 核对（无需等 FastGPT 接入） */
function endpointCurls(): { name: string; kind: string; curl: string }[] {
  const base = exampleBase()
  const row = exampleRow.value
  if (!base || !row) return []
  const tok = row.auth_token || 'test123'
  return [
    { name: 'list（列目录）', kind: 'POST · body {parentId?}', curl: `curl -s -X POST "${base}/v1/file/list" -H "Authorization: Bearer ${tok}" -H "Content-Type: application/json" -d '{}'` },
    { name: 'detail（详情）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/detail?id=<id>" -H "Authorization: Bearer ${tok}"` },
    { name: 'content（内容）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/content?id=<id>" -H "Authorization: Bearer ${tok}"` },
    { name: 'read（下载URL）', kind: 'GET · query id', curl: `curl -s "${base}/v1/file/read?id=<id>" -H "Authorization: Bearer ${tok}"` },
  ]
}

function truncate(s: string | undefined, n = 60): string {
  if (!s) return '-'
  return s.length > n ? s.slice(0, n) + '…' : s
}
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 1000px">
      <h3>Mock 文件库管理</h3>
      <p class="subtitle">
        管理 Mock 文件库 Server 实例，供 FastGPT 的 <strong>API 知识库（自定义 API）</strong>
        接入做目录拉取、内容获取与权限同步的验证。服务启动时会生成一套确定性的演示文件树（7 个目录 / 125 个文件）。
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
              <th>Bearer Token</th>
              <th>basePath</th>
              <th>状态</th>
              <th>创建人</th>
              <th style="width: 230px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="configs.length === 0">
              <td colspan="7" class="empty-cell">暂无配置，点击「新增配置」创建</td>
            </tr>
            <tr v-for="row in configs" :key="row.id">
              <td>
                <strong>{{ row.name || '-' }}</strong>
                <div class="ip-hint">{{ row.description || '' }}</div>
              </td>
              <td class="mono">
                {{ row.host }}:{{ row.port }}
                <div v-if="getStatus(row.id)?.ip" class="ip-hint">实际 IP {{ getStatus(row.id)?.ip }}</div>
              </td>
              <td class="mono">{{ row.auth_token || '-' }}</td>
              <td class="mono">{{ row.base_path || '(空)' }}</td>
              <td>
                <span v-if="isRunning(row.id)" class="badge badge-running">
                  运行中 <span class="pid">PID {{ getStatus(row.id)?.pid }}</span>
                </span>
                <span v-else class="badge badge-stopped">已停止</span>
              </td>
              <td>{{ row.creator || '-' }}</td>
              <td>
                <div class="actions">
                  <button class="btn btn-sm btn-success" v-if="!isRunning(row.id)"
                    :disabled="actionLoading[row.id]" @click="handleStart(row)">
                    {{ actionLoading[row.id] ? '启动中…' : '启动' }}
                  </button>
                  <button class="btn btn-sm btn-danger" v-else
                    :disabled="actionLoading[row.id]" @click="handleStop(row)">
                    {{ actionLoading[row.id] ? '停止中…' : '停止' }}
                  </button>
                  <button class="btn btn-sm btn-outline" :disabled="!canEdit(row)" @click="openEdit(row)">编辑</button>
                  <button class="btn btn-sm btn-primary" title="查看可复制给 FastGPT 的配置与最近调用"
                    @click="openExample(row)">连接</button>
                  <button class="btn btn-sm btn-danger" :disabled="!canEdit(row) || isRunning(row.id)"
                    :title="isRunning(row.id) ? '请先停止服务再删除' : ''" @click="handleDelete(row.id)">删除</button>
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
        <div class="modal" style="width: 500px">
          <h3>{{ editingId ? '编辑 Mock 文件库配置' : '新增 Mock 文件库配置' }}</h3>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <input v-model="form.name" placeholder="如：文件库联调" />
          </div>
          <div class="form-group">
            <label>绑定 IP</label>
            <input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）" />
            <small>默认 0.0.0.0 即可；提供给 FastGPT 的地址会自动使用探测到的具体内网 IP。</small>
          </div>
          <div class="form-group">
            <label>端口</label>
            <input type="number" v-model.number="form.port" min="1024" max="65535" />
            <small>默认 19002。启动前请确认未被占用。</small>
          </div>
          <div class="form-group">
            <label>Bearer Token <span style="color:var(--danger)">*</span></label>
            <input v-model="form.auth_token" placeholder="test123" />
            <small>对应 FastGPT「API 知识库」里的 <code>authorization</code> 字段；FastGPT 会以
              <code>Authorization: Bearer &lt;此值&gt;</code> 发送，缺/错返回 401。</small>
          </div>
          <div class="form-group">
            <label>basePath</label>
            <input v-model="form.base_path" placeholder="留空即可" />
            <small>对应 FastGPT「API 知识库」里的 <code>basePath</code>（目录树顶层挂载点）。留空则用数据根。</small>
          </div>
          <div class="form-group">
            <label>previewUrl 外部地址前缀</label>
            <input v-model="form.preview_url_base" placeholder="http://10.57.1.91:9998" />
            <small>演示树中 <code>previewURL/</code> 目录下的 3 个文件（xlsx/docx/pdf）不返回文本，
              而是返回「此前缀 + 文件名」拼成的 previewUrl，供 FastGPT 自行下载解析。</small>
          </div>
          <div class="form-group">
            <label>备注</label>
            <input v-model="form.description" placeholder="可选说明" />
          </div>
          <small class="restart-hint">运行中的实例：保存将自动重启以应用「端口 / Token / basePath / previewUrl 前缀」改动；仅改名称或备注不重启。</small>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="showForm = false">取消</button>
            <button class="btn btn-primary" @click="handleSave">保存</button>
          </div>
        </div>
      </div>

      <!-- 连接配置 + 最近调用日志 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" @click.self="closeExample">
        <div class="modal" style="width: 1060px">
          <h3>{{ exampleRow.name }} — FastGPT 配置与调用留痕</h3>
          <p class="subtitle">在 FastGPT 里新建「API 知识库 → 自定义 API」，按下表填入三项即可拉取演示目录树。</p>

          <div v-if="exampleBase()" class="addr-grid">
            <div class="addr-card">
              <div class="addr-title">FastGPT「API 知识库」配置</div>
              <div class="kv" v-for="item in [
                { label: 'baseUrl', value: exampleBase() },
                { label: 'authorization', value: exampleRow.auth_token || '' },
                { label: 'basePath', value: exampleRow.base_path || '' },
              ]" :key="item.label">
                <div class="kv-label mono">{{ item.label }}</div>
                <div class="kv-value mono">{{ item.value || '(留空)' }}</div>
                <button class="btn btn-outline btn-sm" @click="copyText(item.value)">复制</button>
              </div>
              <div class="addr-note">
                若填了 <code class="mono">basePath</code>，FastGPT 首屏会把该值作为 <code class="mono">parentId</code> 发出，
                服务端识别为「顶层挂载点」后仍返回数据根内容。
              </div>
            </div>

            <div class="addr-card">
              <div class="addr-title">契约端点速查（可不等 FastGPT 先用 curl 自测）</div>
              <div class="curl-item" v-for="t in endpointCurls()" :key="t.name">
                <div class="curl-name">{{ t.name }}<span class="curl-kind">{{ t.kind }}</span></div>
                <div class="curl-main">
                  <div class="addr-value mono">{{ t.curl }}</div>
                </div>
                <button class="btn btn-outline btn-sm" @click="copyText(t.curl)">复制</button>
              </div>
              <div class="addr-note">
                <code class="mono">&lt;id&gt;</code> 取自 list 返回的 <code class="mono">data[].id</code>（24 位 hex）。
                演示树含 7 个顶级目录 / 125 个文件，其中 <code class="mono">test-file-permission/</code>
                用于验证细粒度文件权限（<code class="mono">nobody.txt</code> 的 permissions 为空数组）。
              </div>
            </div>
          </div>
          <div v-else class="addr-empty">
            实例未运行，无法获取具体地址。请先在列表中「启动」，页面会自动展示平台所在内网 IP 拼出的配置。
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
                  <th style="width:170px">端点</th>
                  <th>参数</th>
                  <th style="width:70px">状态</th>
                  <th style="width:180px">结果预览</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(l, i) in logs.slice().reverse()" :key="i">
                  <td class="mono">{{ l.ts }}</td>
                  <td class="mono">{{ l.endpoint }}</td>
                  <td class="mono">{{ truncate(l.params) }}</td>
                  <td class="mono">
                    <span :class="String(l.status).startsWith('2') ? 'ok-text' : 'err-text'">{{ l.status }}</span>
                  </td>
                  <td class="mono">{{ truncate(l.resp_preview) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="loading" style="text-align:center;padding:16px">
            暂无调用记录 —— 用 FastGPT 同步一次知识库、或用上方 curl 打一次后这里会实时出现。
          </div>

          <div class="modal-actions">
            <button class="btn btn-outline" @click="closeExample">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.subtitle { color: #888; font-size: 13px; margin: -8px 0 16px; }
.toolbar { display: flex; gap: 8px; margin-bottom: 16px; }
.table-wrap { max-height: 400px; overflow-y: auto; }
.table-wrap table { width: 100%; border-collapse: collapse; font-size: 13px; }
.table-wrap th,
.table-wrap td { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.table-wrap th { background: var(--bg-secondary); font-weight: 500; }
.empty-cell { text-align: center; color: #888; padding: 24px; }
.mono { font-family: monospace; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
.ip-hint { font-size: 11px; color: #16a34a; }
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
.curl-item { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 8px; }
.curl-name { flex: none; width: 190px; font-family: monospace; font-size: 12px; font-weight: 600; color: #7c3aed; line-height: 1.3; }
.curl-kind { display: block; font-weight: normal; font-size: 11px; color: #94a3b8; white-space: normal; margin-top: 2px; }
.curl-main { flex: 1; min-width: 0; }
.curl-item .addr-value { flex: none; margin-bottom: 0; }
.curl-item .btn { flex: none; }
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
