<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import type { TodoItem } from '../types'

defineProps<{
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

function onTodoChange() {
  emit('save')
}
</script>

<template>
  <div class="modal-overlay" v-if="show" @click.self="emit('update:show', false)">
    <div class="modal" style="width: 500px">
      <h3>待办事项</h3>
      <div class="todo-list">
        <div v-if="todos.length === 0" class="empty-cell" style="padding: 20px">暂无待办事项</div>
        <div v-for="(todo, idx) in todos" :key="idx" class="todo-item">
          <input type="checkbox" v-model="todo.done" class="todo-check" :disabled="!auth.isRoot" @change="onTodoChange">
          <template v-if="auth.isRoot">
            <input v-model="todo.text" class="todo-input" :class="{ done: todo.done }" @input="onTodoChange">
            <button class="btn btn-sm btn-danger" @click="emit('remove', idx)">删除</button>
          </template>
          <span v-else class="todo-text" :class="{ done: todo.done }">{{ todo.text }}</span>
        </div>
      </div>
      <div class="todo-add" v-if="auth.isRoot">
        <input :value="newTodo" @input="emit('update:new-todo', ($event.target as HTMLInputElement).value)" @keyup.enter="emit('add')" placeholder="添加新任务..." class="todo-input">
        <button class="btn btn-sm btn-primary" @click="emit('add')">添加</button>
      </div>
      <div class="modal-actions">
        <button class="btn btn-outline" @click="emit('update:show', false)">关闭</button>
      </div>
    </div>
  </div>
</template>
