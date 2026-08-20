<script setup lang="ts">
import { ref, reactive, onMounted, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useDesktopsStore } from '../stores/desktops'
import type { DesktopProvider } from '../types'

const auth = useAuthStore()
const store = useDesktopsStore()

const showForm = ref(false)
const editingId = ref<number | null>(null)
const saving = ref(false)
const testing = ref<Record<number, string>>({})
const formError = ref('')

const form = reactive({
  name: '', kind: 'local' as 'local' | 'ssh',
  host: '', ssh_port: 22, ssh_user: 'root', ssh_password: '', ssh_key_path: '',
  data_dir: '', host_ip: '', remark: '',
})

function resetForm() {
  editingId.value = null
  formError.value = ''
  Object.assign(form, { name: '', kind: 'local', host: '', ssh_port: 22, ssh_user: 'root',
    ssh_password: '', ssh_key_path: '', data_dir: '', host_ip: '', remark: '' })
}

function openCreate() {
  resetForm()
  showForm.value = true
}

function openEdit(p: DesktopProvider) {
  editingId.value = p.id
  formError.value = ''
  Object.assign(form, { name: p.name, kind: p.kind as 'local' | 'ssh', host: p.host,
    ssh_port: p.ssh_port, ssh_user: p.ssh_user, ssh_password: '', ssh_key_path: p.ssh_key_path,
    data_dir: p.data_dir, host_ip: p.host_ip, remark: p.remark })
  showForm.value = true
}

async function save() {
  if (!form.name.trim()) { formError.value = '请输入提供方名称'; return }
  if (form.kind === 'ssh' && !form.host.trim()) { formError.value = 'SSH 提供方必须填主机'; return }
  saving.value = true
  formError.value = ''
  const body: Record<string, any> = {
    name: form.name.trim(), kind: form.kind, host: form.host.trim(),
    ssh_port: form.ssh_port, ssh_user: form.ssh_user.trim(),
    ssh_password: form.ssh_password, ssh_key_path: form.ssh_key_path.trim(),
    data_dir: form.data_dir.trim(), host_ip: form.host_ip.trim(), remark: form.remark.trim(),
  }
  const ok = editingId.value
    ? await store.updateProvider(editingId.value, body)
    : await store.createProvider(body)
  saving.value = false
  if (ok) { showForm.value = false }
  else if (store.error) { formError.value = store.error; store.error = '' }
}

async function remove(p: DesktopProvider) {
  if (!confirm(`确认删除提供方「${p.name}」？\n（有桌面引用该提供方时会被拒绝）`)) return
  await store.removeProvider(p.id)
}

async function test(p: DesktopProvider) {
  testing.value[p.id] = '测试中…'
  const r = await store.testProvider(p.id)
  testing.value[p.id] = r.ok ? `✓ ${r.detail}` : `✗ ${r.detail}`
  setTimeout(() => { delete testing.value[p.id] }, 5000)
}

onMounted(() => { store.loadProviders() })
watch(() => store.error, (v) => { if (v) { alert(v); store.error = '' } })
</script>

