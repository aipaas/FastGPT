<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'

defineProps<{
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

function isAutoFillDisabled(col: any): boolean {
  if (!col.autoFill) return false
  if (auth.isRoot) return false
  return true
}
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="emit('update:show', false)">
    <div class="modal">
      <h3>{{ editingId ? '编辑' : '新增' }}{{ table.currentTabLabel }}</h3>
      <div class="form-group" v-for="col in table.currentColumns" :key="col.key">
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
        <input v-else v-model="form[col.key]" :placeholder="'请输入' + col.label" :disabled="isAutoFillDisabled(col)">
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">取消</button>
        <button class="btn btn-primary" @click="emit('save')">保存</button>
      </div>
    </div>
  </div>
</template>
