<script setup lang="ts">
import { useTableStore } from '../stores/table'

const table = useTableStore()
</script>

<template>
  <div class="pagination" v-if="table.totalPages > 1">
    <button class="btn btn-sm btn-outline" :disabled="table.currentPage <= 1" @click="table.currentPage--">&laquo; 上一页</button>
    <span class="page-info">{{ table.currentPage }} / {{ table.totalPages }}</span>
    <button class="btn btn-sm btn-outline" :disabled="table.currentPage >= table.totalPages" @click="table.currentPage++">&raquo; 下一页</button>
  </div>
</template>
