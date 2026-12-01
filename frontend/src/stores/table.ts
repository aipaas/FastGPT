import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { fetchRows as apiFetchRows, createRow, updateRow, deleteRow as apiDeleteRow, fetchOptions as apiFetchOptions } from '../api/crud'
import { triggerProbe as apiTriggerProbe } from '../api/probes'

/** 表 → 后端探测类型（裸金属/HCI 共用 infra；FastGPT 环境用 fastgpt） */
const PROBE_KIND: Partial<Record<TableName, 'models' | 'caps' | 'infra' | 'fastgpt' | 'databases'>> = {
  models: 'models',
  hci: 'infra',
  bare_metals: 'infra',
  fastgpt_envs: 'fastgpt',
  databases: 'databases',
}
import type { TableName, ColumnDef, BareMetalOption, HCIOption, FastGPTEnvOption } from '../types'
import { notifyError, notifySuccess, confirmAction, errorMessage } from '../utils/notify'
import { readRowsCache, writeRowsCache, clearRowsCache } from '../utils/rowsCache'

/** 正在进行的自动探测类型（防止短时间重复触发） */
// 同一类型的探测只跑一份：手动点「一键全量探测」时如果自动探测还在跑，直接复用同一个任务
const probeJobs = new Map<string, Promise<boolean>>()
const COLUMN_WIDTHS_STORAGE_KEY = 'columnWidths'

