<script setup lang="ts">
import { ref, reactive, watch, nextTick, onMounted, computed } from 'vue'
import { startMonitorDeploy } from '../api/deploy'
import { fetchModelOptions, probeModel, type ModelOption } from '../api/model_config'
import type { LogEvent, MonitorUrls, MonitorHistoryItem, MonitorDeployForm } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notifyError } from '../utils/notify'
import { useTableFillers } from '../utils/tableFillers'
import { useLocalPaging } from '../utils/localPaging'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import LocalPaginationBar from './LocalPaginationBar.vue'
import { useTableStore } from '../stores/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'

const props = defineProps<{ show: boolean; lockedEnvId?: number | null }>()

const table = useTableStore()

const HISTORY_KEY = 'k8s_monitor_history'

// ---------- 视图状态 ----------
const view = ref<'list' | 'form' | 'log' | 'result'>('list')
const monitorFormOpen = ref(false)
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

// 单节点模式：从已有 FastGPT 环境选择，自动带出连接信息，免手填
const selectedEnvId = ref<number | null>(null)

function onSelectEnv(id: number | null) {
  selectedEnvId.value = id
  const env = table.fastgptEnvOptions.find((e) => e.id === id)
  if (!env) return
  form.host = env.env_ip || ''
  form.port = env.ssh_port || DEFAULT_PORT
  form.user = env.ssh_username || DEFAULT_USER
  form.password = env.ssh_password || ''
}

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
  if (!selectedEnvId.value && !form.host.trim()) return '请选择 FastGPT 环境'
  if (!form.password) return '该环境未记录 SSH 密码，请切到「多节点」模式手动填写'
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

// 历史注入列表对齐资源管理：本地分页 + 视口空白行填充，仅真实数据超高才滚动
const pg = useLocalPaging(history)
const pagedHistory = computed(() => pg.pageSlice(history.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedHistory.value.length),
  pg.pageSize,
)
watch(tableViewport, () => attachFillers())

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
  selectedEnvId.value = null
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
  if (!table.fastgptEnvOptions.length) table.loadOptions()
  view.value = 'form'
  monitorFormOpen.value = true
}

// 从列表行「更多操作 → 配置监控」打开：锁定该行环境并直接进入配置表单
watch(
  () => props.show,
  (s) => {
    if (!s) return
    loadHistory()
    if (props.lockedEnvId) {
      openNew()
      onSelectEnv(Number(props.lockedEnvId))
    } else {
      view.value = 'list'
      monitorFormOpen.value = false
    }
  },
)

function refreshMonitorList() {
  loadHistory()
  loadLLMOptions()
}

// 返回列表页
function backToList() {
  if (deploying.value && !deployDone.value) return
  monitorFormOpen.value = false
  if (view.value === 'form') {
    view.value = 'list'
    return
  }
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
  monitorFormOpen.value = true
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
    notifyError(err)
    return
  }
  const payload = buildPayload()
  deploying.value = true
  deployDone.value = false
  deploySuccess.value = false
  logs.value = [{ level: 'INFO', message: '正在启动监控注入...' }]
  view.value = 'log'
  monitorFormOpen.value = false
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
  monitorFormOpen.value = true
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
}, { immediate: true })

watch(monitorFormOpen, (isOpen) => {
  if (!isOpen && view.value === 'form') view.value = 'list'
})

onMounted(() => {
  loadHistory()
  loadLLMOptions()
})

</script>

