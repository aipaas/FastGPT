<script setup lang="ts">
import { ref, onMounted, watch, nextTick } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import type { LogEvent } from '../types'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()
const table = useTableStore()

// 定时更新配置列表
interface ScheduleConfig {
  id: number
  env_ip: string
  enabled: number
  cron_hour: number
  cron_minute: number
  branch: string
  last_run_time: string
  last_run_status: string
  creator: string
  remark: string
}
const configs = ref<ScheduleConfig[]>([])
const loading = ref(false)

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  env_ip: '',
  cron_hour: 3,
  cron_minute: 0,
  branch: 'aipaas-develop-1.6.0',
  remark: '',
})

// 更新日志弹窗
const showUpdateLog = ref(false)
const updateLogs = ref<LogEvent[]>([])
const updateDone = ref(false)
const updatingEnvIp = ref('')
const logRef = ref<HTMLElement | null>(null)

// 加载配置列表
async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/fastgpt_auto_update_configs', {
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })
    if (res.ok) {
      configs.value = await res.json()
    }
  } finally {
    loading.value = false
  }
}

// 打开新增表单
function openAdd() {
  editingId.value = null
  form.value = {
    env_ip: '',
    cron_hour: 3,
    cron_minute: 0,
    branch: 'aipaas-develop-1.6.0',
    remark: '',
  }
  table.loadOptions()
  showForm.value = true
}

// 打开编辑表单
function openEdit(row: ScheduleConfig) {
  editingId.value = row.id
  form.value = {
    env_ip: row.env_ip,
    cron_hour: row.cron_hour,
    cron_minute: row.cron_minute,
    branch: row.branch,
    remark: row.remark,
  }
  table.loadOptions()
  showForm.value = true
}

// 保存配置
async function handleSave() {
  const token = localStorage.getItem('token')
  const url = editingId.value
    ? `/api/fastgpt_auto_update_configs/${editingId.value}`
    : '/api/fastgpt_auto_update_configs'
  const method = editingId.value ? 'PUT' : 'POST'

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token || ''}`
      },
      body: JSON.stringify(form.value)
    })
    if (res.ok) {
      showForm.value = false
      loadConfigs()
    } else {
      const data = await res.json().catch(() => ({}))
      alert(data.detail || '保存失败')
    }
  } catch (e: any) {
    alert(e.message || '保存失败')
  }
}

// 删除配置
async function handleDelete(id: number) {
  if (!confirm('确认删除此配置？')) return
  const token = localStorage.getItem('token')
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })
    if (res.ok) {
      loadConfigs()
    }
  } catch (e: any) {
    alert(e.message || '删除失败')
  }
}

// 切换启用状态
async function toggleEnabled(row: ScheduleConfig) {
  const token = localStorage.getItem('token')
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/toggle?enabled=${row.enabled ? 'false' : 'true'}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })
    if (res.ok) {
      loadConfigs()
    }
  } catch (e: any) {
    alert(e.message || '操作失败')
  }
}

// 立即执行更新
async function runNow(row: ScheduleConfig) {
  if (!confirm(`确认立即更新环境 ${row.env_ip}？`)) return

  updateLogs.value = []
  updateDone.value = false
  updatingEnvIp.value = row.env_ip
  showUpdateLog.value = true

  const token = localStorage.getItem('token')
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/run-now`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })

    if (!res.ok) {
      updateLogs.value.push({ level: 'ERROR', message: '请求失败' })
      updateDone.value = true
      return
    }

    const reader = res.body?.getReader()
    const decoder = new TextDecoder()

    if (!reader) {
      updateLogs.value.push({ level: 'ERROR', message: '无法读取响应流' })
      updateDone.value = true
      return
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const text = decoder.decode(value)
      const lines = text.split('\n')

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const event = JSON.parse(line.slice(6))
            updateLogs.value.push(event)
            if (event.level === 'END' || event.level === 'DONE' || event.level === 'ERROR') {
              updateDone.value = true
            }
          } catch { /* ignore */ }
        }
      }
    }
  } catch (e: any) {
    updateLogs.value.push({ level: 'ERROR', message: e?.message || '请求失败' })
    updateDone.value = true
  }
}

function closeUpdateLog() {
  if (!updateDone.value) return
  showUpdateLog.value = false
  loadConfigs()
}

// 权限判断
function canEdit(row: ScheduleConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

// 自动滚动日志
watch(() => updateLogs.value.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})

onMounted(() => {
  if (props.show) loadConfigs()
})

