<script setup lang="ts">
import { ref, watch } from 'vue'
import { fetchSshKeys, importSshKeys } from '../api/desktops'
import type { DesktopItem, SshKeyEntry } from '../types'

const show = defineModel<boolean>('show', { required: true })
const props = defineProps<{ desktop: DesktopItem | null }>()

const keys = ref<SshKeyEntry[]>([])
const privateKey = ref('')
const publicKey = ref('')
const filename = ref('')
const loading = ref(false)
const saving = ref(false)

watch(() => show.value, (v) => {
  if (v) {
    privateKey.value = ''
    publicKey.value = ''
    filename.value = ''
    loadKeys()
  }
})

async function loadKeys() {
  if (!props.desktop) return
  loading.value = true
  try {
    keys.value = await fetchSshKeys(props.desktop.id)
  } catch (e: any) {
    alert(e?.response?.data?.detail || '获取密钥列表失败')
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!props.desktop) return
  if (!privateKey.value.trim() && !publicKey.value.trim()) {
    alert('请填写私钥或公钥（至少其一）')
    return
  }
  saving.value = true
  try {
    await importSshKeys(props.desktop.id, {
      private_key: privateKey.value,
      public_key: publicKey.value.trim(),
      filename: filename.value.trim(),
    })
    alert('密钥已导入容器 /config/.ssh')
    privateKey.value = ''
    publicKey.value = ''
    filename.value = ''
    await loadKeys()
  } catch (e: any) {
    alert(e?.response?.data?.detail || '导入失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="show" class="modal-overlay" @click.self="show = false">
    <div class="modal modal-wide">
      <h3>SSH 密钥：{{ props.desktop?.name }}</h3>

      <div class="section-title">容器内 ~/.ssh（/config/.ssh）</div>
      <table v-if="keys.length" class="key-table">
        <thead><tr><th>文件名</th><th>权限</th><th>大小</th></tr></thead>
        <tbody>
          <tr v-for="k in keys" :key="k.name">
            <td>{{ k.name }}</td><td>{{ k.mode }}</td><td>{{ k.is_dir ? '目录' : k.size + ' B' }}</td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty-hint">{{ loading ? '加载中…' : '（暂无密钥）' }}</div>

      <div class="section-title">导入密钥</div>
      <div class="form-group">
        <label>私钥（PEM 格式，可空）</label>
        <textarea v-model="privateKey" rows="4" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----..." />
      </div>
      <div class="form-group">
        <label>公钥（可空，留空则从私钥推导）</label>
        <textarea v-model="publicKey" rows="2" placeholder="ssh-ed25519 AAAA... 用户@主机" />
      </div>
      <div class="form-group">
        <label>文件名（可空）</label>
        <input v-model="filename" placeholder="默认 id_ed25519 / id_rsa" />
      </div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="show = false">关闭</button>
        <button class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? '导入中…' : '导入密钥' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-wide { width: 640px; }
.section-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 16px 0 8px;
}
.section-title:first-child { margin-top: 0; }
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
.key-table th {
  color: var(--text-secondary);
  font-weight: 500;
  font-size: 12px;
}
.empty-hint {
  color: var(--text-secondary);
  font-size: 13px;
  padding: 8px 0;
}
textarea {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 13px;
  background: var(--input-bg);
  color: var(--text);
  font-family: var(--font-mono, ui-monospace, monospace);
  resize: vertical;
}
input {
  width: 100%;
  padding: 8px 12px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 14px;
  background: var(--input-bg);
  color: var(--text);
}
</style>
