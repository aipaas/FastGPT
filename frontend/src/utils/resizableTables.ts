const STORAGE_PREFIX = 'ai-builder:table-column-widths:'
const MIN_COLUMN_WIDTH = 48

function headerCells(table: HTMLTableElement): HTMLTableCellElement[] {
  const row = table.tHead?.rows[0]
  if (!row) return []
  return Array.from(row.cells).filter((cell) => cell.tagName === 'TH' && cell.colSpan === 1)
}

function tableKey(table: HTMLTableElement, root: HTMLElement): string {
  const headers = headerCells(table).map((cell) => cell.textContent?.trim().replace(/\s+/g, ' ') || '')
  const dialogTitle = table.closest('[role="dialog"]')?.querySelector('[data-slot="dialog-title"]')?.textContent?.trim()
  const pageTitle = root.querySelector('main h2')?.textContent?.trim()
  const scope = dialogTitle || pageTitle || 'tool'
  const signature = `${scope}|${headers.join('|')}`
  const matches = Array.from(root.querySelectorAll('table')).filter((item) => {
    const candidate = item as HTMLTableElement
    const candidateHeaders = headerCells(candidate).map((cell) => cell.textContent?.trim().replace(/\s+/g, ' ') || '')
    const candidateScope = candidate.closest('[role="dialog"]')?.querySelector('[data-slot="dialog-title"]')?.textContent?.trim()
      || root.querySelector('main h2')?.textContent?.trim()
      || 'tool'
    return `${candidateScope}|${candidateHeaders.join('|')}` === signature
  })
  return `${scope}:${headers.join(',')}:${matches.indexOf(table)}`
}

function readWidths(key: string, count: number): number[] | null {
  try {
    const value = localStorage.getItem(STORAGE_PREFIX + key)
    if (!value) return null
    const widths = JSON.parse(value)
    if (!Array.isArray(widths) || widths.length !== count || widths.some((width) => !Number.isFinite(width) || width <= 0)) return null
    const sum = widths.reduce((total: number, width: number) => total + width, 0)
    return widths.map((width: number) => width * 100 / sum)
  } catch {
    return null
  }
}

function applyWidths(table: HTMLTableElement, headers: HTMLTableCellElement[], widths: number[]) {
  table.style.tableLayout = 'fixed'
  table.style.width = '100%'
  headers.forEach((header, index) => {
    header.style.width = `${widths[index]}%`
    header.style.minWidth = '0'
  })
}

function attach(table: HTMLTableElement, root: HTMLElement) {
  if (table.closest('.data-table')) return
  const headers = headerCells(table)
  if (headers.length < 2) return
  const signature = headers.map((cell) => cell.textContent?.trim()).join('|')
  if (table.dataset.columnResizeReady === 'true' && table.dataset.columnResizeSignature === signature) return
  table.querySelectorAll('.column-resize-handle').forEach((handle) => handle.remove())

  const key = tableKey(table, root)
  table.dataset.columnResizeReady = 'true'
  table.dataset.columnResizeKey = key
  table.dataset.columnResizeSignature = signature
  const saved = readWidths(key, headers.length)
  if (saved) applyWidths(table, headers, saved)

  headers.forEach((header, index) => {
    if (getComputedStyle(header).position === 'static') header.style.position = 'relative'
    const handle = document.createElement('span')
    handle.className = 'column-resize-handle'
    handle.title = '拖动调整列宽'
    handle.setAttribute('aria-label', `调整第 ${index + 1} 列宽度`)
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      event.stopPropagation()

      const tableWidth = table.getBoundingClientRect().width
      if (tableWidth <= 0) return
      const widths = headers.map((cell) => cell.getBoundingClientRect().width * 100 / tableWidth)
      const neighbor = index === headers.length - 1 ? index - 1 : index + 1
      const startX = event.clientX
      const minPercent = Math.min(MIN_COLUMN_WIDTH, tableWidth / headers.length) * 100 / tableWidth

      const move = (moveEvent: PointerEvent) => {
        const delta = (moveEvent.clientX - startX) * 100 / tableWidth
        const limitedDelta = Math.max(minPercent - widths[index], Math.min(widths[neighbor] - minPercent, delta))
        const next = [...widths]
        next[index] += limitedDelta
        next[neighbor] -= limitedDelta
        applyWidths(table, headers, next)
      }

      const finish = () => {
        const finalWidths = headers.map((cell) => cell.getBoundingClientRect().width * 100 / table.getBoundingClientRect().width)
        const total = finalWidths.reduce((sum, width) => sum + width, 0)
        const normalized = finalWidths.map((width) => width * 100 / total)
        try {
          localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(normalized))
        } catch {
          // Column resizing still works when browser storage is unavailable.
        }
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', finish)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }

      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', finish)
    })
    header.appendChild(handle)
  })
}

export function installResizableTables(root: HTMLElement) {
  const scan = () => root.querySelectorAll<HTMLTableElement>('table').forEach((table) => attach(table, root))
  scan()
  const observer = new MutationObserver(scan)
  observer.observe(root, { childList: true, subtree: true })
}
