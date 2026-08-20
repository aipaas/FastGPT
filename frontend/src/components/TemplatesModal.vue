<script setup lang="ts">
import { ref, reactive, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { fetchTemplates, createTemplate, updateTemplate, deleteTemplate } from '../api/desktops'
import type { ExecTemplate } from '../types'

const show = defineModel<boolean>('show', { required: true })
const auth = useAuthStore()

const templates = ref<ExecTemplate[]>([])
const loading = ref(false)
const saving = ref(false)
const formError = ref('')
const showForm = ref(false)
const editingId = ref<number | null>(null)
const form = reactive({ name: '', description: '', command: '' })

watch(() => show.value, (v) => {
  if (v) { load(); resetForm() }
})

async function load() {
  loading.value = true
  try {
    templates.value = await fetchTemplates()
  } catch (e: any) {
    alert(e?.response?.data?.detail || '获取模板失败')
  } finally {
    loading.value = false
  }
}

function resetForm() {
  editingId.value = null
  formError.value = ''
  Object.assign(form, { name: '', description: '', command: '' })
  showForm.value = false
}

function openCreate() { resetForm(); showForm.value = true }

function openEdit(t: ExecTemplate) {
  editingId.value = t.id
  formError.value = ''
  Object.assign(form, { name: t.name, description: t.description, command: t.command })
  showForm.value = true
}

function canManage(t: ExecTemplate): boolean {
  return auth.isRoot || auth.isAdmin || t.owner === auth.name
}

async function save() {
  if (!form.name.trim()) { formError.value = '请输入模板名称'; return }
  if (!form.command.trim()) { formError.value = '命令不能为空'; return }
  saving.value = true
  formError.value = ''
  const body = { name: form.name.trim(), description: form.description, command: form.command }
  try {
    if (editingId.value) {
      await updateTemplate(editingId.value, body)
    } else {
      await createTemplate(body)
    }
    resetForm()
    await load()
  } catch (e: any) {
    formError.value = e?.response?.data?.detail || '保存失败'
  } finally {
    saving.value = false
  }
}

async function remove(t: ExecTemplate) {
  if (!confirm(`确认删除模板「${t.name}」？`)) return
  try {
    await deleteTemplate(t.id)
    await load()
  } catch (e: any) {
    alert(e?.response?.data?.detail || '删除失败')
  }
}

function ownerLabel(t: ExecTemplate): string {
  if (!t.owner) return '全局'
  return t.owner === auth.name ? '我的' : t.owner
}
</script>

<template>
  <div v-if="show" class="modal-overlay" @click.self="show = false">
    <div class="modal modal-wide">
      <h3>命令模板</h3>

      <div class="tpl-toolbar">
        <span class="tpl-hint">全局模板由管理员维护；普通用户创建自己的私有模板</span>
        <button class="btn btn-primary btn-sm" @click="openCreate">新建模板</button>
      </div>

      <table v-if="templates.length" class="key-table">
        <thead>
          <tr><th>名称</th><th>描述</th><th>命令</th><th>归属</th><th style="width:110px">操作</th></tr>
        </thead>
        <tbody>
          <tr v-for="t in templates" :key="t.id">
            <td class="cell-nowrap">{{ t.name }}</td>
            <td class="cell-ellipsis" :title="t.description">{{ t.description || '—' }}</td>
            <td class="cell-cmd" :title="t.command">{{ t.command.split('\n')[0] }}</td>
            <td><span :class="['owner-badge', t.owner ? 'private' : 'global']">{{ ownerLabel(t) }}</span></td>
            <td class="ops">
              <template v-if="canManage(t)">
                <button class="btn btn-sm btn-outline" @click="openEdit(t)">编辑</button>
                <button class="btn btn-sm btn-danger" @click="remove(t)">删除</button>
              </template>
              <span v-else class="no-op">—</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty-hint">{{ loading ? '加载中…' : '（暂无模板）' }}</div>

      <!-- 新建/编辑表单 -->
      <div v-if="showForm" class="tpl-form">
        <h4 class="form-title">{{ editingId ? '编辑模板' : '新建模板' }}</h4>
        <div class="form-group">
          <label>名称 <span class="req">*</span></label>
          <input v-model="form.name" placeholder="如：Ubuntu 换源" />
        </div>
        <div class="form-group">
          <label>描述</label>
          <input v-model="form.description" placeholder="模板用途说明" />
        </div>
        <div class="form-group">
          <label>命令 <span class="req">*</span></label>
          <textarea v-model="form.command" rows="6" placeholder="容器内执行的 shell 命令" />
        </div>
        <div v-if="formError" class="form-error">{{ formError }}</div>
        <div class="form-actions">
          <button class="btn btn-outline" @click="resetForm">取消</button>
          <button class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
        </div>
      </div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="show = false">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-wide { width: 680px; }
.tpl-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}
.tpl-hint { font-size: 12px; color: var(--text-secondary); }
.key-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.key-table th, .key-table td {
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
}
.key-table th { color: var(--text-secondary); font-weight: 500; font-size: 12px; }
.cell-nowrap { white-space: nowrap; }
.cell-ellipsis { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cell-cmd {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 12px;
}
.owner-badge { padding: 2px 8px; border-radius: 10px; font-size: 12px; }
.owner-badge.global { background: var(--primary-light); color: var(--primary); }
.owner-badge.private { background: var(--amber); color: #fff; }
.ops { white-space: nowrap; }
.no-op { color: var(--text-secondary); }
.empty-hint { color: var(--text-secondary); font-size: 13px; padding: 16px 0; text-align: center; }
.btn-sm { padding: 2px 10px; font-size: 12px; min-height: 24px; }
.tpl-form {
  margin-top: 14px;
  padding: 14px 16px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
}
.form-title { margin: 0 0 12px; font-size: 14px; color: var(--text); }
.form-group { margin-bottom: 12px; }
.form-group label { display: block; font-size: 13px; font-weight: 500; color: var(--text-secondary); margin-bottom: 6px; }
.req { color: var(--danger); }
.form-group input, .form-group textarea {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 14px;
  background: var(--bg-card);
  color: var(--text);
  font-family: inherit;
}
.form-group textarea { font-family: var(--font-mono, ui-monospace, monospace); font-size: 13px; resize: vertical; }
.form-error { color: var(--danger); font-size: 13px; margin-bottom: 10px; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
