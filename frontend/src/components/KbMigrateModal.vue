<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notifyError, notifySuccess } from '../utils/notify'
import {
  probeEnvs, listDatasets, executeMigration, decide,
  type ProbeResult, type DatasetItem, type MigrateEvent, type DatasetResult,
} from '../api/kb_migrate'

// 视觉层遵循 Anthropic 官方 frontend-design skill 的原则（结构/交互沿用仓库
// Modal 惯例）：信息层级靠字重与留白而非装饰框线；状态色只在语义处出现。
const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

// ---- 步骤①：环境探测 ----
const srcIp = ref('')
const dstIp = ref('')
const probing = ref(false)
const probeResult = ref<ProbeResult | null>(null)
const datasets = ref<DatasetItem[]>([])
const loadingDatasets = ref(false)

// ---- 步骤②：知识库多选 ----
const selectedIds = ref<string[]>([])
const searchKey = ref('')

// ---- 步骤④：执行 ----
const showConfirm = ref(false)
const migrating = ref(false)
const taskId = ref('')
const blockedDim = ref(false)
const events = ref<MigrateEvent[]>([])
const results = ref<DatasetResult[]>([])

watch(visible, (v) => {
  if (!v) {
    // 关闭即重置：下次打开是干净的四步流（长任务进行中不允许关闭，见 migrating 门）
    probeResult.value = null
    datasets.value = []
    selectedIds.value = []
    events.value = []
    results.value = []
    blockedDim.value = false
  }
})

const dstGate = computed(() => {
  const dst = probeResult.value?.dst
  if (!dst?.ok) return { ok: false, reason: dst?.error || '未探测' }
  if (!dst.llm_count || !dst.embedding_count) {
    // 决议 4：LLM/embedding 任一为空不允许迁入，「确认」置灰
    return { ok: false, reason: `迁入侧模型不满足：LLM ${dst.llm_count ?? 0} 个 / embedding ${dst.embedding_count ?? 0} 个，任一为空不允许迁入` }
  }
  return { ok: true, reason: '' }
})

const filteredDatasets = computed(() => {
  const key = searchKey.value.trim().toLowerCase()
  if (!key) return datasets.value
  return datasets.value.filter((d) => d.name.toLowerCase().includes(key))
})

const selected = computed(() => datasets.value.filter((d) => selectedIds.value.includes(d.id)))

/** 挂靠预览（与后端 migrator 规则一致，2026-11-02 决议）：
 *  embedding 必须同名（向量空间一致性，换绑检索会悄悄失效）；
 *  LLM 不要求同名——各环境实例名常带后缀，迁入侧有可用 LLM 即可，后端自动选一个。 */
function bindingStatus(ds: DatasetItem, kind: 'vector' | 'agent') {
  const name = kind === 'vector' ? ds.vector_model : ds.agent_model
  const type = kind === 'vector' ? 'embedding' : 'llm'
  const models = probeResult.value?.dst?.model_names ?? []
  if (name && models.some((m) => m.name === name && m.type === type)) return { name, ok: true, hint: '同名模型' }
  if (kind === 'agent') {
    const llms = models.filter((m) => m.type === 'llm')
    return {
      name,
      ok: llms.length > 0,
      hint: llms.length ? `无同名，将挂靠可用 LLM「${llms[0].name}」` : '迁入侧无可用 LLM',
    }
  }
  return {
    name: name || '（引用失效）',
    ok: false,
    hint: name ? 'embedding 必须同名' : '迁出侧模型引用已失效',
  }
}

const allBindingOk = computed(() =>
  selected.value.every((ds) => bindingStatus(ds, 'vector').ok && bindingStatus(ds, 'agent').ok),
)

const canConfirm = computed(() =>
  !!probeResult.value?.src?.ok && dstGate.value.ok && selectedIds.value.length > 0 && allBindingOk.value && !migrating.value,
)

const PHASE_LABELS: Record<string, string> = {
  copy_files: '复制原文件',
  copy_vectors: '复制向量',
  copy_docs: '写入文档',
  verify: '校验',
}

