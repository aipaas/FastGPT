<script setup lang="ts">
const emit = defineEmits<{ 'open-deploy': [], 'open-bello-deploy': [], 'open-monitor-deploy': [], 'open-model-config': [], 'open-scheduled-tasks': [], 'open-mock-llm': [], 'open-mock-tools': [], 'open-mock-files': [], 'open-mock-sites': [] }>()
</script>

<template>
  <section class="tools-panel">
    <h2 class="tools-title">环境工具</h2>
    <div class="tools-grid">
      <button class="tool-card" @click="emit('open-bello-deploy')" title="FastGPT 部署">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5z"/>
            <path d="M2 17l10 5 10-5"/>
            <path d="M2 12l10 5 10-5"/>
          </svg>
        </span>
        <span class="tool-label">FastGPT 部署</span>
      </button>
      <button class="tool-card" @click="emit('open-deploy')" title="FastGPT 更新">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 1024 1024" fill="currentColor">
            <path d="M43.52 541.44A32 32 0 0 1 11.52 512a500.48 500.48 0 0 1 932.48-256 30.08 30.08 0 0 1 0 32 32 32 0 0 1-28.16 16h-221.44a32 32 0 0 1-32-32 32 32 0 0 1 32-32h161.92A436.48 436.48 0 0 0 75.52 512a32 32 0 0 1-32 29.44zM512 1009.92a495.36 495.36 0 0 1-425.6-237.44 32 32 0 0 1 0-32 32.64 32.64 0 0 1 28.16-16.64h196.48a32 32 0 1 1 0 64H175.36A437.12 437.12 0 0 0 948.48 512a32 32 0 0 1 64 0A500.48 500.48 0 0 1 512 1009.92z"/>
          </svg>
        </span>
        <span class="tool-label">FastGPT 更新</span>
      </button>
      <button class="tool-card" @click="emit('open-model-config')" title="FastGPT 模型配置">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 1024 1024" fill="currentColor">
            <path d="M779.52 111.936c51.2 29.568 56.32 107.136 28.352 213.12l-61.888-16.256c21.056-79.872 17.6-132.16 1.536-141.44-14.4-8.32-55.36 9.856-107.968 58.752-36.8 34.176-75.776 79.808-113.6 132.928h5.44c258.688 0 467.136 64.064 467.136 165.824 0 59.136-64.64 102.4-170.432 131.2l-16.832-61.76c79.68-21.76 123.264-50.816 123.264-69.44 0-16.64-36.224-42.944-104.896-64.064-77.76-23.936-184.32-37.76-298.24-37.76-16.384 0-32.64 0.256-48.64 0.768a1368.192 1368.192 0 0 0-62.464 110.912c7.296 13.696 14.912 27.392 22.848 41.088 56.96 98.752 122.24 184.064 181.888 239.424 52.608 48.896 93.504 67.136 107.904 58.816 15.616-9.024 19.456-59.072-0.128-136.128-12.352-48.64-32.896-104.32-60.16-162.56l57.984-27.136c28.864 61.696 50.816 121.152 64.192 173.952 26.24 102.976 20.48 178.24-29.888 207.296-88.128 50.88-247.872-97.536-377.216-321.664l-0.768-1.152a831.36 831.36 0 0 0-45.696 136.128c-16 70.016-11.328 114.56 3.072 122.88 15.616 8.96 60.928-12.736 117.824-68.224l44.672 45.824c-76.16 74.24-144.192 106.88-194.496 77.76-74.56-43.008-51.2-201.856 36.16-385.472-15.936-31.616-30.08-62.656-42.368-92.672-26.368 5.12-50.88 11.072-73.024 17.92-68.672 21.12-104.896 47.424-104.896 64.064 0 18.048 41.472 46.4 117.952 67.968l-17.344 61.568c-102.272-28.8-164.608-71.424-164.608-129.536 0-65.92 87.424-115.968 219.264-143.104-42.432-127.744-42.752-228.48 14.336-261.44 51.2-29.568 120.96 4.8 198.784 81.984l-45.056 45.44c-58.624-58.112-105.6-81.28-121.728-72-14.4 8.32-19.136 52.864-3.072 122.88 5.12 22.592 12.16 46.784 20.992 72.128 31.36-4.224 64.448-7.424 98.944-9.408 119.808-182.592 254.592-294.592 332.8-249.408zM380.416 431.488l-8.96 1.088c4.352 10.304 8.96 20.736 13.76 31.296 5.504-10.112 11.2-20.224 17.024-30.336l2.688-4.672c-8.256 0.768-16.448 1.664-24.512 2.56z"/>
          </svg>
        </span>
        <span class="tool-label">FastGPT模型配置</span>
      </button>
      <button class="tool-card" @click="emit('open-scheduled-tasks')" title="周期性任务">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <polyline points="12 6 12 12 16 14"/>
          </svg>
        </span>
        <span class="tool-label">周期性任务</span>
      </button>
      <button class="tool-card" @click="emit('open-mock-llm')" title="Mock 模型">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="3" width="20" height="14" rx="2"/>
            <path d="M8 21h8M12 17v4"/>
            <circle cx="9" cy="10" r="1" fill="currentColor"/>
            <circle cx="15" cy="10" r="1" fill="currentColor"/>
            <path d="M9 13s1 1 3 1 3-1 3-1"/>
          </svg>
        </span>
        <span class="tool-label">Mock 模型</span>
      </button>
      <button class="tool-card" @click="emit('open-mock-tools')" title="Mock 工具（HTTP/MCP 调用验证）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
          </svg>
        </span>
        <span class="tool-label">Mock 工具</span>
      </button>
      <button class="tool-card" @click="emit('open-mock-files')" title="Mock 文件库（FastGPT API 知识库验证）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
            <path d="M8 13h8M8 16h5"/>
          </svg>
        </span>
        <span class="tool-label">Mock 文件库</span>
      </button>
      <button class="tool-card" @click="emit('open-mock-sites')" title="Mock 站点（FastGPT 通用知识库「网页链接」验证）">
        <span class="tool-icon">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <path d="M2 12h20"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
        </span>
        <span class="tool-label">Mock 站点</span>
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
