<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useAuthStore } from './stores/auth'
import { useThemeStore } from './stores/theme'
import { useTableStore } from './stores/table'
import { startDeploy as apiStartDeploy, startBelloDeploy as apiStartBelloDeploy, startAutoUpdate as apiStartAutoUpdate } from './api/deploy'
import type { LogEvent, TodoItem, BelloDeployForm } from './types'
import AppHeader from './components/AppHeader.vue'
import ToolsPanel from './components/ToolsPanel.vue'
import TabNav from './components/TabNav.vue'
import FilterBar from './components/FilterBar.vue'
import DataTable from './components/DataTable.vue'
import PaginationBar from './components/PaginationBar.vue'
import LoginModal from './components/LoginModal.vue'
import FormModal from './components/FormModal.vue'
import DeployModal from './components/DeployModal.vue'
import BelloDeployModal from './components/BelloDeployModal.vue'
import MonitorDeployModal from './components/MonitorDeployModal.vue'
import TodoModal from './components/TodoModal.vue'
import ChangePasswordModal from './components/ChangePasswordModal.vue'
import ModelConfigModal from './components/ModelConfigModal.vue'
import ScheduledTasksModal from './components/ScheduledTasksModal.vue'
import MockLLMModal from './components/MockLLMModal.vue'
import MockToolsModal from './components/MockToolsModal.vue'
import MockFilesModal from './components/MockFilesModal.vue'
import MockSitesModal from './components/MockSitesModal.vue'

const auth = useAuthStore()
useThemeStore()
const table = useTableStore()

// Modal visibility
const showLogin = ref(false)
const showForm = ref(false)
const showTodo = ref(false)
const showDeploy = ref(false)
const showBelloDeploy = ref(false)
const showMonitorDeploy = ref(false)
const showChangePassword = ref(false)
const showModelConfig = ref(false)
const showMockLLM = ref(false)
const showMockTools = ref(false)
const showMockFiles = ref(false)
const showMockSites = ref(false)
const showScheduledTasks = ref(false)
const editingId = ref<number | null>(null)
const form = reactive<Record<string, any>>({})

// Deploy state
const deploying = ref(false)
const deployDone = ref(false)
const deployLogs = ref<LogEvent[]>([])
const deployForm = reactive({
  belloUrl: '',
  host: '',
  port: '22345',
  user: 'root',
  password: 'adminsangfornetwork',
})

// Auto update form (for DeployModal auto mode)
const autoUpdateForm = reactive({
  host: '',
  branch: 'aipaas-develop-1.3.0',
  port: '22345',
  user: 'root',
  password: 'adminsangfornetwork',
})

