<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { startAutoUpdate } from '../api/deploy'
import type { AutoUpdateForm } from '../types'
import { FASTGPT_CHANNELS } from '../utils/fastgptChannel'
import { notifyError, notifySuccess } from '../utils/notify'
import { Button } from '@/components/ui/button'

// 列表操作列「更多操作 → 更新环境」：环境锁定为当前行，仅需选分支，
// 调用与侧边栏「自动更新」完全一致的接口 /api/fastgpt-auto-update。
// 更新是后台任务：提交后这里直接关闭，日志与进度去右下角「操作审计」看。
const props = defineProps<{
  show: boolean
  env: Record<string, any> | null
}>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const branch = ref('release')
const running = ref(false)

const envIp = computed(() => props.env?.env_ip || '')

// 打开时重置：分支回默认
watch(
  () => props.show,
  (v) => {
    if (v) {
      branch.value = 'release'
      running.value = false
    }
  },
)

async function handleStart() {
  if (!props.env || running.value) return
  running.value = true
  const form: AutoUpdateForm = {
    host: envIp.value,
    branch: branch.value,
    // SSH 连接信息不由前端传：后端统一按「fastgpt_envs 行（ssh_port/ssh_username/
    // ssh_password）> FastGPT 约定默认值」解析。前端这份 env 可能是旧快照，
    // 传过去反而会盖掉环境里刚改过的凭据。
  }
  try {
    await startAutoUpdate(form)
    notifySuccess('更新任务已提交，进度和日志见右下角「操作审计」')
    visible.value = false
  } catch (e: any) {
    notifyError(e?.message || '网络错误，无法连接服务器')
  } finally {
    running.value = false
  }
}

function handleClose() {
  visible.value = false
}
</script>

<template>
  <div v-if="visible" class="modal-overlay" tabindex="-1" @keydown.esc="handleClose" @click.self="handleClose">
    <div class="modal modal-detail" role="dialog" aria-modal="true">
      <h3>更新环境 {{ envIp }}</h3>

      <div class="form-group">
        <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
        <div class="env-locked">{{ envIp }}</div>
        <small>已锁定为当前行环境，不可更改。</small>
      </div>

      <div class="form-group">
        <label>代码分支 <span style="color:var(--danger)">*</span></label>
        <select v-model="branch" class="channel-select" :disabled="running">
          <option v-for="c in FASTGPT_CHANNELS" :key="c.value" :value="c.value">{{ c.label }}</option>
        </select>
        <small>
          在打包列表（platform-pack 的 aipaas-develop-* 产物）里找该渠道最近一次打包：
          模块分支含 main → 主干，不含 main → 发布分支。两级审核结果、chart 包与镜像地址
          都会写进任务日志，提交后到右下角「操作审计」里查看。
        </small>
      </div>

      <div class="modal-actions">
        <Button variant="outline" size="sm" :disabled="running" @click="handleClose">关闭</Button>
        <Button size="sm" :disabled="running || !envIp" @click="handleStart">
          {{ running ? '提交中...' : '开始更新' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 二级弹窗宽度收敛为窄款（复用全局 .modal-detail，但此弹窗只需单列） */
.modal-detail {
  --modal-width: 560px;
}
.env-locked {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg-secondary);
  font-size: 13px;
  color: var(--text);
}
.channel-select {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg);
  color: var(--text);
  font-size: 13px;
}
.channel-select:disabled {
  opacity: 0.6;
}
.deploy-log {
  max-height: 300px;
  overflow-y: auto;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 12px;
  border-radius: var(--radius, 6px);
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 8px;
}
.log-line { padding: 2px 0; white-space: pre-wrap; word-break: break-all; }
.log-info { color: #d4d4d4; }
.log-warn { color: #fbbf24; }
.log-error { color: #ef4444; }
.log-done { color: #22c55e; font-weight: 500; }
</style>