<template>
  <div v-if="show" class="tool-panel">
      <div v-if="view === 'list' && !viewingHistory" class="toolbar">
        <Button size="sm" @click="openNew">＋ 新建注入</Button>
        <Button variant="outline" size="sm" @click="refreshMonitorList">刷新</Button>
      </div>

      <div :class="['monitor-body', { 'monitor-body-form': view === 'form' }]">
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
            <div class="monitor-result-note">登录账号：Grafana 用户名 admin / 密码 admin123；Prometheus 与 AI 监控助手无需登录。</div>
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="viewingHistory = null">关闭</Button>
          </div>
        </template>

        <!-- 历史注入记录列表（默认视图） -->
        <template v-else-if="view === 'list'">
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
            <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              <Table>
                <TableHeader class="sticky top-0 z-10">
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead class="font-semibold">节点</TableHead>
                    <TableHead class="w-[90px] font-semibold">端口</TableHead>
                    <TableHead class="w-[110px] font-semibold">用户名</TableHead>
                    <TableHead class="w-[180px] font-semibold">注入时间</TableHead>
                    <TableHead class="w-[90px] font-semibold">状态</TableHead>
                    <TableHead class="w-[260px] font-semibold">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="item in pagedHistory" :key="item.id">
                    <TableCell class="cell-mono">{{ nodeLabel(item) }}</TableCell>
                    <TableCell>{{ item.port }}</TableCell>
                    <TableCell>{{ item.user }}</TableCell>
                    <TableCell>{{ item.time }}</TableCell>
                    <TableCell>
                      <span :class="item.success ? 'status-success' : 'status-failed'">
                        {{ item.success ? '成功' : '失败' }}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div class="actions">
                        <button
                          type="button"
                          :disabled="!item.urls"
                          class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          @click="item.urls && viewUrls(item)"
                        >地址</button>
                        <button type="button" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary" @click="editHistory(item)">重新注入</button>
                        <button type="button" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500" @click="removeHistory(item)">删除</button>
                      </div>
                    </TableCell>
                  </TableRow>
                  <TableRow v-for="n in fillerRows" :key="'filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
                    <TableCell v-for="c in 6" :key="c" class="p-2" />
                  </TableRow>
                  <TableEmpty v-if="!pagedHistory.length" :colspan="6" class="table-empty-state text-sm text-muted-foreground">暂无历史注入记录，点击右上角「＋ 新建注入」开始</TableEmpty>
                </TableBody>
              </Table>
            </div>
          </div>
          <LocalPaginationBar :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />
        </template>

        <!-- 配置表单 -->
        <template v-else-if="view === 'form'">
          <Dialog v-model:open="monitorFormOpen">
            <DialogContent class="form-modal-content monitor-config-dialog">
              <DialogHeader>
                <DialogTitle>{{ viewingHistory ? '复用监控注入配置' : '新建监控注入' }}</DialogTitle>
                <DialogDescription class="sr-only">配置节点、访问地址和可选大模型，然后开始注入。</DialogDescription>
              </DialogHeader>
          <div :class="['form-sections', 'monitor-form-sections', { 'monitor-form-multi': form.mode === 'multi' }]">
          <section class="form-section monitor-form-section">
          <h4 class="form-section-title">注入模式与目标节点</h4>
          <div class="form-section-fields">
          <!-- 注入模式：默认单节点，与旧行为一致 -->
          <div class="form-group">
            <label>注入模式</label>
            <div class="mode-switch">
              <button type="button" :class="['mode-btn', { active: form.mode === 'single' }]" @click="switchMode('single')">单节点</button>
              <button type="button" :class="['mode-btn', { active: form.mode === 'multi' }]" @click="switchMode('multi')">多节点</button>
            </div>
          </div>

          <!-- 单节点模式：从已有 FastGPT 环境选择，自动带出连接信息 -->
          <template v-if="form.mode === 'single'">
            <div class="form-group span-full">
              <label>选择 FastGPT 环境 <span style="color:var(--danger)">*</span></label>
              <select
                class="env-select"
                :disabled="!!lockedEnvId"
                :value="selectedEnvId ?? ''"
                @change="onSelectEnv(($event.target as HTMLSelectElement).value ? Number(($event.target as HTMLSelectElement).value) : null)"
              >
                <option v-if="!lockedEnvId" value="">请选择要注入监控的环境</option>
                <option v-for="e in table.fastgptEnvOptions" :key="e.id" :value="e.id">
                  {{ e.env_ip }}{{ e.ssh_port ? ':' + e.ssh_port : '' }}
                </option>
              </select>
              <div v-if="lockedEnvId" class="node-hint">
                已锁定为当前行环境（{{ form.host }}），如需切换请从列表重新进入。
              </div>
              <div v-else-if="form.host" class="node-hint">
                连接信息已自动带出：{{ form.user }}@{{ form.host }}:{{ form.port }}（可在多节点模式下手动调整）
              </div>
              <div v-else class="node-hint">
                选择后会自动填充该环境的 IP / 端口 / 用户名 / 密码。
                需要自定义或多台机器时，切换到「多节点」模式。
              </div>
            </div>
          </template>

          <!-- 多节点模式：每个节点各带自己的端口 / 用户名 / 密码 -->
          <template v-else>
            <div class="form-group">
              <label>集群节点 <span style="color:var(--danger)">*</span></label>
              <div class="node-list">
                <div v-for="(n, i) in form.nodes" :key="i" class="node-row">
                  <span class="node-idx">{{ i + 1 }}</span>
                  <Input v-model="n.host" class="node-host" placeholder="节点 IP" />
                  <Input v-model="n.port" class="node-port" placeholder="22345" />
                  <Input v-model="n.user" class="node-user" placeholder="root" />
                  <Input v-model="n.password" class="node-pwd" type="password" placeholder="密码" />
                  <Button variant="ghost" type="button" class="btn-danger-text node-del" size="sm" :disabled="form.nodes.length <= 1" title="删除该节点" @click="removeNodeRow(i)">✕</Button>
                </div>
                <Button variant="outline" type="button" class="node-add" size="sm" @click="addNodeRow">＋ 添加节点</Button>
              </div>
              <div class="node-hint">
                第一行为入口节点（脚本在它上面执行 kubectl），其余节点仅在被需要时单独连接。
              </div>
            </div>

            <div class="form-group">
              <label>批量填充 <span class="label-optional">（可选）</span></label>
              <div class="bulk-row">
                <Input v-model="bulk.port" placeholder="端口" />
                <Input v-model="bulk.user" placeholder="用户名" />
                <Input v-model="bulk.password" type="password" placeholder="密码" />
                <Button variant="outline" type="button" size="sm" @click="applyBulkToAll">应用到全部</Button>
              </div>
            </div>
          </template>

          </div>
          </section>
          <section class="form-section monitor-form-section">
          <h4 class="form-section-title">访问地址与模型</h4>
          <div class="form-section-fields">
          <div class="form-group">
            <label>访问 IP <span class="label-optional">（可选）</span></label>
            <Input v-model="form.accessIp" placeholder="留空则用第一个节点" />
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
              <Button variant="outline" class="btn-probe" size="sm" :disabled="!form.llmModelId || probeLoading" @click="handleProbeLLM">
                {{ probeLoading ? '探测中...' : '探测' }}
              </Button>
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
          </div>
          </section>
          <DialogFooter class="monitor-form-footer">
            <Button variant="outline" @click="backToList">返回</Button>
            <Button @click="handleStart" :disabled="form.mode === 'multi' ? form.nodes.length === 0 : (!selectedEnvId && !form.host.trim())">开始注入</Button>
          </DialogFooter>
          </div>
            </DialogContent>
          </Dialog>
        </template>

        <!-- 部署日志回显 -->
        <template v-else-if="view === 'log'">
          <div class="deploy-log monitor-log" ref="logRef">
            <div v-for="(log, i) in logs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
              {{ log.message }}
            </div>
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="injectAgain" :disabled="!deployDone">再次注入</Button>
            <Button @click="backToList" :disabled="!deployDone">返回列表</Button>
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
            <div class="monitor-result-note">登录账号：Grafana 用户名 admin / 密码 admin123；Prometheus 与 AI 监控助手无需登录。（地址已保存到历史记录，密码不保存）</div>
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="injectAgain">再次注入</Button>
            <Button @click="backToList">完成</Button>
          </div>
        </template>
      </div>
    </div>
