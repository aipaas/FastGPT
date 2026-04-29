<script setup lang="ts">
import { reactive, ref, nextTick, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { probeModel } from '../api/model_config'
import ProbeIcon from './ProbeIcon.vue'

const auth = useAuthStore()
const table = useTableStore()

const emit = defineEmits<{ edit: [row: Record<string, any>] }>()

// Per-row probe state keyed by row id
interface ProbeState { loading: boolean; ok: null | boolean; msg: string }
const probeStates = reactive<Record<number, ProbeState>>({})

// Toggle/run states for auto update configs
interface AutoUpdateState { loading: boolean }
const autoUpdateStates = reactive<Record<number, AutoUpdateState>>({})

// 更新日志弹窗状态
const showUpdateLog = ref(false)
const updateLogs = ref<{ level: string; message: string }[]>([])
const updateDone = ref(false)
const updatingEnvIp = ref('')
const logRef = ref<HTMLElement | null>(null)

function getProbeState(id: number): ProbeState {
  if (!probeStates[id]) probeStates[id] = { loading: false, ok: null, msg: '' }
  return probeStates[id]
}

function getAutoUpdateState(id: number): AutoUpdateState {
  if (!autoUpdateStates[id]) autoUpdateStates[id] = { loading: false }
  return autoUpdateStates[id]
}

async function handleProbe(row: Record<string, any>) {
  const state = getProbeState(row.id)
  state.loading = true
  state.ok = null
  state.msg = ''
  try {
    const res = await probeModel({
      api: row.api || '',
      key: row.key || '',
      model_name: row.model_name || '',
      model_type: row.model_type || '',
    })
    state.ok = res.ok
    state.msg = res.message
  } catch (e: any) {
    state.ok = false
    state.msg = e?.response?.data?.detail || '请求失败'
  } finally {
    state.loading = false
  }
}

async function toggleAutoUpdate(row: Record<string, any>) {
  const state = getAutoUpdateState(row.id)
  state.loading = true
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/toggle?enabled=${row.enabled ? 'false' : 'true'}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token') || ''}` }
    })
    if (!res.ok) throw new Error('操作失败')
    await table.fetchRows()
  } catch (e: any) {
    alert(e?.message || '操作失败')
  } finally {
    state.loading = false
  }
}

async function runAutoUpdateNow(row: Record<string, any>) {
  if (!confirm(`确认立即更新环境 ${row.env_ip}？`)) return

  // 初始化日志弹窗
  updateLogs.value = []
  updateDone.value = false
  updatingEnvIp.value = row.env_ip
  showUpdateLog.value = true

  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/run-now`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token') || ''}` }
    })

    if (!res.ok) {
      updateLogs.value.push({ level: 'ERROR', message: '请求失败' })
      updateDone.value = true
      return
    }

    // 处理 SSE 流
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
          } catch (e) {
            // 解析失败，忽略
          }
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
  table.fetchRows()
}

// 自动滚动日志
watch(() => updateLogs.value.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
  document.body.appendChild(ta)
  ta.select()
  document.execCommand('copy')
  document.body.removeChild(ta)
}

function copyCell(event: MouseEvent, row: Record<string, any>, col: any) {
  let text = ''
  if (col.type === 'fk_bare_metal') text = table.getBareMetalLabel(row[col.key])
  else if (col.type === 'fk_hci') text = table.getHciLabel(row[col.key])
  else text = String(row[col.key] ?? '')

  const onSuccess = () => {
    const btn = event.currentTarget as HTMLElement
    btn.classList.add('copied')
    btn.innerHTML = '&#x2713;'
    setTimeout(() => {
      btn.classList.remove('copied')
      btn.innerHTML = '&#x2398;'
    }, 1200)
  }

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(onSuccess)
  } else {
    fallbackCopy(text)
    onSuccess()
  }
}
</script>

