<script setup lang="ts">
import { ref, watch } from 'vue'
import { fetchDesktop } from '../api/desktops'
import type { DesktopItem } from '../types'

const show = defineModel<boolean>('show', { required: true })
const props = defineProps<{ desktop: DesktopItem | null }>()
const yamlText = ref('')
const detail = ref<DesktopItem | null>(null)
const loading = ref(false)

watch(() => show.value, async (v) => {
  if (v && props.desktop) {
    // 列表接口不含 yaml，打开详情时重新拉取详情接口获取 compose 配置
    detail.value = props.desktop
    yamlText.value = ''
    loading.value = true
    try {
      const d = await fetchDesktop(props.desktop.id)
      detail.value = d
      yamlText.value = d.yaml || ''
    } catch (e: any) {
      yamlText.value = `（获取详情失败: ${e?.response?.data?.detail || e?.message || e}）`
    } finally {
      loading.value = false
    }
  }
})

function copyYaml() {
  navigator.clipboard?.writeText(yamlText.value).then(() => alert('已复制 compose 配置'))
}
</script>

<template>
  <div v-if="show" class="modal-overlay" @click.self="show = false">
    <div class="modal modal-wide">
      <h3>桌面详情：{{ props.desktop?.name }}</h3>

      <div v-if="detail" class="detail-grid">
        <div class="detail-item"><span class="lbl">状态</span><span :class="['status-pill', detail.status]">{{ detail.status }}</span></div>
        <div class="detail-item"><span class="lbl">提供方</span>{{ detail.provider_name }}（{{ detail.provider_kind }}）</div>
        <div class="detail-item"><span class="lbl">端口块</span>{{ detail.base_port }}-{{ detail.base_port + 20 }}</div>
        <div class="detail-item"><span class="lbl">镜像</span>{{ detail.image }}</div>
        <div class="detail-item"><span class="lbl">PUID/PGID</span>{{ detail.puid }} / {{ detail.pgid }}</div>
        <div class="detail-item"><span class="lbl">TZ</span>{{ detail.tz }}</div>
        <div class="detail-item"><span class="lbl">shm_size</span>{{ detail.shm_size }}</div>
        <div class="detail-item"><span class="lbl">归属</span>{{ detail.owner }}</div>
        <div class="detail-item"><span class="lbl">创建时间</span>{{ detail.created_at }}</div>
      </div>

      <div class="urls">
        <span class="lbl">访问地址</span>
        <a :href="detail?.urls.http" target="_blank">{{ detail?.urls.http }}</a>
        <a :href="detail?.urls.https" target="_blank">{{ detail?.urls.https }}</a>
      </div>

      <div class="yaml-block">
        <div class="yaml-head">
          <span>{{ loading ? '加载中…' : 'compose 配置' }}</span>
          <button class="btn btn-outline btn-sm" :disabled="!yamlText || yamlText.startsWith('（')" @click="copyYaml">复制</button>
        </div>
        <pre>{{ yamlText || (loading ? '' : '（无 compose 配置）') }}</pre>
      </div>

      <div class="modal-actions">
        <button class="btn btn-outline" @click="show = false">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-wide { width: 640px; }
.detail-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 20px;
  margin-bottom: 16px;
}
.detail-item {
  font-size: 13px;
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.lbl {
  color: var(--text-secondary);
  font-size: 12px;
  flex-shrink: 0;
}
.detail-item > :not(.lbl) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status-pill {
  padding: 2px 10px;
  border-radius: 10px;
  font-size: 12px;
  background: var(--input-bg);
}
.status-pill.running { background: var(--primary-light); color: var(--primary); }
.status-pill.exited { background: var(--border); color: var(--text-secondary); }
.status-pill.absent { background: #fdeaea; color: var(--danger); }
.urls {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.urls a { color: var(--primary); text-decoration: none; }
.urls a:hover { text-decoration: underline; }
.yaml-block {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.yaml-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  background: var(--input-bg);
  font-size: 13px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border);
}
.yaml-block pre {
  margin: 0;
  padding: 12px;
  font-size: 12px;
  line-height: 1.5;
  overflow: auto;
  max-height: 260px;
  background: var(--bg-card);
  color: var(--text);
  font-family: var(--font-mono, ui-monospace, monospace);
}
.btn-sm { padding: 2px 10px; font-size: 12px; min-height: 24px; }
</style>
