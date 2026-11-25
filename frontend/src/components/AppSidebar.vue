<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronRight } from 'lucide-vue-next'
import { resourceTabs, toolItems, effectTestItems, MOCK_TOOL_PREFIX, MIGRATE_TOOL_KEY } from '../config/nav'
import type { TableName } from '../types'

const props = defineProps<{ collapsed: boolean; activeTab: TableName; activeTool: string }>()
const emit = defineEmits<{ 'switch-tab': [key: TableName]; 'open-tool': [key: string] }>()

const MOCK_GROUP_KEY = 'tool:mock'
const MOCK_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8z"/></svg>'

/** SSO 测试工具分组：mock LDAP、mock OAuth2、钉钉同步、企业微信同步、飞书同步 */
const SSO_GROUP_KEY = 'tool:sso'
const SSO_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
const SSO_TOOL_KEYS = ['mock-ldap', 'mock-oauth2', 'mock-dingtalk', 'mock-wecom-sync', 'mock-feishu-sync']

interface NavOption {
  key: string
  label: string
  icon: string
  disabled?: boolean
  children?: NavOption[]
}

function toOption(key: string, label: string, icon: string, disabled?: boolean): NavOption {
  return { key, label, icon, disabled }
}

const resourceOptions = computed<NavOption[]>(() =>
  resourceTabs
    .filter((t) => t.key !== 'mock_models')
    .map((t) => toOption(`tab:${t.key}`, t.label, t.icon)),
)

/** 工具分组：mock-* 归入「测试工具 mock」子菜单（LDAP/钉钉归入 SSO 组），其余平铺。
 *  「FastGPT 数据迁移」固定排在「SSO 测试工具」分组正上方，故单独收集后插入。 */
const toolOptions = computed<NavOption[]>(() => {
  const entries: NavOption[] = []
  const mockChildren: NavOption[] = []
  const ssoChildren: NavOption[] = []
  let migrateOption: NavOption | null = null
  toolItems.forEach((item) => {
    const option = toOption(`tool:${item.key}`, item.label, item.icon, item.disabled)
    if (SSO_TOOL_KEYS.includes(item.key)) ssoChildren.push(option)
    else if (item.key.startsWith(MOCK_TOOL_PREFIX)) mockChildren.push(option)
    else if (item.key === MIGRATE_TOOL_KEY) migrateOption = option
    else entries.push(option)
  })
  if (migrateOption) entries.push(migrateOption)
  if (ssoChildren.length) {
    entries.push({ key: SSO_GROUP_KEY, label: 'SSO 测试工具', icon: SSO_ICON, children: ssoChildren })
  }
  if (mockChildren.length) {
    entries.push({ key: MOCK_GROUP_KEY, label: '测试工具 mock', icon: MOCK_ICON, children: mockChildren })
  }
  return entries
})

/** 效果测试分组：与「工具」并列的一级菜单 */
const effectTestOptions = computed<NavOption[]>(() =>
  effectTestItems.map((item) => toOption(`tool:${item.key}`, item.label, item.icon, item.disabled)),
)

const menuValue = computed(() => (props.activeTool ? `tool:${props.activeTool}` : `tab:${props.activeTab}`))

// 分组默认收起，仅在打开组内工具时自动展开对应分组
const expandedKeys = ref<string[]>([])
watch(
  () => props.activeTool,
  (key) => {
    const groupKey = SSO_TOOL_KEYS.includes(key)
      ? SSO_GROUP_KEY
      : key.startsWith(MOCK_TOOL_PREFIX)
        ? MOCK_GROUP_KEY
        : null
    if (groupKey && !expandedKeys.value.includes(groupKey)) {
      expandedKeys.value = [...expandedKeys.value, groupKey]
    }
  },
  { immediate: true },
)

function toggleGroup(key: string) {
  expandedKeys.value = expandedKeys.value.includes(key)
    ? expandedKeys.value.filter((k) => k !== key)
    : [...expandedKeys.value, key]
}

function onUpdate(key: string) {
  if (key.startsWith('tab:')) emit('switch-tab', key.slice(4) as TableName)
  else if (key.startsWith('tool:')) emit('open-tool', key.slice(5))
}
</script>

