<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { notifySuccess } from '../utils/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()

const auth = useAuthStore()
const table = useTableStore()
const loginForm = reactive({ username: '', password: '' })
const submitting = ref(false)
// 默认勾选：凭证写入浏览器缓存，30 天内免登录
const rememberMe = ref(true)

const open = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

function preventClose(e: Event) {
  e.preventDefault()
}

async function handleLogin() {
  if (submitting.value) return
  submitting.value = true
  try {
    const ok = await auth.login(loginForm.username, loginForm.password, rememberMe.value)
    if (ok) {
      open.value = false
      notifySuccess(`欢迎回来，${auth.name || auth.username}`)
      loginForm.username = ''
      loginForm.password = ''
      // 列表读接口要登录，登录前那一次注定 401；拿到 token 后补拉一次，避免停在空表
      // （不靠 60s 轮询自愈，也不走 switchTab —— 那会清掉用户当前筛选与页码）
      table.fetchRows()
      table.loadOptions()
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="sm:max-w-[400px] z-[100]"
      :show-close-button="false"
      @interact-outside="preventClose"
      @escape-key-down="preventClose"
    >
      <DialogHeader>
        <DialogTitle>登录 AI Builder ENV</DialogTitle>
        <DialogDescription class="sr-only">登录 AI Builder ENV 环境管理系统</DialogDescription>
      </DialogHeader>

      <form class="flex flex-col gap-3.5" @submit.prevent="handleLogin">
        <div class="flex flex-col gap-1.5">
          <Label for="login-username">账号</Label>
          <Input
            id="login-username"
            v-model="loginForm.username"
            placeholder="请输入工号"
            autofocus
            @keyup.enter="handleLogin"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <Label for="login-password">密码</Label>
          <Input
            id="login-password"
            v-model="loginForm.password"
            type="password"
            placeholder="请输入密码"
            @keyup.enter="handleLogin"
          />
        </div>

        <div class="flex items-center gap-2">
          <Checkbox id="login-remember" v-model="rememberMe" />
          <Label for="login-remember" class="text-[13px] font-normal text-muted-foreground">
            记住我（30 天内免登录）
          </Label>
        </div>
      </form>

      <Alert v-if="auth.loginError" variant="destructive">
        <AlertDescription>{{ auth.loginError }}</AlertDescription>
      </Alert>

      <DialogFooter>
        <Button variant="outline" @click="open = false">取消</Button>
        <Button
          :disabled="submitting || !loginForm.username || !loginForm.password"
          @click="handleLogin"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          登录
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
