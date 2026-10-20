<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { cn } from '@/lib/utils'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <div
    data-slot="sheet-header"
    :class="cn('gap-2 flex flex-col pr-10', props.class)"
  >
    <slot />
  </div>
</template>