<template>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th v-for="col in table.currentColumns" :key="col.key">{{ col.label }}</th>
          <th v-if="table.activeTab === 'models'" style="width:80px">探测</th>
          <th v-if="table.activeTab === 'fastgpt_auto_update_configs'" style="width:180px">操作</th>
          <th v-if="auth.loggedIn && table.activeTab !== 'fastgpt_auto_update_configs'" style="width:120px">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="table.pagedRows.length === 0">
          <td :colspan="table.currentColumns.length + (table.activeTab === 'models' ? 1 : 0) + (table.activeTab === 'fastgpt_auto_update_configs' ? 1 : 0) + (auth.loggedIn && table.activeTab !== 'fastgpt_auto_update_configs' ? 1 : 0)" class="empty-cell">暂无数据</td>
        </tr>
        <tr v-for="row in table.pagedRows" :key="row.id">
          <td v-for="col in table.currentColumns" :key="col.key" :class="{ 'cell-nowrap': col.nowrap }">
            <div class="cell-wrap" v-if="row[col.key] !== undefined && row[col.key] !== null && row[col.key] !== ''">
              <span class="cell-text">
                <template v-if="col.type === 'fk_bare_metal'">{{ table.getBareMetalLabel(row[col.key]) }}</template>
                <template v-else-if="col.type === 'fk_hci'">{{ table.getHciLabel(row[col.key]) }}</template>
                <template v-else-if="col.link"><a :href="col.link.replace('{value}', row[col.key])" target="_blank" class="cell-link">{{ row[col.key] }}</a></template>
                <template v-else-if="col.key === 'enabled'">
                  <span :class="row[col.key] ? 'status-enabled' : 'status-disabled'">{{ row[col.key] ? '✓ 启用' : '✗ 禁用' }}</span>
                </template>
                <template v-else-if="col.key === 'last_run_status'">
                  <span :class="row[col.key] === 'success' ? 'status-success' : (row[col.key] === 'failed' ? 'status-failed' : '')">{{ row[col.key] || '-' }}</span>
                </template>
                <template v-else-if="col.type === 'cron_time'">{{ String(row.cron_hour ?? 3).padStart(2, '0') }}:{{ String(row.cron_minute ?? 0).padStart(2, '0') }}</template>
                <template v-else>{{ row[col.key] }}</template>
              </span>
              <button class="copy-btn" @click="copyCell($event, row, col)" title="复制">&#x2398;</button>
            </div>
          </td>
          <!-- Probe column (models tab only) -->
          <td v-if="table.activeTab === 'models'">
            <div class="probe-cell">
              <button
                class="btn btn-sm btn-probe"
                :class="{ 'probe-ok': getProbeState(row.id).ok === true, 'probe-fail': getProbeState(row.id).ok === false }"
                :disabled="getProbeState(row.id).loading || !row.api"
                @click="handleProbe(row)"
                title="探测模型接口"
              >
                <span v-if="getProbeState(row.id).loading" class="probe-spin">⟳</span>
                <ProbeIcon v-else :size="16" />
              </button>
              <span v-if="getProbeState(row.id).ok !== null" class="probe-tag">
                <!-- Checkmark -->
                <svg v-if="getProbeState(row.id).ok" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
                <!-- X mark -->
                <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/>
                  <line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </span>
            </div>
          </td>
          <!-- Auto Update column (fastgpt_auto_update_configs tab only) -->
          <td v-if="table.activeTab === 'fastgpt_auto_update_configs'">
            <div class="auto-update-actions">
              <button
                class="btn btn-sm"
                :class="row.enabled ? 'btn-danger' : 'btn-success'"
                :disabled="getAutoUpdateState(row.id).loading"
                @click="toggleAutoUpdate(row)"
                :title="row.enabled ? '禁用自动更新' : '启用自动更新'"
              >
                {{ row.enabled ? '禁用' : '启用' }}
              </button>
              <button
                class="btn btn-sm btn-primary"
                :disabled="getAutoUpdateState(row.id).loading"
                @click="runAutoUpdateNow(row)"
                title="立即执行更新"
              >
                立即更新
              </button>
            </div>
          </td>
          <td v-if="auth.loggedIn && table.activeTab !== 'fastgpt_auto_update_configs'">
            <template v-if="auth.canEdit(row)">
              <button class="btn btn-sm btn-outline" @click="emit('edit', row)">编辑</button>
              <button class="btn btn-sm btn-danger" @click="table.removeRow(row.id)">删除</button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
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
</template>

<style scoped>
.probe-cell {
  display: flex;
  align-items: center;
  gap: 4px;
}
.btn-probe {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 3px 6px;
  color: var(--primary);
  border-color: var(--primary);
}
.btn-probe:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.probe-ok {
  color: #22c55e;
  border-color: #22c55e;
}
.probe-fail {
  color: var(--danger, #ef4444);
  border-color: var(--danger, #ef4444);
}
.probe-spin {
  display: inline-block;
  animation: spin 0.8s linear infinite;
  font-size: 14px;
  line-height: 1;
}
@keyframes spin { to { transform: rotate(360deg); } }
.probe-tag {
  display: flex;
  align-items: center;
}
.auto-update-actions {
  display: flex;
  gap: 8px;
}
.btn-success {
  color: #22c55e;
  border-color: #22c55e;
}
.btn-success:hover {
  background: #22c55e;
  color: white;
}
.status-enabled {
  color: #22c55e;
  font-weight: 500;
}
.status-disabled {
  color: #888;
}
.status-success {
  color: #22c55e;
}
.status-failed {
  color: #ef4444;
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
.log-line {
  padding: 2px 0;
}
.log-info { color: #d4d4d4; }
.log-done { color: #22c55e; font-weight: 500; }
.log-error { color: #ef4444; }
.log-end { color: #22c55e; }
</style>
