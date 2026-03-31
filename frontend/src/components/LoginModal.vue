<script setup lang="ts">
import { reactive } from 'vue'
import { useAuthStore } from '../stores/auth'

defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()
const loginForm = reactive({ username: '', password: '' })

async function handleLogin() {
  const ok = await auth.login(loginForm.username, loginForm.password)
  if (ok) {
    emit('update:show', false)
    loginForm.username = ''
    loginForm.password = ''
  }
}
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="emit('update:show', false)">
    <div class="modal">
      <h3>登录</h3>
      <div class="form-group">
        <label>账号</label>
        <input v-model="loginForm.username" placeholder="请输入账号" @keyup.enter="handleLogin">
      </div>
      <div class="form-group">
        <label>密码</label>
        <input v-model="loginForm.password" type="password" placeholder="请输入密码" @keyup.enter="handleLogin">
      </div>
      <p class="error-text" v-if="auth.loginError">{{ auth.loginError }}</p>
      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">取消</button>
        <button class="btn btn-primary" @click="handleLogin">登录</button>
      </div>
    </div>
  </div>
</template>
