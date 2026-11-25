<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useThemeStore } from '../stores/theme'
import { useTableStore } from '../stores/table'
import { startDeploy as apiStartDeploy, startBelloDeploy as apiStartBelloDeploy, startAutoUpdate as apiStartAutoUpdate } from '../api/deploy'
import { refreshFastgptEnv } from '../api/probes'
import { fetchRows as apiFetchRows } from '../api/crud'
import { releaseEnv, toggleEnvPower } from '../api/env_power'
import { waitForTask } from '../api/tasks'
import type { TodoItem, BelloDeployForm } from '../types'
import { confirmAction, errorMessage, notifyError, notifyInfo, notifyLoading, notifySuccess } from '../utils/notify'
import { resourceTabs, findTool } from '../config/nav'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import AppHeader from './AppHeader.vue'
import AppSidebar from './AppSidebar.vue'
import FilterBar from './FilterBar.vue'
import DataTable from './DataTable.vue'
import PaginationBar from './PaginationBar.vue'
import LoginModal from './LoginModal.vue'
import FormModal from './FormModal.vue'
import RowDetailModal from './RowDetailModal.vue'
import DeployModal from './DeployModal.vue'
import BelloDeployModal from './BelloDeployModal.vue'
import MonitorDeployModal from './MonitorDeployModal.vue'
import TodoModal from './TodoModal.vue'
import ChangePasswordModal from './ChangePasswordModal.vue'
import TaskDock from './TaskDock.vue'
import ModelConfigModal from './ModelConfigModal.vue'
import ScheduledTasksModal from './ScheduledTasksModal.vue'
import UpdateEnvModal from './UpdateEnvModal.vue'
import EnvMonitorModal from './EnvMonitorModal.vue'
import EnvScheduleModal from './EnvScheduleModal.vue'
import EnvApplyLicenseModal from './EnvApplyLicenseModal.vue'
import MockLLMModal from './MockLLMModal.vue'
import MockToolsModal from './MockToolsModal.vue'
import MockFilesModal from './MockFilesModal.vue'
import MockSitesModal from './MockSitesModal.vue'
import MockLdapModal from './MockLdapModal.vue'
import MockDingtalkModal from './MockDingtalkModal.vue'
import MockSyncModal from './MockSyncModal.vue'
import MockOauth2Modal from './MockOauth2Modal.vue'
import ParseTestModal from './ParseTestModal.vue'
import I18nScanModal from './I18nScanModal.vue'
import KnowledgeBaseModal from './KnowledgeBaseModal.vue'
import DefectMcpModal from './DefectMcpModal.vue'
import KbMigrateModal from './KbMigrateModal.vue'
import CodeReviewModal from './CodeReviewModal.vue'
import PlatformSettingsModal from './PlatformSettingsModal.vue'
import FastgptImagesModal from './FastgptImagesModal.vue'
import VmaTrialModal from './VmaTrialModal.vue'

const auth = useAuthStore()
useThemeStore()
const table = useTableStore()

// 布局：响应式（窄屏侧边栏转抽屉）
const collapsed = ref(false)
const drawerShow = ref(false)
const isMobile = ref(window.innerWidth < 900)
function onResize() {
  isMobile.value = window.innerWidth < 900
}
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))

// 仍以浮层形式呈现的弹窗
const showLogin = ref(false)
const showForm = ref(false)
const showTodo = ref(false)
const showChangePassword = ref(false)
const editingId = ref<number | null>(null)
const form = reactive<Record<string, any>>({})

// 行详情弹窗
const showDetail = ref(false)
const detailRow = ref<Record<string, any> | null>(null)
function openDetail(row: Record<string, any>) {
  detailRow.value = row
  showDetail.value = true
}

