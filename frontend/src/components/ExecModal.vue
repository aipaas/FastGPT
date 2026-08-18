<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { startExec, stopExec, streamExec, fetchTemplates } from '../api/desktops'
import type { DesktopItem, ExecTemplate } from '../types'
import TemplatesModal from './TemplatesModal.vue'

const show = defineModel<boolean>('show', { required: true })
const props = defineProps<{ desktop: DesktopItem | null }>()

const cmd = ref('')
const execUser = ref('abc')
const timeoutSec = ref(300)
const output = ref('')
const running = ref(false)
const done = ref(false)
const exitInfo = ref('')
const templates = ref<ExecTemplate[]>([])
const selectedTpl = ref<number | null>(null)
const showTemplates = ref(false)
let abortCtrl: AbortController | null = null
let runId = ''

watch(() => show.value, (v) => {
  if (v) {
    cmd.value = ''
    output.value = ''
    running.value = false
    done.value = false
    exitInfo.value = ''
    runId = ''
    selectedTpl.value = null
    loadTemplates()
  }
})

async function loadTemplates() {
  try {
    templates.value = await fetchTemplates()
  } catch { /* 忽略 */ }
}

function applyTemplate() {
  const t = templates.value.find((x) => x.id === selectedTpl.value)
  if (t) {
    cmd.value = t.command
    exitInfo.value = t.description ? `模板：${t.name} — ${t.description}` : `模板：${t.name}`
  }
}

onBeforeUnmount(() => abortCtrl?.abort())

async function run() {
  if (!props.desktop || !cmd.value.trim()) return
  output.value = ''
  exitInfo.value = ''
  done.value = false
  try {
    const r = await startExec(props.desktop.id, cmd.value, execUser.value, timeoutSec.value)
    runId = r.run_id
    running.value = true
    abortCtrl = new AbortController()
    await streamExec(
      runId,
      (chunk) => { output.value += chunk },
      (info) => {
        running.value = false
        done.value = true
        exitInfo.value = `退出码 ${info.exit_code}，耗时 ${(info.duration_ms / 1000).toFixed(1)}s`
      },
      abortCtrl.signal,
    )
  } catch (e: any) {
    if (e?.name === 'AbortError') return
    running.value = false
    done.value = true
    exitInfo.value = `执行失败: ${e?.message || e}`
  }
}

async function stop() {
  if (!runId) return
  try {
    await stopExec(runId)
    output.value += '\n[已请求中止]\n'
  } catch (e: any) {
    output.value += `\n[中止失败: ${e?.response?.data?.detail || e}]`
  }
}
</script>

<template>
  <div v-if="show" class="modal-overlay" @click.self="show = false">
    <div class="modal modal-wide">
      <h3>执行命令：{{ props.desktop?.name }}</h3>

      <div class="tpl-row">
        <select v-model="selectedTpl" @change="applyTemplate">
          <option :value="null">（选择命令模板）</option>
          <option v-for="t in templates" :key="t.id" :value="t.id">{{ t.name }}{{ t.owner ? '（我的）' : '' }}</option>
        </select>
        <button class="btn btn-outline btn-sm" @click="showTemplates = true">模板管理</button>
      </div>

      <div class="exec-input">
        <input v-model="cmd" placeholder="如: apt-get update && apt-get install -y vim" @keyup.enter="run" />
        <select v-model="execUser">
          <option value="abc">abc（默认用户）</option>
          <option value="root">root</option>
        </select>
        <button class="btn btn-primary" :disabled="running || !cmd.trim()" @click="run">
          {{ running ? '执行中…' : '执行' }}
        </button>
        <button class="btn btn-outline" :disabled="!running" @click="stop">中止</button>
      </div>

      <div class="exec-output">
        <pre>{{ output || (running ? '等待输出…' : '（无输出）') }}</pre>
      </div>

      <div v-if="exitInfo" class="exit-info">{{ exitInfo }}</div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="show = false">关闭</button>
      </div>
    </div>
  </div>

  <TemplatesModal v-model:show="showTemplates" />
</template>

<style scoped>
.modal-wide { width: 680px; }
.tpl-row {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}
.tpl-row select {
  flex: 1;
  padding: 6px 12px;
  min-height: 32px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 13px;
  background: var(--input-bg);
  color: var(--text);
}
.btn-sm { padding: 2px 10px; font-size: 12px; min-height: 30px; }
.exec-input {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.exec-input input {
  flex: 1;
  padding: 8px 12px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 14px;
  background: var(--input-bg);
  color: var(--text);
  font-family: inherit;
}
.exec-input select {
  padding: 8px 12px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 14px;
  background: var(--input-bg);
  color: var(--text);
}
.exec-output {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
  overflow: hidden;
}
.exec-output pre {
  margin: 0;
  padding: 12px;
  min-height: 120px;
  max-height: 320px;
  overflow: auto;
  font-size: 12.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  font-family: var(--font-mono, ui-monospace, monospace);
  color: var(--text);
}
.exit-info {
  margin-top: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}
</style>
