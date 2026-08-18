<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useDesktopsStore } from '../stores/desktops'
import type { DesktopItem } from '../types'
import DesktopFormModal from './DesktopFormModal.vue'
import DesktopDetailModal from './DesktopDetailModal.vue'
import ExecModal from './ExecModal.vue'
import SshKeysModal from './SshKeysModal.vue'

const store = useDesktopsStore()

const showCreate = ref(false)
const showDetail = ref(false)
const showExec = ref(false)
const showSshKeys = ref(false)
const selected = ref<DesktopItem | null>(null)

const statusText: Record<string, string> = {
  running: '运行中', exited: '已停止', absent: '未创建',
  created: '已创建', restarting: '重启中', paused: '已暂停', dead: '异常',
}

watch(() => store.error, (v) => { if (v) { alert(v); store.error = '' } })

function openDetail(d: DesktopItem) { selected.value = d; showDetail.value = true }
function openExec(d: DesktopItem) { selected.value = d; showExec.value = true }
function openSshKeys(d: DesktopItem) { selected.value = d; showSshKeys.value = true }

async function doAction(d: DesktopItem, act: 'start' | 'stop' | 'restart') {
  await store.action(d.id, act)
}

async function doDelete(d: DesktopItem) {
  if (!confirm(`确认删除桌面「${d.name}」？\n${d.provider_name} 上的容器将停止并移除。`)) return
  const purgeVol = confirm(`是否连数据卷一起删除（purge）？\n「确定」= 连卷删除（数据不可恢复）\n「取消」= 仅删除容器`)
  await store.removeDesktop(d.id, purgeVol)
}

function openUrl(url: string) { window.open(url, '_blank') }
function copyUrl(url: string) {
  navigator.clipboard?.writeText(url).then(() => alert('已复制链接'))
}

onMounted(() => {
  store.fetchDesktopsList()
  store.loadProviders()
  store.startPolling()
})
onBeforeUnmount(() => store.stopPolling())
</script>

<template>
  <div class="desktops-panel">
    <div class="desktops-toolbar">
      <h3 class="tools-title">远程桌面</h3>
      <div class="toolbar-actions">
        <button class="btn btn-primary" @click="showCreate = true">新建桌面</button>
      </div>
    </div>

    <div v-if="store.desktops.length === 0" class="empty-hint">
      暂无桌面。点击「新建桌面」创建你的第一个远程桌面。
    </div>

    <div class="desktop-grid">
      <div v-for="d in store.desktops" :key="d.id" class="desktop-card">
        <div class="card-head">
          <span class="desktop-name">{{ d.name }}</span>
          <span :class="['status-badge', d.status]">{{ statusText[d.status] || d.status }}</span>
        </div>
        <div class="card-body">
          <div class="card-meta">
            <span>提供方：{{ d.provider_name }}</span>
            <span>端口：{{ d.base_port }}-{{ d.base_port + 20 }}</span>
          </div>
          <div class="card-urls">
            <a href="#" @click.prevent="openUrl(d.urls.http)">打开桌面</a>
            <a href="#" @click.prevent="copyUrl(d.urls.http)">复制链接</a>
            <span class="url-host">{{ d.urls.http }}</span>
          </div>
        </div>
        <div class="card-actions">
          <button class="btn btn-small" :disabled="d.status === 'running'" @click="doAction(d, 'start')">启动</button>
          <button class="btn btn-small" :disabled="d.status !== 'running'" @click="doAction(d, 'stop')">停止</button>
          <button class="btn btn-small" disabled title="重启暂不可用" @click="doAction(d, 'restart')">重启</button>
          <button class="btn btn-small" @click="openDetail(d)">详情</button>
          <button class="btn btn-small" @click="openExec(d)">执行</button>
          <button class="btn btn-small" @click="openSshKeys(d)">SSH密钥</button>
          <button class="btn btn-small btn-danger" @click="doDelete(d)">删除</button>
        </div>
      </div>
    </div>

    <DesktopFormModal v-model:show="showCreate" />
    <DesktopDetailModal v-model:show="showDetail" :desktop="selected" />
    <ExecModal v-model:show="showExec" :desktop="selected" />
    <SshKeysModal v-model:show="showSshKeys" :desktop="selected" />
  </div>
</template>

<style scoped>
.desktops-panel { padding: 4px 0; }
.desktops-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
.toolbar-actions { display: flex; gap: 8px; }
.desktop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
.desktop-card { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--bg-card); }
.card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.desktop-name { font-weight: 600; font-size: 15px; }
.status-badge { font-size: 12px; padding: 2px 8px; border-radius: 10px; }
.status-badge.running { background: #e6f7e6; color: #1a7f37; }
.status-badge.exited { background: #f0f0f0; color: #666; }
.status-badge.absent { background: #fdeaea; color: #b42318; }
.status-badge.restarting { background: #fff7e6; color: #b7791f; }
.card-meta { font-size: 12px; color: var(--text-secondary); display: flex; gap: 14px; margin-bottom: 8px; }
.card-urls { font-size: 12px; display: flex; gap: 10px; align-items: center; margin-bottom: 12px; }
.card-urls a { color: var(--accent); text-decoration: none; }
.url-host { color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.empty-hint { color: var(--text-secondary); padding: 30px 0; text-align: center; }
</style>