// 右侧内容区视图：'' = 资源管理（表格视图）；其它值 = 对应工具面板
const activeTool = ref('')
const currentToolMeta = computed(() => findTool(activeTool.value))
const showDeploy = computed(() => activeTool.value === 'update')
const showBelloDeploy = computed(() => activeTool.value === 'bello-deploy')
const showMonitorDeploy = computed(() => activeTool.value === 'monitor-deploy')
const showModelConfig = computed(() => activeTool.value === 'model-config')
const showScheduledTasks = computed(() => activeTool.value === 'scheduled-tasks')
const showMockLLM = computed(() => activeTool.value === 'mock-llm')
const showMockTools = computed(() => activeTool.value === 'mock-tools')
const showMockFiles = computed(() => activeTool.value === 'mock-files')
const showMockSites = computed(() => activeTool.value === 'mock-sites')
const showMockLdap = computed(() => activeTool.value === 'mock-ldap')
const showMockDingtalk = computed(() => activeTool.value === 'mock-dingtalk')
const showMockWecomSync = computed(() => activeTool.value === 'mock-wecom-sync')
const showMockFeishuSync = computed(() => activeTool.value === 'mock-feishu-sync')
const showMockOauth2 = computed(() => activeTool.value === 'mock-oauth2')
const showParseTest = computed(() => activeTool.value === 'parse-test')
const showI18nScan = computed(() => activeTool.value === 'i18n-scan')
const showKnowledgeBase = computed(() => activeTool.value === 'knowledge-base')
const showDefectMcp = computed(() => activeTool.value === 'defect-mcp')
const showKbMigrate = computed(() => activeTool.value === 'kb-migrate')
const showCodeReview = computed(() => activeTool.value === 'code-review')
const showFastgptImages = computed(() => activeTool.value === 'fastgpt-images')
const showVmaTrial = computed(() => activeTool.value === 'vma-trial')
/** 平台设置是全局弹窗（右上角齿轮），不占用右侧内容区 */
const showPlatformSettings = ref(false)

// 表格类工具页：卡片与 FastGPT 环境页同高（填满视口、表体内部填充/滚动），其余工具页保持整页滚动
const FILL_VIEW_TOOLS = new Set([
  'i18n-scan', 'knowledge-base', 'defect-mcp', 'code-review', 'mock-ldap', 'mock-dingtalk',
  'mock-oauth2', 'mock-wecom-sync', 'mock-feishu-sync', 'scheduled-tasks',
  'monitor-deploy', 'mock-llm', 'mock-tools', 'mock-files', 'mock-sites', 'kb-migrate', 'fastgpt-images',
])
const fillView = computed(() => FILL_VIEW_TOOLS.has(activeTool.value))

// Deploy state
const deploying = ref(false)
const deployForm = reactive({
  belloUrl: '',
  host: '',
  port: '22345',
  user: 'root',
  password: 'adminsangfornetwork',
})

// Auto update form (for DeployModal auto mode)
// SSH 连接信息不在这里填：后端统一按「环境行 > 约定默认值」解析（见 api/deploy.ts）。
const autoUpdateForm = reactive({
  host: '',
  branch: 'release',
  port: '',
  user: '',
  password: '',
})

// Bello deploy state
const belloDeploying = ref(false)
const belloDeployForm = reactive<BelloDeployForm>({
  hciId: null,
  targetIp: '',
  cpu: 12,
  memory: 24,
  vmaUrl: '',
  vmaMode: 'auto',
  vmaChannel: 'release',
  registerResource: true,
  autoLicense: true,
})

// Todo state
const todos = ref<TodoItem[]>(JSON.parse(localStorage.getItem('todos') || '[]'))
const newTodo = ref('')

function saveTodos() {
  localStorage.setItem('todos', JSON.stringify(todos.value))
}

function addTodo() {
  if (newTodo.value.trim()) {
    todos.value.push({ text: newTodo.value, done: false })
    newTodo.value = ''
    saveTodos()
  }
}

function removeTodo(idx: number) {
  todos.value.splice(idx, 1)
  saveTodos()
}

const todoUndoneCount = computed(() => todos.value.filter((t) => !t.done).length)

// 侧边栏工具入口：直接切换右侧内容区（不再弹窗）
function openTool(key: string) {
  drawerShow.value = false
  const tool = findTool(key)
  if (!tool || tool.disabled) {
    notifyError('该功能暂未开放')
    return
  }
  if (key === 'bello-deploy' || key === 'update' || key === 'monitor-deploy' || key === 'i18n-scan' || key === 'knowledge-base' || key === 'defect-mcp' || key === 'code-review') {
    if (!requireLogin()) return
  }
  if (key === 'update') resetDeployState()
  if (key === 'bello-deploy') resetBelloDeployState()
  activeTool.value = key
}

function requireLogin(): boolean {
  if (!auth.loggedIn) {
    notifyError('请先登录')
    return false
  }
  return true
}

