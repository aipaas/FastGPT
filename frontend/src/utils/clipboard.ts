import { notifyError, notifySuccess } from './notify'

/**
 * 浏览器剪贴板写入（兼容 http:// 的 insecure context）。
 *
 * 以 http:// 访问时 `navigator.clipboard` 是 undefined，只能回退
 * `document.execCommand('copy')`；而它在文档未聚焦、浏览器策略禁止、
 * 或页面被当作后台页时**返回 false 而不是抛错**。旧实现不看返回值、
 * 一律弹「已复制」，用户以为复制成功、粘贴却发现剪贴板没变。
 *
 * @returns 是否真的写入了剪贴板
 */
export async function writeClipboard(value: string): Promise<boolean> {
  if (!value) return false
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      return legacyCopy(value)
    }
  }
  return legacyCopy(value)
}

/** 带提示的复制：按真实结果给成功/失败反馈，绝不在没复制成功时谎报成功 */
export async function copyText(value: string, label = ''): Promise<void> {
  if (!value) return
  if (await writeClipboard(value)) notifySuccess(`${label}已复制`)
  else notifyError('浏览器拒绝写入剪贴板，请手动选中文本复制')
}

/** execCommand 回退：textarea 必须真正聚焦并选中，否则 Chrome 直接返回 false */
function legacyCopy(value: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = value
  ta.setAttribute('readonly', '')
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0'
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  ta.setSelectionRange(0, value.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    document.body.removeChild(ta)
  }
  return ok
}
