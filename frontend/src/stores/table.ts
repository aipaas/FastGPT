import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { fetchRows as apiFetchRows, createRow, updateRow, deleteRow as apiDeleteRow, fetchOptions as apiFetchOptions } from '../api/crud'
import type { TabKey, ColumnDef, BareMetalOption, HCIOption, FastGPTEnvOption } from '../types'

const columnsMap: Record<TabKey, ColumnDef[]> = {
  bare_metals: [
    { key: 'ip_address', label: 'IP地址', nowrap: true },
    { key: 'key', label: 'Key' },
    { key: 'gpu_type', label: '显卡类型' },
    { key: 'aicp_version', label: 'AICP版本' },
    { key: 'ske', label: 'SKE' },
    { key: 'scp', label: 'SCP' },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
    { key: 'remark', label: '备注' },
  ],
  models: [
    { key: 'model_type', label: '模型类型', options: ['embedding', 'rerank', 'p2t', 'LLM'] },
    { key: 'model_name', label: '模型名称' },
    { key: 'api', label: 'API' },
    { key: 'key', label: 'Key' },
    { key: 'bare_metal_id', label: '所属裸金属', type: 'fk_bare_metal' },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
  ],
  hci: [
    { key: 'link', label: '链接', required: true, link: 'https://{value}/' },
    { key: 'architecture', label: '架构', options: ['x86', 'c86', 'arm', 'vmware'] },
    { key: 'hci_username', label: 'HCI用户名', required: true },
    { key: 'hci_key', label: '登录Key', required: true },
    { key: 'gateway', label: '网关' },
    { key: 'netmask', label: '子网掩码' },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'restriction', label: '限制' },
    { key: 'remark', label: '备注' },
  ],
  fastgpt_envs: [
    { key: 'env_ip', label: '环境IP', link: 'https://{value}:19443/', required: true },
    { key: 'login_info', label: '登录信息', required: true },
    { key: 'env_version', label: '环境版本', options: ['1.1.0', '1.2.0', '1.3.0', '1.4.0'], required: true },
    { key: 'sys_architecture', label: '系统架构', options: ['x86', 'c86', 'arm', 'vmware'], required: true },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'hci_id', label: 'HCI', type: 'fk_hci' },
    { key: 'remark', label: '备注' },
  ],
  databases: [
    { key: 'db_type', label: '数据库类型' },
    { key: 'db_version', label: '数据库版本' },
    { key: 'link', label: '链接' },
    { key: 'login_info', label: '登录信息' },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'remark', label: '备注' },
  ],
  desktops: [],  // 桌面 tab 使用专用 DesktopsPanel，不走通用 CRUD
  providers: [],  // 提供方 tab 使用专用 ProvidersPanel，不走通用 CRUD
  mock_models: [
    { key: 'name', label: '名称', required: true },
    { key: 'host', label: 'IP 地址' },
    { key: 'port', label: '端口' },
    { key: 'description', label: '备注' },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
  ],
}

export const useTableStore = defineStore('table', () => {
  const activeTab = ref<TabKey>('bare_metals')
  const rows = ref<Record<string, any>[]>([])
  const modelTypeFilter = ref('')
  const fastgptMaintainerFilter = ref('')
  const currentPage = ref(1)
  const pageSize = 5

  const bareMetalOptions = ref<BareMetalOption[]>([])
  const hciOptions = ref<HCIOption[]>([])
  const fastgptEnvOptions = ref<FastGPTEnvOption[]>([])

  const currentColumns = computed(() => (activeTab.value === 'desktops' || activeTab.value === 'providers'
    ? [] : (columnsMap[activeTab.value] || [])))
  const currentTabLabel = computed(() => {
    const labels: Record<string, string> = {
      bare_metals: '裸金属', models: '模型', hci: 'HCI',
      fastgpt_envs: 'FastGPT', databases: '数据库', mock_models: 'Mock模型', desktops: '桌面', providers: '提供方',
    }
    return labels[activeTab.value] || ''
  })

  const fastgptMaintainers = computed(() => {
    if (activeTab.value !== 'fastgpt_envs') return []
    const set = new Set(rows.value.map((r) => r.maintainer).filter(Boolean))
    return Array.from(set) as string[]
  })

  const filteredRows = computed(() => {
    if (activeTab.value === 'models' && modelTypeFilter.value) {
      return rows.value.filter((r) => r.model_type === modelTypeFilter.value)
    }
    if (activeTab.value === 'fastgpt_envs' && fastgptMaintainerFilter.value) {
      return rows.value.filter((r) => r.maintainer === fastgptMaintainerFilter.value)
    }
    return rows.value
  })

  const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / pageSize)))
  const pagedRows = computed(() => {
    const start = (currentPage.value - 1) * pageSize
    return filteredRows.value.slice(start, start + pageSize)
  })

  watch([activeTab, modelTypeFilter, fastgptMaintainerFilter], () => { currentPage.value = 1 })

  async function fetchRows() {
    if (activeTab.value === 'desktops') return
    try {
      rows.value = await apiFetchRows(activeTab.value)
    } catch {
      rows.value = []
    }
  }

  async function loadOptions() {
    try {
      const opts = await apiFetchOptions()
      bareMetalOptions.value = opts.bareMetalOptions
      hciOptions.value = opts.hciOptions
      fastgptEnvOptions.value = opts.fastgptEnvOptions
    } catch { /* ignore */ }
  }

  function switchTab(key: TabKey) {
    activeTab.value = key
    modelTypeFilter.value = ''
    fastgptMaintainerFilter.value = ''
    if (key !== 'desktops' && key !== 'providers') {
      fetchRows()
      loadOptions()
    }
  }

  async function saveForm(form: Record<string, any>, editingId: number | null): Promise<boolean> {
    // Validate required fields
    const missing = currentColumns.value.filter((col) => col.required && !form[col.key])
    if (missing.length > 0) {
      alert('请填写必填项：' + missing.map((c) => c.label).join('、'))
      return false
    }

    const body: Record<string, any> = {}
    currentColumns.value.forEach((col) => {
      const val = form[col.key]
      body[col.key] = (val === '' || val === undefined || val === null) &&
        (col.type === 'fk_bare_metal' || col.type === 'fk_hci')
        ? null : val
    })

    try {
      if (editingId) {
        await updateRow(activeTab.value, editingId, body)
      } else {
        await createRow(activeTab.value, body)
      }
      await fetchRows()
      await loadOptions()
      return true
    } catch (e: any) {
      alert(e?.response?.data?.detail || '操作失败')
      return false
    }
  }

  async function removeRow(id: number) {
    if (!confirm('确认删除此条记录？')) return

    await apiDeleteRow(activeTab.value, id)

    await fetchRows()
    await loadOptions()
  }

  function getBareMetalLabel(id: number | null): string {
    if (!id) return ''
    const opt = bareMetalOptions.value.find((o) => o.id === id)
    return opt ? opt.ip_address : `ID:${id}`
  }

  function getHciLabel(id: number | null): string {
    if (!id) return ''
    const opt = hciOptions.value.find((o) => o.id === id)
    return opt ? opt.link : `ID:${id}`
  }

  return {
    activeTab, rows, modelTypeFilter, fastgptMaintainerFilter, currentPage, pageSize,
    bareMetalOptions, hciOptions, fastgptEnvOptions,
    currentColumns, currentTabLabel, filteredRows, totalPages, pagedRows,
    fastgptMaintainers,
    fetchRows, loadOptions, switchTab, saveForm, removeRow,
    getBareMetalLabel, getHciLabel, columnsMap,
  }
})
