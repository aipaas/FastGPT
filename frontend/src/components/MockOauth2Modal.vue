<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import {
  createOAuth2Config,
  deleteOAuth2Config,
  getAllOAuth2Status,
  getOAuth2Data,
  listOAuth2Configs,
  startOAuth2Server,
  stopOAuth2Server,
  updateOAuth2Config,
  type OAuth2Config,
  type OAuth2Data,
  type OAuth2DataUser,
  type OAuth2Status,
} from '../api/mock_oauth2'
import { getFastGPTEnvOptions } from '../api/mock_ldap'
import { followTask, submitTask, type TaskLogEvent } from '../api/tasks'
import { confirmAction, errorMessage, notifyError, notifySuccess } from '../utils/notify'
import { copyText } from '../utils/clipboard'
import { useLocalPaging } from '../utils/localPaging'
import { useTableFillers } from '../utils/tableFillers'
import LocalPaginationBar from './LocalPaginationBar.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()

const DEFAULT_USERS = JSON.stringify([
  { username: 'qa-user', memberName: 'QA User', contact: 'qa-user@example.com', avatar: '' },
  { username: 'qa-user-2', memberName: 'QA User 2', contact: 'qa-user-2@example.com', avatar: '' },
], null, 2)

function emptyForm() {
  return {
    name: '',
    host: '0.0.0.0',
    port: 19007,
    description: '',
    keep_running: true,
    client_id: 'fastgpt-qa',
    client_secret: 'qa-secret',
    scope: 'openid profile email',
    token_ttl: 3600,
    code_ttl: 300,
    require_secret: true,
    default_user: 'qa-user',
    users_json: DEFAULT_USERS,
  }
}

const configs = ref<OAuth2Config[]>([])
const statusMap = ref<Record<string, OAuth2Status>>({})
const loading = ref(false)
const actionLoading = ref<Record<number, boolean>>({})

const pg = useLocalPaging(configs)
const pagedConfigs = computed(() => pg.pageSlice(configs.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedConfigs.value.length),
  pg.pageSize,
)
watch(tableViewport, () => attachFillers())

const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref(emptyForm())

// ── 数据 ──
const showData = ref(false)
const dataRow = ref<OAuth2Config | null>(null)
const dataLoading = ref(false)
const data = ref<OAuth2Data | null>(null)

// ── 一键对接 ──
const showApply = ref(false)
const applyRow = ref<OAuth2Config | null>(null)
const envOptions = ref<Array<{ id: number; env_ip: string }>>([])
const applyEnvId = ref<number | null>(null)
const applyRunning = ref(false)
const applyEntries = ref<Array<{ ts: string; level: string; message: string }>>([])
let applyAbort: AbortController | null = null

let pollTimer: ReturnType<typeof setInterval> | null = null

async function loadConfigs() {
  loading.value = true
  try {
    configs.value = await listOAuth2Configs()
  } catch (e: any) {
    notifyError(errorMessage(e, '加载 Mock OAuth2 配置失败'))
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    statusMap.value = await getAllOAuth2Status()
  } catch { /* 状态轮询失败不打断页面 */ }
}

