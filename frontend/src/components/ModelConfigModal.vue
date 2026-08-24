<script setup lang="ts">
import { ref, reactive, onMounted, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { fetchModelOptions, probeModel, configFastGPTModels } from '../api/model_config'
import type { ModelOptionsByType } from '../api/model_config'
import ProbeIcon from './ProbeIcon.vue'

defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()
const table = useTableStore()

const modelOptions = ref<ModelOptionsByType>({})
const form = reactive({
  fastgptEnvId: null as number | null,
  embeddingId: null as number | null,
  rerankId: null as number | null,
  p2tId: null as number | null,
  llmId: null as number | null,
})

interface ProbeResult { loading: boolean; ok: null | boolean; msg: string }
const probeResults = reactive<Record<string, ProbeResult>>({
  embedding: { loading: false, ok: null, msg: '' },
  rerank: { loading: false, ok: null, msg: '' },
  p2t: { loading: false, ok: null, msg: '' },
  LLM: { loading: false, ok: null, msg: '' },
})

const submitting = ref(false)
const submitMsg = ref('')
const submitOk = ref<null | boolean>(null)

async function loadModelOptions() {
  try {
    modelOptions.value = await fetchModelOptions()
  } catch {
    modelOptions.value = {}
  }
}

watch(() => form.embeddingId, () => { probeResults.embedding = { loading: false, ok: null, msg: '' } })
watch(() => form.rerankId, () => { probeResults.rerank = { loading: false, ok: null, msg: '' } })
watch(() => form.p2tId, () => { probeResults.p2t = { loading: false, ok: null, msg: '' } })
watch(() => form.llmId, () => { probeResults.LLM = { loading: false, ok: null, msg: '' } })

function getModelById(type: string, id: number | null) {
  if (!id) return null
  return (modelOptions.value[type] || []).find(m => m.id === id) || null
}

async function handleProbe(type: string, id: number | null) {
  if (!id) return
  const model = getModelById(type, id)
  if (!model) return
  const state = probeResults[type]
  state.loading = true
  state.ok = null
  state.msg = ''
  try {
    const res = await probeModel({
      api: model.api,
      key: model.key,
      model_name: model.model_name,
      model_type: type,
    })
    state.ok = res.ok
    state.msg = res.message
  } catch (e: any) {
    state.ok = false
    state.msg = e?.response?.data?.detail || '请求失败'
  } finally {
    state.loading = false
  }
}

async function handleSubmit() {
  if (!form.fastgptEnvId) {
    submitMsg.value = '请选择 FastGPT 环境'
    submitOk.value = false
    return
  }
  const envOpt = table.fastgptEnvOptions.find(o => o.id === form.fastgptEnvId)
  if (!envOpt) return

  submitting.value = true
  submitMsg.value = ''
  submitOk.value = null

  try {
    const res = await configFastGPTModels({
      fastgpt_ip: envOpt.env_ip,
      embedding_id: form.embeddingId,
      rerank_id: form.rerankId,
      p2t_id: form.p2tId,
      llm_id: form.llmId,
    })
    submitOk.value = res.ok
    const parts = [...res.results]
    if (res.errors.length) parts.push(...res.errors.map(e => `❌ ${e}`))
    submitMsg.value = parts.join('；') || '配置完成'
  } catch (e: any) {
    submitOk.value = false
    submitMsg.value = e?.response?.data?.detail || '配置失败'
  } finally {
    submitting.value = false
  }
}

function close() {
  submitMsg.value = ''
  submitOk.value = null
  emit('update:show', false)
}

onMounted(loadModelOptions)
</script>

<template>
  <div class="modal-overlay" v-if="show">
    <div class="modal" style="width: 520px">
      <h3>FastGPT 模型配置</h3>

      <div v-if="!auth.loggedIn" style="color:var(--danger);margin:16px 0">请先登录后再进行模型配置</div>

      <template v-else>
        <!-- FastGPT 环境 -->
        <div class="form-group">
          <label>FastGPT 环境 <span style="color:var(--danger)">*</span></label>
          <select v-model="form.fastgptEnvId">
            <option :value="null">-- 请选择 FastGPT 环境 --</option>
            <option v-for="opt in table.fastgptEnvOptions" :key="opt.id" :value="opt.id">{{ opt.env_ip }}</option>
          </select>
        </div>

        <!-- Embedding -->
        <div class="form-group">
          <label>Embedding 模型</label>
          <div class="model-row">
            <select v-model="form.embeddingId" class="model-select">
              <option :value="null">-- 不配置 --</option>
              <option v-for="m in (modelOptions.embedding || [])" :key="m.id" :value="m.id">{{ m.model_name }}{{ m.creator ? `（${m.creator}）` : '' }}</option>
            </select>
            <button
              class="btn btn-sm btn-probe-inline"
              :class="{ 'probe-ok': probeResults.embedding.ok === true, 'probe-fail': probeResults.embedding.ok === false }"
              :disabled="!form.embeddingId || probeResults.embedding.loading"
              @click="handleProbe('embedding', form.embeddingId)"
              title="探测"
            >
              <span v-if="probeResults.embedding.loading" class="probe-spin">⟳</span>
              <ProbeIcon v-else :size="16" />
            </button>
            <span v-if="probeResults.embedding.ok !== null" class="probe-inline-msg" :class="probeResults.embedding.ok ? 'probe-tag-ok' : 'probe-tag-fail'">
              {{ probeResults.embedding.msg }}
            </span>
          </div>
        </div>

        <!-- Rerank -->
        <div class="form-group">
          <label>Rerank 模型</label>
          <div class="model-row">
            <select v-model="form.rerankId" class="model-select">
              <option :value="null">-- 不配置 --</option>
              <option v-for="m in (modelOptions.rerank || [])" :key="m.id" :value="m.id">{{ m.model_name }}{{ m.creator ? `（${m.creator}）` : '' }}</option>
            </select>
            <button
              class="btn btn-sm btn-probe-inline"
              :class="{ 'probe-ok': probeResults.rerank.ok === true, 'probe-fail': probeResults.rerank.ok === false }"
              :disabled="!form.rerankId || probeResults.rerank.loading"
              @click="handleProbe('rerank', form.rerankId)"
              title="探测"
            >
              <span v-if="probeResults.rerank.loading" class="probe-spin">⟳</span>
              <ProbeIcon v-else :size="16" />
            </button>
            <span v-if="probeResults.rerank.ok !== null" class="probe-inline-msg" :class="probeResults.rerank.ok ? 'probe-tag-ok' : 'probe-tag-fail'">
              {{ probeResults.rerank.msg }}
            </span>
          </div>
        </div>

        <!-- P2T -->
        <div class="form-group">
          <label>P2T 模型</label>
          <div class="model-row">
            <select v-model="form.p2tId" class="model-select">
              <option :value="null">-- 不配置 --</option>
              <option v-for="m in (modelOptions.p2t || [])" :key="m.id" :value="m.id">{{ m.model_name }}{{ m.creator ? `（${m.creator}）` : '' }}</option>
            </select>
            <button
              class="btn btn-sm btn-probe-inline"
              :class="{ 'probe-ok': probeResults.p2t.ok === true, 'probe-fail': probeResults.p2t.ok === false }"
              :disabled="!form.p2tId || probeResults.p2t.loading"
              @click="handleProbe('p2t', form.p2tId)"
              title="探测"
            >
              <span v-if="probeResults.p2t.loading" class="probe-spin">⟳</span>
              <ProbeIcon v-else :size="16" />
            </button>
            <span v-if="probeResults.p2t.ok !== null" class="probe-inline-msg" :class="probeResults.p2t.ok ? 'probe-tag-ok' : 'probe-tag-fail'">
              {{ probeResults.p2t.msg }}
            </span>
          </div>
        </div>

        <!-- LLM -->
        <div class="form-group">
          <label>LLM 模型</label>
          <div class="model-row">
            <select v-model="form.llmId" class="model-select">
              <option :value="null">-- 不配置 --</option>
              <option v-for="m in (modelOptions.LLM || [])" :key="m.id" :value="m.id">{{ m.model_name }}{{ m.creator ? `（${m.creator}）` : '' }}</option>
            </select>
            <button
              class="btn btn-sm btn-probe-inline"
              :class="{ 'probe-ok': probeResults.LLM.ok === true, 'probe-fail': probeResults.LLM.ok === false }"
              :disabled="!form.llmId || probeResults.LLM.loading"
              @click="handleProbe('LLM', form.llmId)"
              title="探测"
            >
              <span v-if="probeResults.LLM.loading" class="probe-spin">⟳</span>
              <ProbeIcon v-else :size="16" />
            </button>
            <span v-if="probeResults.LLM.ok !== null" class="probe-inline-msg" :class="probeResults.LLM.ok ? 'probe-tag-ok' : 'probe-tag-fail'">
              {{ probeResults.LLM.msg }}
            </span>
          </div>
        </div>

        <!-- Submit result -->
        <div v-if="submitMsg" class="submit-result" :class="submitOk ? 'result-ok' : 'result-fail'">
          <svg v-if="submitOk" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><polyline points="20 6 9 17 4 12"/></svg>
          <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          <span>{{ submitMsg }}</span>
        </div>
      </template>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="close">取消</button>
        <button v-if="auth.loggedIn" class="btn btn-primary" @click="handleSubmit" :disabled="submitting">
          {{ submitting ? '配置中...' : '确定' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.model-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.model-select {
  flex: 1;
}
.btn-probe-inline {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
  color: var(--primary);
  border-color: var(--primary);
  flex-shrink: 0;
}
.btn-probe-inline:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.probe-ok { color: #22c55e; border-color: #22c55e; }
.probe-fail { color: var(--danger, #ef4444); border-color: var(--danger, #ef4444); }
.probe-inline-msg {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.probe-tag-ok { color: #22c55e; }
.probe-tag-fail { color: var(--danger, #ef4444); }
.probe-spin {
  display: inline-block;
  animation: spin 0.8s linear infinite;
  font-size: 14px;
  line-height: 1;
}
@keyframes spin { to { transform: rotate(360deg); } }
.submit-result {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 10px 0 0;
  padding: 8px 12px;
  border-radius: var(--radius);
  font-size: 0.88em;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}
.result-ok {
  background: #f0fdf4;
  color: #16a34a;
  border: 1px solid #bbf7d0;
}
.result-fail {
  background: #fef2f2;
  color: #dc2626;
  border: 1px solid #fecaca;
}
</style>