/** 单一汇总进度条（2026-11-04）：所有阶段/所有知识库汇总为一根，
 *  pct 由后端按「库等权 × 阶段加权」折算（跳过的阶段自动记满，单调不回退），
 *  caption 给当前阶段明细与库序；后端每个事件都带 pct，取最新一条即可。 */
const progress = computed(() => {
  let pct: number | null = null
  let detail = ''
  for (let i = events.value.length - 1; i >= 0; i--) {
    const ev = events.value[i]
    if (pct === null && ev.pct != null) pct = ev.pct
    if (!detail && ev.phase_done != null && ev.phase_total != null && ev.phase_total > 0) {
      const label = PHASE_LABELS[ev.phase] ?? ev.phase
      const dsIdx = ev.done && ev.total ? `[${ev.done}/${ev.total}] ` : ''
      detail = `${dsIdx}${label} ${ev.phase_done}/${ev.phase_total}`
    }
    if (pct !== null && detail) break
  }
  return pct === null ? null : { pct, detail }
})

async function doProbe() {
  if (!srcIp.value.trim() || !dstIp.value.trim()) {
    notifyError('迁出与迁入 IP 均必填')
    return
  }
  probing.value = true
  results.value = []
  events.value = []
  try {
    probeResult.value = await probeEnvs(srcIp.value.trim(), dstIp.value.trim())
    if (probeResult.value.src.ok) {
      loadingDatasets.value = true
      try {
        datasets.value = await listDatasets(srcIp.value.trim())
        notifySuccess(`探测完成：迁出侧 ${datasets.value.length} 个知识库`)
      } finally {
        loadingDatasets.value = false
      }
    }
  } catch (e) {
    notifyError(`探测失败：${e instanceof Error ? e.message : e}`)
  } finally {
    probing.value = false
  }
}

function toggleSelect(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((x) => x !== id)
    : [...selectedIds.value, id]
}

function toggleAll() {
  const ids = filteredDatasets.value.map((d) => d.id)
  const allSelected = ids.every((id) => selectedIds.value.includes(id))
  selectedIds.value = allSelected
    ? selectedIds.value.filter((id) => !ids.includes(id))
    : [...new Set([...selectedIds.value, ...ids])]
}

async function startMigration() {
  showConfirm.value = false
  migrating.value = true
  blockedDim.value = false
  events.value = []
  results.value = []
  try {
    await executeMigration(srcIp.value.trim(), dstIp.value.trim(), selectedIds.value, (event) => {
      events.value = [...events.value, event]
      if (event.task_id) taskId.value = event.task_id
      if (event.reason === 'dim_mismatch') blockedDim.value = true  // 决议 5：暂停等裁决
      if (event.level === 'END') {
        results.value = event.results || []
        migrating.value = false
        blockedDim.value = false
        notifySuccess('迁移流程结束，请核对结果表')
      }
    })
  } catch (e) {
    migrating.value = false
    notifyError(`迁移异常：${e instanceof Error ? e.message : e}`)
  }
}

async function onDecision(action: 'reembed_continue' | 'cancel') {
  try {
    await decide(taskId.value, action)
    blockedDim.value = false
  } catch (e) {
    notifyError(`裁决提交失败：${e instanceof Error ? e.message : e}`)
  }
}

function fmtSide(side?: { ok: boolean; dataset_count?: number; llm_count?: number; embedding_count?: number; error?: string }) {
  if (!side) return '未探测'
  if (!side.ok) return `✗ ${side.error || '失败'}`
  return `✓ 知识库 ${side.dataset_count ?? 0} · LLM ${side.llm_count ?? 0} · embedding ${side.embedding_count ?? 0}`
}
</script>

