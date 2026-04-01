<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useTableStore } from '../stores/table'
import { pingIP } from '../api/deploy'
import type { LogEvent, BelloDeployForm } from '../types'
import ProbeIcon from './ProbeIcon.vue'

const props = defineProps<{
  show: boolean
  deploying: boolean
  deployDone: boolean
  deployLogs: LogEvent[]
  deployForm: BelloDeployForm
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  start: []
  close: []
}>()

const table = useTableStore()
const logRef = ref<HTMLElement | null>(null)
const pinging = ref(false)
const pingResult = ref<null | boolean>(null)

const canStart = computed(() =>
  props.deployForm.hciId &&
  props.deployForm.targetIp &&
  props.deployForm.vmaUrl &&
  props.deployForm.belloCode &&
  props.deployForm.cpu > 0 &&
  props.deployForm.memory > 0
)

watch(() => props.deployForm.targetIp, () => { pingResult.value = null })

watch(() => props.deployLogs.length, () => {
  nextTick(() => {
    if (logRef.value) logRef.value.scrollTop = logRef.value.scrollHeight
  })
})

async function handlePing() {
  const ip = props.deployForm.targetIp.trim()
  if (!ip) return
  pinging.value = true
  pingResult.value = null
  try {
    const { reachable } = await pingIP(ip)
    pingResult.value = reachable
  } catch {
    pingResult.value = null
  } finally {
    pinging.value = false
  }
}
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 560px">
      <h3>FastGPT 部署</h3>
      <template v-if="!deploying">
        <div class="form-group">
          <label>HCI 环境 <span style="color:var(--danger)">*</span></label>
          <select v-model="deployForm.hciId">
            <option :value="null">-- 请选择 HCI 环境 --</option>
            <option v-for="opt in table.hciOptions" :key="opt.id" :value="opt.id">{{ opt.link }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>目标 FastGPT IP <span style="color:var(--danger)">*</span></label>
          <div class="input-with-btn">
            <input v-model="deployForm.targetIp" placeholder="如 10.103.66.126">
            <button class="btn btn-sm btn-outline btn-probe-ip" @click="handlePing" :disabled="pinging || !deployForm.targetIp.trim()" title="探测IP">
              <span v-if="pinging" class="probe-spin">⟳</span>
              <ProbeIcon v-else :size="15" />
            </button>
          </div>
          <div v-if="pingResult !== null" class="ping-result" :class="pingResult ? 'ping-occupied' : 'ping-available'">
            {{ pingResult ? 'IP 已占用（可达）' : 'IP 可用（不可达）' }}
          </div>
        </div>
        <div class="form-group">
          <label>虚拟机规格 <span style="color:var(--danger)">*</span></label>
          <div class="spec-row">
            <div class="spec-item">
              <span>CPU (核)</span>
              <input type="number" v-model.number="deployForm.cpu" min="1">
            </div>
            <div class="spec-item">
              <span>内存 (GB)</span>
              <input type="number" v-model.number="deployForm.memory" min="1">
            </div>
          </div>
        </div>
        <div class="form-group">
          <label>VMA 制品链接 <span style="color:var(--danger)">*</span></label>
          <input v-model="deployForm.vmaUrl" placeholder="http://.../*.vma">
        </div>
        <div class="form-group">
          <label>Bello 访问令牌 <span style="color:var(--danger)">*</span></label>
          <input v-model="deployForm.belloCode" placeholder="在 Bello 平台获取访问令牌">
        </div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="emit('close')">取消</button>
          <button class="btn btn-primary" @click="emit('start')" :disabled="!canStart">开始部署</button>
        </div>
      </template>
      <template v-else>
        <div class="deploy-log" ref="logRef">
          <div v-for="(log, i) in deployLogs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
            {{ log.message }}
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="emit('close')" :disabled="!deployDone">关闭</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.btn-probe-ip {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
}
.probe-spin {
  display: inline-block;
  animation: spin 0.8s linear infinite;
  font-size: 14px;
  line-height: 1;
}
@keyframes spin { to { transform: rotate(360deg); } }
.input-with-btn {
  display: flex;
  gap: 8px;
}
.input-with-btn input {
  flex: 1;
}
.input-readonly {
  background: var(--bg-secondary, #f5f5f5);
  color: var(--text-secondary, #666);
}
.ping-result {
  margin-top: 4px;
  font-size: 0.85em;
  font-weight: 500;
}
.ping-available {
  color: #22c55e;
}
.ping-occupied {
  color: var(--danger, #ef4444);
}
.spec-row {
  display: flex;
  gap: 16px;
}
.spec-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.spec-item span {
  font-size: 0.85em;
  color: var(--text-secondary, #888);
}
.spec-item input {
  width: 100%;
}
</style>
