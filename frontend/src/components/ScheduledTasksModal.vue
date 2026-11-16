<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, nextTick  } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import type { LogEvent } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { confirmAction, notifyError } from '../utils/notify'
import { useTableFillers } from '../utils/tableFillers'
import { FASTGPT_CHANNELS, fastgptChannelLabel, normalizeFastgptChannel } from '../utils/fastgptChannel'
import { useLocalPaging } from '../utils/localPaging'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import LocalPaginationBar from './LocalPaginationBar.vue'

const props = defineProps<{ show: boolean; lockedEnvIp?: string }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()



const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const auth = useAuthStore()
const table = useTableStore()

// 定时更新配置列表
interface ScheduleConfig {
  id: number
  env_ip: string
  enabled: number
  cron_hour: number
  cron_minute: number
  branch: string
  last_run_time: string
  last_run_status: string
  creator: string
  remark: string
}
const configs = ref<ScheduleConfig[]>([])
const loading = ref(false)

// 从列表行「配置升级定时任务」进入时锁定环境：仅展示该环境的定时配置
const filteredConfigs = computed(() =>
  props.lockedEnvIp
    ? configs.value.filter((c) => c.env_ip === props.lockedEnvIp)
    : configs.value,
)

// 主表对齐资源管理：本地分页（默认每页 20）+ 视口空白行填充，仅真实数据超高才滚动
const pg = useLocalPaging(filteredConfigs)
const pagedConfigs = computed(() => pg.pageSlice(filteredConfigs.value))
const tableViewport = ref<HTMLElement | null>(null)
const { fillers: fillerRows, rowHeight: fillerRowH, attach: attachFillers } = useTableFillers(
  tableViewport,
  computed(() => pagedConfigs.value.length),
  pg.pageSize,
)
watch(tableViewport, () => attachFillers())
let refreshTimer: ReturnType<typeof setInterval> | null = null

// 编辑表单
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = ref({
  env_ip: '',
  cron_hour: 3,
  cron_minute: 0,
  branch: 'release',
  remark: '',
})

// 更新日志弹窗
const showUpdateLog = ref(false)
const updateLogs = ref<LogEvent[]>([])
const updateDone = ref(false)
const updatingEnvIp = ref('')
const logRef = ref<HTMLElement | null>(null)

// 加载配置列表
async function loadConfigs() {
  loading.value = true
  try {
    const token = localStorage.getItem('token')
    const res = await fetch('/api/fastgpt_auto_update_configs', {
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })
    if (res.ok) {
      configs.value = await res.json()
    }
  } finally {
    loading.value = false
  }
}

// 打开新增表单
function openAdd() {
  editingId.value = null
  form.value = {
    env_ip: props.lockedEnvIp || '',
    cron_hour: 3,
    cron_minute: 0,
    branch: 'release',
    remark: '',
  }
  table.loadOptions()
  showForm.value = true
}

// 打开编辑表单
function openEdit(row: ScheduleConfig) {
  editingId.value = row.id
  form.value = {
    env_ip: row.env_ip,
    cron_hour: row.cron_hour,
    cron_minute: row.cron_minute,
    branch: normalizeFastgptChannel(row.branch),
    remark: row.remark,
  }
  table.loadOptions()
  showForm.value = true
}

// 保存配置
async function handleSave() {
  const token = localStorage.getItem('token')
  const url = editingId.value
    ? `/api/fastgpt_auto_update_configs/${editingId.value}`
    : '/api/fastgpt_auto_update_configs'
  const method = editingId.value ? 'PUT' : 'POST'

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token || ''}`
      },
      body: JSON.stringify(form.value)
    })
    if (res.ok) {
      showForm.value = false
      loadConfigs()
    } else {
      const data = await res.json().catch(() => ({}))
      notifyError(data.detail || '保存失败')
    }
  } catch (e: any) {
    notifyError(e.message || '保存失败')
  }
}

// 删除配置
async function handleDelete(id: number) {
  confirmAction('确认删除此配置？', async () => {
    const token = localStorage.getItem('token')
    try {
      const res = await fetch(`/api/fastgpt_auto_update_configs/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token || ''}` }
      })
      if (res.ok) {
        loadConfigs()
      }
    } catch (e: any) {
      notifyError(e.message || '删除失败')
    }
  })
}

// 切换启用状态
async function toggleEnabled(row: ScheduleConfig) {
  const token = localStorage.getItem('token')
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/toggle?enabled=${row.enabled ? 'false' : 'true'}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })
    if (res.ok) {
      loadConfigs()
    }
  } catch (e: any) {
    notifyError(e.message || '操作失败')
  }
}

// 立即执行更新
function runNow(row: ScheduleConfig) {
  confirmAction(`确认立即更新环境 ${row.env_ip}？`, () => doRunNow(row))
}

async function doRunNow(row: ScheduleConfig) {
  updateLogs.value = []
  updateDone.value = false
  updatingEnvIp.value = row.env_ip
  showUpdateLog.value = true

  const token = localStorage.getItem('token')
  try {
    const res = await fetch(`/api/fastgpt_auto_update_configs/${row.id}/run-now`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token || ''}` }
    })

    if (!res.ok) {
      updateLogs.value.push({ level: 'ERROR', message: '请求失败' })
      updateDone.value = true
      return
    }

    const reader = res.body?.getReader()
    const decoder = new TextDecoder()

    if (!reader) {
      updateLogs.value.push({ level: 'ERROR', message: '无法读取响应流' })
      updateDone.value = true
      return
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const text = decoder.decode(value)
      const lines = text.split('\n')

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const event = JSON.parse(line.slice(6))
            updateLogs.value.push(event)
            if (event.level === 'END' || event.level === 'DONE' || event.level === 'ERROR') {
              updateDone.value = true
            }
          } catch { /* ignore */ }
        }
      }
    }
  } catch (e: any) {
    updateLogs.value.push({ level: 'ERROR', message: e?.message || '请求失败' })
    updateDone.value = true
  }
}