const columnsMap: Record<TableName, ColumnDef[]> = {
  bare_metals: [
    { key: 'probe_status', label: '状态', type: 'probe_status', hideInCreate: true, hideInEdit: true },
    { key: 'ip_address', label: 'IP地址', nowrap: true, required: true, hint: '例如 10.0.0.12' },
    { key: 'ssh_username', label: 'SSH用户名', defaultValue: 'root', hint: '默认 root' },
    { key: 'ssh_port', label: 'SSH端口', inputType: 'number', defaultValue: '22', hint: '默认 22' },
    { key: 'ssh_password', label: 'SSH密码', inputType: 'password', required: true },
    { key: 'gpu_type', label: '显卡类型', hint: '例如 NVIDIA A100 80G、H100 80G' },
    { key: 'aicp_version', label: 'AICP版本', options: ['1.0.0', '1.1.0', '1.2.0', '2.0.0'] },
    { key: 'ske', label: 'SKE IP', hint: '例如 10.0.0.21' },
    { key: 'scp', label: 'SCP IP', hint: '例如 10.0.0.22' },
    { key: 'probed_at', label: '探测时间', type: 'readonly', formHidden: true },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
    { key: 'remark', label: '备注', multiline: true },
  ],
  models: [
    { key: 'probe_status', label: '状态', type: 'probe_status', hideInCreate: true, hideInEdit: true },
    { key: 'model_type', label: '模型类型', options: ['embedding', 'rerank', 'p2t', 'LLM'] },
    { key: 'model_name', label: '模型名称' },
    { key: 'latency_ms', label: '时延(ms)', type: 'readonly', formHidden: true },
    { key: 'max_tokens', label: '最大tokens', type: 'readonly', formHidden: true },
    { key: 'max_context', label: '最大上下文', type: 'readonly', formHidden: true },
    { key: 'vision', label: '图片识别', type: 'cap', formHidden: true },
    { key: 'function_call', label: '工具调用', type: 'cap', formHidden: true },
    { key: 'audio', label: '音频识别', type: 'cap', formHidden: true },
    { key: 'video', label: '视频识别', type: 'cap', formHidden: true },
    { key: 'reasoning', label: '支持思考', type: 'cap', formHidden: true },
    { key: 'reasoning_config', label: '思考配置', type: 'cap', formHidden: true },
    { key: 'capabilities_probed_at', label: '能力探测时间', type: 'readonly', formHidden: true, hideInTable: true },
    { key: 'api', label: 'API' },
    { key: 'key', label: 'Key' },
    { key: 'bare_metal_id', label: '所属裸金属', type: 'fk_bare_metal' },
    { key: 'probed_at', label: '探测时间', type: 'readonly', formHidden: true },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
    { key: 'remark', label: '备注', multiline: true },
  ],
  hci: [
    { key: 'probe_status', label: '状态', type: 'probe_status', hideInCreate: true, hideInEdit: true },
    { key: 'link', label: 'IP地址', required: true, link: 'https://{value}/', hint: '例如 10.0.0.30' },
    { key: 'architecture', label: '架构', options: [{ label: 'X86', value: 'x86' }, { label: 'C86', value: 'c86' }, { label: 'ARM', value: 'arm' }], required: true },
    { key: 'hci_username', label: '前端登录用户名', required: true, defaultValue: 'admin' },
    { key: 'hci_key', label: '前端登录密码', inputType: 'text', required: true, defaultValue: 'Test@123' },
    { key: 'backend_port', label: '后端端口', inputType: 'number', defaultValue: '22', hint: '默认 22' },
    { key: 'backend_username', label: '后端登录用户名', defaultValue: 'root' },
    { key: 'backend_password', label: '后端登录密码', inputType: 'text', required: true, defaultValue: 'adminsangfornetwork' },
    { key: 'gateway', label: '网关地址', hint: '例如 10.0.0.1' },
    { key: 'netmask', label: '子网掩码', hint: '例如 255.255.255.0' },
    { key: 'probed_at', label: '探测时间', type: 'readonly', formHidden: true },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'restriction', label: '限制' },
    { key: 'remark', label: '备注', multiline: true },
  ],
  fastgpt_envs: [
    { key: 'probe_status', label: '状态', type: 'probe_status', hideInCreate: true, hideInEdit: true },
    { key: 'env_ip', label: 'IP地址', link: 'https://{value}:19443/', required: true, hint: '例如 10.0.0.40' },
    { key: 'login_username', label: '前端登录用户名', defaultValue: 'root', hint: 'FastGPT 前端管理账号' },
    { key: 'login_info', label: '前端登录密码', inputType: 'text', required: true, defaultValue: 'Admin@123', hint: '每 1 分钟自动校验，口令变更会自动回写' },
    // 口令校验结论由后台 1 分钟的 job 写入（正常 / 已自动更正为 xxx / 均登录失败）
    { key: 'login_check_detail', label: '口令校验', type: 'readonly', formHidden: true },
    { key: 'ssh_port', label: '后端端口', inputType: 'number', defaultValue: '22345', hint: 'SSH 默认 22345' },
    { key: 'ssh_username', label: '后端登录用户名', defaultValue: 'root' },
    { key: 'ssh_password', label: '后端登录密码', inputType: 'text', required: true, defaultValue: 'adminsangfornetwork' },
    { key: 'env_version', label: '环境版本', options: ['1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0', '1.9.0', '2.0.0'], required: true },
    // 镜像：探测时从 pod 采集的完整镜像清单，单元格显示数量，悬停展开名称/地址表格
    { key: 'pod_images', label: '镜像', type: 'image_list', formHidden: true },
    { key: 'sys_architecture', label: '系统架构', options: [{ label: 'X86', value: 'x86' }, { label: 'C86', value: 'c86' }, { label: 'ARM', value: 'arm' }], required: true },
    { key: 'model_count', label: '模型数', type: 'readonly', formHidden: true },
    { key: 'dataset_count', label: '知识库数', type: 'readonly', formHidden: true },
    { key: 'app_count', label: '应用数', type: 'readonly', formHidden: true },
    { key: 'index_count', label: '索引数', type: 'readonly', formHidden: true },
    { key: 'pod_version', label: 'Pod版本', type: 'readonly', formHidden: true },
    { key: 'memory', label: '内存(GB)', type: 'readonly', formHidden: true },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'hci_id', label: 'HCI', type: 'fk_hci' },
    { key: 'probed_at', label: '探测时间', type: 'readonly', formHidden: true },
    { key: 'remark', label: '备注', multiline: true },
  ],
  databases: [
    { key: 'probe_status', label: '状态', type: 'probe_status', hideInCreate: true, hideInEdit: true },
    { key: 'db_type', label: '数据库类型' },
    { key: 'db_version', label: '数据库版本' },
    { key: 'link', label: '链接' },
    { key: 'login_info', label: '登录信息' },
    { key: 'probed_at', label: '探测时间', type: 'readonly', formHidden: true },
    { key: 'maintainer', label: '维护人', autoFill: 'maintainer' },
    { key: 'remark', label: '备注', multiline: true },
  ],
  mock_models: [
    { key: 'name', label: '名称', required: true },
    { key: 'host', label: 'IP 地址' },
    { key: 'port', label: '端口' },
    { key: 'description', label: '备注', multiline: true },
    { key: 'creator', label: '创建人', autoFill: 'creator' },
  ],
}