/** 右上角齿轮 / 代码 review 的「去配置」都落到这个全局弹窗 */
function openPlatformSettings() {
  if (!requireLogin()) return
  showPlatformSettings.value = true
}

// Form actions
function resetForm() {
  table.currentColumns.forEach((col) => { form[col.key] = '' })
}

function openAdd() {
  editingId.value = null
  resetForm()
  table.currentColumns.forEach((col) => {
    if (col.autoFill) form[col.key] = auth.name
    else if (col.defaultValue) form[col.key] = col.defaultValue
  })
  table.loadOptions()
  showForm.value = true
}

function openEdit(row: Record<string, any>) {
  editingId.value = row.id
  table.currentColumns.forEach((col) => { form[col.key] = row[col.key] ?? '' })
  table.loadOptions()
  showForm.value = true
}

// 列表操作列的「配置模型」：复用 FilterBar 的批量配置弹窗，并预选该行环境
const filterBarRef = ref<InstanceType<typeof FilterBar> | null>(null)
function openRowModelConfig(row: Record<string, any>) {
  filterBarRef.value?.openBatch(row.id)
}

// 列表操作列「更多操作」行级弹窗：更新环境 / 配置监控 / 配置升级定时任务 / 申请授权
// 均为锁定当前行环境的专用定制弹窗，创建内容自动同步到对应侧边栏面板。
const updateEnvShow = ref(false)
const updateEnvRow = ref<Record<string, any> | null>(null)
const envMonitorShow = ref(false)
const envMonitorRow = ref<Record<string, any> | null>(null)
const envScheduleShow = ref(false)
const envScheduleRow = ref<Record<string, any> | null>(null)
const applyLicenseShow = ref(false)
const applyLicenseRow = ref<Record<string, any> | null>(null)

function openRowUpdateEnv(row: Record<string, any>) {
  updateEnvRow.value = row
  updateEnvShow.value = true
}
// 行级「配置监控 / 配置升级定时任务」改为专用定制弹窗（锁定当前行环境），
// 创建内容分别写入 localStorage 监控历史 / 后端定时表，自动同步到对应面板。
function openRowMonitor(row: Record<string, any>) {
  envMonitorRow.value = row
  envMonitorShow.value = true
}
function openRowSchedule(row: Record<string, any>) {
  envScheduleRow.value = row
  envScheduleShow.value = true
}
// 行级「申请授权」：网关序号/设备信息 → 授权平台申请激活下载 → 导回 FastGPT
function openRowApplyLicense(row: Record<string, any>) {
  applyLicenseRow.value = row
  applyLicenseShow.value = true
}

// 行级「关机/开机」：后端按虚拟机当前电源状态自动取反（开机 ↔ 关机）
function handleEnvPower(row: Record<string, any>) {
  confirmAction(
    `确认对 ${row.env_ip} 执行「关机/开机」？\n\n系统会按该虚拟机当前电源状态自动开机或关机。`,
    async () => {
      const toastId = notifyLoading('正在连接 HCI 并执行电源操作…')
      try {
        const res = await toggleEnvPower(row.id)
        notifySuccess(res.message || '电源操作已执行', toastId)
        await table.fetchRows()
      } catch (e: any) {
        notifyError(errorMessage(e, '电源操作失败'), toastId)
      }
    },
    '电源操作确认',
  )
}

// 行级「释放环境」：关机 → 等待关闭 → 删除 HCI 虚拟机 → 移除资源记录
function handleReleaseEnv(row: Record<string, any>) {
  confirmAction(
    `确认释放环境 ${row.env_ip}？\n\n`
      + '将先在 HCI 上关机，等到该 IP ping 不通后再删除虚拟机，并从 FastGPT 列表移除该环境记录'
      + '（关联的升级定时任务也会一并清理）。\n'
      + '此操作不可恢复。',
    async () => {
      const toastId = notifyLoading('正在提交释放任务…')
      try {
        const started = await releaseEnv(row.id)
        notifySuccess(started.message || '释放任务已启动，进度见右下角「操作审计」面板', toastId)
        const task = await waitForTask(started.task_id)
        if (task.status === 'success') {
          notifySuccess('环境已释放')
          await table.fetchRows()
          await table.loadOptions()
        } else {
          notifyError(task.error || task.message || '释放环境失败')
        }
      } catch (e: any) {
        notifyError(errorMessage(e, '释放环境失败'), toastId)
      }
    },
    '释放环境确认',
  )
}

