<script setup lang="ts">
import { ref, reactive, watch, nextTick, onMounted } from 'vue'
import { startMonitorDeploy } from '../api/deploy'
import { fetchModelOptions, probeModel, type ModelOption } from '../api/model_config'
import type { LogEvent, MonitorUrls, MonitorHistoryItem } from '../types'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const HISTORY_KEY = 'k8s_monitor_history'

// ---------- 视图状态 ----------
const view = ref<'list' | 'form' | 'log' | 'result'>('list')
const deploying = ref(false)
const deployDone = ref(false)
const deploySuccess = ref(false)
const logs = ref<LogEvent[]>([])
const urls = ref<MonitorUrls>({})
const logRef = ref<HTMLElement | null>(null)

// ---------- 配置表单 ----------
const form = reactive({
  host: '',
  port: '22345',
  user: 'root',
  password: 'adminsangfornetwork',
  llmModelId: null as number | null,
})

// ---------- LLM 模型选项 ----------
const llmModels = ref<ModelOption[]>([])

async function loadLLMOptions() {
  try {
    const options = await fetchModelOptions()
    llmModels.value = options.LLM || []
  } catch {
    llmModels.value = []
  }
}

// ---------- LLM 探测 ----------
const probeLoading = ref(false)
const probeResult = ref<{ ok: boolean; msg: string } | null>(null)

function getSelectedLLM(): ModelOption | null {
  if (!form.llmModelId) return null
  return llmModels.value.find(m => m.id === form.llmModelId) || null
}

watch(() => form.llmModelId, () => {
  probeResult.value = null
})

async function handleProbeLLM() {
  const model = getSelectedLLM()
  if (!model) return
  probeLoading.value = true
  probeResult.value = null
  try {
    const res = await probeModel({
      api: model.api,
      key: model.key,
      model_name: model.model_name,
      model_type: 'LLM',
    })
    probeResult.value = { ok: res.ok, msg: res.message }
  } catch (e: any) {
    probeResult.value = { ok: false, msg: e?.response?.data?.detail || '请求失败' }
  } finally {
    probeLoading.value = false
  }
}

// ---------- 历史记录（localStorage，密码脱敏不存明文） ----------
const history = ref<MonitorHistoryItem[]>([])
const viewingHistory = ref<MonitorHistoryItem | null>(null)