<template>
  <div v-if="visible" class="tool-panel">
    <div class="flex flex-col gap-6">
      <!-- 步骤①：环境 -->
      <section class="flex flex-col gap-3">
        <h3 class="text-[13px] font-semibold tracking-[0.06em] text-muted-foreground">环境</h3>
        <div class="flex flex-wrap items-end gap-3">
          <div class="flex flex-col gap-1">
            <label class="text-xs text-muted-foreground">迁出服务器 IP <span class="text-red-500">*</span></label>
            <Input v-model="srcIp" placeholder="如 10.109.96.124" class="w-52" :disabled="migrating" />
          </div>
          <div class="flex flex-col gap-1">
            <label class="text-xs text-muted-foreground">迁入服务器 IP <span class="text-red-500">*</span></label>
            <Input v-model="dstIp" placeholder="如 10.109.96.125" class="w-52" :disabled="migrating" />
          </div>
          <Button size="sm" :disabled="probing || migrating" @click="doProbe">
            {{ probing ? '探测中…' : '探测' }}
          </Button>
        </div>
        <div v-if="probeResult" class="flex flex-col gap-1 text-xs">
          <div :class="probeResult.src.ok ? 'text-green-600' : 'text-red-500'">迁出侧 {{ fmtSide(probeResult.src) }}</div>
          <div :class="probeResult.dst.ok ? (dstGate.ok ? 'text-green-600' : 'text-amber-600') : 'text-red-500'">
            迁入侧 {{ fmtSide(probeResult.dst) }}
          </div>
          <div v-if="probeResult.dst.ok && !dstGate.ok" class="text-red-500">{{ dstGate.reason }}</div>
        </div>
      </section>

      <!-- 步骤②：知识库多选 -->
      <section class="flex min-h-0 flex-1 flex-col gap-3">
        <div class="flex items-center gap-3">
          <h3 class="text-[13px] font-semibold tracking-[0.06em] text-muted-foreground">知识库（{{ selectedIds.length }}/{{ datasets.length }}）</h3>
          <Input v-model="searchKey" placeholder="搜索名称" class="w-44" />
          <Button variant="outline" size="sm" :disabled="!datasets.length" @click="toggleAll">全选/清空</Button>
        </div>
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          <div class="max-h-[320px] overflow-y-auto">
            <table class="w-full text-sm">
              <thead class="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th class="w-10 p-2"></th>
                  <th class="p-2 font-semibold">名称</th>
                  <th class="p-2 font-semibold">类型</th>
                  <th class="p-2 font-semibold">集合</th>
                  <th class="p-2 font-semibold">切块</th>
                  <th class="p-2 font-semibold">向量模型</th>
                  <th class="p-2 font-semibold">挂靠</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="ds in filteredDatasets" :key="ds.id" class="border-t hover:bg-muted/40">
                  <td class="p-2">
                    <input type="checkbox" :checked="selectedIds.includes(ds.id)" @change="toggleSelect(ds.id)" />
                  </td>
                  <td class="p-2 font-medium">{{ ds.name }}</td>
                  <td class="p-2 text-muted-foreground">{{ ds.type }}</td>
                  <td class="p-2">{{ ds.collection_count }}</td>
                  <td class="p-2">{{ ds.data_count }}</td>
                  <td class="p-2 text-muted-foreground">{{ ds.vector_model || '-' }}</td>
                  <td class="p-2">
                    <span v-if="bindingStatus(ds, 'vector').ok && bindingStatus(ds, 'agent').hint === '同名模型'" class="text-green-600">✓ 同名模型</span>
                    <span v-else-if="bindingStatus(ds, 'vector').ok && bindingStatus(ds, 'agent').ok" class="text-amber-600">✓ {{ bindingStatus(ds, 'agent').hint }}</span>
                    <span v-else class="text-red-500">✗ {{ bindingStatus(ds, 'vector').ok ? bindingStatus(ds, 'agent').hint : bindingStatus(ds, 'vector').hint }}</span>
                  </td>
                </tr>
                <tr v-if="loadingDatasets">
                  <td colspan="7" class="p-4 text-center text-muted-foreground">加载中…</td>
                </tr>
                <tr v-else-if="!filteredDatasets.length">
                  <td colspan="7" class="p-4 text-center text-muted-foreground">
                    {{ datasets.length ? '无匹配' : '探测迁出侧后显示知识库清单' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- 步骤④入口：确认 -->
      <section class="flex items-center gap-3">
        <Button :disabled="!canConfirm" @click="showConfirm = true">确认</Button>
        <span v-if="probeResult && !dstGate.ok" class="text-xs text-red-500">{{ dstGate.reason }}</span>
        <span v-else-if="selectedIds.length && !allBindingOk" class="text-xs text-red-500">所选知识库缺同名 embedding 模型，无法挂靠（embedding 必须同名；LLM 不要求同名，自动挂迁入侧可用的）</span>
      </section>

      <!-- 进度与结果 -->
      <section v-if="events.length" class="flex flex-col gap-3">
        <h3 class="text-[13px] font-semibold tracking-[0.06em] text-muted-foreground">进度</h3>
        <!-- 决议 5：dim 不一致在此就地裁决 -->
        <div v-if="blockedDim" class="flex items-center gap-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm">
          <span class="text-amber-700">向量维度与迁入侧不一致，向量无法直接拷贝。</span>
          <Button size="sm" @click="onDecision('reembed_continue')">跳过向量拷贝、按迁入侧模型重嵌入继续</Button>
          <Button size="sm" variant="outline" @click="onDecision('cancel')">取消</Button>
        </div>
        <div v-if="progress" class="flex items-center gap-3">
          <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div class="h-1.5 rounded-full bg-primary transition-all" :style="{ width: progress.pct + '%' }" />
          </div>
          <span class="shrink-0 text-xs text-muted-foreground">
            {{ progress.detail }}{{ progress.detail ? ' · ' : '' }}总 {{ progress.pct }}%
          </span>
        </div>
        <div class="max-h-52 overflow-y-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs">
          <div v-for="(ev, i) in events" :key="i" :class="ev.level === 'ERROR' ? 'text-red-500' : ev.level === 'WARN' ? 'text-amber-600' : ''">
            [{{ ev.phase }}] {{ ev.message || '' }}
          </div>
        </div>
        <table v-if="results.length" class="w-full text-sm">
          <thead class="text-left text-xs text-muted-foreground">
            <tr>
              <th class="p-2 font-semibold">知识库</th>
              <th class="p-2 font-semibold">状态</th>
              <th class="p-2 font-semibold">集合</th>
              <th class="p-2 font-semibold">切块</th>
              <th class="p-2 font-semibold">向量</th>
              <th class="p-2 font-semibold">文件</th>
              <th class="p-2 font-semibold">说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in results" :key="r.dataset_id" class="border-t">
              <td class="p-2 font-medium">{{ r.name }}</td>
              <td class="p-2">
                <span v-if="r.status === 'success'" class="text-green-600">✓ 成功</span>
                <span v-else-if="r.status === 'degraded'" class="text-amber-600">△ 降级</span>
                <span v-else class="text-red-500">✗ 失败</span>
              </td>
              <td class="p-2">{{ r.collections ?? '-' }}</td>
              <td class="p-2">{{ r.datas ?? '-' }}</td>
              <td class="p-2">{{ r.vectors ?? '-' }}</td>
              <td class="p-2">{{ r.files ?? '-' }}</td>
              <td class="p-2 text-xs text-muted-foreground">{{ r.note || r.error || '' }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <!-- 二次确认：列出所选库与目标，确认后才真正发 execute（决议：双确认） -->
    <div v-if="showConfirm" class="modal-overlay" tabindex="-1" @keydown.esc="showConfirm = false" @click.self="showConfirm = false">
      <div class="modal" role="dialog" aria-modal="true">
        <h3>确认迁移</h3>
        <p class="mb-2 text-sm text-muted-foreground">
          将把以下 {{ selected.length }} 个知识库从 {{ srcIp }} 完整拷贝到 {{ dstIp }}（跳过解析与索引，允许与迁入侧同名）：
        </p>
        <ul class="mb-3 max-h-40 overflow-y-auto text-sm">
          <li v-for="ds in selected" :key="ds.id">· {{ ds.name }}（集合 {{ ds.collection_count }} / 切块 {{ ds.data_count }}）</li>
        </ul>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="showConfirm = false">取消</Button>
          <Button :disabled="migrating" @click="startMigration">开始迁移</Button>
        </div>
      </div>
    </div>
  </div>
</template>
