<script setup lang="ts">
const emit = defineEmits<{ 'open-deploy': [], 'open-bello-deploy': [], 'open-monitor-deploy': [] }>()
</script>

<template>
  <section class="tools-panel">
    <h2 class="tools-title">环境工具</h2>
    <div class="tools-grid">
      <button class="tool-card" @click="emit('open-bello-deploy')" title="FastGPT 部署">
        <span class="tool-icon">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5z"/>
            <path d="M2 17l10 5 10-5"/>
            <path d="M2 12l10 5 10-5"/>
          </svg>
        </span>
        <span class="tool-label">FastGPT 部署</span>
      </button>
      <button class="tool-card" @click="emit('open-deploy')" title="FastGPT 更新">
        <span class="tool-icon">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 2v6h-6"/>
            <path d="M3 12a9 9 0 0 1 15-6.7L21 8"/>
            <path d="M3 22v-6h6"/>
            <path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>
          </svg>
        </span>
        <span class="tool-label">FastGPT 更新</span>
      </button>
      <button class="tool-card" @click="emit('open-monitor-deploy')" title="注入环境监控">
        <span class="tool-icon">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
          </svg>
        </span>
        <span class="tool-label">注入环境监控</span>
      </button>
    </div>
  </section>
</template>
