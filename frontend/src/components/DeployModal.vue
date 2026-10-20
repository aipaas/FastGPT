<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { useTableStore } from '../stores/table'
import type { LogEvent } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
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
  deployForm: { belloUrl: string; host: string; port: string; user: string; password: string }
  autoForm: { host: string; branch: string; port: string; user: string; password: string }
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  start: []
  startAuto: [] // 自动更新模式
  close: []
}>()

const table = useTableStore()
const logRef = ref<HTMLElement | null>(null)

// 更新模式：custom=自定义（手动输入Bello URL），auto=自动（指定分支）
const updateMode = ref<'custom' | 'auto'>('custom')

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const envOptions = computed(() =>
  table.fastgptEnvOptions.map((o) => ({ label: o.env_ip, value: o.env_ip })),
)

const canStart = computed(() =>
  updateMode.value === 'custom'
    ? !!props.deployForm.belloUrl && !!props.deployForm.host
    : !!props.autoForm.host && !!props.autoForm.branch,
)

// Auto-scroll log container
watch(
  () => props.deployLogs.length,
  () => {
    nextTick(() => {
      const el = logRef.value
      if (el) el.scrollTop = el.scrollHeight
    })
  },
)

// 切换模式时清空表单
watch(updateMode, () => {
  if (updateMode.value === 'custom') {
    props.deployForm.belloUrl = ''
    props.deployForm.host = ''
  } else {
    props.autoForm.host = ''
    props.autoForm.branch = 'aipaas-develop-1.6.0'
  }
})

function onStart() {
  if (updateMode.value === 'custom') emit('start')
  else emit('startAuto')
}
</script>

<template>
  <div v-if="visible" class="tool-panel">
    <Tabs v-if="!deploying" v-model="updateMode">
      <TabsList>
        <TabsTrigger value="custom">自定义更新</TabsTrigger>
        <TabsTrigger value="auto">自动更新</TabsTrigger>
      </TabsList>

      <TabsContent value="custom" class="flex flex-col gap-3">
        <div class="flex flex-col gap-1.5">
          <Label>Bello 构建链接 <span class="text-destructive">*</span></Label>
          <Input v-model="deployForm.belloUrl" placeholder="https://bello.xxx/detail/12345" />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label>目标服务器 IP <span class="text-destructive">*</span></Label>
          <Select
            :model-value="deployForm.host"
            @update:model-value="(v: any) => (deployForm.host = String(v ?? ''))"
          >
            <SelectTrigger class="w-full">
              <SelectValue placeholder="请选择 FastGPT 环境" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="o in envOptions" :key="String(o.value)" :value="o.value">
                {{ o.label }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="flex flex-col gap-3 sm:flex-row">
          <div class="flex flex-1 flex-col gap-1.5">
            <Label>SSH 端口</Label>
            <Input v-model="deployForm.port" placeholder="22345" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <Label>SSH 用户名</Label>
            <Input v-model="deployForm.user" placeholder="root" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label>SSH 密码</Label>
          <Input v-model="deployForm.password" type="password" placeholder="adminsangfornetwork" />
        </div>
      </TabsContent>

      <TabsContent value="auto" class="flex flex-col gap-3">
        <div class="flex flex-col gap-1.5">
          <Label>目标服务器 IP <span class="text-destructive">*</span></Label>
          <Select
            :model-value="autoForm.host"
            @update:model-value="(v: any) => (autoForm.host = String(v ?? ''))"
          >
            <SelectTrigger class="w-full">
              <SelectValue placeholder="请选择 FastGPT 环境" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="o in envOptions" :key="String(o.value)" :value="o.value">
                {{ o.label }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label>升级包分支 <span class="text-destructive">*</span></Label>
          <Input v-model="autoForm.branch" placeholder="aipaas-develop-1.6.0" />
          <p class="text-xs leading-relaxed text-muted-foreground">
            自动查询 platform-pack 该分支当天最新成功构建，提取 agent-builder-chart 包进行更新（1.5.0 及以前为 fastgpt-chart）
          </p>
        </div>
      </TabsContent>
    </Tabs>

    <template v-else>
      <div class="mb-2.5 flex items-center gap-2">
        <Badge v-if="!deployDone" variant="outline" class="text-amber-500">进行中</Badge>
        <Badge v-else variant="outline" class="text-green-500">已完成</Badge>
        <span class="text-xs text-muted-foreground">{{ deployLogs.length }} 条日志</span>
      </div>
      <div ref="logRef" class="deploy-log" style="max-height: 560px">
        <div v-for="(log, i) in deployLogs" :key="i" :class="['log-line', 'log-' + log.level.toLowerCase()]">
          {{ log.message }}
        </div>
      </div>
    </template>

    <div class="flex justify-end gap-2">
      <Button v-if="!deploying" variant="outline" @click="emit('close')">取消</Button>
      <Button v-if="!deploying" :disabled="!canStart" @click="onStart">开始更新</Button>
      <Button v-else :disabled="!deployDone" @click="emit('close')">关闭</Button>
    </div>
  </div>
</template>
