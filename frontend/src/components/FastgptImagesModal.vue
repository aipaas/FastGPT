<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  fetchFastgptImages,
  type FastgptImageComponent,
  type FastgptImagesResponse,
} from '../api/fastgpt_images'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { errorMessage, notifyError, notifySuccess } from '../utils/notify'

const props = defineProps<{ show: boolean }>()

const data = ref<FastgptImagesResponse | null>(null)
const loading = ref(false)
const error = ref('')
const search = ref('')
/** 每个组件当前选中的 tag（key → tag） */
const picked = ref<Record<string, string>>({})

const components = computed<FastgptImageComponent[]>(() => data.value?.components || [])

const filtered = computed(() => {
  const kw = search.value.trim().toLowerCase()
  if (!kw) return components.value
  return components.value.filter(
    (c) =>
      c.name.toLowerCase().includes(kw) ||
      c.repo.toLowerCase().includes(kw) ||
      c.description.toLowerCase().includes(kw) ||
      c.tags.some((t) => t.toLowerCase().includes(kw)),
  )
})

function pickDefaults(list: FastgptImageComponent[]) {
  const next: Record<string, string> = {}
  for (const c of list) {
    const current = picked.value[c.key]
    next[c.key] = current && c.tags.includes(current) ? current : c.latest || c.tags[0] || ''
  }
  picked.value = next
}

async function load(refresh = false) {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    data.value = await fetchFastgptImages(refresh)
    pickDefaults(data.value.components)
  } catch (e: any) {
    error.value = errorMessage(e, '加载镜像列表失败')
    notifyError(error.value)
  } finally {
    loading.value = false
  }
}

watch(
  () => props.show,
  (v) => {
    if (v && !data.value) load(false)
  },
  { immediate: true },
)

function imageRef(c: FastgptImageComponent) {
  const tag = picked.value[c.key]
  return tag ? `${c.image}:${tag}` : ''
}

function dockerCmd(c: FastgptImageComponent) {
  const ref_ = imageRef(c)
  return ref_ ? `docker pull ${ref_}` : ''
}

function ctrCmd(c: FastgptImageComponent) {
  const ref_ = imageRef(c)
  // 该 registry 只走 HTTPS，ctr 不能加 --plain-http
  return ref_ ? `ctr -n k8s.io image pull ${ref_}` : ''
}

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
  } finally {
    document.body.removeChild(ta)
  }
}

function copyText(value: string, label: string) {
  if (!value) return
  // 以 http:// 访问属 insecure context，navigator.clipboard 为 undefined，需回退 execCommand
  const done = () => notifySuccess(`${label}已复制`)
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(value).then(done).catch(() => { fallbackCopy(value); done() })
  } else {
    fallbackCopy(value)
    done()
  }
}

function copyAll() {
  const lines = filtered.value.filter((c) => !c.error && imageRef(c)).map(dockerCmd)
  if (!lines.length) return
  copyText(lines.join('\n'), `${lines.length} 条 docker pull`)
}
</script>

<template>
  <div v-if="show" class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">registry</Badge>
        <span class="font-mono text-sm">{{ data?.registry || 'docker.sangfor.com' }}</span>
        <span v-if="data?.fetchedAt" class="text-xs text-muted-foreground">
          更新于 {{ data.fetchedAt.replace('T', ' ') }}
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Input v-model="search" class="h-8 w-[220px]" placeholder="搜索组件 / 仓库 / tag" />
        <Button variant="outline" size="sm" :disabled="loading" @click="load(true)">
          {{ loading ? '刷新中…' : '刷新' }}
        </Button>
        <Button size="sm" :disabled="loading || !filtered.length" @click="copyAll">复制全部 docker pull</Button>
      </div>
    </div>

    <div
      v-if="error"
      class="mb-3 shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {{ error }}
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto rounded-lg border">
      <Table>
        <TableHeader class="sticky top-0 z-10">
          <TableRow class="bg-muted hover:bg-muted">
            <TableHead class="font-semibold">组件</TableHead>
            <TableHead class="font-semibold">仓库</TableHead>
            <TableHead class="w-[230px] font-semibold">标签</TableHead>
            <TableHead class="w-[70px] font-semibold">tag 数</TableHead>
            <TableHead class="w-[240px] font-semibold">拉取命令</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="c in filtered" :key="c.key">
            <TableCell class="align-top">
              <strong>{{ c.name }}</strong>
              <div class="mt-0.5 text-xs text-muted-foreground">{{ c.description }}</div>
            </TableCell>
            <TableCell class="align-top font-mono text-xs">
              {{ c.repo }}
            </TableCell>
            <TableCell class="align-top">
              <div v-if="c.error" class="text-xs text-destructive">{{ c.error }}</div>
              <Select
                v-else
                :model-value="picked[c.key]"
                @update:model-value="(v: any) => (picked[c.key] = String(v))"
              >
                <SelectTrigger class="h-8">
                  <SelectValue placeholder="选择 tag" />
                </SelectTrigger>
                <SelectContent class="max-h-[280px]">
                  <SelectItem v-for="t in c.tags" :key="t" :value="t">{{ t }}</SelectItem>
                </SelectContent>
              </Select>
            </TableCell>
            <TableCell class="align-top text-xs text-muted-foreground">{{ c.error ? '-' : c.tagCount }}</TableCell>
            <TableCell class="align-top">
              <div class="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  :disabled="!!c.error || !imageRef(c)"
                  class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  @click="copyText(dockerCmd(c), 'docker pull 命令')"
                >
                  复制 docker
                </button>
                <button
                  type="button"
                  :disabled="!!c.error || !imageRef(c)"
                  class="whitespace-nowrap rounded-md border px-2.5 py-0.5 text-xs transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  @click="copyText(ctrCmd(c), 'ctr pull 命令')"
                >
                  复制 ctr
                </button>
              </div>
              <div v-if="!c.error && imageRef(c)" class="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                {{ imageRef(c) }}
              </div>
            </TableCell>
          </TableRow>
          <TableEmpty v-if="!loading && !filtered.length" :colspan="5" class="table-empty-state text-sm text-muted-foreground">
            {{ search ? '没有匹配的组件或标签' : '暂无组件清单' }}
          </TableEmpty>
        </TableBody>
      </Table>
    </div>

    <p class="mt-3 shrink-0 text-xs text-muted-foreground">
      该 registry 按仓库匿名可拉取，无需 docker login；只支持 HTTPS，ctr 拉取不要加 --plain-http。
      tag 列表来自 registry 实时查询，页面缓存 2 分钟，点「刷新」可强制更新。
    </p>
  </div>
</template>
