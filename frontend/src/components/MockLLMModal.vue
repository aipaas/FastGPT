<script setup lang="ts">
import { computed, ref, watch, onUnmounted  } from 'vue'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import LocalPaginationBar from './LocalPaginationBar.vue'
import { useAuthStore } from '../stores/auth'
import { startMockServer, stopMockServer, getAllMockStatus } from '../api/mock_llm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmAction, notifyError } from '../utils/notify'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()



const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

interface MockConfig {
  id: number
  name: string
  host: string
  port: number
  description: string
  reasoning_mode: string
  reasoning_text: string
  creator: string
}

const configs = ref<MockConfig[]>([])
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
const statusMap = ref<Record<string, { running: boolean; pid?: number }>>({})
const actionLoading = ref<Record<number, boolean>>({})

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  name: '',
  host: '0.0.0.0',
  port: 8080,
  description: '',
  reasoning_mode: 'none',
  reasoning_text: ''
})

// 思考形态：实例级开关，随配置落库。实例在跑时后端保存后热更新，无需重启。
const REASONING_MODES = [
  { value: 'none', label: 'none — 不返回思考段（默认）' },
  { value: 'reasoning_content', label: 'reasoning_content — DeepSeek 系字段' },
  { value: 'reasoning', label: 'reasoning — 裸 reasoning 字段（部分网关）' },
  { value: 'think_tag', label: 'think_tag — content 内联 <think>…</think>' }
]

// 状态轮询定时器
let pollTimer: ReturnType<typeof setInterval> | null = null

async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/mock_models', {
      headers: { Authorization: `Bearer ${token || ''}` }
    })
    if (res.ok) configs.value = await res.json()
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllMockStatus()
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
  form.value = {
    name: '',
    host: '0.0.0.0',
    port: 8080,
    description: '',
    reasoning_mode: 'none',
    reasoning_text: ''
  }
  showForm.value = true
}

function openEdit(row: MockConfig) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    description: row.description,
    reasoning_mode: row.reasoning_mode || 'none',
    reasoning_text: row.reasoning_text || ''
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写 IP 地址'); return }
  const token = localStorage.getItem('token')
  const url = editingId.value ? `/api/mock_models/${editingId.value}` : '/api/mock_models'
  const method = editingId.value ? 'PUT' : 'POST'
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
      body: JSON.stringify(form.value)
    })
    if (res.ok) { showForm.value = false; loadConfigs() }
    else { const d = await res.json().catch(() => ({})); notifyError(d.detail || '保存失败') }
  } catch (e: any) { notifyError(e.message || '保存失败') }
}

async function handleDelete(id: number) {
  confirmAction('确认删除此 Mock 配置？', async () => {
    const token = localStorage.getItem('token')
    try {
      await fetch(`/api/mock_models/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token || ''}` }
      })
      loadConfigs()
    } catch (e: any) { notifyError(e.message || '删除失败') }
  })
}

