<script setup lang="ts">
import { ref, reactive, watch } from 'vue'
import { useDesktopsStore } from '../stores/desktops'

const store = useDesktopsStore()
const show = defineModel<boolean>('show', { required: true })

const form = reactive({
  name: '',
  provider_id: null as number | null,
  base_port: '' as string,
  auto_start: true,
  image: '',
  puid: '',
  pgid: '',
  tz: '',
  shm_size: '',
})
const showAdvanced = ref(false)
const saving = ref(false)
// 内联新建提供方
const showInlineProvider = ref(false)
const inlineSaving = ref(false)
const inlineForm = reactive({
  name: '', kind: 'local' as 'local' | 'ssh',
  host: '', ssh_port: 22, ssh_user: 'root', ssh_password: '',
})
const inlineError = ref('')

watch(() => show.value, (v) => {
  if (v) {
    store.loadProviders()
    Object.assign(form, { name: '', provider_id: null, base_port: '', auto_start: true,
      image: '', puid: '', pgid: '', tz: '', shm_size: '' })
    showAdvanced.value = false
    showInlineProvider.value = false
    inlineError.value = ''
  }
})

async function saveInlineProvider() {
  if (!inlineForm.name.trim()) { inlineError.value = '请输入提供方名称'; return }
  if (inlineForm.kind === 'ssh' && !inlineForm.host.trim()) { inlineError.value = 'SSH 提供方必须填主机'; return }
  inlineSaving.value = true
  inlineError.value = ''
  const ok = await store.createProvider({
    name: inlineForm.name.trim(), kind: inlineForm.kind, host: inlineForm.host.trim(),
    ssh_port: inlineForm.ssh_port, ssh_user: inlineForm.ssh_user.trim(),
    ssh_password: inlineForm.ssh_password,
  })
  inlineSaving.value = false
  if (ok) {
    const created = store.providers.find((p) => p.name === inlineForm.name.trim())
    if (created) form.provider_id = created.id   // 自动选中新提供方
    showInlineProvider.value = false
  } else if (store.error) {
    inlineError.value = store.error
    store.error = ''
  }
}

async function save() {
  if (!form.name.trim()) { alert('请输入桌面名称'); return }
  if (!form.provider_id) { alert('请选择提供方'); return }
  const body: Record<string, any> = {
    name: form.name.trim(),
    provider_id: form.provider_id,
    auto_start: form.auto_start,
  }
  if (form.base_port) body.base_port = parseInt(form.base_port, 10)
  if (form.image) body.image = form.image.trim()
  if (form.puid) body.puid = parseInt(form.puid, 10)
  if (form.pgid) body.pgid = parseInt(form.pgid, 10)
  if (form.tz) body.tz = form.tz.trim()
  if (form.shm_size) body.shm_size = form.shm_size.trim()
  saving.value = true
  const ok = await store.createDesktop(body)
  saving.value = false
  if (ok) show.value = false
}
</script>

<template>
  <div v-if="show" class="modal-overlay" @click.self="show = false">
    <div class="modal">
      <h3>新建桌面</h3>

      <div class="form-group">
        <label>名称 <span style="color:var(--danger)">*</span></label>
        <input v-model="form.name" placeholder="小写字母/数字开头，最长 32（如 dev01）" />
      </div>

      <div class="form-group">
        <label>提供方 <span style="color:var(--danger)">*</span></label>
        <div class="provider-select-row">
          <select v-model="form.provider_id">
            <option :value="null" disabled>请选择提供方</option>
            <option v-for="p in store.providerOptions" :key="p.id" :value="p.id">
              {{ p.name }}（{{ p.kind === 'local' ? '本地' : 'SSH' }}）
            </option>
          </select>
          <button class="btn btn-outline btn-sm" type="button" @click="showInlineProvider = !showInlineProvider">
            {{ showInlineProvider ? '取消' : '+ 新建' }}
          </button>
        </div>
      </div>

      <!-- 内联新建提供方 -->
      <div v-if="showInlineProvider" class="inline-provider">
        <div class="form-row">
          <div class="form-group">
            <label>名称 <span style="color:var(--danger)">*</span></label>
            <input v-model="inlineForm.name" placeholder="如：生产机" />
          </div>
          <div class="form-group">
            <label>类型</label>
            <select v-model="inlineForm.kind">
              <option value="local">本地</option>
              <option value="ssh">SSH</option>
            </select>
          </div>
        </div>
        <template v-if="inlineForm.kind === 'ssh'">
          <div class="form-row">
            <div class="form-group">
              <label>主机 <span style="color:var(--danger)">*</span></label>
              <input v-model="inlineForm.host" placeholder="IP 或主机名" />
            </div>
            <div class="form-group">
              <label>SSH 端口</label>
              <input v-model.number="inlineForm.ssh_port" type="number" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>SSH 用户</label>
              <input v-model="inlineForm.ssh_user" placeholder="root" />
            </div>
            <div class="form-group">
              <label>SSH 密码</label>
              <input v-model="inlineForm.ssh_password" type="password" />
            </div>
          </div>
        </template>
        <div v-if="inlineError" class="inline-error">{{ inlineError }}</div>
        <div class="inline-actions">
          <button class="btn btn-primary btn-sm" :disabled="inlineSaving" @click="saveInlineProvider">
            {{ inlineSaving ? '创建中…' : '创建并提供方' }}
          </button>
        </div>
      </div>

      <div class="form-group">
        <label>端口块起点</label>
        <input v-model="form.base_port" placeholder="留空 = 自动分配（45000+）" />
      </div>

      <div class="form-group">
        <label class="check-row">
          <input v-model="form.auto_start" type="checkbox" /> 创建后自动启动
        </label>
      </div>

      <details class="advanced" :open="showAdvanced" @toggle="showAdvanced = ($event.target as HTMLDetailsElement).open">
        <summary>高级选项</summary>
        <div class="form-group">
          <label>镜像</label>
          <input v-model="form.image" placeholder="默认 mirrors.sangfor.com/linuxserver/webtop:ubuntu-xfce" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>PUID</label>
            <input v-model="form.puid" placeholder="1005" />
          </div>
          <div class="form-group">
            <label>PGID</label>
            <input v-model="form.pgid" placeholder="1001" />
          </div>
        </div>
        <div class="form-group">
          <label>TZ</label>
          <input v-model="form.tz" placeholder="Etc/Shanghai" />
        </div>
        <div class="form-group">
          <label>shm_size</label>
          <input v-model="form.shm_size" placeholder="1gb" />
        </div>
      </details>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="show = false">取消</button>
        <button class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? '创建中…' : '创建' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--text);
  font-weight: 400;
}
.check-row input { width: auto; min-height: auto; }
.advanced {
  margin-top: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.advanced summary {
  cursor: pointer;
  font-size: 13px;
  color: var(--text-secondary);
  user-select: none;
}
.form-row { display: flex; gap: 12px; }
.form-row .form-group { flex: 1; }

/* 提供方下拉 + 内联新建 */
.provider-select-row { display: flex; gap: 8px; }
.provider-select-row select { flex: 1; }
.btn-sm { padding: 4px 10px; font-size: 12px; min-height: 30px; }
.inline-provider {
  margin-top: 10px;
  padding: 12px 14px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
}
.inline-error { color: var(--danger); font-size: 13px; margin-bottom: 8px; }
.inline-actions { display: flex; justify-content: flex-end; }
</style>
