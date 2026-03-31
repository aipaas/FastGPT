<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import { useTableStore } from '../stores/table'
import type { LogEvent } from '../types'

const props = defineProps<{
  show: boolean
  deploying: boolean
  deployDone: boolean
  deployLogs: LogEvent[]
  deployForm: { belloUrl: string; host: string; port: string; user: string; password: string }
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  start: []
  close: []
}>()

const table = useTableStore()
const logRef = ref<HTMLElement | null>(null)

// Auto-scroll log container
watch(() => props.deployLogs.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="emit('close')">
    <div class="modal" style="width: 560px">
      <h3>FastGPT 更新</h3>
      <template v-if="!deploying">
        <div class="form-group">
          <label>Bello 构建链接 <span style="color:var(--danger)">*</span></label>
          <input v-model="deployForm.belloUrl" placeholder="https://bello.xxx/detail/12345">
        </div>
        <div class="form-group">
          <label>目标服务器 IP <span style="color:var(--danger)">*</span></label>
          <select v-model="deployForm.host">
            <option value="">-- 请选择 FastGPT 环境 --</option>
            <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.env_ip">{{ opt.env_ip }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>SSH 端口</label>
          <input v-model="deployForm.port" placeholder="22345">
        </div>
        <div class="form-group">
          <label>SSH 用户名</label>
          <input v-model="deployForm.user" placeholder="root">
        </div>
        <div class="form-group">
          <label>SSH 密码</label>
          <input v-model="deployForm.password" type="password" placeholder="adminsangfornetwork">
        </div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="emit('close')">取消</button>
          <button class="btn btn-primary" @click="emit('start')" :disabled="!deployForm.belloUrl || !deployForm.host">开始更新</button>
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
