<script setup lang="ts">
import { computed } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useTableStore } from '../stores/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'

const props = defineProps<{
  show: boolean
  editingId: number | null
  form: Record<string, any>
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  save: []
}>()

const auth = useAuthStore()
const table = useTableStore()

const open = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

/** SelectItem 不允许空字符串值，用哨兵值代表「请选择 / 清空」 */
const EMPTY_OPTION = '__empty__'

const branchOptions = [
  'aipaas-develop-1.6.0',
  'aipaas-develop-1.3.0',
  'aipaas-develop-1.2.0',
  'aipaas-develop-1.1.0',
].map((v) => ({ label: v, value: v }))

const visibleColumns = computed(() =>
  table.currentColumns.filter((col) => {
    if (col.formHidden) return false  // 探测字段只在表格展示
    if (!props.editingId && col.hideInCreate) return false
    if (props.editingId && col.hideInEdit) return false
    return true
  }),
)

const formSections = computed(() => {
  const sections: Array<{ name: string; columns: any[] }> = []
  for (const col of visibleColumns.value) {
    const name = col.section || sectionFor(col.key)
    let section = sections.find((item) => item.name === name)
    if (!section) {
      section = { name, columns: [] }
      sections.push(section)
    }
    section.columns.push(col)
  }
  return sections
})

function sectionFor(key: string): string {
  const tab = table.activeTab
  if (tab === 'models') {
    if (['model_type', 'model_name', 'creator'].includes(key)) return '基本信息'
    return '接口与关联配置'
  }
  if (tab === 'databases') {
    if (['db_type', 'db_version', 'maintainer'].includes(key)) return '基本信息'
    return '连接配置'
  }
  if (tab === 'bare_metals') {
    if (['ssh_username', 'ssh_port', 'ssh_password'].includes(key)) return 'SSH登录信息'
    if (['aicp_version', 'ske', 'scp'].includes(key)) return '平台与集群关联（可选）'
    if (['creator', 'remark'].includes(key)) return '其他信息'
    return '基础信息'
  }
  if (tab === 'hci') {
    if (['hci_username', 'hci_key'].includes(key)) return '前端登录信息'
    if (['backend_port', 'backend_username', 'backend_password'].includes(key)) return '后端登录信息'
    if (['gateway', 'netmask'].includes(key)) return '网络配置'
    if (['maintainer', 'restriction', 'remark'].includes(key)) return '其他信息'
    return '基础信息'
  }
  if (tab === 'fastgpt_envs') {
    if (['login_username', 'login_info'].includes(key)) return '前端登录信息'
    if (['ssh_port', 'ssh_username', 'ssh_password'].includes(key)) return '后端登录信息'
    if (['hci_id'].includes(key)) return '关联信息'
    if (['maintainer', 'remark'].includes(key)) return '其他信息'
    return '基础信息'
  }
  return '基本信息'
}

function isAutoFillDisabled(col: any): boolean {
  return !!col.autoFill && !auth.isRoot
}

function initCronTime() {
  if (props.form.cron_hour === undefined) {
    props.form.cron_hour = 3
    props.form.cron_minute = 0
  }
}
initCronTime()

function initBranch() {
  if (props.form.branch === undefined) {
    props.form.branch = 'aipaas-develop-1.6.0'
  }
}
initBranch()

function optionsOf(list: Array<string | { label: string; value: string }>) {
  return list.map((v) => typeof v === 'string' ? { label: v, value: v } : v)
}

/** 下拉型字段的可选项（保留原始值类型，避免数字 ID 被转成字符串） */
function baseOptions(col: any): { label: string; value: string | number }[] {
  if (col.key === 'aicp_version') {
    return ['2.2.1', '2.2.2', '2.3.1', '2.3.2'].map((value) => ({ label: value, value }))
  }
  if (col.options) return optionsOf(col.options)
  if (col.type === 'fk_bare_metal') {
    return table.bareMetalOptions.map((o) => ({ label: o.ip_address || `ID:${o.id}`, value: o.id }))
  }
  if (col.type === 'fk_hci') {
    return table.hciOptions.map((o) => ({ label: o.link || `ID:${o.id}`, value: o.id }))
  }
  if (col.type === 'fk_fastgpt_env') {
    return table.fastgptEnvOptions.map((o) => ({ label: o.env_ip, value: o.env_ip }))
  }
  if (col.type === 'branch_select') return branchOptions
  return []
}

