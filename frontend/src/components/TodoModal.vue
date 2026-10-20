<script setup lang="ts">
import { computed } from 'vue'
import { ClipboardList, Plus } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import type { TodoItem } from '../types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'

const props = defineProps<{
  show: boolean
  todos: TodoItem[]
  newTodo: string
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  'update:new-todo': [value: string]
  add: []
  remove: [idx: number]
  save: []
}>()

const auth = useAuthStore()

const open = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const doneCount = computed(() => props.todos.filter((t) => t.done).length)

function onTodoChange() {
  emit('save')
}

function onTodoToggle(todo: TodoItem, v: any) {
  todo.done = v === true
  onTodoChange()
}

function onTodoTextInput(todo: TodoItem, e: Event) {
  todo.text = (e.target as HTMLInputElement).value
  onTodoChange()
}

function onNewTodoInput(value: string) {
  emit('update:new-todo', value)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>待办事项</DialogTitle>
        <DialogDescription class="sr-only">待办事项清单</DialogDescription>
      </DialogHeader>

      <div class="flex items-center justify-between gap-2">
        <span class="text-[13px] text-muted-foreground">共 {{ todos.length }} 项，已完成 {{ doneCount }} 项</span>
        <span v-if="!auth.isRoot" class="text-xs text-muted-foreground">仅 root 可编辑</span>
      </div>

      <div v-if="todos.length === 0" class="flex flex-col items-center justify-center gap-2 py-6 text-muted-foreground">
        <ClipboardList class="size-7 opacity-60" />
        <span class="text-[13px]">暂无待办事项</span>
      </div>

      <div v-else class="max-h-[340px] overflow-y-auto">
        <div v-for="(todo, idx) in todos" :key="idx" class="flex items-center gap-2 py-1.5">
          <Checkbox
            :model-value="todo.done"
            :disabled="!auth.isRoot"
            @update:model-value="(v: any) => onTodoToggle(todo, v)"
          />
          <Input
            v-if="auth.isRoot"
            :model-value="todo.text"
            class="h-7 flex-1 text-[13px]"
            :class="todo.done ? 'text-muted-foreground line-through opacity-60' : ''"
            @input="(e: Event) => onTodoTextInput(todo, e)"
          />
          <span
            v-else
            class="min-w-0 flex-1 text-sm"
            :class="todo.done ? 'text-muted-foreground line-through opacity-60' : ''"
          >
            {{ todo.text }}
          </span>
          <Button v-if="auth.isRoot" variant="destructive" size="xs" @click="emit('remove', idx)">删除</Button>
        </div>
      </div>

      <div v-if="auth.isRoot" class="flex items-center gap-2">
        <Input
          :model-value="newTodo"
          class="h-7 flex-1 text-[13px]"
          placeholder="添加新任务…"
          @input="(e: Event) => onNewTodoInput((e.target as HTMLInputElement).value)"
          @keyup.enter="emit('add')"
        />
        <Button size="sm" @click="emit('add')">
          <Plus class="size-3.5" />
          添加
        </Button>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="open = false">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
