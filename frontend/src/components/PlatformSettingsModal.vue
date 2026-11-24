<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Copy, RefreshCw, Trash2 } from 'lucide-vue-next'
import {
  createApiKey, deleteApiKey, detectPlatformAgent, getPlatformAgent,
  listApiKeys, updatePlatformAgent,
  type ApiKeyCreated, type ApiKeyItem,
} from '../api/platform'
import {
  getLicenseSettings, updateLicenseSettings,
} from '../api/license'
import type { ReviewAgentCandidate, ReviewAgentSettings } from '../api/code_review'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { confirmAction, errorMessage, notifyError, notifySuccess } from '../utils/notify'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const open = computed({
  get: () => props.show,
  set: (value: boolean) => emit('update:show', value),
})

/** 弹窗内的分组；后续平台能力继续往这里加 Tab，第一个 Tab 固定是 Agent 能力 + 开放 API */
const activeTab = ref('agent')
const AGENT_TOOLS = ['claude', 'csc']
const agent = ref<ReviewAgentSettings | null>(null)
const form = reactive({ tool: 'claude', executable: '', timeout_seconds: 1800 })
const error = ref('')
const saving = ref(false)
const detecting = ref(false)
const detect = ref<{
  candidates: ReviewAgentCandidate[]
  recommended: string
  searched: string[]
  login: { ok: boolean; detail: string }
} | null>(null)

const keys = ref<ApiKeyItem[]>([])
const newKeyName = ref('')
const creating = ref(false)
/** 明文只在创建响应里出现一次：展示到用户复制/关闭为止 */
const createdKey = ref<ApiKeyCreated | null>(null)

const platformLabel = computed(() => {
  const platform = agent.value?.platform || ''
  if (platform.startsWith('win')) return 'Windows'
  if (platform.startsWith('linux')) return 'Linux'
  if (platform === 'darwin') return 'macOS'
  return platform || '未知'
})
const pathPlaceholder = computed(() =>
  (agent.value?.platform || '').startsWith('win')
    ? 'C:\\Users\\<你>\\AppData\\Roaming\\npm\\claude.cmd'
    : '/usr/local/bin/claude')

const sampleCommand = computed(() => {
  const origin = window.location.origin
  return [
    `# 查询 agent 能力（check=true 会真跑一次登录态冒烟）`,
    `curl -H "X-API-Key: <你的密钥>" "${origin}/api/open/agent"`,
    '',
    `# 触发一次 review（config_id 来自 /api/open/review/configs）`,
    `curl -X POST -H "X-API-Key: <你的密钥>" -H "Content-Type: application/json" \\`,
    `  -d '{"config_id": 1}' "${origin}/api/open/review/tasks"`,
  ].join('\n')
})

async function loadAgent() {
  try {
    agent.value = await getPlatformAgent()
    form.tool = agent.value.tool || 'claude'
    form.executable = agent.value.executable || ''
    form.timeout_seconds = agent.value.timeout_seconds || 1800
  } catch (e: any) { error.value = errorMessage(e, '读取 agent 配置失败') }
}

async function loadKeys() {
  try { keys.value = await listApiKeys() } catch (e: any) { error.value = errorMessage(e, '读取 API Key 失败') }
}

// ---- 授权平台（SF-FastGPT 部署后授权）：HMAC 身份 + 申请默认参数 ----
const licSaving = ref(false)
const licForm = reactive({
  enabled: true,
  base_url: 'https://200.200.4.21:4431',
  platform_type: '',
  platform_key: '',
  session_cookie: '',
  product: 'SF-FastGPT',
  version: '1.0.3',
  customer: 'hlf',
  duration_months: 3,
  max_users: 'unlimited',
  max_apps: 'unlimited',
  max_datasets: 'unlimited',
  feature_sso: true,
  feature_pay: true,
  feature_custom_templates: true,
  feature_dataset_enhance: true,
  feature_batch_eval: true,
  feature_ha: true,
})
const FEATURE_FIELDS = [
  ['feature_sso', 'SSO'], ['feature_pay', '支付系统'],
  ['feature_custom_templates', '自定义模板和系统工具'], ['feature_dataset_enhance', '知识库增强'],
  ['feature_batch_eval', '批次评估'], ['feature_ha', '高可用'],
] as const

