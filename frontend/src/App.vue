<script setup lang="ts">
import { useThemeStore } from './stores/theme'
import AppShell from './components/AppShell.vue'
import { Toaster } from './components/ui/sonner'
// vue-sonner 自带定位样式（缺了它 toast 会失去 fixed 定位，掉到页面左下角）
import 'vue-sonner/style.css'

// 创建即应用主题（写入 data-theme，暗色下的 shadcn 令牌随之生效）
useThemeStore()
</script>

<template>
  <div class="app-root flex h-full flex-col">
    <AppShell />
    <Toaster position="top-center" :duration="3000" rich-colors close-button />
  </div>
</template>

<style scoped>
.app-root {
  height: 100%;
}
</style>