// 各表默认隐藏的列（用户在“自定义列”里配置过的表以用户配置为准）
const defaultHiddenCols: Record<TableName, string[]> = {
  bare_metals: ['probed_at', 'remark'],
  models: [
    'max_tokens', 'max_context', 'vision', 'function_call', 'audio', 'video',
    'reasoning', 'reasoning_config', 'capabilities_probed_at', 'probed_at', 'creator', 'remark',
  ],
  hci: ['probed_at', 'restriction', 'remark'],
  // 默认仅展示：状态、IP地址、环境版本、镜像、维护人、备注（其余登录/端口/统计列默认隐藏）
  fastgpt_envs: [
    'login_username', 'login_info', 'ssh_port', 'ssh_username', 'ssh_password',
    'sys_architecture', 'model_count', 'dataset_count', 'app_count', 'index_count',
    'pod_version', 'memory', 'hci_id', 'probed_at',
  ],
  databases: ['probed_at'],
  mock_models: [],
}

export const useTableStore = defineStore('table', () => {
  const activeTab = ref<TableName>('bare_metals')
  const rows = ref<Record<string, any>[]>([])
  const modelTypeFilter = ref('')
  const fastgptMaintainerFilter = ref('')
  const currentPage = ref(1)
  const pageSize = ref(20)
  const pageSizeOptions = [10, 20, 50]

  function setPageSize(n: number) {
    if (!pageSizeOptions.includes(n)) return
    pageSize.value = n
  }

  // 每页条数变化后收拢页码，避免停留在超出范围的页
  watch(pageSize, () => {
    const tp = Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value))
    if (currentPage.value > tp) currentPage.value = tp
  })

  // 自定义列显隐：每张表记录被隐藏的列 key（localStorage 持久化）
  const hiddenCols = ref<Record<string, string[]>>(loadHiddenCols())

  // 用户拖动的列宽：按表和列 key 持久化，未设置的列使用组件默认宽度。
  // Persist user-adjusted widths per table and column.
  const columnWidths = ref<Record<string, Record<string, number>>>(loadColumnWidths())

  function loadColumnWidths(): Record<string, Record<string, number>> {
    try {
      const saved = JSON.parse(localStorage.getItem(COLUMN_WIDTHS_STORAGE_KEY) || '{}')
      if (!saved || typeof saved !== 'object') return {}
      return saved
    } catch {
      return {}
    }
  }

  function columnWidth(key: string, fallback: number): number {
    const value = columnWidths.value[activeTab.value]?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  }

  function setColumnWidth(key: string, width: number) {
    const tab = activeTab.value
    const next = Math.max(80, Math.min(600, Math.round(width)))
    columnWidths.value = {
      ...columnWidths.value,
      [tab]: { ...(columnWidths.value[tab] || {}), [key]: next },
    }
    localStorage.setItem(COLUMN_WIDTHS_STORAGE_KEY, JSON.stringify(columnWidths.value))
  }

  function loadHiddenCols(): Record<string, string[]> {
    try {
      const saved = JSON.parse(localStorage.getItem('hiddenCols') || '{}')
      // 一次性迁移：修订过 FastGPT 默认可见列后，让已存在旧配置的用户也套用新默认
      const VER = 3
      const ver = Number(localStorage.getItem('hiddenColsVer') || 0)
      if (ver !== VER) {
        if (!Array.isArray(saved.fastgpt_envs)) {
          saved.fastgpt_envs = [...defaultHiddenCols.fastgpt_envs]
        } else if (!saved.fastgpt_envs.includes('sys_architecture')) {
          // v3：「镜像」列默认显示、「系统架构」默认隐藏；
          // 已有用户配置只补这一个 key，其余自定义列保持不变
          saved.fastgpt_envs.push('sys_architecture')
        }
        localStorage.setItem('hiddenColsVer', String(VER))
      }
      // 某张表没有被用户自定义过时，回落到默认隐藏列配置
      return Object.fromEntries(
        (Object.keys(columnsMap) as TableName[]).map((t) => [t, saved[t] ?? defaultHiddenCols[t]]),
      )
    } catch {
      return { ...defaultHiddenCols }
    }
  }

  function persistHiddenCols() {
    localStorage.setItem('hiddenCols', JSON.stringify(hiddenCols.value))
  }

  function toggleColumn(key: string) {
    const tab = activeTab.value
    const list = new Set(hiddenCols.value[tab] || [])
    if (list.has(key)) list.delete(key)
    else list.add(key)
    hiddenCols.value = { ...hiddenCols.value, [tab]: Array.from(list) }
    persistHiddenCols()
  }

  function isColHidden(key: string): boolean {
    return (hiddenCols.value[activeTab.value] || []).includes(key)
  }

  const bareMetalOptions = ref<BareMetalOption[]>([])
  const hciOptions = ref<HCIOption[]>([])
  const fastgptEnvOptions = ref<FastGPTEnvOption[]>([])

  const currentColumns = computed(() => columnsMap[activeTab.value] || [])
  // 表格实际渲染的列：排掉 hideInTable（默认隐藏列）与用户手动隐藏的列
  const visibleColumns = computed(() => currentColumns.value.filter(
    (c) => !c.hideInTable && !(hiddenCols.value[activeTab.value] || []).includes(c.key),
  ))
  const currentTabLabel = computed(() => {
    const labels: Record<TableName, string> = {
      bare_metals: '裸金属', models: '模型', hci: 'HCI',
      fastgpt_envs: 'FastGPT', databases: '数据库', mock_models: 'Mock 模型',
    }
    return labels[activeTab.value] || ''
  })

  const fastgptMaintainers = computed(() => {
    if (activeTab.value !== 'fastgpt_envs') return []
    const set = new Set(rows.value.map((r) => r.maintainer).filter(Boolean))
    return Array.from(set) as string[]
  })

  const filteredRows = computed(() => {
    if (activeTab.value === 'models') {
      // 模型表按类型分组排序：embedding → rerank → p2t → LLM
      const order: Record<string, number> = { embedding: 0, rerank: 1, p2t: 2, LLM: 3 }
      const sorted = [...rows.value].sort(
        (a, b) => (order[a.model_type] ?? 9) - (order[b.model_type] ?? 9),
      )
      if (modelTypeFilter.value) {
        return sorted.filter((r) => r.model_type === modelTypeFilter.value)
      }
      return sorted
    }
    if (activeTab.value === 'fastgpt_envs' && fastgptMaintainerFilter.value) {
      return rows.value.filter((r) => r.maintainer === fastgptMaintainerFilter.value)
    }
    return rows.value
  })

  const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value)))
  const pagedRows = computed(() => {
    const start = (currentPage.value - 1) * pageSize.value
    return filteredRows.value.slice(start, start + pageSize.value)
  })

  watch([activeTab, modelTypeFilter, fastgptMaintainerFilter], () => { currentPage.value = 1 })

  // 列表加载序号：并发请求（轮询/切页/探测回拉）只应用最新一次的结果，
  // 防止慢响应覆盖新响应、或旧 tab 数据写入新 tab 造成“看似没数据”。
  // 列表本地缓存公共实现见 utils/rowsCache.ts（登出/401 拦截也会清理）
  let fetchSeq = 0
  let fetchFailNotified = false

  async function fetchRows() {
    const tab = activeTab.value
    const seq = ++fetchSeq
    try {
      const data = await apiFetchRows(tab)
      // 响应期间用户已切走或有更新的请求在途：丢弃本次结果
      if (seq !== fetchSeq || tab !== activeTab.value) return
      rows.value = data
      writeRowsCache(tab, data)
      fetchFailNotified = false
      // 数据变化后收拢页码，避免停留在超出范围的空页
      const tp = Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value))
      if (currentPage.value > tp) currentPage.value = tp
    } catch (e: any) {
      // 失败时保留上次数据（不清空列表），仅提示一次；60s 轮询会自动重试
      // 401 不弹：未登录首屏与 token 过期都会走到这里，登录态由登录框 / auth:expired 统一处理
      if (e?.response?.status !== 401 && seq === fetchSeq && tab === activeTab.value && !fetchFailNotified) {
        fetchFailNotified = true
        notifyError(errorMessage(e, '列表刷新失败，当前显示上次数据'))
      }
    }
  }

  /** 首屏/切页：先秒显缓存（若有），再自动发起网络刷新 */
  function showCachedThenRefresh(tab: TableName) {
    const cached = readRowsCache(tab)
    rows.value = cached ? cached : []
    currentPage.value = 1
    fetchRows()
  }

  // 探测数据静默轮询：状态列每 60s 刷新（后端 1min 模型探测 / 2min 基础设施 / 30min 能力与环境）
  let probeTimer: ReturnType<typeof setInterval> | null = null
  function startProbePolling() {
    if (probeTimer) return
    probeTimer = setInterval(() => {
      if (document.querySelector('[data-modal-open]')) return
      fetchRows()
    }, 60_000)
  }

  async function loadOptions() {
    try {
      const opts = await apiFetchOptions()
      bareMetalOptions.value = opts.bareMetalOptions
      hciOptions.value = opts.hciOptions
      fastgptEnvOptions.value = opts.fastgptEnvOptions
    } catch { /* ignore */ }
  }

  function switchTab(key: TableName) {
    activeTab.value = key
    modelTypeFilter.value = ''
    fastgptMaintainerFilter.value = ''
    // 秒显该表缓存（无缓存则空列表），在途旧请求因 fetchRows 内部 seq/tab 校验自动作废
    showCachedThenRefresh(key)
    loadOptions()
    // 进入列表自动触发一轮对应探测（fire-and-forget，探测结果由 60s 轮询带出）
    triggerProbeForTab(key)
  }

  /**
   * 触发对应类型的探测刷新（进入列表页自动调用，「一键全量探测」按钮也走这里）。
   *
   * 同类型正在探测时**复用同一个任务**而不是直接返回 false：进入列表页会自动探测一次，
   * 这往往要跑几十秒，期间用户点按钮不该被当成"没触发"。返回值 told 调用方是复用还是新发起。
   */
  function triggerProbeForTab(tab: TableName): Promise<{ ok: boolean; reused: boolean }> {
    const kind = PROBE_KIND[tab]
    if (!kind) return Promise.resolve({ ok: false, reused: false })
    const existing = probeJobs.get(kind)
    if (existing) return Promise.resolve({ ok: true, reused: true })

    const job = (async () => {
      try {
        await apiTriggerProbe(kind)
        return true
      } catch {
        return false // 探测失败静默，列表仍有上次数据；调用方按返回值决定是否提示
      } finally {
        // 探测写库需要时间，稍后拉一次最新行
        setTimeout(() => { if (activeTab.value === tab) fetchRows() }, 3_000)
        setTimeout(() => {
          probeJobs.delete(kind)
          if (activeTab.value === tab) fetchRows()
        }, 10_000)
      }
    })()
    probeJobs.set(kind, job)
    return job.then((ok) => ({ ok, reused: false }))
  }

  async function saveForm(form: Record<string, any>, editingId: number | null): Promise<boolean> {
    // Validate required fields
    const missing = currentColumns.value.filter((col) => col.required && !form[col.key])
    if (missing.length > 0) {
      notifyError('请填写必填项：' + missing.map((c) => c.label).join('、'))
      return false
    }

    const body: Record<string, any> = {}
    currentColumns.value.forEach((col) => {
      if (col.formHidden) return  // 探测字段不随表单提交
      let val = form[col.key]
      if ((val === '' || val === undefined || val === null) &&
        (col.type === 'fk_bare_metal' || col.type === 'fk_hci')) {
        body[col.key] = null
        return
      }
      // 数字输入框（如端口）会被 Vue 转成 number，后端按字符串存储，统一转回字符串
      if (val !== undefined && val !== null && typeof val === 'number') {
        val = String(val)
      }
      body[col.key] = val
    })

    try {
      if (editingId) {
        await updateRow(activeTab.value, editingId, body)
      } else {
        await createRow(activeTab.value, body)
      }
      await fetchRows()
      await loadOptions()
      notifySuccess(editingId ? '已保存' : '已新增')
      return true
    } catch (e: any) {
      notifyError(errorMessage(e, '操作失败'))
      return false
    }
  }

  async function removeRow(id: number) {
    confirmAction('确认删除此条记录？删除后不可恢复。', async () => {
      await apiDeleteRow(activeTab.value, id)
      await fetchRows()
      await loadOptions()
      notifySuccess('已删除')
    }, '删除确认')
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
    pageSizeOptions, setPageSize,
    bareMetalOptions, hciOptions, fastgptEnvOptions,
    currentColumns, visibleColumns, currentTabLabel, filteredRows, totalPages, pagedRows,
    fastgptMaintainers, hiddenCols, columnWidths,
    fetchRows, loadOptions, switchTab, saveForm, removeRow,
    toggleColumn, isColHidden, columnWidth, setColumnWidth, clearRowsCache,
    getBareMetalLabel, getHciLabel, columnsMap, startProbePolling, triggerProbeForTab,
  }
})