async function loadLicense() {
  try {
    const cfg = await getLicenseSettings()
    licForm.enabled = !!cfg.enabled
    licForm.base_url = cfg.base_url || licForm.base_url
    licForm.platform_type = cfg.platform_type || ''
    licForm.platform_key = cfg.platform_key || ''
    licForm.session_cookie = cfg.session_cookie || ''
    licForm.product = cfg.product || 'SF-FastGPT'
    licForm.version = cfg.version || '1.0.3'
    licForm.customer = cfg.customer || 'hlf'
    licForm.duration_months = cfg.duration_months || 3
    licForm.max_users = cfg.max_users || 'unlimited'
    licForm.max_apps = cfg.max_apps || 'unlimited'
    licForm.max_datasets = cfg.max_datasets || 'unlimited'
    licForm.feature_sso = !!cfg.feature_sso
    licForm.feature_pay = !!cfg.feature_pay
    licForm.feature_custom_templates = !!cfg.feature_custom_templates
    licForm.feature_dataset_enhance = !!cfg.feature_dataset_enhance
    licForm.feature_batch_eval = !!cfg.feature_batch_eval
    licForm.feature_ha = !!cfg.feature_ha
  } catch (e: any) { error.value = errorMessage(e, '读取授权平台配置失败') }
}

async function saveLicense() {
  if (licSaving.value) return
  licSaving.value = true
  error.value = ''
  try {
    await updateLicenseSettings({
      enabled: licForm.enabled ? 1 : 0,
      base_url: licForm.base_url.trim(),
      platform_type: licForm.platform_type.trim(),
      platform_key: licForm.platform_key.trim(),
      session_cookie: licForm.session_cookie.trim(),
      product: licForm.product.trim(),
      version: licForm.version.trim(),
      customer: licForm.customer.trim(),
      duration_months: Number(licForm.duration_months) || 3,
      max_users: licForm.max_users.trim() || 'unlimited',
      max_apps: licForm.max_apps.trim() || 'unlimited',
      max_datasets: licForm.max_datasets.trim() || 'unlimited',
      feature_sso: licForm.feature_sso ? 1 : 0,
      feature_pay: licForm.feature_pay ? 1 : 0,
      feature_custom_templates: licForm.feature_custom_templates ? 1 : 0,
      feature_dataset_enhance: licForm.feature_dataset_enhance ? 1 : 0,
      feature_batch_eval: licForm.feature_batch_eval ? 1 : 0,
      feature_ha: licForm.feature_ha ? 1 : 0,
    })
    notifySuccess('授权平台配置已保存（部署后自动授权与手动申请共用）')
  } catch (e: any) { error.value = errorMessage(e, '保存授权平台配置失败') } finally { licSaving.value = false }
}

async function refreshAll() {
  error.value = ''
  detect.value = null
  await Promise.all([loadAgent(), loadKeys(), loadLicense()])
}

function resetDetect() { detect.value = null }

watch(() => props.show, (visible) => {
  if (!visible) return
  activeTab.value = 'agent'
  createdKey.value = null
  refreshAll()
}, { immediate: true })

async function runDetect() {
  if (detecting.value) return
  detecting.value = true
  error.value = ''
  try {
    const out = await detectPlatformAgent(form.tool as 'claude' | 'csc')
    detect.value = {
      candidates: out.candidates, recommended: out.recommended,
      searched: out.searched, login: out.login,
    }
    if (out.recommended) {
      form.executable = out.recommended
      notifySuccess(out.login.ok ? `${form.tool} 可用，登录态正常` : `${form.tool} 已找到，但登录态不可用`)
    } else {
      notifyError(`未探测到可用的 ${form.tool}，可手动填写绝对路径`)
    }
  } catch (e: any) { error.value = errorMessage(e, '一键探测失败') } finally { detecting.value = false }
}

async function saveAgent() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    agent.value = await updatePlatformAgent({
      tool: form.tool as 'claude' | 'csc',
      executable: form.executable.trim(),
      timeout_seconds: Number(form.timeout_seconds) || 1800,
    })
    notifySuccess('agent 配置已保存（代码 review 与开放 API 同时生效）')
  } catch (e: any) { error.value = errorMessage(e, '保存 agent 配置失败') } finally { saving.value = false }
}

async function addKey() {
  const name = newKeyName.value.trim()
  if (!name || creating.value) return
  creating.value = true
  error.value = ''
  try {
    createdKey.value = await createApiKey(name)
    newKeyName.value = ''
    await loadKeys()
  } catch (e: any) { error.value = errorMessage(e, '创建 API Key 失败') } finally { creating.value = false }
}