// Bello deploy state
const belloDeploying = ref(false)
const belloDeployDone = ref(false)
const belloDeployLogs = ref<LogEvent[]>([])
const belloDeployAbortController = ref<AbortController | null>(null)
const belloDeployForm = reactive<BelloDeployForm>({
  hciId: null,
  targetIp: '',
  cpu: 12,
  memory: 24,
  vmaUrl: '',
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

// Form actions
function resetForm() {
  table.currentColumns.forEach((col) => { form[col.key] = '' })
}

function openAdd() {
  editingId.value = null
  resetForm()
  // Auto-fill creator/maintainer fields
  table.currentColumns.forEach((col) => {
    if (col.autoFill) {
      form[col.key] = auth.name
    }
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

async function handleSaveForm() {
  const ok = await table.saveForm(form, editingId.value)
  if (ok) showForm.value = false
}

// Deploy actions
function openDeploy() {
  if (!auth.loggedIn) { alert('请先登录'); return }
  deployLogs.value = []
  deploying.value = false
  deployDone.value = false
  showDeploy.value = true
}

function closeDeploy() {
  if (deploying.value && !deployDone.value) return
  showDeploy.value = false
}

async function handleStartDeploy() {
  deploying.value = true
  deployDone.value = false
  deployLogs.value = [{ level: 'INFO', message: '正在启动部署...' }]
  try {
    await apiStartDeploy(
      deployForm,
      (event) => { deployLogs.value.push(event) },
      () => { deployDone.value = true },
    )
  } catch {
    deployLogs.value.push({ level: 'ERROR', message: '网络错误，无法连接服务器' })
    deployDone.value = true
  }
}

async function handleStartAutoUpdate() {
  // 从 DeployModal 获取自动更新表单数据
  deploying.value = true
  deployDone.value = false
  deployLogs.value = [{ level: 'INFO', message: '正在启动自动更新...' }]
  try {
    await apiStartAutoUpdate(
      autoUpdateForm,
      (event) => { deployLogs.value.push(event) },
      () => { deployDone.value = true },
    )
  } catch {
    deployLogs.value.push({ level: 'ERROR', message: '网络错误，无法连接服务器' })
    deployDone.value = true
  }
}

// Bello deploy actions
function openBelloDeploy() {
  if (!auth.loggedIn) { alert('请先登录'); return }
  belloDeployLogs.value = []
  belloDeploying.value = false
  belloDeployDone.value = false
  belloDeployForm.hciId = null
  belloDeployForm.targetIp = ''
  belloDeployForm.cpu = 12
  belloDeployForm.memory = 24
  belloDeployForm.vmaUrl = ''
  table.loadOptions()
  showBelloDeploy.value = true
}

function closeBelloDeploy() {
  if (belloDeploying.value && !belloDeployDone.value) {
    alert('部署正在进行中，请前往 HCI 控制台手动删除已创建的虚拟机。')
    belloDeployAbortController.value?.abort()
  }
  showBelloDeploy.value = false
}

async function handleStartBelloDeploy() {
  belloDeploying.value = true
  belloDeployDone.value = false
  belloDeployLogs.value = [{ level: 'INFO', message: '正在启动部署...' }]
  belloDeployAbortController.value = new AbortController()
  try {
    await apiStartBelloDeploy(
      belloDeployForm,
      (event) => { belloDeployLogs.value.push(event) },
      () => { belloDeployDone.value = true },
      () => {
        table.switchTab('fastgpt_envs')
      },
      belloDeployAbortController.value.signal,
    )
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      const errMsg = e?.message || e?.toString() || '网络错误，无法连接服务器'
      belloDeployLogs.value.push({ level: 'ERROR', message: `错误: ${errMsg}` })
    }
    belloDeployDone.value = true
  }
}

// Monitor deploy actions
function openMonitorDeploy() {
  if (!auth.loggedIn) { alert('请先登录'); return }
  showMonitorDeploy.value = true
}

onMounted(() => {
  auth.checkAuth()
  table.fetchRows()
  table.loadOptions()
})
</script>

<template>
  <AppHeader
    @show-login="showLogin = true"
    @show-todo="showTodo = true"
    @show-change-password="showChangePassword = true"
  />

  <ToolsPanel
    @open-deploy="openDeploy"
    @open-bello-deploy="openBelloDeploy"
    @open-monitor-deploy="openMonitorDeploy"
    @open-model-config="showModelConfig = true"
    @open-scheduled-tasks="showScheduledTasks = true"
    @open-mock-llm="showMockLLM = true"
    @open-mock-tools="showMockTools = true"
    @open-mock-files="showMockFiles = true"
    @open-mock-sites="showMockSites = true"
  />

  <section class="tools-panel">
    <h2 class="tools-title">环境测试</h2>
    <div class="tools-grid">
      <button class="tool-card" disabled title="解析测试（开发中）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <circle cx="11" cy="15" r="2.5"/>
            <path d="M13 17l2.5 2.5"/>
          </svg>
        </span>
        <span class="tool-label">解析测试</span>
      </button>
    </div>
  </section>

  <section class="tools-panel">
    <h2 class="tools-title">环境信息</h2>
  </section>

  <TabNav />

  <main class="main">
    <FilterBar @open-add="openAdd" />
    <DataTable @edit="openEdit" />
    <PaginationBar />
  </main>

  <LoginModal v-model:show="showLogin" />

  <FormModal
    v-model:show="showForm"
    :editing-id="editingId"
    :form="form"
    @save="handleSaveForm"
  />

  <DeployModal
    v-model:show="showDeploy"
    :deploying="deploying"
    :deploy-done="deployDone"
    :deploy-logs="deployLogs"
    :deploy-form="deployForm"
    :auto-form="autoUpdateForm"
    @start="handleStartDeploy"
    @start-auto="handleStartAutoUpdate"
    @close="closeDeploy"
  />

  <BelloDeployModal
    v-model:show="showBelloDeploy"
    :deploying="belloDeploying"
    :deploy-done="belloDeployDone"
    :deploy-logs="belloDeployLogs"
    :deploy-form="belloDeployForm"
    @start="handleStartBelloDeploy"
    @close="closeBelloDeploy"
  />

  <MonitorDeployModal v-model:show="showMonitorDeploy" />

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

  <ModelConfigModal v-model:show="showModelConfig" />

  <ScheduledTasksModal v-model:show="showScheduledTasks" />

  <MockLLMModal v-model:show="showMockLLM" />

  <MockToolsModal v-model:show="showMockTools" />
  <MockFilesModal v-model:show="showMockFiles" />
  <MockSitesModal v-model:show="showMockSites" />
</template>
