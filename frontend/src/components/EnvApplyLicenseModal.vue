<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { applyEnvLicense, type ApplyLicenseResult } from '../api/license'
import { errorMessage, notifyError, notifyLoading, notifySuccess } from '../utils/notify'

// 列表操作列「更多操作 → 申请授权」：对当前行环境走完整授权链
// （网关序号/设备信息 → 授权平台申请激活下载 → 导回 FastGPT）。
// 参数默认取平台设置的授权平台配置：客户信息、有效期=当天起 N 个月、配额/功能全开。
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

const form = ref({ remark: '', expired_time: '', customer: '', force: false })
const submitting = ref(false)
const lastResult = ref<ApplyLicenseResult | null>(null)

watch(
  () => props.show,
  (v) => {
    if (v) {
      form.value = { remark: '', expired_time: '', customer: '', force: false }
      submitting.value = false
      lastResult.value = null
    }
  },
)

async function handleSubmit() {
  if (!props.env?.id || submitting.value) return
  submitting.value = true
  const toastId = notifyLoading('正在申请授权（申请 → 激活 → 下载 → 导入）…')
  try {
    const res = await applyEnvLicense(props.env.id, form.value)
    lastResult.value = res
    notifySuccess(res.message || (res.skipped ? '已授权，跳过' : '授权成功'), toastId)
    visible.value = false
  } catch (e: any) {
    notifyError(errorMessage(e, '申请授权失败'), toastId)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div v-if="visible" class="modal-overlay" tabindex="-1" @keydown.esc="visible = false" @click.self="visible = false">
    <div class="modal modal-detail" role="dialog" aria-modal="true">
      <h3>申请授权 {{ envIp }}</h3>

      <div class="form-group">
        <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
        <div class="env-locked">{{ envIp }}</div>
        <small>已锁定为当前行环境，不可更改。已授权的环境默认跳过，需要重签请勾选强制。</small>
      </div>

      <div class="form-group">
        <label>备注内容</label>
        <Input v-model="form.remark" placeholder="填写开通备注信息(选填)" />
      </div>

      <div class="form-group">
        <label>授权有效期</label>
        <Input v-model="form.expired_time" type="date" placeholder="留空 = 申请当天起 3 个月" />
        <small>留空按全局配置（申请当天起 N 个月）；也可以指定固定截止日期。</small>
      </div>

      <div class="form-group">
        <label>客户信息</label>
        <Input v-model="form.customer" placeholder="留空 = 全局配置默认（hlf）" />
      </div>

      <div class="form-group">
        <label class="checkbox-label">
          <input v-model="form.force" type="checkbox" />
          强制重新授权（已授权也重签）
        </label>
      </div>

      <div class="modal-actions">
        <Button variant="outline" :disabled="submitting" @click="visible = false">取消</Button>
        <Button :disabled="submitting" @click="handleSubmit">{{ submitting ? '提交中…' : '申请授权' }}</Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.env-locked {
  padding: 8px 10px;
  border: 1px solid var(--border, #d9d9d9);
  border-radius: 6px;
  background: var(--muted, #f6f6f6);
  font-family: monospace;
}
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
</style>