function removeKey(row: ApiKeyItem) {
  confirmAction(`吊销「${row.name || row.prefix}」后，使用该密钥的外部调用会立即失效。确定吗？`, async () => {
    try {
      await deleteApiKey(row.id)
      keys.value = keys.value.filter((item) => item.id !== row.id)
      notifySuccess('API Key 已吊销')
    } catch (e: any) { error.value = errorMessage(e, '吊销 API Key 失败') }
  }, '吊销 API Key')
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    notifySuccess('已复制')
  } catch { notifyError('复制失败，请手动选中') }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-[960px]">
      <DialogHeader class="shrink-0 border-b px-5 py-4 text-left">
        <div class="flex items-start justify-between gap-3 pr-8">
          <div>
            <DialogTitle class="flex items-center gap-2 text-base">
              平台设置
              <Badge variant="outline">Agent 能力 · 开放 API</Badge>
            </DialogTitle>
            <DialogDescription class="mt-1 text-xs">
              这里的配置属于整个平台：代码 review 等内部功能直接使用，外部系统通过 API Key 调用 /api/open/* 时读到的是同一份。
            </DialogDescription>
          </div>
          <Button variant="outline" size="sm" class="shrink-0" @click="refreshAll">
            <RefreshCw class="mr-1 size-3.5" />刷新
          </Button>
        </div>
      </DialogHeader>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div v-if="error" class="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{{ error }}</div>

        <Tabs v-model="activeTab">
          <TabsList class="mb-4">
            <TabsTrigger value="agent">Agent 配置与 API Key</TabsTrigger>
            <TabsTrigger value="license">授权平台</TabsTrigger>
            <TabsTrigger value="usage">调用说明</TabsTrigger>
          </TabsList>

          <!-- Tab 1：Agent 能力 + 开放 API 密钥 -->
          <TabsContent value="agent" class="grid gap-4">
            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <div class="mb-3 flex items-center gap-2">
                <h4 class="text-sm font-semibold">Agent 配置</h4>
                <Badge variant="secondary">{{ platformLabel }} 主机</Badge>
                <span class="text-xs text-muted-foreground">Linux / Windows 使用同一套规则</span>
              </div>

              <div class="grid gap-4 md:grid-cols-2">
                <div class="grid gap-1.5">
                  <Label>工具</Label>
                  <Select :model-value="form.tool" @update:model-value="(v: any) => { form.tool = String(v); form.executable = ''; resetDetect() }">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="tool in AGENT_TOOLS" :key="tool" :value="tool">{{ tool }}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div class="grid gap-1.5">
                  <Label for="platform-agent-timeout">单次检视超时（秒）</Label>
                  <Input id="platform-agent-timeout" v-model.number="form.timeout_seconds" type="number" min="60" max="7200" class="w-40" />
                </div>
                <div class="grid gap-1.5 md:col-span-2">
                  <Label for="platform-agent-executable">CLI 可执行文件（留空 = 按命令名自动探测）</Label>
                  <div class="flex items-end gap-2">
                    <Input id="platform-agent-executable" v-model="form.executable" :placeholder="pathPlaceholder" class="font-mono" />
                    <Button variant="outline" class="shrink-0" :disabled="detecting" @click="runDetect">{{ detecting ? '探测中...' : '一键探测（含登录态）' }}</Button>
                  </div>
                  <p class="text-xs text-muted-foreground">
                    当前解析：<span class="font-mono">{{ agent?.detected_path || '未找到' }}</span>
                    · 登录态由本机 CLI 持有（claude login / csc auth login），平台不注入密钥
                  </p>
                </div>
              </div>

              <div v-if="detect" class="mt-3 rounded-lg border px-3 py-2 text-xs">
                <div class="mb-1 flex items-center gap-2">
                  <span class="font-medium">探测结果</span>
                  <Badge v-if="detect.recommended" :variant="detect.login.ok ? 'secondary' : 'destructive'">登录态 {{ detect.login.ok ? '正常' : '不可用' }}</Badge>
                </div>
                <div v-if="!detect.candidates.length" class="text-muted-foreground">没有找到可执行的 {{ form.tool }}，请确认已安装或手动填写路径。</div>
                <ul v-else class="grid gap-1">
                  <li v-for="item in detect.candidates" :key="item.path" class="flex items-start gap-2">
                    <Badge :variant="item.ok ? 'secondary' : 'destructive'">{{ item.ok ? item.version || '可用' : '不可用' }}</Badge>
                    <span class="min-w-0 break-all font-mono text-[11px]">{{ item.path }}<span class="ml-1 text-muted-foreground">（{{ item.source }}{{ item.error ? ' · ' + item.error : '' }}）</span></span>
                  </li>
                </ul>
                <pre v-if="detect.recommended && !detect.login.ok" class="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-destructive">{{ detect.login.detail }}</pre>
              </div>

              <div class="mt-4 flex items-center justify-between gap-3">
                <span class="text-xs text-muted-foreground">并发上限 {{ agent?.concurrency || '-' }}（同时最多拉起这么多 agent 子进程）</span>
                <Button :disabled="saving" @click="saveAgent">{{ saving ? '正在保存...' : '保存配置' }}</Button>
              </div>
            </section>

            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <div class="mb-1 flex flex-wrap items-center gap-2">
                <h4 class="text-sm font-semibold">开放 API Key</h4>
                <Badge variant="outline">外部系统调用 /api/open/*</Badge>
              </div>
              <p class="mb-3 text-xs text-muted-foreground">
                密钥只存哈希，明文仅在创建时显示一次；请求头用 <code class="font-mono">X-API-Key: abk_...</code> 或
                <code class="font-mono">Authorization: Bearer abk_...</code>。吊销后立即失效。
              </p>

              <div class="mb-3 flex flex-wrap items-end gap-2">
                <div class="grid gap-1.5">
                  <Label for="platform-key-name">名称（便于区分调用方）</Label>
                  <Input id="platform-key-name" v-model="newKeyName" maxlength="80" placeholder="如：CI 流水线" class="w-64" @keyup.enter="addKey" />
                </div>
                <Button :disabled="creating || !newKeyName.trim()" @click="addKey">{{ creating ? '创建中...' : '生成密钥' }}</Button>
              </div>

              <div v-if="createdKey" class="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs">
                <div class="mb-1 font-medium text-emerald-700">新密钥（只显示这一次，请立即保存）</div>
                <div class="flex items-center gap-2">
                  <code class="min-w-0 flex-1 break-all rounded bg-background px-2 py-1 font-mono">{{ createdKey.key }}</code>
                  <Button variant="outline" size="xs" @click="copyText(createdKey!.key)"><Copy class="mr-1 size-3.5" />复制</Button>
                  <Button variant="ghost" size="xs" @click="createdKey = null">关闭</Button>
                </div>
              </div>

              <div class="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>名称</TableHead>
                      <TableHead>前缀</TableHead>
                      <TableHead>创建人</TableHead>
                      <TableHead>创建时间</TableHead>
                      <TableHead>最近使用</TableHead>
                      <TableHead class="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow v-for="row in keys" :key="row.id">
                      <TableCell>{{ row.name || '-' }}</TableCell>
                      <TableCell class="font-mono text-xs">{{ row.prefix }}…</TableCell>
                      <TableCell>{{ row.creator || '-' }}</TableCell>
                      <TableCell class="text-xs text-muted-foreground">{{ (row.created_at || '').replace('T', ' ') }}</TableCell>
                      <TableCell class="text-xs text-muted-foreground">{{ row.last_used_at ? row.last_used_at.replace('T', ' ') : '从未使用' }}</TableCell>
                      <TableCell class="text-right">
                        <Button variant="ghost" size="xs" class="text-destructive" @click="removeKey(row)"><Trash2 class="mr-1 size-3.5" />吊销</Button>
                      </TableCell>
                    </TableRow>
                    <TableEmpty v-if="!keys.length" :colspan="6">还没有 API Key；外部系统调用前先在这里生成一个。</TableEmpty>
                  </TableBody>
                </Table>
              </div>
            </section>
          </TabsContent>

          <!-- Tab 2：SF-FastGPT 部署后授权的授权平台配置 -->
          <TabsContent value="license" class="grid gap-4">
            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <div class="mb-3 flex items-center gap-2">
                <h4 class="text-sm font-semibold">授权平台连接（HMAC 身份）</h4>
                <span class="text-xs text-muted-foreground">周期部署后自动授权与环境列表「申请授权」共用</span>
              </div>
              <div class="grid gap-4 md:grid-cols-2">
                <div class="grid gap-1.5">
                  <Label for="lic-base-url">平台地址</Label>
                  <Input id="lic-base-url" v-model="licForm.base_url" class="font-mono" placeholder="https://200.200.4.21:4431" />
                </div>
                <div class="flex items-center gap-2 pt-6">
                  <Switch :model-value="licForm.enabled" @update:model-value="(v: any) => (licForm.enabled = !!v)" />
                  <Label>启用部署后授权（关闭则自动流程跳过）</Label>
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-platform-type">platform_type（授权平台发放）</Label>
                  <Input id="lic-platform-type" v-model="licForm.platform_type" class="font-mono" placeholder="如 fastgpt_autotest" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-platform-key">platform_key（HMAC 密钥）</Label>
                  <Input id="lic-platform-key" v-model="licForm.platform_key" class="font-mono" placeholder="授权平台发放的密钥" />
                </div>
                <div class="grid gap-1.5 md:col-span-2">
                  <Label for="lic-session-cookie">临时会话 Cookie（lic_sid，HMAC 身份到位前用）</Label>
                  <Input id="lic-session-cookie" v-model="licForm.session_cookie" class="font-mono"
                         placeholder="从浏览器开发者工具复制 lic_sid 的值（或 lic_sid=xxx 整段）" />
                  <span class="text-xs text-muted-foreground">
                    HMAC 身份（platform_type/key）齐全时优先走 HMAC；否则用这里的会话走 Web 口。会话过期后重新复制粘贴即可。
                  </span>
                </div>
              </div>
            </section>

            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <h4 class="mb-3 text-sm font-semibold">申请默认参数</h4>
              <div class="grid gap-4 md:grid-cols-3">
                <div class="grid gap-1.5">
                  <Label for="lic-product">产品</Label>
                  <Input id="lic-product" v-model="licForm.product" class="font-mono" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-version">版本</Label>
                  <Input id="lic-version" v-model="licForm.version" class="font-mono" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-customer">客户信息</Label>
                  <Input id="lic-customer" v-model="licForm.customer" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-duration">授权有效期（月）</Label>
                  <Input id="lic-duration" v-model.number="licForm.duration_months" type="number" min="1" max="60" class="w-32" />
                  <span class="text-xs text-muted-foreground">申请当天起 N 个月；手动申请时可指定固定截止日期</span>
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-max-users">最大用户数</Label>
                  <Input id="lic-max-users" v-model="licForm.max_users" class="font-mono" placeholder="unlimited" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-max-apps">最大应用数</Label>
                  <Input id="lic-max-apps" v-model="licForm.max_apps" class="font-mono" placeholder="unlimited" />
                </div>
                <div class="grid gap-1.5">
                  <Label for="lic-max-datasets">最大知识库数量</Label>
                  <Input id="lic-max-datasets" v-model="licForm.max_datasets" class="font-mono" placeholder="unlimited" />
                </div>
              </div>
              <div class="mt-4 grid gap-3 sm:grid-cols-3">
                <label v-for="[key, label] in FEATURE_FIELDS" :key="key"
                       class="flex cursor-pointer items-center gap-2 text-sm">
                  <Switch :model-value="(licForm as any)[key]"
                          @update:model-value="(v: any) => ((licForm as any)[key] = !!v)" />
                  {{ label }}
                </label>
              </div>
              <div class="mt-4 flex justify-end">
                <Button :disabled="licSaving" @click="saveLicense">{{ licSaving ? '正在保存...' : '保存配置' }}</Button>
              </div>
            </section>
          </TabsContent>

          <!-- Tab 3：外部系统怎么调 -->
          <TabsContent value="usage" class="grid gap-4">
            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <h4 class="mb-2 text-sm font-semibold">鉴权方式</h4>
              <p class="text-xs text-muted-foreground">
                在「Agent 配置与 API Key」里生成的密钥只显示一次。请求头二选一：
                <code class="font-mono">X-API-Key: abk_...</code> 或
                <code class="font-mono">Authorization: Bearer abk_...</code>；吊销后立即 401。
              </p>
            </section>

            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <div class="mb-2 flex items-center justify-between">
                <h4 class="text-sm font-semibold">调用示例</h4>
                <Button variant="outline" size="xs" @click="copyText(sampleCommand)"><Copy class="mr-1 size-3.5" />复制</Button>
              </div>
              <pre class="overflow-auto rounded-lg bg-muted/40 p-3 font-mono text-[11px] leading-5">{{ sampleCommand }}</pre>
            </section>

            <section class="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
              <h4 class="mb-2 text-sm font-semibold">可用端点</h4>
              <ul class="grid gap-1.5 text-xs text-muted-foreground">
                <li>GET <code class="font-mono text-foreground">/api/open/agent</code>：查询当前 agent 配置；<code class="font-mono">check=true</code> 时附带登录态冒烟结果</li>
                <li>GET <code class="font-mono text-foreground">/api/open/review/configs</code>：列出可被外部触发的 review 任务</li>
                <li>POST <code class="font-mono text-foreground">/api/open/review/tasks</code>：按 <code class="font-mono">config_id</code> 或 <code class="font-mono">repo_name</code>+<code class="font-mono">branch</code> 建任务，可选 <code class="font-mono">run</code></li>
                <li>GET <code class="font-mono text-foreground">/api/open/review/tasks/{id}</code>：查任务状态与问题数</li>
              </ul>
            </section>
          </TabsContent>
        </Tabs>
      </div>
    </DialogContent>
  </Dialog>
</template>
