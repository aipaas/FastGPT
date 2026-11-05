<script setup lang="ts">
import { Menu, ClipboardList, Sun, Moon, Settings } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useThemeStore } from '../stores/theme'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'

const props = defineProps<{
  showMenuBtn?: boolean
  todoCount?: number
}>()

const emit = defineEmits<{
  'toggle-menu': []
  'show-login': []
  'show-todo': []
  'show-change-password': []
  'open-platform-settings': []
}>()

const auth = useAuthStore()
const theme = useThemeStore()

// 版本号来自 frontend/package.json（vite define 注入）
const version = __APP_VERSION__

function onUserSelect(key: string) {
  if (key === 'change-password') emit('show-change-password')
  if (key === 'logout') auth.logout()
}
</script>

<template>
  <div class="flex h-full w-full items-center justify-between gap-2">
    <div class="flex min-w-0 items-center gap-2">
      <Button
        v-if="props.showMenuBtn"
        variant="ghost"
        size="icon-sm"
        aria-label="菜单"
        @click="emit('toggle-menu')"
      >
        <Menu />
      </Button>
      <img src="../assets/logo.svg" alt="logo" class="size-[26px] shrink-0">
      <span class="truncate text-base font-bold tracking-[-0.3px]">AI Builder ENV</span>
      <Badge variant="secondary" class="hidden shrink-0 sm:inline-flex">v{{ version }}</Badge>
    </div>

    <div class="ml-auto flex min-w-0 items-center gap-1.5">
      <Button
        v-if="auth.loggedIn"
        variant="ghost"
        size="icon-sm"
        title="平台设置"
        aria-label="平台设置"
        @click="emit('open-platform-settings')"
      >
        <Settings />
      </Button>
      <div class="relative">
        <Button variant="ghost" size="icon-sm" title="待办事项" @click="emit('show-todo')">
          <ClipboardList />
        </Button>
        <Badge
          v-if="props.todoCount"
          variant="destructive"
          class="pointer-events-none absolute -top-1 -right-1 h-4 min-w-4 rounded-full px-1 text-[10px] leading-none"
        >
          {{ props.todoCount > 99 ? '99+' : props.todoCount }}
        </Badge>
      </div>

      <Button
        variant="ghost"
        size="icon-sm"
        :title="theme.dark ? '切换亮色' : '切换暗色'"
        @click="theme.toggleTheme"
      >
        <Sun v-if="theme.dark" />
        <Moon v-else />
      </Button>

      <DropdownMenu v-if="auth.loggedIn">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" class="h-9 min-w-0 max-w-[220px] gap-2 px-2 py-1 sm:max-w-[280px]">
            <span
              class="inline-flex size-[26px] items-center justify-center rounded-full bg-gradient-to-br from-[#5b8fb9] to-[#38bdf8] text-[13px] font-semibold text-white"
            >
              {{ (auth.name || auth.username || '?').slice(0, 1) }}
            </span>
            <span class="min-w-0 truncate text-[13px] font-medium">{{ auth.name || auth.username }}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-40">
          <DropdownMenuItem @select="onUserSelect('change-password')">修改密码</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem @select="onUserSelect('logout')">退出登录</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button v-else size="sm" @click="emit('show-login')">登录</Button>
    </div>
  </div>
</template>