async function handleSaveForm() {
  const wasEditing = !!editingId.value
  const savedIp = String(form.env_ip || '').trim()
  const ok = await table.saveForm(form, editingId.value)
  if (ok) {
    showForm.value = false
    // FastGPT 新建/更新后即时探测一次（状态、模型/知识库/应用/索引数、Pod 版本）
    if (table.activeTab === 'fastgpt_envs' && savedIp) {
      refreshFastgptEnvAfterSave(savedIp, wasEditing)
    }
  }
}

async function refreshFastgptEnvAfterSave(envIp: string, wasEditing: boolean) {
  try {
    const rows = await apiFetchRows('fastgpt_envs') as Array<{ id: number; env_ip: string }>
    const row = rows.find((r) => String(r.env_ip || '').trim() === envIp)
    if (!row) return
    await refreshFastgptEnv(row.id)
    await table.fetchRows()
    notifySuccess(wasEditing ? '已保存，环境探测已更新' : '已新增，环境探测完成')
  } catch {
    notifyError('环境探测失败，可稍后在列表中查看状态')
  }
}

// Deploy actions
function resetDeployState() {
  deploying.value = false
}

function closeDeploy() {
  if (deploying.value) return
  activeTool.value = ''
}

async function handleStartDeploy() {
  // 后台任务：提交即返回，日志与进度统一在右下角「操作审计」里看，页面不再被日志流占住
  deploying.value = true
  try {
    await apiStartDeploy(deployForm)
    notifySuccess('更新任务已提交，进度和日志见右下角「操作审计」')
    resetDeployState()
    activeTool.value = ''
  } catch (e: any) {
    notifyError(e?.message || '网络错误，无法连接服务器')
    deploying.value = false
  }
}

async function handleStartAutoUpdate() {
  deploying.value = true
  try {
    await apiStartAutoUpdate(autoUpdateForm)
    notifySuccess('自动更新任务已提交，进度和日志见右下角「操作审计」')
    resetDeployState()
    activeTool.value = ''
  } catch (e: any) {
    notifyError(e?.message || '网络错误，无法连接服务器')
    deploying.value = false
  }
}

// Bello deploy actions
function resetBelloDeployState() {
  belloDeploying.value = false
  belloDeployForm.hciId = null
  belloDeployForm.targetIp = ''
  belloDeployForm.cpu = 12
  belloDeployForm.memory = 24
  belloDeployForm.vmaUrl = ''
  belloDeployForm.vmaMode = 'auto'
  belloDeployForm.vmaChannel = 'release'
  belloDeployForm.registerResource = true
  table.loadOptions()
}

function closeBelloDeploy() {
  // 部署已改为后台任务：关面板/刷新页面都不会中止，进度可在右下角「操作审计」查看
  if (belloDeploying.value) {
    notifyInfo('部署在后台继续执行，可在右下角「操作审计」面板查看进度')
  }
  activeTool.value = ''
}

async function handleStartBelloDeploy() {
  // 部署在后台跑：提交后立即关闭面板，完成后悄悄刷新列表
  belloDeploying.value = true
  try {
    const taskId = await apiStartBelloDeploy(belloDeployForm)
    notifySuccess('Bello 部署已提交，进度和日志见右下角「操作审计」')
    void waitForTask(taskId, undefined)
      .then((task) => {
        if (task.status !== 'success') {
          notifyError(task.error || 'Bello 部署失败，日志见右下角「操作审计」')
          return
        }
        table.fetchRows()
      })
      .catch(() => {})
    resetBelloDeployState()
    activeTool.value = ''
  } catch (e: any) {
    notifyError(e?.message || e?.toString() || '网络错误，无法连接服务器')
    belloDeploying.value = false
  }
}

function switchTab(key: any) {
  activeTool.value = ''
  table.switchTab(key)
  drawerShow.value = false
}

const currentTabMeta = computed(() => resourceTabs.find((t) => t.key === table.activeTab))

// 登录失效时统一提示并弹出登录框（列表接口要登录，缓存随之清掉避免登出后残留）
function onAuthExpired() {
  auth.markLoggedOut()
  table.clearRowsCache()
  notifyError('登录已过期，请重新登录')
  showLogin.value = true
}