function placeholderFor(col: any): string {
  const placeholders: Record<string, string> = {
    aicp_version: '适用于部署 AICP 的节点，可不填',
    ske: '涉及 SKE 时填写，例如 10.0.0.21',
    scp: '涉及 SCP 时填写，例如 10.0.0.22',
  }
  return placeholders[col.key] || col.hint || `请输入${col.label}`
}

function isSelectField(col: any): boolean {
  return !!(col.options || ['fk_bare_metal', 'fk_hci', 'fk_fastgpt_env', 'branch_select'].includes(col.type))
}

function selectModel(key: string): string | number {
  const v = props.form[key]
  return v === '' || v === null || v === undefined ? EMPTY_OPTION : v
}

function onSelectChange(col: any, v: any) {
  props.form[col.key] = v === EMPTY_OPTION ? '' : v
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="form-modal-content">
      <DialogHeader>
        <DialogTitle>{{ editingId ? '编辑' : '新增' }}{{ table.currentTabLabel }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ editingId ? '编辑' : '新增' }}{{ table.currentTabLabel }}表单
        </DialogDescription>
      </DialogHeader>

      <div class="form-sections">
        <section v-for="section in formSections" :key="section.name" class="form-section">
          <h4 class="form-section-title">{{ section.name }}</h4>
          <div class="form-section-fields">
        <template v-for="col in section.columns" :key="col.key">
          <!-- 定时时间 -->
          <div v-if="col.type === 'cron_time'" class="flex flex-col gap-1.5">
            <Label>{{ col.label }}</Label>
            <div class="flex items-center gap-2">
              <Input v-model="form.cron_hour" type="number" min="0" max="23" class="w-24" />
              <span class="text-sm text-muted-foreground">时</span>
              <Input v-model="form.cron_minute" type="number" min="0" max="59" class="w-24" />
              <span class="text-sm text-muted-foreground">分</span>
              <span class="text-xs text-muted-foreground">（每天凌晨 3 点自动更新）</span>
            </div>
          </div>

          <!-- 下拉选择 -->
          <div v-else-if="isSelectField(col)" class="flex flex-col gap-1.5">
            <Label class="flex items-center gap-1">
              {{ col.label }}
              <span v-if="col.required" class="text-destructive">*</span>
            </Label>
            <Select
              :model-value="selectModel(col.key)"
              :disabled="isAutoFillDisabled(col)"
              @update:model-value="(v: any) => onSelectChange(col, v)"
            >
              <SelectTrigger class="w-full">
                <SelectValue placeholder="-- 请选择 --" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem :value="EMPTY_OPTION">-- 请选择 --</SelectItem>
                <SelectItem
                  v-for="opt in baseOptions(col)"
                  :key="String(opt.value)"
                  :value="opt.value"
                >
                  {{ opt.label }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <!-- 多行文本 -->
          <div v-else-if="col.multiline" class="flex flex-col gap-1.5">
            <Label class="flex items-center gap-1">
              {{ col.label }}
              <span v-if="col.required" class="text-destructive">*</span>
            </Label>
            <Textarea
              v-model="form[col.key]"
              :rows="3"
              :placeholder="placeholderFor(col)"
              :disabled="isAutoFillDisabled(col)"
            />
          </div>

          <!-- 单行文本 -->
          <div v-else class="flex flex-col gap-1.5">
            <Label class="flex items-center gap-1">
              {{ col.label }}
              <span v-if="col.required" class="text-destructive">*</span>
            </Label>
            <Input
              :type="col.inputType || 'text'"
              v-model="form[col.key]"
              :placeholder="placeholderFor(col)"
              :disabled="isAutoFillDisabled(col)"
              @keyup.enter="emit('save')"
            />
          </div>
        </template>
          </div>
        </section>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="open = false">取消</Button>
        <Button @click="emit('save')">保存</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
