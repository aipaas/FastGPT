<script setup lang="ts">
import { ref } from 'vue'
import { changePassword } from '../api/auth'

defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const oldPwd = ref('')
const newPwd = ref('')
const confirmPwd = ref('')
const message = ref('')
const success = ref(false)

function reset() {
  oldPwd.value = ''
  newPwd.value = ''
  confirmPwd.value = ''
  message.value = ''
  success.value = false
}

function close() {
  reset()
  emit('update:show', false)
}

async function submit() {
  message.value = ''
  if (!oldPwd.value || !newPwd.value) {
    message.value = '请填写所有字段'
    return
  }
  if (newPwd.value !== confirmPwd.value) {
    message.value = '两次输入的新密码不一致'
    return
  }
  try {
    const data = await changePassword(oldPwd.value, newPwd.value)
    if (data.success) {
      success.value = true
      message.value = '密码修改成功，请重新登录'
    } else {
      message.value = data.message || '修改失败'
    }
  } catch {
    message.value = '网络错误'
  }
}
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="close">
    <div class="modal" style="max-width: 380px">
      <h3>修改密码</h3>
      <div class="form-group">
        <label>旧密码</label>
        <input type="password" v-model="oldPwd" placeholder="请输入旧密码" :disabled="success">
      </div>
      <div class="form-group">
        <label>新密码</label>
        <input type="password" v-model="newPwd" placeholder="请输入新密码" :disabled="success">
      </div>
      <div class="form-group">
        <label>确认新密码</label>
        <input type="password" v-model="confirmPwd" placeholder="请再次输入新密码" :disabled="success">
      </div>
      <p v-if="message" :style="{ color: success ? 'var(--success, green)' : 'var(--danger, red)', margin: '8px 0' }">{{ message }}</p>
      <div class="modal-actions">
        <button class="btn btn-outline" @click="close">{{ success ? '关闭' : '取消' }}</button>
        <button v-if="!success" class="btn btn-primary" @click="submit">确认修改</button>
      </div>
    </div>
  </div>
</template>