watch(() => props.show, (val) => {
  if (val) loadConfigs()
})
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 800px">
      <h3>周期性任务 - 定时更新配置</h3>

      <div class="toolbar">
        <button class="btn btn-primary btn-sm" @click="openAdd">新增配置</button>
        <button class="btn btn-outline btn-sm" @click="loadConfigs">刷新</button>
      </div>

      <div class="table-wrap" v-if="!loading">
        <table>
          <thead>
            <tr>
              <th>环境IP</th>
              <th>状态</th>
              <th>定时</th>
              <th>分支</th>
              <th>上次执行</th>
              <th>创建人</th>
              <th>备注</th>
              <th style="width:180px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="configs.length === 0">
              <td colspan="8" class="empty-cell">暂无配置</td>
            </tr>
            <tr v-for="row in configs" :key="row.id">
              <td>{{ row.env_ip }}</td>
              <td>
                <span :class="row.enabled ? 'status-enabled' : 'status-disabled'">
                  {{ row.enabled ? '✓ 启用' : '✗ 禁用' }}
                </span>
              </td>
              <td>{{ String(row.cron_hour).padStart(2, '0') }}:{{ String(row.cron_minute).padStart(2, '0') }}</td>
              <td>{{ row.branch || '-' }}</td>
              <td>
                <span v-if="row.last_run_time">{{ row.last_run_time }}</span>
                <span v-else>-</span>
                <span v-if="row.last_run_status" :class="row.last_run_status === 'success' ? 'status-success' : 'status-failed'">
                  ({{ row.last_run_status }})
                </span>
              </td>
              <td>{{ row.creator || '-' }}</td>
              <td>{{ row.remark || '-' }}</td>
              <td>
                <div class="actions">
                  <button
                    class="btn btn-sm"
                    :class="row.enabled ? 'btn-danger' : 'btn-success'"
                    @click="toggleEnabled(row)"
                  >
                    {{ row.enabled ? '禁用' : '启用' }}
                  </button>
                  <button class="btn btn-sm btn-primary" @click="runNow(row)">立即执行</button>
                  <button
                    class="btn btn-sm btn-outline"
                    :disabled="!canEdit(row)"
                    @click="openEdit(row)"
                  >
                    编辑
                  </button>
                  <button
                    class="btn btn-sm btn-danger"
                    :disabled="!canEdit(row)"
                    @click="handleDelete(row.id)"
                  >
                    删除
                  </button>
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

      <!-- 编辑表单弹窗 -->
      <div class="modal-overlay" v-if="showForm" @click.self="showForm = false">
        <div class="modal" style="width: 400px">
          <h3>{{ editingId ? '编辑配置' : '新增配置' }}</h3>
          <div class="form-group">
            <label>环境IP <span style="color:var(--danger)">*</span></label>
            <select v-model="form.env_ip">
              <option value="">-- 请选择 FastGPT 环境 --</option>
              <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.env_ip">{{ opt.env_ip }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>定时 (时:分)</label>
            <div style="display:flex;gap:8px;align-items:center">
              <input type="number" v-model="form.cron_hour" min="0" max="23" style="width:80px">
              <span>:</span>
              <input type="number" v-model="form.cron_minute" min="0" max="59" style="width:80px">
            </div>
          </div>
          <div class="form-group">
            <label>升级包分支</label>
            <input v-model="form.branch" placeholder="aipaas-develop-1.6.0">
          </div>
          <div class="form-group">
            <label>备注</label>
            <input v-model="form.remark">
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="showForm = false">取消</button>
            <button class="btn btn-primary" @click="handleSave">保存</button>
          </div>
        </div>
      </div>

      <!-- 更新日志弹窗 -->
      <div class="modal-overlay" v-if="showUpdateLog">
        <div class="modal" style="width: 560px">
          <h3>更新环境 {{ updatingEnvIp }}</h3>
          <div class="deploy-log" ref="logRef">
            <div v-for="(log, i) in updateLogs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
              {{ log.message }}
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="closeUpdateLog" :disabled="!updateDone">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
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
.table-wrap th, .table-wrap td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  text-align: left;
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
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.status-enabled { color: #22c55e; font-weight: 500; }
.status-disabled { color: #888; }
.status-success { color: #22c55e; }
.status-failed { color: #ef4444; }
.loading {
  text-align: center;
  padding: 24px;
  color: #888;
}
.deploy-log {
  max-height: 400px;
  overflow-y: auto;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 12px;
  border-radius: var(--radius);
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 16px;
}
.log-line { padding: 2px 0; }
.log-info { color: #d4d4d4; }
.log-done { color: #22c55e; font-weight: 500; }
.log-error { color: #ef4444; }
.log-end { color: #22c55e; }
</style>