function startPolling() {
  if (pollTimer) return
  refreshStatus()
  pollTimer = setInterval(refreshStatus, 3000)
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

function statusOf(row: OAuth2Config): OAuth2Status | undefined {
  return statusMap.value[String(row.id)]
}

function isRunning(row: OAuth2Config): boolean {
  return !!statusOf(row)?.running
}

const USERNAME_MAP = 'data.username'

function mockBase(row: OAuth2Config): string {
  const st = statusOf(row)
  if (st?.base_url) return st.base_url
  const host = row.host === '0.0.0.0' || row.host === '::' ? window.location.hostname : row.host
  return `http://${host}:${row.port}`
}

function paramUrl(row: OAuth2Config, path: string): string {
  return mockBase(row) + path
}

function canEdit(row: OAuth2Config): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

function openAdd() {
  editingId.value = null
  form.value = emptyForm()
  showForm.value = true
}

function openEdit(row: OAuth2Config) {
  editingId.value = row.id
  form.value = {
    name: row.name,
    host: row.host,
    port: row.port,
    description: row.description,
    keep_running: row.keep_running,
    client_id: row.client_id,
    client_secret: row.client_secret,
    scope: row.scope,
    token_ttl: row.token_ttl,
    code_ttl: row.code_ttl,
    require_secret: row.require_secret,
    default_user: row.default_user,
    users_json: row.users_json,
  }
  showForm.value = true
}

async function handleSave() {
  if (!form.value.name.trim()) { notifyError('请填写名称'); return }
  if (!form.value.host.trim()) { notifyError('请填写绑定 IP'); return }
  if (form.value.port < 1 || form.value.port > 65535) { notifyError('端口必须在 1-65535 之间'); return }
  try {
    const users = JSON.parse(form.value.users_json || '[]')
    if (!Array.isArray(users) || !users.length) throw new Error('必须是非空数组')
    for (const u of users) {
      if (!u || typeof u !== 'object' || !String(u.username || '').trim()) {
        throw new Error('每个用户必须有 username')
      }
    }
  } catch (e: any) {
    notifyError(`users_json 不合法：${e.message || e}`)
    return
  }
  try {
    const body = { ...form.value }
    if (editingId.value) await updateOAuth2Config(editingId.value, body)
    else await createOAuth2Config(body)
    showForm.value = false
    notifySuccess('保存成功')
    await loadConfigs()
    await refreshStatus()
  } catch (e: any) {
    notifyError(errorMessage(e, '保存失败'))
  }
}

function handleDelete(row: OAuth2Config) {
  confirmAction('确认删除此 Mock OAuth2 配置？', async () => {
    try {
      await deleteOAuth2Config(row.id)
      await loadConfigs()
      await refreshStatus()
    } catch (e: any) {
      notifyError(errorMessage(e, '删除失败'))
    }
  })
}

async function handleStart(row: OAuth2Config) {
  actionLoading.value[row.id] = true
  try {
    const st = await startOAuth2Server(row.id)
    if ((st as any).base_url) notifySuccess(`已启动：${(st as any).base_url}`)
    await refreshStatus()
  } catch (e: any) {
    notifyError(errorMessage(e, '启动失败'))
  } finally {
    actionLoading.value[row.id] = false
  }
}

async function handleStop(row: OAuth2Config) {
  actionLoading.value[row.id] = true
  try {
    await stopOAuth2Server(row.id)
    await refreshStatus()
  } catch (e: any) {
    notifyError(errorMessage(e, '停止失败'))
  } finally {
    actionLoading.value[row.id] = false
  }
}

// ── 数据 ──
async function openData(row: OAuth2Config) {
  dataRow.value = row
  data.value = null
  showData.value = true
  await loadData()
}

async function loadData() {
  if (!dataRow.value) return
  dataLoading.value = true
  try {
    data.value = await getOAuth2Data(dataRow.value.id)
  } catch (e: any) {
    notifyError(errorMessage(e, '读取数据失败'))
  } finally {
    dataLoading.value = false
  }
}

function openAuthorize(user: OAuth2DataUser) {
  if (user.authorize_url) window.open(user.authorize_url, '_blank', 'noopener')
}

const paramsText = computed(() => {
  const src = data.value?.fastgpt_sso_config || {}
  return Object.entries(src).map(([k, v]) => `${k}=${v}`).join('\n')
})

// ── 一键对接 ──
async function openApply(row: OAuth2Config) {
  applyRow.value = row
  applyEnvId.value = null
  applyEntries.value = []
  applyRunning.value = false
  showApply.value = true
  if (!envOptions.value.length) {
    try { envOptions.value = await getFastGPTEnvOptions() as Array<{ id: number; env_ip: string }> }
    catch { /* 环境列表读取失败时用户还能手动重试 */ }
  }
}

function closeApply() {
  applyAbort?.abort()
  applyAbort = null
  showApply.value = false
}

function levelClass(level: string) {
  if (level === 'ERROR') return 'text-red-400'
  if (level === 'WARNING') return 'text-amber-300'
  return 'text-slate-200'
}

async function submitApply() {
  if (!applyRow.value) return
  if (!applyEnvId.value) { notifyError('请选择目标 FastGPT 环境'); return }
  applyRunning.value = true
  applyEntries.value = []
  applyAbort = new AbortController()
  try {
    const taskId = await submitTask(
      `/mock-oauth2s/${applyRow.value.id}/apply-fastgpt-async`,
      { env_id: applyEnvId.value },
    )
    const task = await followTask(taskId, {
      signal: applyAbort.signal,
      onEvent: (e: TaskLogEvent) => {
        applyEntries.value.push({
          ts: String(e.ts || ''),
          level: String(e.level || 'INFO'),
          message: String(e.message || ''),
        })
      },
    })
    if (task.status === 'success' || task.status === 'partial') {
      notifySuccess('OAuth2 对接完成')
    } else {
      notifyError(task.error || task.message || '一键对接失败')
    }
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      notifyError(errorMessage(e, '一键对接失败'))
    }
  } finally {
    applyRunning.value = false
    applyAbort = null
  }
}