async function handleStart(row: MockConfig) {
  actionLoading.value[row.id] = true
  try {
    await startMockServer(row.id)
    await refreshStatus()
  } catch (e: any) {
    notifyError(e?.response?.data?.detail || e?.message || '启动失败')
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: MockConfig) {
  actionLoading.value[row.id] = true
  try {
    await stopMockServer(row.id)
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

function getPid(id: number): number | undefined {
  return statusMap.value[String(id)]?.pid
}

function canEdit(row: MockConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

// 配置示例弹窗
const showExample = ref(false)
const exampleRow = ref<MockConfig | null>(null)

function openExample(row: MockConfig) {
  exampleRow.value = row
  showExample.value = true
}

function displayHost(row: MockConfig) {
  return row.host === '0.0.0.0' ? '<机器IP>' : row.host
}

function reasoningLabel(mode: string) {
  const hit = REASONING_MODES.find(m => m.value === mode)
  return hit ? hit.label.split(' — ')[0] : mode || 'none'
}

// 放在末尾并 immediate：进页即加载，避免刷新后进面板列表为空
watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else { stopPolling() }
}, { immediate: true })

onUnmounted(stopPolling)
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
                  <TableHead class="font-semibold">IP 地址</TableHead>
                  <TableHead class="font-semibold">端口</TableHead>
                  <TableHead class="font-semibold">状态</TableHead>
                  <TableHead class="font-semibold">思考形态</TableHead>
                  <TableHead class="font-semibold">备注</TableHead>
                  <TableHead class="font-semibold">创建人</TableHead>
                  <TableHead class="w-[260px] font-semibold">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="row in pagedConfigs" :key="row.id">
                  <TableCell><strong>{{ row.name || '-' }}</strong></TableCell>
                  <TableCell class="mono">{{ row.host }}</TableCell>
                  <TableCell class="mono">{{ row.port }}</TableCell>
                  <TableCell>
                    <span v-if="isRunning(row.id)" class="badge badge-running">
                      运行中 <span class="pid">PID {{ getPid(row.id) }}</span>
                    </span>
                    <span v-else class="badge badge-stopped">已停止</span>
                  </TableCell>
                  <TableCell>
                    <span class="mono shape" :class="{ 'shape-on': row.reasoning_mode !== 'none' }">
                      {{ reasoningLabel(row.reasoning_mode) }}
                    </span>
                  </TableCell>
                  <TableCell>{{ row.description || '-' }}</TableCell>
                  <TableCell>{{ row.creator || '-' }}</TableCell>
                  <TableCell>
                    <div class="actions">
                      <button v-if="!isRunning(row.id)" type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-green-600 transition-colors hover:border-green-500 hover:text-green-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStart(row)">{{ actionLoading[row.id] ? '启动中…' : '启动' }}</button>
                      <button v-else type="button" :disabled="actionLoading[row.id]" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs text-red-600 transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="handleStop(row)">{{ actionLoading[row.id] ? '停止中…' : '停止' }}</button>
                      <button type="button" :disabled="!canEdit(row)" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && openEdit(row)">编辑</button>
                      <button type="button" title="查看模型配置示例" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary" @click="openExample(row)">示例</button>
                      <button type="button" :disabled="!canEdit(row) || isRunning(row.id)" :title="isRunning(row.id) ? '请先停止服务再删除' : ''" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" @click="canEdit(row) && !isRunning(row.id) && handleDelete(row.id)">删除</button>
                    </div>
                  </TableCell>
                </TableRow>
                <TableRow v-for="n in fillerRows" :key="'filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
                  <TableCell v-for="c in 8" :key="c" class="p-2" />
                </TableRow>
                <TableEmpty v-if="!pagedConfigs.length" :colspan="8" class="table-empty-state text-sm text-muted-foreground">暂无配置，点击「新增配置」创建</TableEmpty>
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
          <h3>{{ editingId ? '编辑 Mock 配置' : '新增 Mock 配置' }}</h3>
          <div class="form-section-label">实例信息</div>
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <Input v-model="form.name" placeholder="如：测试环境 Mock" />
          </div>
          <div class="form-group">
            <label>绑定 IP <span style="color:var(--danger)">*</span></label>
            <Input v-model="form.host" placeholder="0.0.0.0（监听所有网卡）或指定 IP" />
            <small>0.0.0.0 表示监听所有网卡，填本机 IP 则仅该 IP 可访问</small>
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
          </div>
          <div class="form-section-label">推理行为</div>
          <div class="form-group">
            <label>思考形态</label>
            <select v-model="form.reasoning_mode">
              <option v-for="opt in REASONING_MODES" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
            <small>
              实例级开关，会粘住：开了之后该实例的<strong>所有</strong>消费者都会收到思考段，对拍完记得切回 none。
              实例在运行时保存即生效；未运行时下次启动生效。
            </small>
          </div>
          <div class="form-group">
            <label>思考文本（可选）</label>
            <Input v-model="form.reasoning_text" placeholder="留空 = 按真实用户问题自动生成" />
          </div>
          <p class="tip-note">
            <code>think_tag</code> 形态需 FastGPT 侧模型配置开 <code>reasoning</code> 开关才会被解析；
            <code>reasoning</code> 形态是否被消费随 FastGPT 版本而异（详见设计文档附录 C）。
          </p>
          <div class="form-section-label">说明</div>
          <div class="form-group">
            <label>备注</label>
            <Input v-model="form.description" placeholder="可选说明" />
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="showForm = false">取消</Button>
            <Button @click="handleSave">保存</Button>
          </div>
        </div>
      </div>

      <!-- 配置示例弹窗 -->
      <div class="modal-overlay" v-if="showExample && exampleRow" tabindex="-1" @keydown.esc="showExample = false" @click.self="showExample = false">
        <div class="modal modal-detail" role="dialog" aria-modal="true">
          <h3>{{ exampleRow.name }} — 模型配置示例</h3>
          <p class="subtitle">
            服务地址：<code>http://{{ displayHost(exampleRow) }}:{{ exampleRow.port }}</code>
            <span v-if="isRunning(exampleRow.id)" class="badge-running" style="margin-left:8px;padding:1px 8px;border-radius:4px;font-size:12px">运行中</span>
          </p>
          <table class="tip-table">
            <thead>
              <tr>
                <th>模型类型</th>
                <th>API Base URL / 请求 URL</th>
                <th>API Key</th>
                <th>模型名称示例</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>大模型（LLM）</strong></td>
                <td><code>http://{{ exampleRow.host }}:{{ exampleRow.port }}/v1</code></td>
                <td><code>mock-key</code></td>
                <td><code>gpt-4</code> &nbsp; <code>gpt-4o</code> &nbsp; <code>gpt-3.5-turbo</code></td>
              </tr>
              <tr>
                <td><strong>Embedding 向量</strong></td>
                <td><code>http://{{ exampleRow.host }}:{{ exampleRow.port }}/v1</code></td>
                <td><code>mock-key</code></td>
                <td><code>text-embedding-3-small</code> &nbsp; <code>text-embedding-ada-002</code></td>
              </tr>
              <tr>
                <td><strong>Rerank 重排</strong></td>
                <td><code>http://{{ exampleRow.host }}:{{ exampleRow.port }}/v1</code></td>
                <td><code>mock-key</code></td>
                <td><code>rerank-multilingual-v3.0</code></td>
              </tr>
              <tr>
                <td><strong>P2T 图片转文字</strong></td>
                <td><code>http://{{ exampleRow.host }}:{{ exampleRow.port }}/v1/pdfparse</code></td>
                <td><code>mock-key</code></td>
                <td>填写自定义解析服务 URL 即可，模型名不限</td>
              </tr>
            </tbody>
          </table>
          <p class="tip-note" v-if="exampleRow.host === '0.0.0.0'">
            ⚠️ 绑定 IP 为 <code>0.0.0.0</code>（监听所有网卡），填写 FastGPT 配置时请将 <code>0.0.0.0</code> 替换为运行 Mock Server 的机器实际 IP。
          </p>
          <p class="tip-note" v-else>
            API Key 填 <code>mock-key</code>（任意值均可）。三种模型共用同一 Base URL，P2T 填完整路径。
          </p>
          <div class="modal-actions">
            <Button variant="outline" @click="showExample = false">关闭</Button>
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
.shape { color: #888; font-size: 12px; }
.shape-on { color: #b45309; font-weight: 600; }
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: nowrap;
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
.badge-running {
  background: #dcfce7;
  color: #16a34a;
}
.badge-stopped {
  background: var(--bg-secondary);
  color: #888;
}
.pid {
  font-size: 11px;
  opacity: 0.75;
}
.tip {
  margin-top: 12px;
  padding: 10px 14px;
  background: #eff6ff;
  border-radius: 6px;
  font-size: 12px;
  color: #1e3a5f;
}
.tip-title {
  font-weight: 600;
  margin-bottom: 8px;
  color: #1d4ed8;
}
.tip-block {
  margin-bottom: 10px;
}
.tip-instance {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.pid-tag {
  font-size: 11px;
  background: #dbeafe;
  padding: 1px 6px;
  border-radius: 10px;
  color: #2563eb;
}
.tip-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.tip-table th,
.tip-table td {
  padding: 4px 8px;
  border: 1px solid #bfdbfe;
  text-align: left;
}
.tip-table th {
  background: #dbeafe;
  font-weight: 500;
}
.tip-table code {
  background: #e0f2fe;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
}
.tip-note {
  margin-top: 10px;
  font-size: 12px;
  color: #555;
  line-height: 1.7;
}
.tip-note code {
  background: #f1f5f9;
  padding: 1px 4px;
  border-radius: 3px;
}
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
</style>
