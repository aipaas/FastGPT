<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'

const auth = useAuthStore()
const table = useTableStore()

const emit = defineEmits<{ 'open-add': [] }>()
</script>

<template>
  <div class="toolbar">
    <button v-if="auth.loggedIn" class="btn btn-primary" @click="emit('open-add')">+ 新增</button>
    <div v-if="table.activeTab === 'models'" class="filter-group">
      <span class="filter-label">模型类型：</span>
      <button :class="['filter-tag', { active: table.modelTypeFilter === '' }]" @click="table.modelTypeFilter = ''">全部</button>
      <button
        v-for="t in ['embedding', 'rerank', 'p2t', 'LLM']"
        :key="t"
        :class="['filter-tag', { active: table.modelTypeFilter === t }]"
        @click="table.modelTypeFilter = t"
      >{{ t }}</button>
    </div>
    <div v-if="table.activeTab === 'fastgpt_envs'" class="filter-group">
      <span class="filter-label">维护人：</span>
      <button :class="['filter-tag', { active: table.fastgptMaintainerFilter === '' }]" @click="table.fastgptMaintainerFilter = ''">全部</button>
      <button
        v-for="m in table.fastgptMaintainers"
        :key="m"
        :class="['filter-tag', { active: table.fastgptMaintainerFilter === m }]"
        @click="table.fastgptMaintainerFilter = m"
      >{{ m }}</button>
    </div>
  </div>
</template>