<template>
  <div class="providers-panel">
    <div class="panel-toolbar">
      <div class="panel-title-wrap">
        <h3 class="tools-title">桌面提供方</h3>
        <span class="panel-sub">docker / SSH 命令执行位置；SSH 密码仅写入时接受，响应永不返回</span>
      </div>
      <button v-if="auth.isRoot || auth.isAdmin" class="btn btn-primary" @click="openCreate">新建提供方</button>
    </div>

    <div v-if="!(auth.isRoot || auth.isAdmin)" class="empty-hint">
      仅管理员可管理提供方（root / admin）。
    </div>

    <template v-else>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>名称</th><th>类型</th><th>主机</th><th>SSH 用户</th>
              <th>数据目录</th><th>访问IP</th><th>备注</th><th>创建人</th><th style="width:180px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="store.providers.length === 0">
              <td colspan="9" class="empty-cell">暂无提供方，点击右上角「新建提供方」创建</td>
            </tr>
            <tr v-for="p in store.providers" :key="p.id">
              <td class="cell-nowrap">{{ p.name }}</td>
              <td><span :class="['kind-badge', p.kind]">{{ p.kind === 'local' ? '本地' : 'SSH' }}</span></td>
              <td>{{ p.host || '—' }}</td>
              <td>{{ p.kind === 'ssh' ? p.ssh_user : '—' }}</td>
              <td>{{ p.data_dir || '默认' }}</td>
              <td>{{ p.host_ip || '—' }}</td>
              <td class="cell-ellipsis" :title="p.remark">{{ p.remark || '—' }}</td>
              <td>{{ p.creator }}</td>
              <td class="ops">
                <button class="btn btn-sm btn-outline" @click="test(p)">测试</button>
                <span v-if="testing[p.id]" :class="['test-result', testing[p.id].startsWith('✓') ? 'ok' : 'fail']">{{ testing[p.id] }}</span>
                <button class="btn btn-sm btn-outline" @click="openEdit(p)">编辑</button>
                <button class="btn btn-sm btn-danger" @click="remove(p)">删除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 新建/编辑弹窗 -->
      <div v-if="showForm" class="modal-overlay" @click.self="showForm = false">
        <div class="modal">
          <h3>{{ editingId ? '编辑提供方' : '新建提供方' }}</h3>
          <div class="form-row">
            <div class="form-group">
              <label>名称 <span class="req">*</span></label>
              <input v-model="form.name" placeholder="如：本地 / 生产机" />
            </div>
            <div class="form-group">
              <label>类型</label>
            <select v-model="form.kind">
              <option value="local">本地（宿主机 docker）</option>
              <option value="ssh">SSH（远程主机）</option>
            </select>
          </div>
        </div>

        <template v-if="form.kind === 'ssh'">
          <div class="form-row">
            <div class="form-group">
              <label>主机 <span class="req">*</span></label>
              <input v-model="form.host" placeholder="IP 或主机名" />
            </div>
            <div class="form-group">
              <label>SSH 端口</label>
              <input v-model.number="form.ssh_port" type="number" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>SSH 用户</label>
              <input v-model="form.ssh_user" placeholder="root" />
            </div>
            <div class="form-group">
              <label>SSH 密码</label>
              <input v-model="form.ssh_password" type="password" :placeholder="editingId ? '留空 = 保持不变' : ''" />
            </div>
          </div>
          <div class="form-group">
            <label>私钥路径（可选，优先于密码）</label>
            <input v-model="form.ssh_key_path" placeholder="如 /home/user/.ssh/id_ed25519" />
          </div>
        </template>

        <div class="form-row">
          <div class="form-group">
            <label>数据目录（compose 存放处）</label>
            <input v-model="form.data_dir" :placeholder="form.kind === 'local' ? './data/compose' : '~/webtop-compose'" />
          </div>
          <div class="form-group">
            <label>访问 IP 覆盖（可选）</label>
            <input v-model="form.host_ip" placeholder="NAT/反代场景用" />
          </div>
        </div>
        <div class="form-group">
          <label>备注</label>
          <input v-model="form.remark" />
        </div>

        <div v-if="formError" class="form-error">{{ formError }}</div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="showForm = false">取消</button>
          <button class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
        </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.providers-panel { padding: 4px 0; }
.panel-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.panel-title-wrap { display: flex; align-items: baseline; gap: 12px; }
.panel-sub { font-size: 12px; color: var(--text-secondary); }
.kind-badge {
  padding: 2px 10px;
  border-radius: 10px;
  font-size: 12px;
}
.kind-badge.local { background: var(--primary-light); color: var(--primary); }
.kind-badge.ssh { background: var(--amber); color: #fff; }
.cell-nowrap { white-space: nowrap; }
.cell-ellipsis { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ops { white-space: nowrap; display: flex; align-items: center; gap: 6px; }
.test-result { font-size: 12px; }
.test-result.ok { color: var(--success); }
.test-result.fail { color: var(--danger); }
.empty-hint {
  color: var(--text-secondary);
  padding: 40px 0;
  text-align: center;
}
.form-row { display: flex; gap: 12px; }
.form-row .form-group { flex: 1; }
.form-group { margin-bottom: 14px; }
.form-group label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: 6px;
}
.req { color: var(--danger); }
.form-group input,
.form-group select {
  width: 100%;
  padding: 8px 12px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 14px;
  background: var(--input-bg);
  color: var(--text);
  font-family: inherit;
}
.form-group input:focus,
.form-group select:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-light);
}
.form-error { color: var(--danger); font-size: 13px; margin-bottom: 10px; }
</style>
