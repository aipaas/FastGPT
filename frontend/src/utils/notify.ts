import { toast } from 'vue-sonner'

/**
 * 全局通知：基于 shadcn 的 sonner（与 155 环境一致的组件体系）。
 * 供 store / 工具函数 / 组件统一调用。
 */
export function notifySuccess(text: string, id?: string | number) {
  toast.success(text, id === undefined ? undefined : { id })
}

export function notifyError(text: string, id?: string | number) {
  // 兜底：非字符串（如 FastAPI 的数组/对象 detail）会让 sonner 渲染成空白，一律转成字符串
  const msg = typeof text === 'string' && text.trim() ? text : String(text ?? '操作失败')
  toast.error(msg, { duration: 4500, ...(id === undefined ? {} : { id }) })
}

/** 常驻加载提示；返回 id，后续用同一个 id 调 notifySuccess / notifyError 原地替换 */
export function notifyLoading(text: string) {
  return toast.loading(text)
}

export function notifyWarning(text: string) {
  toast.warning(text, { duration: 4000 })
}

export function notifyInfo(text: string) {
  toast.info(text)
}

/**
 * 把后端/网络错误解析成可读文案。
 * FastAPI 的 detail 可能是字符串、校验错误数组（pydantic）或对象，
 * 直接丢给 toast 会渲染成空白；这里统一格式化为非空字符串。
 */
export function errorMessage(e: any, fallback = '操作失败'): string {
  const detail = e?.response?.data?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const parts = detail
      .map((d: any) => {
        const loc = Array.isArray(d?.loc) ? d.loc.filter((x: any) => x !== 'body').join('.') : ''
        const msg = d?.msg || d?.message || JSON.stringify(d)
        return loc ? `${loc}：${msg}` : msg
      })
      .filter(Boolean)
    if (parts.length) return parts.join('；')
  }
  if (detail && typeof detail === 'object') {
    const msg = detail.msg || detail.message
    if (msg) return typeof msg === 'string' ? msg : JSON.stringify(msg)
    const s = JSON.stringify(detail)
    if (s && s !== '{}' && s !== '[]') return s
  }
  // 无 response：网络错误 / 超时
  if (e?.message) return e.message
  return fallback
}

/** 取代 window.confirm：sonner 动作提示，保留「确认后才执行」的语义 */
export function confirmAction(content: string, onOk: () => void, title = '确认操作') {
  toast(title, {
    description: content,
    duration: 10000,
    action: { label: '确认', onClick: () => onOk() },
    cancel: { label: '取消', onClick: () => {} },
  })
}
