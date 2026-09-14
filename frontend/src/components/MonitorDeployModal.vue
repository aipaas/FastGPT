<script setup lang="ts">
import { ref, reactive, watch, nextTick, onMounted } from 'vue'
import { startMonitorDeploy } from '../api/deploy'
import { fetchModelOptions, probeModel, type ModelOption } from '../api/model_config'
import type { LogEvent, MonitorUrls, MonitorHistoryItem, MonitorDeployForm } from '../types'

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
type NodeRow = { host: string; port: string; user: string; password: string }
type DeployMode = 'single' | 'multi'

const DEFAULT_PORT = '22345'
const DEFAULT_USER = 'root'
const DEFAULT_PASSWORD = 'adminsangfornetwork'

const form = reactive({
  mode: 'single' as DeployMode,   // 默认单节点，与旧行为一致
  host: '',
  port: DEFAULT_PORT,
  user: DEFAULT_USER,
  password: DEFAULT_PASSWORD,
  nodes: [] as NodeRow[],         // 多节点模式：每行一个节点，各带自己的端口/用户名/密码
  accessIp: '',                   // 回显地址用；留空取第一个节点
  llmModelId: null as number | null,
})

// 批量填充：实际场景常是端口/用户名相同、只有密码不同
const bulk = reactive({ port: DEFAULT_PORT, user: DEFAULT_USER, password: '' })

function addNodeRow() {
  form.nodes.push({
    host: '',
    port: bulk.port || DEFAULT_PORT,
    user: bulk.user || DEFAULT_USER,
    password: bulk.password,
  })
}

function removeNodeRow(index: number) {
  form.nodes.splice(index, 1)
}

function applyBulkToAll() {
  for (const n of form.nodes) {
    n.port = bulk.port || DEFAULT_PORT
    n.user = bulk.user || DEFAULT_USER
    if (bulk.password) n.password = bulk.password
  }
}

// 切换模式：切到多节点时把单节点已填的值带过来当第一行，少敲一遍
function switchMode(mode: DeployMode) {
  if (form.mode === mode) return
  form.mode = mode
  if (mode === 'multi' && form.nodes.length === 0) {
    form.nodes.push({
      host: form.host.trim(),
      port: form.port || DEFAULT_PORT,
      user: form.user || DEFAULT_USER,
      // 默认密码是内置值而非用户输入，不带到多节点行里（避免误以为是真密码）
      password: form.password === DEFAULT_PASSWORD ? '' : form.password,
    })
    if (bulk.password === '') bulk.password = form.password === DEFAULT_PASSWORD ? '' : form.password
  }
}

/** 校验并返回错误信息；通过则返回 null */
function validateForm(): string | null {
  if (form.mode === 'multi') {
    if (form.nodes.length === 0) return '请至少添加一个节点'
    for (let i = 0; i < form.nodes.length; i++) {
      const n = form.nodes[i]
      if (!n.host.trim()) return `第 ${i + 1} 个节点：IP 不能为空`
      if (!n.password) return `第 ${i + 1} 个节点：密码不能为空`
    }
    return null
  }
  if (!form.host.trim()) return '请填写环境 IP'
  if (!form.password) return '请填写登录密码'
  return null
}

/** 收集要发给后端的请求体；多节点时 host/port/user/password 取第一个节点（兼容字段） */
function buildPayload(): MonitorDeployForm {
  const accessIp = form.accessIp.trim()
  if (form.mode === 'multi') {
    const nodes = form.nodes.map((n) => ({
      host: n.host.trim(),
      port: n.port || DEFAULT_PORT,
      user: n.user || DEFAULT_USER,
      password: n.password,
    }))
    const first = nodes[0]
    return {
      host: first.host,
      port: first.port,
      user: first.user,
      password: first.password,
      nodes,
      accessIp,
      llmModelId: form.llmModelId,
    }
  }
  return {
    host: form.host.trim(),
    port: form.port || DEFAULT_PORT,
    user: form.user || DEFAULT_USER,
    password: form.password,
    nodes: [],
    accessIp,
    llmModelId: form.llmModelId,
  }
}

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