</template>

<style>
.monitor-config-dialog {
  width: min(1120px, calc(100vw - 32px)) !important;
  max-width: 1120px !important;
  max-height: calc(100dvh - 32px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 22px;
}

.monitor-config-dialog > [data-slot="dialog-header"] {
  padding-right: 32px;
}

.monitor-config-dialog .monitor-form-sections {
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  overflow-y: auto;
  max-height: calc(100dvh - 170px);
  padding: 2px;
}

.monitor-config-dialog .monitor-form-multi .monitor-form-section {
  grid-column: 1 / -1;
}

.monitor-config-dialog .monitor-form-section {
  align-content: start;
  padding: 14px;
}

.monitor-config-dialog .form-section-fields > .form-group {
  min-width: 0;
  margin: 0;
}

.monitor-config-dialog .form-section-fields label {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 500;
}

.monitor-config-dialog .form-section-fields input,
.monitor-config-dialog .form-section-fields select {
  min-height: 38px;
}

.monitor-config-dialog .form-section-fields > .form-group:has(.node-list),
.monitor-config-dialog .form-section-fields > .form-group:has(.bulk-row),
.monitor-config-dialog .form-section-fields > .form-group.span-full,
.monitor-config-dialog .form-section-fields > .monitor-form-tip {
  grid-column: 1 / -1;
}

.monitor-config-dialog .form-group:has(.node-list) {
  min-width: 0;
}

.monitor-config-dialog .form-group:has(.bulk-row) {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-secondary);
}