<template>
  <div class="flex flex-col gap-0.5 px-2 pt-2 pb-5">
    <div>
      <div
        v-if="!collapsed"
        class="px-3 pt-3.5 pb-1.5 text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase"
      >
        资源管理
      </div>
      <div v-else class="h-2" />

      <button
        v-for="opt in resourceOptions"
        :key="opt.key"
        type="button"
        class="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition-colors"
        :class="[
          menuValue === opt.key ? 'bg-primary/10 text-primary' : 'text-foreground/85 hover:bg-muted',
          collapsed ? 'justify-center px-0' : '',
        ]"
        :title="collapsed ? opt.label : undefined"
        @click="onUpdate(opt.key)"
      >
        <span class="nav-svg-icon shrink-0 [&_svg]:size-[18px]" v-html="opt.icon" />
        <span v-if="!collapsed" class="truncate">{{ opt.label }}</span>
      </button>
    </div>

    <div>
      <div
        v-if="!collapsed"
        class="px-3 pt-3.5 pb-1.5 text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase"
      >
        工具
      </div>
      <div v-else class="h-2" />

      <template v-for="opt in toolOptions" :key="opt.key">
        <button
          v-if="!opt.children"
          type="button"
          :disabled="opt.disabled"
          class="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          :class="[
            menuValue === opt.key ? 'bg-primary/10 text-primary' : 'text-foreground/85 hover:bg-muted',
            collapsed ? 'justify-center px-0' : '',
          ]"
          :title="collapsed ? opt.label : undefined"
          @click="onUpdate(opt.key)"
        >
          <span class="nav-svg-icon shrink-0 [&_svg]:size-[18px]" v-html="opt.icon" />
          <span v-if="!collapsed" class="truncate">{{ opt.label }}</span>
        </button>

        <div v-else>
          <button
            type="button"
            class="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13.5px] font-medium text-foreground/85 transition-colors hover:bg-muted"
            :class="collapsed ? 'justify-center px-0' : ''"
            :title="collapsed ? opt.label : undefined"
            @click="toggleGroup(opt.key)"
          >
            <span class="nav-svg-icon shrink-0 [&_svg]:size-[18px]" v-html="opt.icon" />
            <span v-if="!collapsed" class="flex-1 truncate text-left">{{ opt.label }}</span>
            <ChevronDown v-if="!collapsed && expandedKeys.includes(opt.key)" class="size-4 shrink-0 text-muted-foreground" />
            <ChevronRight v-else-if="!collapsed" class="size-4 shrink-0 text-muted-foreground" />
          </button>

          <div v-show="expandedKeys.includes(opt.key) && !collapsed" class="mt-0.5 flex flex-col gap-0.5 pl-4">
            <button
              v-for="child in opt.children"
              :key="child.key"
              type="button"
              :disabled="child.disabled"
              class="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              :class="menuValue === child.key ? 'bg-primary/10 text-primary' : 'text-foreground/80 hover:bg-muted'"
              @click="onUpdate(child.key)"
            >
              <span class="nav-svg-icon shrink-0 [&_svg]:size-4" v-html="child.icon" />
              <span class="truncate">{{ child.label }}</span>
            </button>
          </div>
        </div>
      </template>
    </div>

    <div>
      <div
        v-if="!collapsed"
        class="px-3 pt-3.5 pb-1.5 text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase"
      >
        效果测试
      </div>
      <div v-else class="h-2" />

      <button
        v-for="opt in effectTestOptions"
        :key="opt.key"
        type="button"
        :disabled="opt.disabled"
        class="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        :class="[
          menuValue === opt.key ? 'bg-primary/10 text-primary' : 'text-foreground/85 hover:bg-muted',
          collapsed ? 'justify-center px-0' : '',
        ]"
        :title="collapsed ? opt.label : undefined"
        @click="onUpdate(opt.key)"
      >
        <span class="nav-svg-icon shrink-0 [&_svg]:size-[18px]" v-html="opt.icon" />
        <span v-if="!collapsed" class="truncate">{{ opt.label }}</span>
      </button>
    </div>
  </div>
</template>
