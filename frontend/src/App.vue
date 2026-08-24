<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useAuthStore } from './stores/auth'
import { useThemeStore } from './stores/theme'
import { useTableStore } from './stores/table'
import { startDeploy as apiStartDeploy, startBelloDeploy as apiStartBelloDeploy } from './api/deploy'
import type { LogEvent, TodoItem, BelloDeployForm } from './types'
import AppHeader from './components/AppHeader.vue'
import ToolsPanel from './components/ToolsPanel.vue'
import TabNav from './components/TabNav.vue'
import FilterBar from './components/FilterBar.vue'
import DataTable from './components/DataTable.vue'
import PaginationBar from './components/PaginationBar.vue'
import DesktopsPanel from './components/DesktopsPanel.vue'
import ProvidersPanel from './components/ProvidersPanel.vue'
import LoginModal from './components/LoginModal.vue'
import FormModal from './components/FormModal.vue'
import DeployModal from './components/DeployModal.vue'
import BelloDeployModal from './components/BelloDeployModal.vue'
import MonitorDeployModal from './components/MonitorDeployModal.vue'
import TodoModal from './components/TodoModal.vue'
import ChangePasswordModal from './components/ChangePasswordModal.vue'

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

// Bello deploy state
const belloDeploying = ref(false)
const belloDeployDone = ref(false)
const belloDeployLogs = ref<LogEvent[]>([])
const belloDeployForm = reactive<BelloDeployForm>({
  hciId: null,
  targetIp: '',
  cpu: 12,
  memory: 24,
  vmaUrl: '',
  belloCode: '',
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
  belloDeployForm.belloCode = ''
  table.loadOptions()
  showBelloDeploy.value = true
}

function closeBelloDeploy() {
  if (belloDeploying.value && !belloDeployDone.value) return
  showBelloDeploy.value = false
}

async function handleStartBelloDeploy() {
  belloDeploying.value = true
  belloDeployDone.value = false
  belloDeployLogs.value = [{ level: 'INFO', message: '正在启动 Bello 部署...' }]
  try {
    await apiStartBelloDeploy(
      belloDeployForm,
      (event) => { belloDeployLogs.value.push(event) },
      () => { belloDeployDone.value = true },
    )
  } catch (e: any) {
    const errMsg = e?.message || e?.toString() || '网络错误，无法连接服务器'
    belloDeployLogs.value.push({ level: 'ERROR', message: `错误: ${errMsg}` })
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

  <ToolsPanel @open-deploy="openDeploy" @open-bello-deploy="openBelloDeploy" @open-monitor-deploy="openMonitorDeploy" />

  <section class="tools-panel">
    <h2 class="tools-title">环境信息</h2>
  </section>

  <TabNav />

  <main class="main">
    <ProvidersPanel v-if="table.activeTab === 'providers'" />
    <DesktopsPanel v-else-if="table.activeTab === 'desktops'" />
    <template v-else>
      <FilterBar @open-add="openAdd" />
      <DataTable @edit="openEdit" />
      <PaginationBar />
    </template>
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
    @start="handleStartDeploy"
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
</template>
