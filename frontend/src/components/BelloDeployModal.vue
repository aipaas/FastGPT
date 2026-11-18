<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useTableStore } from '../stores/table'
import { pingIP, fetchBelloVma } from '../api/deploy'
import type { LogEvent, BelloDeployForm, BelloVma } from '../types'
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'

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

// 自动获取 VMA：取的是「该渠道最近一次打包」，每天早上打开面板取一次即可
const vmaLoading = ref(false)
const vmaError = ref('')
const vmaInfo = ref<BelloVma | null>(null)

const channelLabel = computed(() =>
  props.deployForm.vmaChannel === 'main' ? '主干' : '发布分支',
)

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

/**
 * 按当前渠道取最近一次打包里的 VMA 地址。
 * 后端会把「为什么没取到」的审核轨迹（看了哪些打包、各自判成什么渠道）原样放在 400 的
 * detail 里，这里直接展示，避免用户只看到一个「获取失败」。
 */
async function loadVma() {
  if (vmaLoading.value) return
  vmaLoading.value = true
  vmaError.value = ''
  try {
    const info = await fetchBelloVma(props.deployForm.vmaChannel)
    vmaInfo.value = info
    props.deployForm.vmaUrl = info.vma_url
  } catch (e: any) {
    // 取不到就清空地址：宁可按钮置灰，也不要拿上一次的包（可能是别的渠道/旧的）去部署
    vmaInfo.value = null
    props.deployForm.vmaUrl = ''
    vmaError.value = e?.response?.data?.detail || e?.message || '获取 VMA 失败'
  } finally {
    vmaLoading.value = false
  }
}

// 打开面板 / 切到自动 / 切渠道时取一次最新（最近一次打包可能刚出新的）
watch(
  () => props.show,
  (show) => {
    if (show && props.deployForm.vmaMode === 'auto') loadVma()
  },
  { immediate: true },
)
watch(
  () => props.deployForm.vmaMode,
  (mode) => {
    if (mode === 'auto') loadVma()
  },
)
watch(
  () => props.deployForm.vmaChannel,
  () => {
    if (props.deployForm.vmaMode === 'auto') loadVma()
  },
)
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
          <Label>VMA 制品 <span class="text-destructive">*</span></Label>
          <Tabs v-model="deployForm.vmaMode">
            <TabsList>
              <TabsTrigger value="auto">自动获取</TabsTrigger>
              <TabsTrigger value="manual">手动指定</TabsTrigger>
            </TabsList>

            <TabsContent value="auto" class="flex flex-col gap-2">
              <div class="flex items-center gap-2">
                <Select
                  :model-value="deployForm.vmaChannel"
                  @update:model-value="(v: any) => (deployForm.vmaChannel = v === 'main' ? 'main' : 'release')"
                >
                  <SelectTrigger class="w-40">
                    <SelectValue placeholder="请选择渠道" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="release">release · 发布分支</SelectItem>
                    <SelectItem value="main">main · 主干</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="outline" :disabled="vmaLoading" @click="loadVma">
                  {{ vmaLoading ? '获取中...' : vmaInfo ? '重新获取' : '获取最新 VMA' }}
                </Button>
              </div>

              <div v-if="vmaError" class="vma-error">{{ vmaError }}</div>
              <div v-else-if="vmaLoading && !vmaInfo" class="text-xs text-muted-foreground">
                正在按{{ channelLabel }}渠道翻最近的打包...
              </div>
              <div v-else-if="vmaInfo" class="vma-info">
                <div>
                  打包：{{ vmaInfo.package_build_branch || '分支未知' }}
                  （ID {{ vmaInfo.package_build_id }}）
                </div>
                <div>完成时间：{{ vmaInfo.package_build_time || '未知' }}</div>
                <div class="break-all">模块分支：{{ vmaInfo.module_note }}</div>
                <a :href="vmaInfo.package_build_url" target="_blank" rel="noopener" class="vma-link">
                  在 Bello 里核对这次打包
                </a>
                <div class="vma-url">{{ vmaInfo.vma_url }}</div>
              </div>
            </TabsContent>

            <TabsContent value="manual" class="flex flex-col gap-1.5">
              <Input v-model="deployForm.vmaUrl" placeholder="http://.../*.vma" />
              <span class="text-xs text-muted-foreground">
                粘贴 Bello 打包详情里 .vma 制品的地址（约 7GB 的平台镜像）
              </span>
            </TabsContent>
          </Tabs>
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
.vma-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-radius: 6px;
  border: 1px solid var(--border, #e5e7eb);
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.55;
}
.vma-info .vma-link {
  color: #2563eb;
  text-decoration: underline;
  width: fit-content;
}
.vma-info .vma-url {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  word-break: break-all;
  color: var(--muted-foreground, #6b7280);
}
.vma-error {
  font-size: 12px;
  color: #f87171;
  word-break: break-all;
  white-space: pre-wrap;
}
</style>