function loadHistory() {
  try {
    const list: MonitorHistoryItem[] = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
    // 去重：修复早期版本 END 事件重复回调产生的同刻重复记录
    const seen = new Set<string>()
    history.value = list.filter((h) => {
      const key = `${h.ip}|${h.port}|${h.time}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  } catch {
    history.value = []
  }
}

function saveHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value))
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function newId() {
  return `${form.host}:${form.port}`.replace(/[^0-9a-zA-Z:]/g, '_') + '_' + genId()
}

function resetForm() {
  form.host = ''
  form.port = '22345'
  form.user = 'root'
  form.password = 'adminsangfornetwork'
  form.llmModelId = null
  deploying.value = false
  deployDone.value = false
  deploySuccess.value = false
  logs.value = []
  urls.value = {}
}

// 列表页左上角「新增配置」：清空表单进入表单页
function openNew() {
  resetForm()
  view.value = 'form'
}

// 返回列表页
function backToList() {
  if (deploying.value && !deployDone.value) return
  viewingHistory.value = null
  view.value = 'list'
}

// 编辑历史记录：填入表单（密码脱敏，需重新输入）
function editHistory(item: MonitorHistoryItem) {
  form.host = item.ip
  form.port = item.port
  form.user = item.user
  form.password = ''
  viewingHistory.value = null
  view.value = 'form'
}

function removeHistory(item: MonitorHistoryItem) {
  history.value = history.value.filter((h) => h.id !== item.id)
  saveHistory()
  if (viewingHistory.value?.id === item.id) viewingHistory.value = null
}

function viewUrls(item: MonitorHistoryItem) {
  viewingHistory.value = item
}

// ---------- 注入执行 ----------
async function handleStart() {
  if (!form.host.trim()) {
    alert('请填写环境 IP')
    return
  }
  if (!form.password) {
    alert('请填写登录密码')
    return
  }
  deploying.value = true
  deployDone.value = false
  deploySuccess.value = false
  logs.value = [{ level: 'INFO', message: '正在启动监控注入...' }]
  view.value = 'log'
  try {
    await startMonitorDeploy(
      { ...form, password: form.password },
      (event) => { logs.value.push(event) },
      (result) => { urls.value = result },
      () => {
        if (deployDone.value) return // 防重复回调（END 事件 + 流结束）
        deployDone.value = true
        const ok = logs.value.some((l) => l.level === 'END' && (l.code ?? 1) === 0)
        deploySuccess.value = ok
        if (ok) {
          view.value = 'result'
          saveHistoryRecord(ok)
        } else {
          view.value = 'log'
        }
      },
    )
  } catch (e: any) {
    const errMsg = e?.message || e?.toString() || '网络错误，无法连接服务器'
    logs.value.push({ level: 'ERROR', message: `错误: ${errMsg}` })
    deployDone.value = true
    deploySuccess.value = false
  }
}

function saveHistoryRecord(ok: boolean) {
  const item: MonitorHistoryItem = {
    id: newId(),
    ip: form.host.trim(),
    port: form.port || '22345',
    user: form.user || 'root',
    passwordMasked: true,
    time: new Date().toLocaleString('zh-CN', { hour12: false }),
    urls: ok && Object.keys(urls.value).length ? { ...urls.value } : null,
    success: ok,
  }
  history.value = [item, ...history.value].slice(0, 20)
  saveHistory()
}

// 再次注入（沿用当前表单）
function injectAgain() {
  view.value = 'form'
  deploying.value = false
  deployDone.value = false
  deploySuccess.value = false
  logs.value = []
  urls.value = {}
}

// 日志自动滚动
watch(() => logs.value.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})

// 打开时加载历史并回到列表页
watch(() => props.show, (v) => {
  if (v) {
    loadHistory()
    loadLLMOptions()
    view.value = 'list'
    viewingHistory.value = null
  }
})

onMounted(() => {
  loadHistory()
  loadLLMOptions()
})

function close() {
  if (deploying.value && !deployDone.value) return
  emit('update:show', false)
  viewingHistory.value = null
}
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="close">
    <div class="modal monitor-modal">
      <div class="monitor-head">
        <h3>注入环境监控</h3>
        <button v-if="view === 'list' && !viewingHistory" class="btn btn-primary btn-sm" @click="openNew">＋ 新增配置</button>
      </div>

      <div class="monitor-body">
        <!-- 查看已保存地址（优先判断：列表页内点「地址」进入） -->
        <template v-if="viewingHistory">
          <div class="monitor-result monitor-result-view">
            <div class="monitor-result-title">已保存地址（{{ viewingHistory.ip }}）</div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">AI 监控助手</span>
              <a v-if="viewingHistory.urls?.ai" :href="viewingHistory.urls.ai" target="_blank">{{ viewingHistory.urls.ai }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">Grafana</span>
              <a v-if="viewingHistory.urls?.grafana" :href="viewingHistory.urls.grafana" target="_blank">{{ viewingHistory.urls.grafana }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">Prometheus</span>
              <a v-if="viewingHistory.urls?.prometheus" :href="viewingHistory.urls.prometheus" target="_blank">{{ viewingHistory.urls.prometheus }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="viewingHistory = null">关闭</button>
          </div>
        </template>

        <!-- 历史注入记录列表（默认视图） -->
        <template v-else-if="view === 'list'">
          <div v-if="history.length" class="monitor-history-list">
            <div v-for="item in history" :key="item.id" class="monitor-history-item">
              <div class="monitor-history-info">
                <span class="monitor-history-ip">{{ item.ip }}:{{ item.port }}</span>
                <span class="monitor-history-meta">{{ item.user }} · {{ item.time }}</span>
                <span v-if="item.success" class="badge-success">成功</span>
                <span v-else class="badge-fail">失败</span>
              </div>
              <div class="monitor-history-actions">
                <button class="btn btn-outline btn-sm" :disabled="!item.urls" @click="viewUrls(item)">地址</button>
                <button class="btn btn-outline btn-sm" @click="editHistory(item)">编辑</button>
                <button class="btn btn-outline btn-sm btn-danger-text" @click="removeHistory(item)">删除</button>
              </div>
            </div>
          </div>
          <div v-else class="monitor-empty">
            暂无历史注入记录<br>
            点击左上角「＋ 新增配置」开始
          </div>
        </template>

        <!-- 配置表单 -->
        <template v-else-if="view === 'form'">
          <div class="form-group">
            <label>环境 IP <span style="color:var(--danger)">*</span></label>
            <input v-model="form.host" placeholder="10.109.96.194" @keyup.enter="handleStart">
          </div>
          <div class="form-group">
            <label>SSH 端口</label>
            <input v-model="form.port" placeholder="22345">
          </div>
          <div class="form-group">
            <label>SSH 登录用户名</label>
            <input v-model="form.user" placeholder="root">
          </div>
          <div class="form-group">
            <label>SSH 连接密码</label>
            <input v-model="form.password" type="password" :placeholder="form.password ? '' : '请输入密码（历史记录不保存明文）'" @keyup.enter="handleStart">
          </div>
          <div class="form-group">
            <label>大模型配置 <span class="label-optional">（可选）</span></label>
            <div class="llm-select-row">
              <select v-model="form.llmModelId">
                <option :value="null">不配置（部署后手动设置）</option>
                <option v-for="m in llmModels" :key="m.id" :value="m.id">
                  {{ m.model_name }} — {{ m.api }}
                </option>
              </select>
              <button
                class="btn btn-outline btn-sm btn-probe"
                :disabled="!form.llmModelId || probeLoading"
                @click="handleProbeLLM"
              >
                {{ probeLoading ? '探测中...' : '探测' }}
              </button>
            </div>
            <div v-if="probeResult" :class="['llm-probe-result', probeResult.ok ? 'probe-ok' : 'probe-fail']">
              {{ probeResult.ok ? '✔' : '✘' }} {{ probeResult.msg }}
            </div>
          </div>
          <div class="monitor-form-tip">部署内容：Prometheus + Grafana + kube-state-metrics + AI 监控助手，完成后自动回显访问地址。<br>选择大模型后，部署完成将自动为 AI 助手配置 LLM，无需手动设置。</div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="backToList">返回</button>
            <button class="btn btn-primary" @click="handleStart" :disabled="!form.host.trim() || !form.password">注入</button>
          </div>
        </template>

        <!-- 部署日志回显 -->
        <template v-else-if="view === 'log'">
          <div class="deploy-log monitor-log" ref="logRef">
            <div v-for="(log, i) in logs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
              {{ log.message }}
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="injectAgain" :disabled="!deployDone">再次注入</button>
            <button class="btn btn-primary" @click="backToList" :disabled="!deployDone">返回列表</button>
          </div>
        </template>

        <!-- 注入结果 -->
        <template v-else-if="view === 'result'">
          <div class="monitor-result">
            <div class="monitor-result-title">
              <span class="result-ok">✔</span> 监控注入完成
            </div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">AI 监控助手</span>
              <a v-if="urls.ai" :href="urls.ai" target="_blank">{{ urls.ai }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">Grafana</span>
              <a v-if="urls.grafana" :href="urls.grafana" target="_blank">{{ urls.grafana }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
            <div class="monitor-result-row">
              <span class="monitor-result-label">Prometheus</span>
              <a v-if="urls.prometheus" :href="urls.prometheus" target="_blank">{{ urls.prometheus }}</a>
              <span v-else class="text-muted">未获取</span>
            </div>
            <div class="monitor-result-note">Grafana 默认账号 admin / admin123；地址已保存到历史记录（密码不保存）。</div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="injectAgain">再次注入</button>
            <button class="btn btn-primary" @click="backToList">完成</button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.monitor-modal {
  width: 640px;
  max-width: 94vw;
  max-height: 88vh; /* 弹窗总高不超过视口 88%，防止弹窗过高 */
  display: flex;
  flex-direction: column;
}

/* 头部：标题在上，左上角「新增配置」 */
.monitor-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 12px;
}
.monitor-head h3 {
  margin: 0;
}

/* 内容区：超高时内部滚动 */
.monitor-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 空状态 */
.monitor-empty {
  padding: 40px 0;
  text-align: center;
  font-size: 13px;
  line-height: 1.8;
  color: var(--text-secondary);
}

/* 历史记录列表 */
.monitor-history-list {
  max-height: 180px; /* 最多约 4 条，超出内部滚动 */
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.monitor-history-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}
.monitor-history-item:last-child {
  border-bottom: none;
}
.monitor-history-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}
.monitor-history-ip {
  font-family: 'SF Mono', 'Fira Code', monospace;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.monitor-history-meta {
  font-size: 12px;
  color: var(--text-secondary);
}
.badge-success {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  background: rgba(16, 185, 129, 0.15);
  color: var(--success);
}
.badge-fail {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  background: rgba(239, 68, 68, 0.15);
  color: var(--danger);
}
.monitor-history-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.btn-sm {
  padding: 4px 10px;
  min-height: 26px;
  font-size: 12px;
}
.btn-danger-text {
  color: var(--danger);
}
.btn-danger-text:hover {
  border-color: var(--danger);
  color: var(--danger);
  background: rgba(239, 68, 68, 0.08);
}

/* 表单提示 */
.monitor-form-tip {
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 8px 12px;
  margin-bottom: 4px;
  line-height: 1.6;
}

/* 日志 */
.monitor-log {
  min-height: 260px;
  max-height: 420px;
}

/* 结果 */
.monitor-result {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
  padding: 14px 16px;
}
.monitor-result-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  margin-bottom: 12px;
}
.result-ok {
  color: var(--success);
}
.monitor-result-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 0;
  font-size: 13px;
}
.monitor-result-label {
  width: 96px;
  flex-shrink: 0;
  color: var(--text-secondary);
}
.monitor-result-row a {
  color: var(--primary);
  text-decoration: none;
  word-break: break-all;
}
.monitor-result-row a:hover {
  text-decoration: underline;
}
.monitor-result-note {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--border);
  font-size: 12px;
  color: var(--text-secondary);
}
.monitor-result-view {
  margin-top: 4px;
}
.text-muted {
  color: var(--text-secondary);
}
.label-optional {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-secondary);
}
select {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
}
select:focus {
  outline: none;
  border-color: var(--primary);
}
.llm-select-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.llm-select-row select {
  flex: 1;
  min-width: 0;
}
.btn-probe {
  flex-shrink: 0;
  white-space: nowrap;
}
.llm-probe-result {
  font-size: 12px;
  margin-top: 6px;
  padding: 4px 8px;
  border-radius: var(--radius);
  line-height: 1.5;
}
.probe-ok {
  color: var(--success);
  background: rgba(16, 185, 129, 0.1);
}
.probe-fail {
  color: var(--danger);
  background: rgba(239, 68, 68, 0.1);
}
</style>
