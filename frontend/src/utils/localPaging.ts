import { computed, ref, watch, type Ref } from 'vue'

/**
 * 工具页本地分页：与资源管理 stores/table.ts 相同的页码/每页条数语义，
 * 但不依赖全局 store，供各工具弹窗内表格复用。
 * - 前端切片型：传 rows（完整数组），模板里用 pageSlice(rows) 渲染当前页
 * - 服务端分页型（钉钉人员）：传 totalRef，组件自行按 page 拉取当页数据
 */
export const TOOL_PAGE_SIZE_OPTIONS = [10, 20, 50]

export function useLocalPaging(
  rowsOrTotal: Ref<any[]> | Ref<number>,
  initialPageSize = 20,
) {
  const page = ref(1)
  const pageSize = ref(initialPageSize)
  const total = computed(() => (Array.isArray(rowsOrTotal.value) ? rowsOrTotal.value.length : Number(rowsOrTotal.value) || 0))
  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

  // 数据/页宽变化后收拢页码，避免停留在超出范围的空页（“共 N 条却空白”的根因）
  watch([total, pageSize], () => {
    if (page.value > totalPages.value) page.value = totalPages.value
  })

  function setPage(p: number) {
    if (p >= 1 && p <= totalPages.value) page.value = p
  }

  function setPageSize(n: number) {
    if (!TOOL_PAGE_SIZE_OPTIONS.includes(n)) return
    pageSize.value = n
  }

  function pageSlice<T>(rows: T[]): T[] {
    const start = (page.value - 1) * pageSize.value
    return rows.slice(start, start + pageSize.value)
  }

  return { page, pageSize, total, totalPages, setPage, setPageSize, pageSlice }
}
