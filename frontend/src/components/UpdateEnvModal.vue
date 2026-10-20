<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { startAutoUpdate } from '../api/deploy'
import type { AutoUpdateForm, LogEvent } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// 列表操作列「更多操作 → 更新环境」：环境锁定为当前行，仅需选分支，
// 调用与侧边栏「自动更新」完全一致的接口 /api/fastgpt-auto-update。
const props = defineProps<{
  show: boolean
  env: Record<string, any> | null
}>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const branch = ref('aipaas-develop-1.6.0')
const running = ref(false)
const done = ref(false)
const logs = ref<LogEvent[]>([])
const logRef = ref<HTMLElement | null>(null)

const envIp = computed(() => props.env?.env_ip || '')

// 打开时重置：分支回默认、清空日志
watch(
  () => props.show,
  (v) => {
    if (v) {
      branch.value = 'aipaas-develop-1.6.0'
      logs.value = []
      running.value = false
      done.value = false
    }
  },
)

watch(
  () => logs.value.length,
  () => {
    nextTick(() => {
      const el = logRef.value
      if (el) el.scrollTop = el.scrollHeight
    })
  },
)

async function handleStart() {
  if (!props.env || running.value) return
  running.value = true
  done.value = false
  logs.value = []
  const form: AutoUpdateForm = {
    host: envIp.value,
    branch: branch.value,
    // SSH 连接信息取该行环境（缺省回落 FastGPT 约定值）
    port: props.env.ssh_port || '22345',
    user: props.env.ssh_username || 'root',
    password: props.env.ssh_password || 'adminsangfornetwork',
  }
  try {
    await startAutoUpdate(
      form,
      (event) => { logs.value.push(event) },
      () => { running.value = false; done.value = true },
    )
  } catch {
    logs.value.push({ level: 'ERROR', message: '网络错误，无法连接服务器' })
    running.value = false
    done.value = true
  }
}

function handleClose() {
  if (running.value) return
  visible.value = false
}

function levelClass(level: string): string {
  const map: Record<string, string> = {
    info: 'log-info', warn: 'log-warn', error: 'log-error',
    done: 'log-done', end: 'log-done', result: 'log-info',
  }
  return map[level.toLowerCase()] || 'log-info'
}
</script>

<template>
  <div v-if="visible" class="modal-overlay" tabindex="-1" @keydown.esc="handleClose" @click.self="handleClose">
    <div class="modal modal-detail" role="dialog" aria-modal="true">
      <h3>更新环境 {{ envIp }}</h3>

      <div class="form-group">
        <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
        <div class="env-locked">{{ envIp }}</div>
        <small>已锁定为当前行环境，不可更改。</small>
      </div>

      <div class="form-group">
        <label>更新分支 <span style="color:var(--danger)">*</span></label>
        <Input v-model="branch" :disabled="running" placeholder="aipaas-develop-1.6.0" />
        <small>将查询该分支 platform-pack 当天最新成功构建进行更新。</small>
      </div>

      <div v-if="logs.length" ref="logRef" class="deploy-log">
        <div v-for="(log, i) in logs" :key="i" class="log-line" :class="levelClass(log.level)">
          {{ log.message }}
        </div>
      </div>

      <div class="modal-actions">
        <Button variant="outline" size="sm" :disabled="running" @click="handleClose">关闭</Button>
        <Button size="sm" :disabled="running || !envIp" @click="handleStart">
          {{ running ? '更新中...' : done ? '再次更新' : '开始更新' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 二级弹窗宽度收敛为窄款（复用全局 .modal-detail，但此弹窗只需单列） */
.modal-detail {
  --modal-width: 560px;
}
.env-locked {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg-secondary);
  font-size: 13px;
  color: var(--text);
}
.deploy-log {
  max-height: 300px;
  overflow-y: auto;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 12px;
  border-radius: var(--radius, 6px);
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 8px;
}
.log-line { padding: 2px 0; white-space: pre-wrap; word-break: break-all; }
.log-info { color: #d4d4d4; }
.log-warn { color: #fbbf24; }
.log-error { color: #ef4444; }
.log-done { color: #22c55e; font-weight: 500; }
</style>
