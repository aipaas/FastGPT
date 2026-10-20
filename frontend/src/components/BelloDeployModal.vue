<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useTableStore } from '../stores/table'
import { pingIP } from '../api/deploy'
import type { LogEvent, BelloDeployForm } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'

const props = defineProps<{
  show: boolean
  deploying: boolean
  deployDone: boolean
  deployLogs: LogEvent[]
  deployForm: BelloDeployForm
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  start: []
  close: []
  'add-to-library': []
}>()

const table = useTableStore()
const logRef = ref<HTMLElement | null>(null)
const pinging = ref(false)
const pingResult = ref<null | boolean>(null)

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const hciOptions = computed(() =>
  table.hciOptions.map((o) => ({ label: o.link || `ID:${o.id}`, value: String(o.id) })),
)

const canStart = computed(
  () =>
    !!props.deployForm.hciId &&
    !!props.deployForm.targetIp &&
    !!props.deployForm.vmaUrl &&
    props.deployForm.cpu > 0 &&
    props.deployForm.memory > 0,
)

const deploymentSucceeded = computed(() =>
  props.deployDone && props.deployLogs.some((log) => log.level === 'END' && log.code === 0),
)

const resourceRegistrationFailed = computed(() =>
  props.deployLogs.some((log) => log.level === 'WARN' && log.message.includes('资源管理')),
)

watch(() => props.deployForm.targetIp, () => { pingResult.value = null })

watch(
  () => props.deployLogs.length,
  () => {
    nextTick(() => {
      const el = logRef.value
      if (el) el.scrollTop = el.scrollHeight
    })
  },
)

async function handlePing() {
  const ip = props.deployForm.targetIp.trim()
  if (!ip) return
  pinging.value = true
  pingResult.value = null
  try {
    const { reachable } = await pingIP(ip)
    pingResult.value = reachable
  } catch {
    pingResult.value = null
  } finally {
    pinging.value = false
  }
}
</script>

<template>
  <div v-if="visible" class="tool-panel">
    <template v-if="!deploying">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-1.5">
          <Label>HCI 环境 <span class="text-destructive">*</span></Label>
          <Select
            :model-value="deployForm.hciId === null || deployForm.hciId === undefined ? '' : String(deployForm.hciId)"
            @update:model-value="(v: any) => (deployForm.hciId = Number(v))"
          >
            <SelectTrigger class="w-full">
              <SelectValue placeholder="请选择 HCI 环境" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="o in hciOptions" :key="o.value" :value="o.value">
                {{ o.label }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div class="flex flex-col gap-1.5">
          <Label>目标 FastGPT IP <span class="text-destructive">*</span></Label>
          <div class="flex items-center gap-2">
            <Input v-model="deployForm.targetIp" placeholder="如 10.103.66.126" />
            <Button
              variant="outline"
              :disabled="pinging || !deployForm.targetIp.trim()"
              @click="handlePing"
            >
              {{ pinging ? '探活中...' : '探活' }}
            </Button>
          </div>
          <span v-if="pingResult === true" class="ping-result occupied">IP 已占用（可达）</span>
          <span v-else-if="pingResult === false" class="ping-result available">IP 可用（不可达）</span>
        </div>

        <div class="flex flex-col gap-1.5">
          <Label>虚拟机规格 <span class="text-destructive">*</span></Label>
          <div class="flex w-full items-center gap-3">
            <div class="flex flex-1 items-center gap-2">
              <span class="shrink-0 text-[13px] text-muted-foreground">CPU</span>
              <Input
                :model-value="String(deployForm.cpu)"
                type="number"
                min="1"
                @update:model-value="(v: any) => (deployForm.cpu = Number(v) || 0)"
              />
            </div>
            <div class="flex flex-1 items-center gap-2">
              <span class="shrink-0 text-[13px] text-muted-foreground">内存 GB</span>
              <Input
                :model-value="String(deployForm.memory)"
                type="number"
                min="1"
                @update:model-value="(v: any) => (deployForm.memory = Number(v) || 0)"
              />
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <Label>VMA 制品链接 <span class="text-destructive">*</span></Label>
          <Input v-model="deployForm.vmaUrl" placeholder="http://.../*.vma" />
        </div>

        <label class="flex cursor-pointer items-start gap-2 rounded-md border p-3">
          <Checkbox v-model="deployForm.registerResource" class="mt-0.5" />
          <span class="min-w-0">
            <span class="block text-sm font-medium">部署成功后加入 FastGPT 资源管理</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">
              按目标 IP 匹配已有资源，已存在时更新该资源，不重复新增
            </span>
          </span>
        </label>
      </div>
    </template>

    <template v-else>
      <div class="mb-2.5 flex items-center gap-2">
        <Badge v-if="!deployDone" variant="outline" class="text-amber-500">进行中</Badge>
        <Badge v-else-if="deploymentSucceeded" variant="outline" class="text-green-500">已完成</Badge>
        <Badge v-else variant="outline" class="text-destructive">部署失败</Badge>
        <span class="text-xs text-muted-foreground">{{ deployLogs.length }} 条日志</span>
      </div>
      <div ref="logRef" class="deploy-log" style="max-height: 560px">
        <div v-for="(log, i) in deployLogs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
          {{ log.message }}
        </div>
      </div>
    </template>

    <div class="flex justify-end gap-2">
      <Button
        v-if="deploymentSucceeded && !deploying && props.deployForm.targetIp && (!props.deployForm.registerResource || resourceRegistrationFailed)"
        variant="outline"
        @click="emit('add-to-library')"
      >
        手动添加到资源库
      </Button>
      <Button v-if="!deploying" variant="outline" @click="emit('close')">取消</Button>
      <Button v-if="!deploying" :disabled="!canStart" @click="emit('start')">开始部署</Button>
      <Button v-else :disabled="!deployDone" @click="emit('close')">关闭</Button>
    </div>
  </div>
</template>

<style scoped>
.ping-result {
  font-size: 12px;
  font-weight: 500;
}
.ping-result.available {
  color: #22c55e;
}
.ping-result.occupied {
  color: #f87171;
}
</style>
