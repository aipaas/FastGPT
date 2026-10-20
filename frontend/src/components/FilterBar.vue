<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Plus, Radar, Settings2, Zap } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { configModelsBatch, probeCapabilitiesAll } from '../api/probes'
import { fetchRows as apiFetchRows } from '../api/crud'
import { notifyError, notifySuccess, errorMessage } from '../utils/notify'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'

const auth = useAuthStore()
const table = useTableStore()
const showColMenu = ref(false)

function toggleColumn(key: string) {
  table.toggleColumn(key)
}

const emit = defineEmits<{ 'open-add': [] }>()

const modelTypeOptions = computed(() => [
  { label: '全部', value: '' },
  ...['embedding', 'rerank', 'p2t', 'LLM'].map((t) => ({ label: t, value: t })),
])

const maintainerOptions = computed(() => [
  { label: '全部', value: '' },
  ...table.fastgptMaintainers.map((m) => ({ label: m, value: m })),
])

// 一键配置在线模型（全部类型：LLM/embedding/rerank/p2t）
const showBatch = ref(false)
const batchEnvId = ref<number | null>(null)
const batchRunning = ref(false)
const batchSummary = ref('')

const BATCH_MODEL_TYPES = ['LLM', 'embedding', 'rerank', 'p2t'] as const
const batchModelTypes = [...BATCH_MODEL_TYPES]
const onlineCountByType = ref<Record<string, number>>({})
const selectedTypes = ref<string[]>([])

const totalOnlineCount = computed(() =>
  BATCH_MODEL_TYPES.reduce((s, t) => s + (onlineCountByType.value[t] || 0), 0),
)

function toggleBatchType(t: string) {
  const i = selectedTypes.value.indexOf(t)
  if (i >= 0) selectedTypes.value.splice(i, 1)
  else selectedTypes.value.push(t)
}

// 统计各类在线模型数量（按钮计数与弹窗共用）
async function refreshOnlineCounts() {
  try {
    const modelRows = await apiFetchRows('models')
    onlineCountByType.value = BATCH_MODEL_TYPES.reduce((acc, t) => {
      acc[t] = modelRows.filter((r: any) => r.model_type === t && r.probe_status === 'online').length
      return acc
    }, {} as Record<string, number>)
  } catch {
    onlineCountByType.value = {}
  }
}

// 进入 FastGPT 列表页即拉取一次，保证按钮计数不为 0
onMounted(() => {
  if (table.activeTab === 'fastgpt_envs') refreshOnlineCounts()
})
watch(() => table.activeTab, (tab) => {
  if (tab === 'fastgpt_envs') refreshOnlineCounts()
})

// 打开批量配置弹窗；可传入指定环境 id（列表操作列的「配置模型」按钮），否则按当前环境数默认
async function openBatch(envId?: number) {
  if (envId != null) {
    batchEnvId.value = envId
  } else {
    batchEnvId.value = table.fastgptEnvOptions.length === 1 ? table.fastgptEnvOptions[0].id : null
  }
  batchSummary.value = ''
  // 模型数据与当前 tab（fastgpt_envs）不同，打开时再刷新一次计数
  await refreshOnlineCounts()
  selectedTypes.value = [...BATCH_MODEL_TYPES]
  showBatch.value = true
}

defineExpose({ openBatch })

async function runBatch() {
  if (!batchEnvId.value) {
    notifyError('请选择目标 FastGPT 环境')
    return
  }
  if (!selectedTypes.value.length) {
    notifyError('请至少选择一种模型类型')
    return
  }
  batchRunning.value = true
  batchSummary.value = ''
  try {
    const res = await configModelsBatch({
      env_id: batchEnvId.value,
      model_types: selectedTypes.value,
    })
    batchSummary.value = `完成：配置 ${res.configured} 个、失败 ${res.failed} 个（共 ${res.total} 个在线模型）`
    if (res.failed > 0) {
      const bad = res.results.filter((r: any) => !r.ok).slice(0, 5)
      if (bad.length) {
        batchSummary.value += '\n失败明细：' + bad.map((r: any) => `${r.model}（${r.model_type}）: ${r.error}`).join('；')
      }
    }
    notifySuccess('一键配置完成')
  } catch (e: any) {
    notifyError(errorMessage(e, '一键配置失败'))
  } finally {
    batchRunning.value = false
  }
}

// 一键探测全部模型能力（状态/数值上限并发探测，结果落库并刷新列表）
const capsRunning = ref(false)
const showCapsResult = ref(false)
const capsSummary = ref('')

