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
  autoForm: { host: string; branch: string; port: string; user: string; password: string }
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  start: []
  startAuto: []  // 自动更新模式
  close: []
}>()

const table = useTableStore()
const logRef = ref<HTMLElement | null>(null)

// 更新模式：custom=自定义（手动输入Bello URL），auto=自动（指定分支）
const updateMode = ref<'custom' | 'auto'>('custom')

// Auto-scroll log container
watch(() => props.deployLogs.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})

// 切换模式时清空表单
watch(updateMode, () => {
  if (updateMode.value === 'custom') {
    props.deployForm.belloUrl = ''
    props.deployForm.host = ''
  } else {
    props.autoForm.host = ''
    props.autoForm.branch = 'aipaas-develop-1.6.0'
  }
})
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 560px">
      <h3>FastGPT 更新</h3>
      <template v-if="!deploying">
        <!-- 更新方式切换页签 -->
        <div class="tab-switch">
          <button
            :class="['tab-btn', { active: updateMode === 'custom' }]"
            @click="updateMode = 'custom'"
          >
            自定义更新
          </button>
          <button
            :class="['tab-btn', { active: updateMode === 'auto' }]"
            @click="updateMode = 'auto'"
          >
            自动更新
          </button>
        </div>

        <!-- 自定义更新模式 -->
        <template v-if="updateMode === 'custom'">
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
        </template>

        <!-- 自动更新模式 -->
        <template v-else>
          <div class="form-group">
            <label>目标服务器 IP <span style="color:var(--danger)">*</span></label>
            <select v-model="autoForm.host">
              <option value="">-- 请选择 FastGPT 环境 --</option>
              <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.env_ip">{{ opt.env_ip }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>升级包分支 <span style="color:var(--danger)">*</span></label>
            <input v-model="autoForm.branch" placeholder="aipaas-develop-1.6.0">
            <p class="form-hint">自动查询 platform-pack 该分支当天最新成功构建，提取 agent-builder-chart 包进行更新（1.5.0 及以前为 fastgpt-chart）</p>
          </div>
        </template>

        <div class="modal-actions">
          <button class="btn btn-outline" @click="emit('close')">取消</button>
          <button
            class="btn btn-primary"
            @click="updateMode === 'custom' ? emit('start') : emit('startAuto')"
            :disabled="updateMode === 'custom' ? (!deployForm.belloUrl || !deployForm.host) : (!autoForm.host || !autoForm.branch)"
          >
            开始更新
          </button>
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
.tab-switch {
  display: flex;
  margin-bottom: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.tab-btn {
  flex: 1;
  padding: 10px 16px;
  border: none;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 14px;
  transition: all 0.2s;
}
.tab-btn:not(:last-child) {
  border-right: 1px solid var(--border);
}
.tab-btn:hover {
  background: var(--bg-tertiary, #f0f0f0);
}
.tab-btn.active {
  background: var(--primary);
  color: white;
}
.form-hint {
  font-size: 12px;
  color: #666;
  margin-top: 4px;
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