function closeUpdateLog() {
  if (!updateDone.value) return
  showUpdateLog.value = false
  loadConfigs()
}

// 权限判断
function canEdit(row: ScheduleConfig): boolean {
  if (auth.role === 'root' || auth.role === 'admin') return true
  return row.creator === auth.name
}

// 自动滚动日志
watch(() => updateLogs.value.length, () => {
  nextTick(() => {
    if (logRef.value) {
      logRef.value.scrollTop = logRef.value.scrollHeight
    }
  })
})

onMounted(() => {
  if (props.show) {
    loadConfigs()
    if (!refreshTimer) refreshTimer = setInterval(loadConfigs, 15000)
  }
})

watch(() => props.show, (val) => {
  if (val) {
    loadConfigs()
    if (!refreshTimer) refreshTimer = setInterval(loadConfigs, 15000)
  } else if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
}, { immediate: true })

onBeforeUnmount(() => {
  if (refreshTimer) clearInterval(refreshTimer)
})
</script>

<template>
  <div v-if="visible" class="tool-panel">

      <div class="toolbar">
        <Button size="sm" @click="openAdd">新增配置</Button>
        <Button variant="outline" size="sm" @click="loadConfigs">刷新</Button>
      </div>

      <template v-if="!loading">
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          <div ref="tableViewport" class="table-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <Table>
              <TableHeader class="sticky top-0 z-10">
                <TableRow class="bg-muted hover:bg-muted">
                  <TableHead class="font-semibold">环境IP</TableHead>
                  <TableHead class="font-semibold">状态</TableHead>
                  <TableHead class="font-semibold">定时</TableHead>
                  <TableHead class="font-semibold">代码分支</TableHead>
                  <TableHead class="font-semibold">上次执行</TableHead>
                  <TableHead class="font-semibold">创建人</TableHead>
                  <TableHead class="font-semibold">备注</TableHead>
                  <TableHead class="w-[300px] font-semibold">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="row in pagedConfigs" :key="row.id">
                  <TableCell>{{ row.env_ip }}</TableCell>
                  <TableCell>
                    <span :class="row.enabled ? 'status-enabled' : 'status-disabled'">
                      {{ row.enabled ? '✓ 启用' : '✗ 禁用' }}
                    </span>
                  </TableCell>
                  <TableCell>{{ String(row.cron_hour).padStart(2, '0') }}:{{ String(row.cron_minute).padStart(2, '0') }}</TableCell>
                  <TableCell>{{ fastgptChannelLabel(row.branch) }}</TableCell>
                  <TableCell>
                    <span v-if="row.last_run_time">{{ row.last_run_time }}</span>
                    <span v-else>-</span>
                    <span v-if="row.last_run_status" :class="row.last_run_status === 'success' ? 'status-success' : 'status-failed'">
                      ({{ row.last_run_status === 'success' ? '成功' : row.last_run_status === 'failed' ? '失败' : row.last_run_status === 'running' ? '执行中' : row.last_run_status }})
                    </span>
                  </TableCell>
                  <TableCell>{{ row.creator || '-' }}</TableCell>
                  <TableCell>{{ row.remark || '-' }}</TableCell>
                  <TableCell>
                    <div class="actions">
                      <button
                        type="button"
                        class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary"
                        :class="row.enabled ? 'text-red-600 hover:!border-red-500 hover:!text-red-500' : 'text-green-600 hover:!border-green-500 hover:!text-green-500'"
                        @click="toggleEnabled(row)"
                      >{{ row.enabled ? '禁用' : '启用' }}</button>
                      <button type="button" class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary" @click="runNow(row)">立即执行</button>
                      <button
                        type="button"
                        :disabled="!canEdit(row)"
                        class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        @click="canEdit(row) && openEdit(row)"
                      >编辑</button>
                      <button
                        type="button"
                        :disabled="!canEdit(row)"
                        class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                        @click="canEdit(row) && handleDelete(row.id)"
                      >删除</button>
                    </div>
                  </TableCell>
                </TableRow>
                <TableRow v-for="n in fillerRows" :key="'filler-' + n" data-fill="1" class="pointer-events-none" :style="{ height: fillerRowH + 'px' }" aria-hidden="true">
                  <TableCell v-for="c in 8" :key="c" class="p-2" />
                </TableRow>
                <TableEmpty v-if="!pagedConfigs.length" :colspan="8" class="table-empty-state text-sm text-muted-foreground">暂无配置</TableEmpty>
              </TableBody>
            </Table>
          </div>
        </div>
        <LocalPaginationBar :total="pg.total.value" :page="pg.page.value" :page-size="pg.pageSize.value" @update:page="pg.setPage" @update:page-size="pg.setPageSize" />
      </template>

      <!-- 编辑表单弹窗 -->
      <div class="modal-overlay" v-if="showForm" tabindex="-1" @keydown.esc="showForm = false" @click.self="showForm = false">
        <div class="modal modal-form" role="dialog" aria-modal="true">
          <h3>{{ editingId ? '编辑配置' : '新增配置' }}</h3>
          <div class="form-group">
            <label>环境IP <span style="color:var(--danger)">*</span></label>
            <select v-model="form.env_ip" :disabled="!!lockedEnvIp">
              <option v-if="!lockedEnvIp" value="">-- 请选择 FastGPT 环境 --</option>
              <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.env_ip">{{ opt.env_ip }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>定时 (时:分)</label>
            <div style="display:flex;gap:8px;align-items:center">
              <Input
                :model-value="String(form.cron_hour)"
                type="number"
                min="0"
                max="23"
                style="width: 80px"
                @update:model-value="(v: any) => (form.cron_hour = Number(v) || 0)"
              />
              <span>:</span>
              <Input
                :model-value="String(form.cron_minute)"
                type="number"
                min="0"
                max="59"
                style="width: 80px"
                @update:model-value="(v: any) => (form.cron_minute = Number(v) || 0)"
              />
            </div>
          </div>
          <div class="form-group">
            <label>代码分支</label>
            <select v-model="form.branch" class="channel-select">
              <option v-for="c in FASTGPT_CHANNELS" :key="c.value" :value="c.value">{{ c.label }}</option>
            </select>
            <small>到点后在打包列表（aipaas-develop-*）里取该渠道最近的打包：模块分支含 main → 主干，不含 main → 发布分支。</small>
          </div>
          <div class="form-group">
            <label>备注</label>
            <Input v-model="form.remark" />
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="showForm = false">取消</Button>
            <Button @click="handleSave">保存</Button>
          </div>
        </div>
      </div>

      <!-- 更新日志弹窗 -->
      <div class="modal-overlay" v-if="showUpdateLog" tabindex="-1" @keydown.esc="showUpdateLog = false">
        <div class="modal modal-detail" role="dialog" aria-modal="true">
          <h3>更新环境 {{ updatingEnvIp }}</h3>
          <div class="deploy-log" ref="logRef">
            <div v-for="(log, i) in updateLogs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
              {{ log.message }}
            </div>
          </div>
          <div class="modal-actions">
            <Button variant="outline" @click="closeUpdateLog" :disabled="!updateDone">关闭</Button>
          </div>
        </div>
      </div>
    </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 0;
}
/* 外观统一交由平台全局样式（.tool-table-region + 原生 table 规则）接管，此处仅保留业务专属样式 */
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: nowrap;
}
.status-enabled { color: #22c55e; font-weight: 500; }
.status-disabled { color: #888; }
.status-success { color: #22c55e; }
.status-failed { color: #ef4444; }
.loading {
  text-align: center;
  padding: 24px;
  color: #888;
}
.deploy-log {
  max-height: 400px;
  overflow-y: auto;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 12px;
  border-radius: var(--radius);
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 16px;
}
.log-line { padding: 2px 0; }
.log-info { color: #d4d4d4; }
.log-done { color: #22c55e; font-weight: 500; }
.log-error { color: #ef4444; }
.log-end { color: #22c55e; }
.channel-select {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg);
  color: var(--text);
  font-size: 13px;
}
</style>