.monitor-config-dialog .node-row {
  display: grid;
  grid-template-columns: 24px minmax(190px, 1.7fr) minmax(100px, .75fr) minmax(130px, 1fr) minmax(170px, 1.4fr) 32px;
  gap: 10px;
  padding: 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-card);
}

@media (max-width: 1100px) and (min-width: 801px) {
  .monitor-config-dialog .node-row {
    grid-template-columns: 24px minmax(0, 1.6fr) minmax(80px, .8fr) minmax(100px, 1fr) minmax(120px, 1.3fr) 32px;
  }
}

.monitor-config-dialog .node-row input {
  min-width: 0;
}

.monitor-config-dialog .node-list {
  gap: 10px;
}

.monitor-config-dialog .bulk-row {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr auto;
  gap: 8px;
}

.monitor-config-dialog .node-add {
  margin-top: 2px;
}

.monitor-config-dialog .monitor-form-tip {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.monitor-config-dialog .node-hint {
  margin-top: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
}

.monitor-config-dialog .monitor-form-footer {
  position: sticky;
  bottom: 0;
  flex: none;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-card);
}

@media (max-width: 800px) {
  .monitor-config-dialog {
    overflow-y: auto;
    padding: 16px;
  }

  .monitor-config-dialog .monitor-form-sections {
    grid-template-columns: 1fr;
    max-height: calc(100dvh - 150px);
  }

  .monitor-config-dialog .node-row,
  .monitor-config-dialog .bulk-row {
    grid-template-columns: 1fr 1fr;
  }

  .monitor-config-dialog .node-idx,
  .monitor-config-dialog .node-del {
    display: none;
  }
}

/* 内容区：列为弹性列，使列表区域填满剩余高度 */
.monitor-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.monitor-body-form {
  overflow: visible;
}

/* 工具栏 + 表格（与「周期任务」「MOCK」页保持一致） */
.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 0;
}
/* 主列表外观统一交由平台全局样式（.tool-table-region + 原生 table 规则）接管，仅保留业务专属类 */
.cell-mono {
  font-family: var(--font-mono);
  font-weight: 600;
}
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: nowrap;
}
.status-success { color: var(--success); font-weight: 500; }
.status-failed { color: var(--danger); font-weight: 500; }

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
.env-select {
  width: 100%;
  height: 38px;
  padding: 0 10px;
  font-size: 13px;
  color: var(--text);
  background: var(--background);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  outline: none;
  transition: border-color 0.15s;
}
.env-select:focus {
  border-color: var(--primary);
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

/* ---- 多节点编辑器（布局由 .monitor-config-dialog 作用域内的 grid 规则决定） ---- */
.node-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.node-idx {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--text-secondary);
}
.node-del {
  align-self: center;
  padding: 4px 8px;
  line-height: 1;
}
.btn-danger-text {
  color: var(--danger);
}
.btn-danger-text:hover {
  border-color: var(--danger);
  color: var(--danger);
  background: rgba(239, 68, 68, 0.08);
}
.node-hint {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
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
