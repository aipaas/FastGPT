<script setup lang="ts">
import { computed } from 'vue'
import { toolItems } from '../config/nav'

const emit = defineEmits<{
  'open-deploy': []
  'open-bello-deploy': []
  'open-monitor-deploy': []
  'open-model-config': []
  'open-scheduled-tasks': []
  'open-mock-llm': []
  'open-mock-tools': []
  'open-mock-files': []
  'open-mock-sites': []
  'open-mock-ldap': []
  'open-mock-dingtalk': []
}>()

const eventMap: Record<string, () => void> = {
  'bello-deploy': () => emit('open-bello-deploy'),
  'update': () => emit('open-deploy'),
  'model-config': () => emit('open-model-config'),
  'scheduled-tasks': () => emit('open-scheduled-tasks'),
  'mock-llm': () => emit('open-mock-llm'),
  'mock-tools': () => emit('open-mock-tools'),
  'mock-files': () => emit('open-mock-files'),
  'mock-sites': () => emit('open-mock-sites'),
  'mock-ldap': () => emit('open-mock-ldap'),
  'mock-dingtalk': () => emit('open-mock-dingtalk'),
  'monitor-deploy': () => emit('open-monitor-deploy'),
}

const items = computed(() => toolItems)

function onCardClick(key: string, disabled?: boolean) {
  if (disabled) return
  eventMap[key]?.()
}
</script>

<template>
  <div class="mb-[18px]">
    <div class="mb-2.5 flex items-baseline gap-2.5">
      <span class="text-[13px] font-semibold tracking-[0.06em] text-muted-foreground">工具箱</span>
      <span class="text-xs text-muted-foreground/70">点击卡片打开对应能力</span>
    </div>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      <button
        v-for="item in items"
        :key="item.key"
        type="button"
        :disabled="item.disabled"
        class="h-full rounded-xl border bg-card p-3 text-left text-card-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0 disabled:hover:shadow-sm"
        @click="onCardClick(item.key, item.disabled)"
      >
        <div class="flex flex-col items-start gap-0.5">
          <span
            class="mb-1 inline-flex size-[34px] items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-[18px]"
            v-html="item.icon"
          />
          <span class="text-[13px] leading-[1.4] font-semibold">{{ item.label }}</span>
          <span class="text-[11px] leading-[1.5] text-muted-foreground">{{ item.desc }}</span>
        </div>
      </button>
    </div>
  </div>
</template>
