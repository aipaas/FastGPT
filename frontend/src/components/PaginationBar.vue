<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { useTableStore } from '../stores/table'
import { Button } from '@/components/ui/button'

const table = useTableStore()

const total = computed(() => table.filteredRows.length)

/** 页码窗口：总页数较多时用省略号折叠 */
const pageList = computed<(number | '...')[]>(() => {
  const tp = table.totalPages
  const cur = table.currentPage
  if (tp <= 7) return Array.from({ length: tp }, (_, i) => i + 1)
  const list: (number | '...')[] = [1]
  const start = Math.max(2, cur - 1)
  const layoutEnd = Math.min(tp - 1, cur + 1)
  if (start > 2) list.push('...')
  for (let i = start; i <= layoutEnd; i++) list.push(i)
  if (layoutEnd < tp - 1) list.push('...')
  list.push(tp)
  return list
})

function go(p: number) {
  if (p >= 1 && p <= table.totalPages) table.currentPage = p
}
</script>

<template>
  <div class="mt-3.5 flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
    <span class="shrink-0 whitespace-nowrap text-[13px] text-muted-foreground">共 {{ total }} 条</span>

    <div class="flex flex-wrap items-center justify-end gap-1.5">
      <Button variant="outline" size="icon" class="size-10 shrink-0" :disabled="table.currentPage <= 1" @click="go(table.currentPage - 1)">
        <ChevronLeft />
      </Button>

      <template v-for="(p, i) in pageList" :key="`${p}-${i}`">
        <span v-if="p === '...'" class="min-w-10 text-center text-[13px] text-muted-foreground">…</span>
        <Button
          v-else
          :variant="p === table.currentPage ? 'default' : 'outline'"
          size="sm"
          class="h-10 min-w-10 shrink-0 px-2 text-[13px]"
          @click="go(p as number)"
        >
          {{ p }}
        </Button>
      </template>

      <Button variant="outline" size="icon" class="size-10 shrink-0" :disabled="table.currentPage >= table.totalPages" @click="go(table.currentPage + 1)">
        <ChevronRight />
      </Button>
    </div>

    <div class="flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground">
      <span class="shrink-0 whitespace-nowrap">每页</span>
      <div class="w-[104px] shrink-0">
        <select
          class="h-10 w-full rounded-lg border border-border bg-background px-2 text-[13px] text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :value="table.pageSize"
          @change="table.setPageSize(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="n in table.pageSizeOptions" :key="n" :value="n">{{ n }} 条/页</option>
        </select>
      </div>
    </div>
  </div>
</template>
