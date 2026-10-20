<script setup lang="ts">
import { computed } from 'vue'
import { useTableStore } from '../stores/table'
import { probeBadge, capText, naKeysOf } from '../utils/probe'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'

const props = defineProps<{ show: boolean; row: Record<string, any> | null }>()
const emit = defineEmits<{ 'update:show': [v: boolean] }>()

const table = useTableStore()

const cols = computed(() => table.currentColumns)

const entries = computed(() => {
  if (!props.row) return []
  const naKeys = naKeysOf(props.row.model_type)
  return cols.value
    .filter((c) => c.key !== 'probe_status')
    .map((c) => {
      let v = props.row?.[c.key]
      if (c.type === 'fk_bare_metal') v = table.getBareMetalLabel(props.row?.[c.key])
      else if (c.type === 'fk_hci') v = table.getHciLabel(props.row?.[c.key])
      else if (c.type === 'cap') v = capText(v)
      // embedding/rerank 不涉及的字段：展示层直接标注（无需等待后端 na 落库）
      const text = naKeys.includes(c.key)
        ? '不涉及'
        : v === undefined || v === null || v === '' ? '-' : String(v)
      return { key: c.key, label: c.label, text, multiline: !!c.multiline }
    })
})

const badge = computed(() => probeBadge(props.row?.probe_status))
</script>

<template>
  <Dialog :open="show" @update:open="(v: boolean) => emit('update:show', v)">
    <DialogContent class="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2.5">
          {{ table.currentTabLabel }}详情
          <span
            class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
            :class="badge.cls"
          >
            <span
              class="inline-block size-1.5 rounded-full"
              :class="row?.probe_status === 'online' ? 'bg-green-500' : row?.probe_status === 'offline' ? 'bg-red-500' : 'bg-muted-foreground'"
            />
            {{ badge.text }}
          </span>
        </DialogTitle>
      </DialogHeader>
      <div class="divide-y">
        <div
          v-for="e in entries"
          :key="e.key"
          class="flex items-start gap-3 py-2 text-sm"
        >
          <div class="w-28 shrink-0 pt-0.5 text-muted-foreground">{{ e.label }}</div>
          <div
            class="min-w-0 flex-1 break-words"
            :class="e.multiline ? 'whitespace-pre-wrap' : ''"
          >
            {{ e.text }}
          </div>
        </div>
      </div>
      <div class="flex justify-end pt-2">
        <Button variant="outline" size="sm" @click="emit('update:show', false)">
          关闭
        </Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