watch(() => props.show, (val) => {
  if (val) { loadConfigs(); startPolling() }
  else { stopPolling() }
}, { immediate: true })

onUnmounted(() => {
  stopPolling()
  applyAbort?.abort()
})
</script>

<template>
  <div v-if="visible" class="tool-panel">
    <div class="toolbar">
      <Button size="sm" @click="openAdd">新增配置</Button>
      <Button variant="outline" size="sm" @click="loadConfigs(); refreshStatus()">刷新</Button>
    </div>

    <template v-if="!loading">
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-auto overflow-y-auto">
          <Table class="min-w-[1500px]">
            <TableHeader class="sticky top-0 z-10">
              <TableRow class="bg-muted hover:bg-muted">
                <TableHead class="w-[160px] font-semibold">名称</TableHead>
                <TableHead class="w-[200px] font-semibold">授权 URL</TableHead>
                <TableHead class="w-[180px] font-semibold">Token URL</TableHead>
                <TableHead class="w-[180px] font-semibold">用户信息 URL</TableHead>
                <TableHead class="w-[100px] font-semibold">Client ID</TableHead>
                <TableHead class="w-[120px] font-semibold">用户名字段映射</TableHead>
                <TableHead class="w-[100px] font-semibold">状态</TableHead>
                <TableHead class="w-[80px] font-semibold">创建人</TableHead>
                <TableHead class="sticky right-0 z-20 w-[340px] border-l bg-muted font-semibold">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="row in pagedConfigs" :key="row.id">
                <TableCell><strong>{{ row.name || '-' }}</strong></TableCell>
                <TableCell class="mono">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="max-w-[170px] truncate" :title="paramUrl(row, '/oauth/authorize')">{{ paramUrl(row, '/oauth/authorize') }}</span>
                    <button type="button" class="shrink-0 rounded border px-1 text-xs text-muted-foreground hover:border-primary hover:text-primary" title="复制" @click="copyText(paramUrl(row, '/oauth/authorize'), '授权 URL ')">⧉</button>
                  </div>
                </TableCell>
                <TableCell class="mono">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="max-w-[150px] truncate" :title="paramUrl(row, '/oauth/token')">{{ paramUrl(row, '/oauth/token') }}</span>
                    <button type="button" class="shrink-0 rounded border px-1 text-xs text-muted-foreground hover:border-primary hover:text-primary" title="复制" @click="copyText(paramUrl(row, '/oauth/token'), 'Token URL ')">⧉</button>
                  </div>
                </TableCell>
                <TableCell class="mono">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="max-w-[150px] truncate" :title="paramUrl(row, '/oauth/userinfo')">{{ paramUrl(row, '/oauth/userinfo') }}</span>
                    <button type="button" class="shrink-0 rounded border px-1 text-xs text-muted-foreground hover:border-primary hover:text-primary" title="复制" @click="copyText(paramUrl(row, '/oauth/userinfo'), '用户信息 URL ')">⧉</button>
                  </div>
                </TableCell>
                <TableCell class="mono">
                  <div class="flex items-center gap-1">
                    <span>{{ row.client_id }}</span>
                    <button type="button" class="shrink-0 rounded border px-1 text-xs text-muted-foreground hover:border-primary hover:text-primary" title="复制" @click="copyText(row.client_id, 'Client ID ')">⧉</button>
                  </div>
                </TableCell>
                <TableCell class="mono">
                  <div class="flex items-center gap-1">
                    <span>{{ USERNAME_MAP }}</span>
                    <button type="button" class="shrink-0 rounded border px-1 text-xs text-muted-foreground hover:border-primary hover:text-primary" title="复制" @click="copyText(USERNAME_MAP, '用户名字段映射 ')">⧉</button>
                  </div>
                </TableCell>
                <TableCell>
                  <span v-if="isRunning(row)" class="badge badge-running">
                    运行中 <span class="pid">PID {{ statusOf(row)?.pid }}</span>
                  </span>
                  <span v-else class="badge badge-stopped">已停止</span>
                </TableCell>
                <TableCell>{{ row.creator || '-' }}</TableCell>
                <TableCell class="sticky right-0 z-10 border-l bg-background">
                  <div class="flex flex-nowrap gap-1.5">
                    <Button
                      v-if="!isRunning(row)"
                      size="xs"
                      class="bg-green-600 text-white hover:bg-green-700"
                      :disabled="actionLoading[row.id]"
                      @click="handleStart(row)"
                    >启动</Button>
                    <Button
                      v-else
                      variant="destructive"
                      size="xs"
                      :disabled="actionLoading[row.id]"
                      @click="handleStop(row)"
                    >停止</Button>
                    <Button variant="outline" size="xs" :disabled="!canEdit(row)" @click="openEdit(row)">编辑</Button>
                    <Button variant="outline" size="xs" @click="openData(row)">数据</Button>
                    <Button
                      size="xs"
                      class="bg-violet-600 text-white hover:bg-violet-700"
                      :disabled="!isRunning(row)"
                      :title="isRunning(row) ? '把 OAuth2 参数一键写进 FastGPT SSO' : '实例未运行，无法对接'"
                      @click="openApply(row)"
                    >一键对接</Button>
                    <Button
                      variant="outline" size="xs"
                      class="hover:border-red-500 hover:text-red-500"
                      :disabled="!canEdit(row)"
                      @click="handleDelete(row)"
                    >删除</Button>
                  </div>
                </TableCell>
              </TableRow>
              <TableRow
                v-for="n in fillerRows" :key="'oauth2-filler-' + n"
                data-fill="1" class="pointer-events-none"
                :style="{ height: fillerRowH + 'px' }" aria-hidden="true"
              >
                <TableCell v-for="c in 9" :key="c" class="p-2" />
              </TableRow>
              <TableEmpty v-if="!pagedConfigs.length" :colspan="9" class="table-empty-state text-sm text-muted-foreground">
                暂无配置，点击「新增配置」创建
              </TableEmpty>
            </TableBody>
          </Table>
        </div>
      </div>
      <LocalPaginationBar
        :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value"
        @update:page="pg.setPage" @update:page-size="pg.setPageSize"
      />
    </template>
    <div v-else class="loading">加载中...</div>

    <!-- 新增 / 编辑 -->
    <Dialog v-model:open="showForm">
      <DialogContent class="max-h-[92vh] overflow-y-auto sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑 Mock OAuth2 配置' : '新增 Mock OAuth2 配置' }}</DialogTitle>
          <DialogDescription class="sr-only">Mock OAuth2 配置表单</DialogDescription>
        </DialogHeader>

        <div class="grid gap-4 py-2">
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1.5">
              <Label>名称 <span class="text-destructive">*</span></Label>
              <Input v-model="form.name" placeholder="如：SSO 登录 mock" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>绑定 IP <span class="text-destructive">*</span></Label>
              <Input v-model="form.host" placeholder="0.0.0.0" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>端口 <span class="text-destructive">*</span></Label>
              <Input :model-value="String(form.port)" type="number" min="1" max="65535"
                     @update:model-value="(v: any) => (form.port = Number(v) || 0)" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>默认用户</Label>
              <Input v-model="form.default_user" placeholder="qa-user" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Client ID</Label>
              <Input v-model="form.client_id" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Client Secret</Label>
              <Input v-model="form.client_secret" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Scope</Label>
              <Input v-model="form.scope" placeholder="openid profile email" />
            </div>
            <div class="flex flex-col gap-1.5">
              <Label>Token 有效期（秒）</Label>
              <Input :model-value="String(form.token_ttl)" type="number" min="1"
                     @update:model-value="(v: any) => (form.token_ttl = Number(v) || 0)" />
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>Mock 用户（JSON 数组）</Label>
            <Textarea v-model="form.users_json" :rows="8" class="font-mono text-xs" />
            <p class="text-xs text-muted-foreground">
              每项至少包含 username；可选 memberName / contact / avatar。
              授权 URL 追加 &amp;user=&lt;username&gt; 可切换本次登录用户。
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-5">
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
              <Checkbox v-model="form.require_secret" />
              <span>token 交换校验 client_secret</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2 text-sm select-none">
              <Checkbox v-model="form.keep_running" />
              <span>保活（后端重启后自动拉起）</span>
            </label>
          </div>

          <div class="flex flex-col gap-1.5">
            <Label>备注</Label>
            <Textarea v-model="form.description" :rows="2" placeholder="用途说明，便于团队区分实例" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="showForm = false">取消</Button>
          <Button @click="handleSave">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 数据 -->
    <Dialog v-model:open="showData">
      <DialogContent class="max-h-[92vh] overflow-y-auto sm:max-w-[980px]">
        <DialogHeader>
          <DialogTitle>数据 — {{ dataRow?.name }}</DialogTitle>
          <DialogDescription>
            Mock 用户、OAuth2 端点、FastGPT 核心参数与实例调用留痕。
          </DialogDescription>
        </DialogHeader>

        <div v-if="dataLoading" class="py-6 text-sm text-muted-foreground">读取中...</div>
        <div v-else-if="data" class="flex flex-col gap-4">
          <Alert v-if="!data.running">
            <AlertDescription>实例未运行：下面的参数仍可查看，启动后才有实时调用日志。</AlertDescription>
          </Alert>

          <div class="rounded-lg border p-3 text-sm">
            <div class="mb-2 font-semibold">实例</div>
            <div class="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
              <div>Base URL：<code>{{ data.instance.base_url }}</code></div>
              <div>Client ID：<code>{{ data.instance.client_id }}</code></div>
              <div>默认用户：<code>{{ data.instance.default_user }}</code></div>
              <div>校验 secret：{{ data.instance.require_secret ? '是' : '否' }}</div>
              <div>Scope：<code>{{ data.instance.scope }}</code></div>
              <div>Token / Code TTL：{{ data.instance.token_ttl }}s / {{ data.instance.code_ttl }}s</div>
            </div>
          </div>

          <div class="rounded-lg border">
            <div class="border-b px-3 py-2 text-sm font-semibold">Mock 用户</div>
            <Table>
              <TableHeader>
                <TableRow class="bg-muted hover:bg-muted">
                  <TableHead>用户名</TableHead>
                  <TableHead>成员名</TableHead>
                  <TableHead>联系方式</TableHead>
                  <TableHead class="w-[120px]">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="u in data.users" :key="u.username">
                  <TableCell class="mono">{{ u.username }}</TableCell>
                  <TableCell>{{ u.memberName || u.name || '-' }}</TableCell>
                  <TableCell>{{ u.contact || u.email || '-' }}</TableCell>
                  <TableCell>
                    <Button size="xs" variant="outline" @click="openAuthorize(u)">打开授权页</Button>
                  </TableCell>
                </TableRow>
                <TableEmpty v-if="!data.users.length" :colspan="4">暂无用户</TableEmpty>
              </TableBody>
            </Table>
          </div>

          <div class="rounded-lg border p-3 text-sm">
            <div class="mb-2 flex items-center justify-between">
              <span class="font-semibold">FastGPT 核心参数（6 项）</span>
              <Button size="sm" variant="outline" @click="copyText(paramsText, '核心参数')">复制全部</Button>
            </div>
            <pre class="max-h-48 overflow-auto bg-muted/40 p-3 text-xs"><code>{{ paramsText }}</code></pre>
            <div class="mt-2 flex items-center gap-2">
              <span class="text-xs text-muted-foreground">参数端点</span>
              <code class="min-w-0 flex-1 break-all text-xs">{{ data.endpoints.params }}</code>
              <Button size="sm" variant="outline" @click="copyText(data.endpoints.params, '参数端点')">复制</Button>
            </div>
          </div>

          <div class="rounded-lg border">
            <div class="flex items-center justify-between border-b px-3 py-2">
              <span class="text-sm font-semibold">调用留痕</span>
              <Button size="xs" variant="secondary" @click="loadData">刷新</Button>
            </div>
            <div class="max-h-[300px] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow class="bg-muted hover:bg-muted">
                    <TableHead>时间</TableHead>
                    <TableHead>方法</TableHead>
                    <TableHead>路径</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>用户</TableHead>
                    <TableHead>耗时</TableHead>
                    <TableHead>说明</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="(e, i) in (data.log.entries || []).slice().reverse()" :key="i">
                    <TableCell class="whitespace-nowrap text-xs">{{ e.ts }}</TableCell>
                    <TableCell class="mono">{{ e.method }}</TableCell>
                    <TableCell class="mono text-xs">{{ e.path }}</TableCell>
                    <TableCell>{{ e.status }}</TableCell>
                    <TableCell>{{ e.user || '-' }}</TableCell>
                    <TableCell>{{ e.duration_ms }}ms</TableCell>
                    <TableCell class="text-xs">{{ e.note || '-' }}</TableCell>
                  </TableRow>
                  <TableEmpty v-if="!data.log.entries?.length" :colspan="7">暂无调用记录</TableEmpty>
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 一键对接 -->
    <Dialog v-model:open="showApply">
      <DialogContent class="max-h-[92vh] overflow-y-auto sm:max-w-[880px]">
        <DialogHeader>
          <DialogTitle>一键对接 FastGPT — {{ applyRow?.name }}</DialogTitle>
          <DialogDescription>
            平台会把 OAUTH2_* 参数写进目标环境的 fastgpt-sso（helm upgrade），并给 fastgpt-pro 注入
            EXTERNAL_USER_SYSTEM_*，全程日志在下方实时输出。
          </DialogDescription>
        </DialogHeader>

        <div class="flex flex-col gap-3.5">
          <div class="flex flex-col gap-1.5">
            <Label>目标 FastGPT 环境 <span class="text-destructive">*</span></Label>
            <Select
              :model-value="applyEnvId == null ? '' : String(applyEnvId)"
              @update:model-value="(v: any) => (applyEnvId = Number(v))"
            >
              <SelectTrigger><SelectValue placeholder="选择要对接的环境" /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="e in envOptions" :key="e.id" :value="String(e.id)">
                  {{ e.env_ip }}
                </SelectItem>
              </SelectContent>
            </Select>
            <p class="text-xs text-muted-foreground">
              默认写入命名空间 default；目标环境需已跑过平台部署/更新（存在 /tmp/fastgpt-artifacts）。
            </p>
          </div>

          <div class="rounded-lg border">
            <div class="flex items-center justify-between border-b px-3 py-2">
              <span class="text-sm font-medium">对接日志</span>
              <Button size="xs" variant="secondary" :disabled="applyRunning" @click="submitApply">
                {{ applyRunning ? '对接中…' : '立即对接' }}
              </Button>
            </div>
            <div class="max-h-[320px] min-h-[140px] overflow-auto bg-slate-950/95 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
              <div v-if="!applyEntries.length" class="text-slate-500">等待任务启动…</div>
              <div v-for="(e, i) in applyEntries" :key="i" :class="levelClass(e.level)">
                <span class="text-slate-500">{{ e.ts.slice(11, 19) }}</span>
                {{ e.message }}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="closeApply">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