function newId(ip: string, port: string) {
  return `${ip}:${port}`.replace(/[^0-9a-zA-Z:]/g, '_') + '_' + genId()
}

function resetForm() {
  form.mode = 'single'
  form.host = ''
  form.port = DEFAULT_PORT
  form.user = DEFAULT_USER
  form.password = DEFAULT_PASSWORD
  form.nodes = []
  form.accessIp = ''
  form.llmModelId = null
  bulk.port = DEFAULT_PORT
  bulk.user = DEFAULT_USER
  bulk.password = ''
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
  if (item.nodes?.length) {
    form.mode = 'multi'
    form.nodes = item.nodes.map((n) => ({
      host: n.ip, port: n.port || DEFAULT_PORT, user: n.user || DEFAULT_USER, password: '',
    }))
    form.accessIp = item.accessIp || ''
    primeBulkFromNodes()
  } else {
    form.mode = 'single'
    form.host = item.ip
    form.port = item.port || DEFAULT_PORT
    form.user = item.user || DEFAULT_USER
    form.password = ''
    form.accessIp = item.accessIp || ''
  }
  view.value = 'form'
  viewingHistory.value = null
}

/** 历史列表里一行显示的节点描述 */
function nodeLabel(item: MonitorHistoryItem): string {
  const n = item.nodes?.length || 0
  if (n > 1) return `${item.ip} 等 ${n} 个节点`
  return `${item.ip}:${item.port}`
}

