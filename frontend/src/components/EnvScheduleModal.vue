<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notifyError } from '../utils/notify'
import { FASTGPT_CHANNELS } from '../utils/fastgptChannel'

// 列表操作列「更多操作 → 配置升级定时任务」：环境锁定为当前行，
// 保存写入后端表 /api/fastgpt_auto_update_configs，与侧边栏「FastGPT 配置升级定时任务」
// 面板共用同一张表，创建后自动出现在面板列表中。
const props = defineProps<{
  show: boolean
  env: Record<string, any> | null
}>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const envIp = computed(() => props.env?.env_ip || '')

const form = ref({ cron_hour: 3, cron_minute: 0, branch: 'release', remark: '' })
const saving = ref(false)

// 打开时重置表单
watch(
  () => props.show,
  (v) => {
    if (v) {
      form.value = { cron_hour: 3, cron_minute: 0, branch: 'release', remark: '' }
      saving.value = false
    }
  },
)

async function handleSave() {
  if (!envIp.value || saving.value) return
  saving.value = true
  const token = localStorage.getItem('token')
  try {
    const res = await fetch('/api/fastgpt_auto_update_configs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token || ''}`,
      },
      body: JSON.stringify({ env_ip: envIp.value, ...form.value }),
    })
    if (res.ok) {
      visible.value = false
    } else {
      const data = await res.json().catch(() => ({}))
      notifyError(data.detail || '保存失败')
    }
  } catch (e: any) {
    notifyError(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="visible" class="modal-overlay" tabindex="-1" @keydown.esc="visible = false" @click.self="visible = false">
    <div class="modal modal-detail" role="dialog" aria-modal="true">
      <h3>配置升级定时任务 {{ envIp }}</h3>

      <div class="form-group">
        <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
        <div class="env-locked">{{ envIp }}</div>
        <small>已锁定为当前行环境，不可更改。</small>
      </div>

      <div class="form-group">
        <label>每日执行时间 <span style="color:var(--danger)">*</span></label>
        <div class="time-row">
          <Input v-model.number="form.cron_hour" type="number" min="0" max="23" placeholder="时" />
          <span class="time-sep">:</span>
          <Input v-model.number="form.cron_minute" type="number" min="0" max="59" placeholder="分" />
        </div>
        <small>每天到点自动执行一次升级（时 0-23 / 分 0-59）。</small>
      </div>

      <div class="form-group">
        <label>代码分支 <span style="color:var(--danger)">*</span></label>
        <select v-model="form.branch" class="channel-select">
          <option v-for="c in FASTGPT_CHANNELS" :key="c.value" :value="c.value">{{ c.label }}</option>
        </select>
        <small>
          每天到点在该渠道最近的打包里取包：release → daily-YYYYMMDD-HHMM，main → main-YYYYMMDD-HHMM。
        </small>
      </div>

      <div class="form-group">
        <label>备注</label>
        <Input v-model="form.remark" placeholder="可选" />
      </div>

      <div class="modal-actions">
        <Button variant="outline" size="sm" :disabled="saving" @click="visible = false">取消</Button>
        <Button size="sm" :disabled="saving || !envIp" @click="handleSave">
          {{ saving ? '保存中...' : '保存' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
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
.time-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.time-row :deep(input) {
  max-width: 90px;
  text-align: center;
}
.time-sep {
  font-size: 15px;
  color: var(--text);
}
</style>
