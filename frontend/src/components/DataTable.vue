<script setup lang="ts">
import { reactive } from 'vue'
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

function getProbeState(id: number): ProbeState {
  if (!probeStates[id]) probeStates[id] = { loading: false, ok: null, msg: '' }
  return probeStates[id]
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
          <th v-if="auth.loggedIn" style="width:120px">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="table.pagedRows.length === 0">
          <td :colspan="table.currentColumns.length + (table.activeTab === 'models' ? 1 : 0) + (auth.loggedIn ? 1 : 0)" class="empty-cell">暂无数据</td>
        </tr>
        <tr v-for="row in table.pagedRows" :key="row.id">
          <td v-for="col in table.currentColumns" :key="col.key" :class="{ 'cell-nowrap': col.nowrap, 'cell-multiline': col.multiline }">
            <div class="cell-wrap">
              <span class="cell-text">
                <template v-if="col.type === 'fk_bare_metal'">{{ table.getBareMetalLabel(row[col.key]) || '-' }}</template>
                <template v-else-if="col.type === 'fk_hci'">{{ table.getHciLabel(row[col.key]) || '-' }}</template>
                <template v-else-if="col.link"><a :href="col.link.replace('{value}', row[col.key])" target="_blank" class="cell-link">{{ row[col.key] }}</a></template>
                <template v-else-if="row[col.key] !== undefined && row[col.key] !== null && row[col.key] !== ''">{{ row[col.key] }}</template>
                <template v-else>-</template>
              </span>
              <button v-if="row[col.key]" class="copy-btn" @click="copyCell($event, row, col)" title="复制">&#x2398;</button>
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
          <td v-if="auth.loggedIn">
            <button
              class="btn btn-sm btn-outline"
              :disabled="auth.canEditStyle(row).disabled"
              :title="auth.canEditStyle(row).title"
              @click="emit('edit', row)"
            >
              编辑
            </button>
            <button
              class="btn btn-sm btn-danger"
              :disabled="auth.canEditStyle(row).disabled"
              :title="auth.canEditStyle(row).title"
              @click="table.removeRow(row.id)"
            >
              删除
            </button>
          </td>
        </tr>
      </tbody>
    </table>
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
</style>
