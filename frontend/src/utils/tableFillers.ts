import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/**
 * 平台表格统一"空白行填充"策略：
 * - 每页默认展示 pageSize 行，数据不足时用空白表格行补齐视觉行数；
 * - 空行只填到容器可视底部，绝不会因空行产生滚动；
 * - 仅当真实数据行总高超出容器最大高度时，表体才出现纵向滚动。
 *
 * 用法：把容器元素绑定 ref 并传入 viewport；rowsCount 为当前页真实数据行数；
 * pageSize 为每页行数（无分页的表可传足够大的值，此时行为等价于按视口填充）。
 */
const FILLER_ROW_H = 33 // 空白行 h-8(32px) + 1px 下边线，与 --table-row-height 对齐

export function useTableFillers(
  viewport: Ref<HTMLElement | null>,
  rowsCount: Ref<number>,
  pageSize: Ref<number>,
) {
  const fillers = ref(0)
  const rowHeight = ref(FILLER_ROW_H)
  let observer: ResizeObserver | null = null

  function update() {
    const el = viewport.value
    if (!el || !el.clientHeight) { fillers.value = 0; return }
    const header = el.querySelector('thead')?.getBoundingClientRect().height ?? 0
    const rows = el.querySelectorAll('tbody tr:not([data-fill])')
    const count = rowsCount.value
    // 无任何数据：只交给空状态提示，不补空白行（避免空白行“假数据”与“暂无数据”同时出现）
    if (!count) { fillers.value = 0; rowHeight.value = FILLER_ROW_H; return }
    let dataHeight = 0
    rows.forEach(row => { dataHeight += row.getBoundingClientRect().height })
    // 空白行统一使用平台标准单行高（--table-row-height），不跟随真实数据行的内容高度，
    // 保证全平台各行距（含跨页）完全一致；真实数据行因内容换行自然撑开，不影响空白行网格
    rowHeight.value = FILLER_ROW_H
    const remaining = Math.max(0, pageSize.value - count)
    const freeSlots = Math.floor((el.clientHeight - header - dataHeight) / rowHeight.value)
    fillers.value = Math.max(0, Math.min(remaining, freeSlots))
  }

  function attach() {
    if (!observer) observer = new ResizeObserver(update)
    observer.disconnect()
    if (viewport.value) observer.observe(viewport.value)
    nextTick(update)
  }

  watch(rowsCount, () => nextTick(update))
  onMounted(attach)
  onBeforeUnmount(() => observer?.disconnect())

  return { fillers, rowHeight, update, attach }
}
