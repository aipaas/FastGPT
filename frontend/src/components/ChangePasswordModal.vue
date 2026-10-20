<script setup lang="ts">
import { computed, ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { changePassword } from '../api/auth'
import { notifyError, notifySuccess } from '../utils/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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

const oldPwd = ref('')
const newPwd = ref('')
const confirmPwd = ref('')
const message = ref('')
const success = ref(false)
const submitting = ref(false)

const open = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

function reset() {
  oldPwd.value = ''
  newPwd.value = ''
  confirmPwd.value = ''
  message.value = ''
  success.value = false
}

function close() {
  reset()
  open.value = false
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
  submitting.value = true
  try {
    const data = await changePassword(oldPwd.value, newPwd.value)
    if (data.success) {
      success.value = true
      message.value = '密码修改成功，请重新登录'
      notifySuccess('密码修改成功')
    } else {
      message.value = data.message || '修改失败'
      notifyError(message.value)
    }
  } catch {
    message.value = '网络错误'
    notifyError(message.value)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-[400px]">
      <DialogHeader>
        <DialogTitle>修改密码</DialogTitle>
        <DialogDescription class="sr-only">修改当前账号登录密码</DialogDescription>
      </DialogHeader>

      <div class="flex flex-col gap-3.5">
        <div class="flex flex-col gap-1.5">
          <Label for="pwd-old">旧密码</Label>
          <Input id="pwd-old" v-model="oldPwd" type="password" placeholder="请输入旧密码" :disabled="success" />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="pwd-new">新密码</Label>
          <Input id="pwd-new" v-model="newPwd" type="password" placeholder="请输入新密码" :disabled="success" />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="pwd-confirm">确认新密码</Label>
          <Input id="pwd-confirm" v-model="confirmPwd" type="password" placeholder="请再次输入新密码" :disabled="success" />
        </div>
      </div>

      <Alert v-if="message" :variant="success ? 'default' : 'destructive'">
        <AlertDescription>{{ message }}</AlertDescription>
      </Alert>

      <DialogFooter>
        <Button variant="outline" @click="close">{{ success ? '关闭' : '取消' }}</Button>
        <Button v-if="!success" :disabled="submitting" @click="submit">
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          确认修改
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
