<script setup lang="ts">
import { computed } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'

const props = defineProps<{
  show: boolean
  editingId: number | null
  form: Record<string, any>
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  save: []
}>()

const auth = useAuthStore()
const table = useTableStore()

// 分支选项列表
const branchOptions = [
  'aipaas-develop-1.6.0',
  'aipaas-develop-1.3.0',
  'aipaas-develop-1.2.0',
  'aipaas-develop-1.1.0',
]

// 过滤表单字段：新增时隐藏 hideInCreate，编辑时隐藏 hideInEdit
const visibleColumns = computed(() => {
  return table.currentColumns.filter(col => {
    if (!props.editingId && col.hideInCreate) return false
    if (props.editingId && col.hideInEdit) return false
    return true
  })
})

function isAutoFillDisabled(col: any): boolean {
  if (!col.autoFill) return false
  if (auth.isRoot) return false
  return true
}

// 初始化定时时间默认值
function initCronTime() {
  if (props.form.cron_hour === undefined) {
    props.form.cron_hour = 3
    props.form.cron_minute = 0
  }
}
initCronTime()

// 初始化分支默认值
function initBranch() {
  if (props.form.branch === undefined) {
    props.form.branch = 'aipaas-develop-1.6.0'
  }
}
initBranch()
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal">
      <h3>{{ editingId ? '编辑' : '新增' }}{{ table.currentTabLabel }}</h3>
      <div class="form-group" v-for="col in visibleColumns" :key="col.key">
        <label>{{ col.label }} <span v-if="col.required" style="color:var(--danger)">*</span></label>
        <select v-if="col.options" v-model="form[col.key]" :disabled="isAutoFillDisabled(col)">
          <option value="">-- 请选择 --</option>
          <option v-for="opt in col.options" :key="opt" :value="opt">{{ opt }}</option>
        </select>
        <select v-else-if="col.type === 'fk_bare_metal'" v-model="form[col.key]">
          <option value="">-- 请选择 --</option>
          <option v-for="opt in table.bareMetalOptions" :key="opt.id" :value="opt.id">{{ opt.ip_address || ('ID:' + opt.id) }}</option>
        </select>
        <select v-else-if="col.type === 'fk_hci'" v-model="form[col.key]">
          <option value="">-- 请选择 --</option>
          <option v-for="opt in table.hciOptions" :key="opt.id" :value="opt.id">{{ opt.link || ('ID:' + opt.id) }}</option>
        </select>
        <select v-else-if="col.type === 'fk_fastgpt_env'" v-model="form[col.key]">
          <option value="">-- 请选择 --</option>
          <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.env_ip">{{ opt.env_ip }}</option>
        </select>
        <div v-else-if="col.type === 'cron_time'" class="cron-time-input">
          <input type="number" v-model.number="form.cron_hour" min="0" max="23" style="width: 70px"> 时
          <input type="number" v-model.number="form.cron_minute" min="0" max="59" style="width: 70px"> 分
          <span class="cron-hint">(每天凌晨3点自动更新)</span>
        </div>
        <select v-else-if="col.type === 'branch_select'" v-model="form[col.key]">
          <option v-for="opt in branchOptions" :key="opt" :value="opt">{{ opt }}</option>
        </select>
        <textarea v-else-if="col.multiline" v-model="form[col.key]" rows="3" :placeholder="'请输入' + col.label" :disabled="isAutoFillDisabled(col)"></textarea>
        <input v-else v-model="form[col.key]" :placeholder="'请输入' + col.label" :disabled="isAutoFillDisabled(col)">
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">取消</button>
        <button class="btn btn-primary" @click="emit('save')">保存</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cron-time-input {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cron-time-input input {
  text-align: center;
}
.cron-hint {
  color: #888;
  font-size: 12px;
}
</style>