async function runCapsProbe() {
  capsRunning.value = true
  capsSummary.value = ''
  try {
    const res = await probeCapabilitiesAll()
    const lines: string[] = [
      `完成：探测 ${res.probed} 个、跳过 ${res.skipped} 个（共 ${res.total} 个模型）`,
    ]
    for (const r of res.results || []) {
      if (r.skipped) {
        lines.push(`- ${r.model}：跳过（${r.reason}）`)
      } else {
        const caps = r.capabilities || {}
        const fmt = (v: any) => (v === true ? '是' : v === false ? '否' : (v ?? '-'))
        const na = (k: string) => (caps[k] === 'na' ? '不涉及' : fmt(caps[k]))
        lines.push(
          `- ${r.model}：图片${na('vision')}、工具${na('function_call')}、`
          + `音频${na('audio')}、视频${na('video')}、思考${na('reasoning')}、`
          + `最大tokens ${caps.max_tokens === 'na' ? '不涉及' : (caps.max_tokens ?? '-')}、`
          + `最大上下文 ${caps.max_context === 'na' ? '不涉及' : (caps.max_context ?? '-')}`,
        )
      }
    }
    capsSummary.value = lines.join('\n')
    showCapsResult.value = true
    notifySuccess(`一键能力探测完成（${res.probed} 探测 / ${res.skipped} 跳过）`)
    await table.fetchRows()
  } catch (e: any) {
    notifyError(errorMessage(e, '一键能力探测失败'))
  } finally {
    capsRunning.value = false
  }
}
</script>

<template>
  <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
    <Button v-if="auth.loggedIn" size="sm" @click="emit('open-add')">
      <Plus class="size-4" />
      新增{{ table.currentTabLabel }}
    </Button>

    <div v-if="table.activeTab === 'models'" class="flex items-center gap-2">
      <span class="text-[13px] text-muted-foreground">模型类型</span>
      <div class="inline-flex rounded-lg border bg-muted/60 p-0.5">
        <button
          v-for="opt in modelTypeOptions"
          :key="opt.value"
          type="button"
          class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
          :class="
            table.modelTypeFilter === opt.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="table.modelTypeFilter = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <div v-if="table.activeTab === 'fastgpt_envs'" class="flex items-center gap-2">
      <span class="text-[13px] text-muted-foreground">维护人</span>
      <div class="inline-flex rounded-lg border bg-muted/60 p-0.5">
        <button
          v-for="opt in maintainerOptions"
          :key="opt.value"
          type="button"
          class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
          :class="
            table.fastgptMaintainerFilter === opt.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="table.fastgptMaintainerFilter = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <Button
      v-if="table.activeTab === 'fastgpt_envs' && auth.loggedIn"
      size="sm"
      variant="outline"
      @click="openBatch()"
    >
      <Zap class="size-4" />
      一键配置在线模型（{{ totalOnlineCount }}）
    </Button>

    <Button
      v-if="table.activeTab === 'models'"
      size="sm"
      variant="outline"
      :disabled="capsRunning"
      @click="runCapsProbe"
    >
      <Radar v-if="!capsRunning" class="size-4" />
      <span v-else class="animate-spin">◌</span>
      {{ capsRunning ? '能力探测中...' : '一键能力探测' }}
    </Button>

    <div v-if="showColMenu" class="fixed inset-0 z-40" @click="showColMenu = false" />
    <div class="relative ml-auto">
      <Button
        type="button"
        variant="outline"
        size="sm"
        title="自定义列显示"
        @click.stop="showColMenu = !showColMenu"
      >
        <Settings2 class="size-4" />
        自定义列
      </Button>
      <div
        v-if="showColMenu"
        class="absolute top-full right-0 z-50 mt-1 max-h-72 w-48 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md"
      >
        <label
          v-for="col in table.currentColumns"
          :key="col.key"
          class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
          @click.prevent="toggleColumn(col.key)"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-primary"
            :checked="!table.isColHidden(col.key)"
          >
          {{ col.label }}
        </label>
      </div>
    </div>

    <Dialog :open="showCapsResult" @update:open="(v: boolean) => (showCapsResult = v)">
      <DialogContent class="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>能力探测结果</DialogTitle>
        </DialogHeader>
        <pre class="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{{ capsSummary }}</pre>
        <div class="flex justify-end pt-2">
          <Button variant="outline" size="sm" @click="showCapsResult = false">关闭</Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog :open="showBatch" @update:open="(v: boolean) => (showBatch = v)">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>一键配置在线模型</DialogTitle>
        </DialogHeader>
        <div class="space-y-3">
          <p class="text-sm text-muted-foreground">
            把资源池中「在线」的模型推送到选定的 FastGPT 环境的模型配置里
            （已存在的同名模型会被覆盖更新）。
          </p>
          <div class="space-y-1.5">
            <label class="text-sm font-medium">模型类型</label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="t in batchModelTypes"
                :key="t"
                type="button"
                class="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                :class="
                  selectedTypes.includes(t)
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                "
                @click="toggleBatchType(t)"
              >
                {{ t }}（在线 {{ onlineCountByType[t] || 0 }}）
              </button>
            </div>
          </div>
          <div class="space-y-1.5">
            <label class="text-sm font-medium">目标环境</label>
            <select
              v-model="batchEnvId"
              class="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option :value="null" disabled>请选择 FastGPT 环境</option>
              <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.id">
                {{ opt.env_ip }}
              </option>
            </select>
          </div>
          <pre
            v-if="batchSummary"
            class="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs"
          >{{ batchSummary }}</pre>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" :disabled="batchRunning" @click="showBatch = false">
            关闭
          </Button>
          <Button size="sm" :disabled="batchRunning || !batchEnvId || !selectedTypes.length" @click="runBatch">
            <Zap v-if="!batchRunning" class="size-4" />
            <span v-if="batchRunning" class="animate-spin">◌</span>
            {{ batchRunning ? '配置中...' : '开始配置' }}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
</template>