onMounted(() => {
  // 资源管理已免登录（2026-11-06）：启动不再主动弹登录框，只确认一次登录态供右上角展示；
  // token 失效由 client 拦截器发 auth:expired 统一处理。其它工具入口仍各自 requireLogin。
  auth.checkAuth()
  // 首屏秒显本地缓存（若有），随后自动发起网络刷新；探测轮询照常
  table.switchTab(table.activeTab)
  table.loadOptions()
  table.startProbePolling()
  window.addEventListener('auth:expired', onAuthExpired)
})

onUnmounted(() => window.removeEventListener('auth:expired', onAuthExpired))
</script>

<template>
  <div class="flex h-screen min-h-0 flex-col">
    <header class="flex h-14 shrink-0 items-center border-b bg-card pl-4 pr-0 sm:pl-5">
      <AppHeader
        :todo-count="todoUndoneCount"
        :show-menu-btn="isMobile"
        @toggle-menu="drawerShow = true"
        @show-login="showLogin = true"
        @show-todo="showTodo = true"
        @show-change-password="showChangePassword = true"
        @open-platform-settings="openPlatformSettings"
      />
    </header>

    <div class="flex min-h-0 flex-1">
      <aside
        v-if="!isMobile"
        class="flex shrink-0 flex-col border-r bg-card transition-[width] duration-200"
        :class="collapsed ? 'w-16' : 'w-64'"
      >
        <div class="min-h-0 flex-1 overflow-y-auto">
          <AppSidebar
            :collapsed="collapsed"
            :active-tab="table.activeTab"
            :active-tool="activeTool"
            @switch-tab="switchTab"
            @open-tool="openTool"
          />
        </div>
        <button
          type="button"
          class="flex h-9 shrink-0 items-center justify-center border-t text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          :title="collapsed ? '展开侧边栏' : '收起侧边栏'"
          @click="collapsed = !collapsed"
        >
          <ChevronLeft v-if="!collapsed" class="size-4" />
          <ChevronRight v-else class="size-4" />
        </button>
      </aside>

      <main
        class="flex min-h-0 flex-1 flex-col overflow-hidden"
        :class="isMobile ? 'px-3 pt-4 pb-3' : 'px-6 pt-5 pb-5'"
      >
        <!-- 资源管理视图：数据表格 -->
        <template v-if="!activeTool">
          <div class="mb-3 shrink-0">
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="inline-flex items-center text-primary [&_svg]:size-5" v-html="currentTabMeta?.icon" />
              <h2 class="text-xl font-semibold tracking-[-0.2px]">{{ table.currentTabLabel }}</h2>
              <Badge variant="secondary" class="rounded-full">{{ table.filteredRows.length }} 条</Badge>
            </div>
            <div class="mt-0.5 text-[13px] text-muted-foreground">{{ currentTabMeta?.desc }}</div>
          </div>

          <!-- 固定视口高度：表格在卡片内部滚动，页面本身不再滚动 -->
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
            <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
              <FilterBar ref="filterBarRef" @open-add="openAdd" />
              <DataTable
                @edit="openEdit"
                @detail="openDetail"
                @configure-model="openRowModelConfig"
                @update-env="openRowUpdateEnv"
                @configure-monitor="openRowMonitor"
                @configure-schedule="openRowSchedule"
                @apply-license="openRowApplyLicense"
                @power-env="handleEnvPower"
                @release-env="handleReleaseEnv"
              />
              <PaginationBar />
            </div>
          </div>
        </template>

        <!-- 工具视图：直接切换右侧内容，不再弹窗 -->
        <template v-else>
          <div class="mb-3 shrink-0">
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="inline-flex items-center text-primary [&_svg]:size-5" v-html="currentToolMeta?.icon" />
              <h2 class="text-xl font-semibold tracking-[-0.2px]">{{ currentToolMeta?.label }}</h2>
            </div>
            <div class="mt-0.5 text-[13px] text-muted-foreground">{{ currentToolMeta?.desc }}</div>
          </div>

          <!-- 表格类工具页与 FastGPT 环境页同高：卡片填满视口、内部填充滚动；其余工具页保持整页滚动 -->
          <div
            class="min-h-0 flex-1 rounded-xl border bg-card text-card-foreground shadow-sm"
            :class="fillView ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'"
          >
            <div class="p-4 sm:p-5" :class="fillView ? 'flex min-h-0 flex-1 flex-col' : ''">
              <DeployModal
                :show="showDeploy"
                :deploying="deploying"
                :deploy-form="deployForm"
                :auto-form="autoUpdateForm"
                @start="handleStartDeploy"
                @start-auto="handleStartAutoUpdate"
                @close="closeDeploy"
              />
              <BelloDeployModal
                :show="showBelloDeploy"
                :deploying="belloDeploying"
                :deploy-form="belloDeployForm"
                @start="handleStartBelloDeploy"
                @close="closeBelloDeploy"
              />
              <MonitorDeployModal
                :show="showMonitorDeploy"
                @update:show="activeTool = ''"
              />
              <ModelConfigModal :show="showModelConfig" @update:show="activeTool = ''" />
              <ScheduledTasksModal
                :show="showScheduledTasks"
                @update:show="activeTool = ''"
              />
              <MockLLMModal :show="showMockLLM" @update:show="activeTool = ''" />
              <MockToolsModal :show="showMockTools" @update:show="activeTool = ''" />
              <MockFilesModal :show="showMockFiles" @update:show="activeTool = ''" />
              <MockSitesModal :show="showMockSites" @update:show="activeTool = ''" />
              <MockLdapModal :show="showMockLdap" @update:show="activeTool = ''" />
              <MockDingtalkModal :show="showMockDingtalk" @update:show="activeTool = ''" />
              <MockSyncModal :show="showMockWecomSync" provider="wecom" @update:show="activeTool = ''" />
              <MockSyncModal :show="showMockFeishuSync" provider="feishu" @update:show="activeTool = ''" />
              <MockOauth2Modal :show="showMockOauth2" @update:show="activeTool = ''" />
              <ParseTestModal :show="showParseTest" />
              <I18nScanModal :show="showI18nScan" @update:show="activeTool = ''" />
              <KnowledgeBaseModal :show="showKnowledgeBase" @update:show="activeTool = ''" />
              <DefectMcpModal :show="showDefectMcp" @update:show="activeTool = ''" />
              <KbMigrateModal :show="showKbMigrate" @update:show="activeTool = ''" />
              <CodeReviewModal :show="showCodeReview" />
              <FastgptImagesModal :show="showFastgptImages" />
              <VmaTrialModal :show="showVmaTrial" @update:show="activeTool = ''" />
            </div>
          </div>
        </template>
      </main>
    </div>

    <!-- 底部「操作审计」状态条：占位贴底，不再悬浮盖住表格 -->
    <TaskDock />
  </div>

  <!-- 平台设置：全局弹窗，右上角齿轮或代码 review 的「去配置」打开 -->
  <PlatformSettingsModal v-model:show="showPlatformSettings" />

  <!-- 窄屏：侧边导航以抽屉形式呈现 -->
  <Dialog v-model:open="drawerShow">
    <DialogContent
      class="top-0 left-0 flex h-full w-[268px] max-w-[80vw] translate-x-0 translate-y-0 flex-col gap-0 rounded-none rounded-r-xl p-0 sm:max-w-[80vw]"
    >
      <DialogHeader class="border-b px-4 py-3 text-left">
        <DialogTitle class="text-sm font-semibold">导航</DialogTitle>
      </DialogHeader>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <AppSidebar
          :collapsed="false"
          :active-tab="table.activeTab"
          :active-tool="activeTool"
          @switch-tab="switchTab"
          @open-tool="openTool"
        />
      </div>
    </DialogContent>
  </Dialog>

  <LoginModal v-model:show="showLogin" />

  <FormModal
    v-model:show="showForm"
    :editing-id="editingId"
    :form="form"
    @save="handleSaveForm"
  />

  <RowDetailModal v-model:show="showDetail" :row="detailRow" />

  <UpdateEnvModal v-model:show="updateEnvShow" :env="updateEnvRow" />
  
  <EnvMonitorModal v-model:show="envMonitorShow" :env="envMonitorRow" />
  
  <EnvScheduleModal v-model:show="envScheduleShow" :env="envScheduleRow" />

  <EnvApplyLicenseModal v-model:show="applyLicenseShow" :env="applyLicenseRow" />

  <TodoModal
    v-model:show="showTodo"
    :todos="todos"
    :new-todo="newTodo"
    @update:new-todo="newTodo = $event"
    @add="addTodo"
    @remove="removeTodo"
    @save="saveTodos"
  />

  <ChangePasswordModal v-model:show="showChangePassword" />
</template>
