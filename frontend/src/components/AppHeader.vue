<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import { useThemeStore } from '../stores/theme'

const auth = useAuthStore()
const theme = useThemeStore()

const emit = defineEmits<{
  'show-login': []
  'show-todo': []
  'show-change-password': []
}>()
</script>

<template>
  <header class="header">
    <h1 class="logo">
      <img src="../assets/logo.svg" alt="logo" class="logo-icon">AI Builder ENV
    </h1>
    <div class="header-actions">
      <button class="btn btn-todo" @click="emit('show-todo')" title="待办事项">
        <span>📋</span>
      </button>
      <button class="btn btn-icon" @click="theme.toggleTheme" :title="theme.dark ? '切换亮色' : '切换暗色'">
        <span v-if="theme.dark">☀️</span><span v-else>🌙</span>
      </button>
      <template v-if="auth.loggedIn">
        <span class="user-tag">{{ auth.name || auth.username }}</span>
        <button class="btn btn-outline btn-sm" @click="emit('show-change-password')" title="修改密码">🔑</button>
        <button class="btn btn-outline" @click="auth.logout">登出</button>
      </template>
      <button v-else class="btn btn-primary" @click="emit('show-login')">登录</button>
    </div>
  </header>
</template>