/** 编辑历史时把密码一并带进批量填充，省得逐行敲 */
function primeBulkFromNodes() {
  const pwd = form.nodes.find((n) => n.password)?.password
  if (pwd) bulk.password = pwd
  bulk.port = form.nodes[0]?.port || DEFAULT_PORT
  bulk.user = form.nodes[0]?.user || DEFAULT_USER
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
  const err = validateForm()
  if (err) {
    alert(err)
    return
  }
  const payload = buildPayload()
  deploying.value = true
  deployDone.value = false
  deploySuccess.value = false
  logs.value = [{ level: 'INFO', message: '正在启动监控注入...' }]
  view.value = 'log'
  try {
    await startMonitorDeploy(
      payload,
      (event) => { logs.value.push(event) },
      (result) => { urls.value = result },
      () => {
        if (deployDone.value) return // 防重复回调（END 事件 + 流结束）
        deployDone.value = true
        const ok = logs.value.some((l) => l.level === 'END' && (l.code ?? 1) === 0)
        deploySuccess.value = ok
        if (ok) {
          view.value = 'result'
          saveHistoryRecord(ok, payload)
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

function saveHistoryRecord(ok: boolean, payload: MonitorDeployForm) {
  const isMulti = (payload.nodes?.length || 0) > 1
  const entryIp = payload.host
  const entryPort = payload.port || DEFAULT_PORT
  const item: MonitorHistoryItem = {
    id: newId(entryIp, entryPort),
    ip: entryIp,
    port: entryPort,
    user: payload.user || DEFAULT_USER,
    nodes: isMulti
      ? payload.nodes!.map((n) => ({
          ip: n.host, port: n.port || DEFAULT_PORT, user: n.user || DEFAULT_USER,
        }))
      : undefined,
    accessIp: payload.accessIp || '',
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
                <span class="monitor-history-ip">{{ nodeLabel(item) }}</span>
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
          <!-- 注入模式：默认单节点，与旧行为一致 -->
          <div class="form-group">
            <label>注入模式</label>
            <div class="mode-switch">
              <button
                type="button"
                :class="['mode-btn', { active: form.mode === 'single' }]"
                @click="switchMode('single')"
              >单节点</button>
              <button
                type="button"
                :class="['mode-btn', { active: form.mode === 'multi' }]"
                @click="switchMode('multi')"
              >多节点</button>
            </div>
          </div>

          <!-- 单节点模式 -->
          <template v-if="form.mode === 'single'">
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
          </template>

          <!-- 多节点模式：每个节点各带自己的端口 / 用户名 / 密码 -->
          <template v-else>
            <div class="form-group">
              <label>集群节点 <span style="color:var(--danger)">*</span></label>
              <div class="node-list">
                <div v-for="(n, i) in form.nodes" :key="i" class="node-row">
                  <span class="node-idx">{{ i + 1 }}</span>
                  <input v-model="n.host" class="node-host" placeholder="节点 IP">
                  <input v-model="n.port" class="node-port" placeholder="22345">
                  <input v-model="n.user" class="node-user" placeholder="root">
                  <input v-model="n.password" class="node-pwd" type="password" placeholder="密码">
                  <button
                    type="button"
                    class="btn btn-outline btn-sm btn-danger-text node-del"
                    :disabled="form.nodes.length <= 1"
                    title="删除该节点"
                    @click="removeNodeRow(i)"
                  >✕</button>
                </div>
                <button type="button" class="btn btn-outline btn-sm node-add" @click="addNodeRow">＋ 添加节点</button>
              </div>
              <div class="node-hint">
                第一行为入口节点（脚本在它上面执行 kubectl），其余节点仅在被需要时单独连接。
              </div>
            </div>

            <div class="form-group">
              <label>批量填充 <span class="label-optional">（可选）</span></label>
              <div class="bulk-row">
                <input v-model="bulk.port" placeholder="端口">
                <input v-model="bulk.user" placeholder="用户名">
                <input v-model="bulk.password" type="password" placeholder="密码">
                <button type="button" class="btn btn-outline btn-sm" @click="applyBulkToAll">应用到全部</button>
              </div>
            </div>
          </template>

          <div class="form-group">
            <label>访问 IP <span class="label-optional">（可选）</span></label>
            <input v-model="form.accessIp" placeholder="留空则用第一个节点">
            <div class="node-hint">
              回显 Grafana / Prometheus / AI 助手地址用。NodePort 在每个节点都监听，填一个从浏览器能访问到的即可。
            </div>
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
          <div class="monitor-form-tip">
            部署内容：Prometheus + Grafana + kube-state-metrics + AI 监控助手，完成后自动回显访问地址。<br>
            选择大模型后，部署完成将自动为 AI 助手配置 LLM，无需手动设置。
            <template v-if="form.mode === 'multi'">
              <br>多节点模式：将按 {{ form.nodes.length }} 个节点注入；Node Exporter 是 DaemonSet，会自动铺满集群内全部节点（不限于这里填的节点）。
            </template>
          </div>
          <div class="modal-actions">
            <button class="btn btn-outline" @click="backToList">返回</button>
            <button
              class="btn btn-primary"
              @click="handleStart"
              :disabled="form.mode === 'multi' ? form.nodes.length === 0 : (!form.host.trim() || !form.password)"
            >注入</button>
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

/* ---- 注入模式切换（单节点 / 多节点） ---- */
.mode-switch {
  display: inline-flex;
  gap: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.mode-btn {
  padding: 6px 16px;
  border: none;
  background: var(--input-bg);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.mode-btn + .mode-btn {
  border-left: 1px solid var(--border);
}
.mode-btn.active {
  background: var(--primary);
  color: #fff;
  font-weight: 500;
}

/* ---- 多节点编辑器 ---- */
.node-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.node-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.node-idx {
  flex: 0 0 18px;
  font-size: 12px;
  color: var(--text-secondary);
  text-align: center;
}
.node-row input {
  min-width: 0;
  width: auto;
  padding: 6px 8px;
  font-size: 13px;
}
.node-host { flex: 3 1 130px; }
.node-port { flex: 1 1 62px; }
.node-user { flex: 1.4 1 72px; }
.node-pwd  { flex: 2 1 96px; }
.node-del {
  flex: 0 0 auto;
  padding: 4px 8px;
  line-height: 1;
}
.node-add {
  align-self: flex-start;
  margin-top: 2px;
}
.node-hint {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.bulk-row {
  display: flex;
  gap: 6px;
  align-items: center;
}
.bulk-row input {
  min-width: 0;
  width: auto;
  flex: 1 1 0;
  padding: 6px 8px;
  font-size: 13px;
}
.bulk-row .btn {
  flex: 0 0 auto;
  white-space: nowrap;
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
