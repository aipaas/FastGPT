<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { startMonitorDeploy } from '../api/deploy'
import { fetchModelOptions, type ModelOption } from '../api/model_config'
import type { LogEvent, MonitorDeployForm, MonitorUrls } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// 列表操作列「更多操作 → 配置监控」：环境锁定为当前行，单节点注入。
// 成功后写入 localStorage['k8s_monitor_history']，与侧边栏「配置监控」面板
// 的历史表格共用同一份数据，注入记录自动出现在面板中。
const props = defineProps<{
  show: boolean
  env: Record<string, any> | null
}>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const envIp = computed(() => props.env?.env_ip || '')
const accessIp = ref('')
const llmModelId = ref<number | null>(null)
const llmModels = ref<ModelOption[]>([])

const deploying = ref(false)
const deployDone = ref(false)
const deploySuccess = ref(false)
const logs = ref<LogEvent[]>([])
const urls = ref<MonitorUrls>({})
const logRef = ref<HTMLElement | null>(null)
let submitted: MonitorDeployForm | null = null

const HISTORY_KEY = 'k8s_monitor_history'

watch(
  () => props.show,
  async (v) => {
    if (v) {
      accessIp.value = ''
      llmModelId.value = null
      logs.value = []
      urls.value = {}
      deploying.value = false
      deployDone.value = false
      deploySuccess.value = false
      submitted = null
      try {
        const options = await fetchModelOptions()
        llmModels.value = options.LLM || []
      } catch {
        llmModels.value = []
      }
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

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}
function newId(ip: string, port: string) {
  return `${ip}:${port}`.replace(/[^0-9a-zA-Z:]/g, '_') + '_' + genId()
}

// 写入历史，字段格式与 MonitorDeployModal.saveHistoryRecord 保持一致
function saveHistoryRecord() {
  if (!submitted) return
  const ok = deploySuccess.value
  let list: any[] = []
  try {
    list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
  } catch {
    list = []
  }
  const item = {
    id: newId(submitted.host, submitted.port),
    ip: submitted.host,
    port: submitted.port,
    user: submitted.user,
    accessIp: submitted.accessIp || '',
    passwordMasked: true,
    time: new Date().toLocaleString('zh-CN', { hour12: false }),
    urls: ok && Object.keys(urls.value).length ? { ...urls.value } : null,
    success: ok,
  }
  localStorage.setItem(HISTORY_KEY, JSON.stringify([item, ...list].slice(0, 20)))
}

async function handleStart() {
  if (!props.env || deploying.value) return
  const payload: MonitorDeployForm = {
    host: envIp.value,
    // SSH 连接信息取该行环境（缺省回落 FastGPT 约定值）
    port: props.env.ssh_port || '22345',
    user: props.env.ssh_username || 'root',
    password: props.env.ssh_password || 'adminsangfornetwork',
    nodes: [],
    accessIp: accessIp.value.trim(),
    llmModelId: llmModelId.value,
  }
  if (!payload.host || !payload.password) return
  submitted = payload
  deploying.value = true
  deployDone.value = false
  deploySuccess.value = false
  urls.value = {}
  logs.value = [{ level: 'INFO', message: '正在启动监控注入...' }]
  try {
    await startMonitorDeploy(
      payload,
      (event) => { logs.value.push(event) },
      (result) => { urls.value = result },
      () => {
        if (deployDone.value) return
        deployDone.value = true
        const ok = logs.value.some((l) => l.level === 'END' && (l.code ?? 1) === 0)
        deploySuccess.value = ok
        deploying.value = false
        if (ok) saveHistoryRecord()
      },
    )
  } catch (e: any) {
    logs.value.push({ level: 'ERROR', message: `错误: ${e?.message || '网络错误'}` })
    deployDone.value = true
    deploySuccess.value = false
    deploying.value = false
  }
}

function handleClose() {
  if (deploying.value) return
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
      <h3>配置监控 {{ envIp }}</h3>

      <div class="form-group">
        <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
        <div class="env-locked">{{ envIp }}</div>
        <small>已锁定为当前行环境，SSH 端口 / 账号 / 密码取自该行记录。</small>
      </div>

      <div class="form-group">
        <label>访问 IP</label>
        <Input v-model="accessIp" :disabled="deploying" placeholder="留空取环境 IP，用于回显监控访问地址" />
      </div>

      <div class="form-group">
        <label>关联 LLM 模型</label>
        <select v-model="llmModelId" :disabled="deploying" class="native-select">
          <option :value="null">不关联</option>
          <option v-for="m in llmModels" :key="m.id" :value="m.id">{{ m.model_name }}</option>
        </select>
      </div>

      <div v-if="logs.length" ref="logRef" class="deploy-log">
        <div v-for="(log, i) in logs" :key="i" class="log-line" :class="levelClass(log.level)">
          {{ log.message }}
        </div>
      </div>

      <div v-if="deploySuccess && Object.keys(urls).length" class="result-box">
        <div class="result-title">监控地址</div>
        <a v-if="urls.grafana" :href="urls.grafana" target="_blank" rel="noopener">{{ urls.grafana }}</a>
        <a v-if="urls.prometheus" :href="urls.prometheus" target="_blank" rel="noopener">{{ urls.prometheus }}</a>
        <a v-if="urls.ai" :href="urls.ai" target="_blank" rel="noopener">{{ urls.ai }}</a>
        <div class="result-note">登录账号：Grafana 用户名 admin / 密码 admin123；Prometheus 与 AI 监控助手无需登录。</div>
      </div>

      <div class="modal-actions">
        <Button variant="outline" size="sm" :disabled="deploying" @click="handleClose">关闭</Button>
        <Button size="sm" :disabled="deploying || !envIp" @click="handleStart">
          {{ deploying ? '注入中...' : deployDone ? '再次注入' : '开始注入' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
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
.native-select {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg-card);
  color: var(--text);
  font-size: 13px;
}
.deploy-log {
  max-height: 260px;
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
.result-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg-secondary);
  margin-bottom: 8px;
}
.result-title { font-size: 13px; font-weight: 600; color: var(--text); }
.result-note { font-size: 12px; color: var(--text-secondary, #64748b); margin-top: 2px; }
.result-box a { font-size: 12px; color: var(--primary, #2563eb); word-break: break-all; }
</style>
