import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { login as apiLogin, getAuthStatus, logout as apiLogout } from '../api/auth'
import { clearRowsCache } from '../utils/rowsCache'

export const useAuthStore = defineStore('auth', () => {
  const loggedIn = ref(false)
  const loginError = ref('')
  const username = ref('')
  const name = ref('')
  const role = ref('')

  const isRoot = computed(() => role.value === 'root')
  const isAdmin = computed(() => role.value === 'admin')

  function canEdit(row: Record<string, any>): boolean {
    if (!loggedIn.value) return false
    if (role.value === 'root' || role.value === 'admin') return true
    return row.creator === name.value || row.maintainer === name.value
  }

  function canEditStyle(row: Record<string, any>): { disabled: boolean; title: string } {
    if (!loggedIn.value) {
      return { disabled: true, title: '请先登录' }
    }
    if (role.value === 'root' || role.value === 'admin') {
      return { disabled: false, title: '' }
    }
    if (row.creator === name.value || row.maintainer === name.value) {
      return { disabled: false, title: '' }
    }
    return { disabled: true, title: '无权编辑此记录' }
  }

  /** 清空浏览器缓存中的登录凭证 */
  function clearStored() {
    ;['token', 'userName', 'userRole', 'userAccount'].forEach((k) => localStorage.removeItem(k))
  }

  /** 标记为未登录（token 失效 / 主动退出） */
  function markLoggedOut() {
    loggedIn.value = false
    username.value = ''
    name.value = ''
    role.value = ''
  }

  /** 启动时先用浏览器缓存恢复登录态，再向后端确认（token 7/30 天有效，刷新不再闪烁） */
  async function checkAuth() {
    const token = localStorage.getItem('token')
    if (token) {
      loggedIn.value = true
      name.value = localStorage.getItem('userName') || ''
      role.value = localStorage.getItem('userRole') || ''
      username.value = localStorage.getItem('userAccount') || ''
    }
    try {
      const data = await getAuthStatus()
      if (data.loggedIn) {
        loggedIn.value = true
        username.value = data.username || username.value
        name.value = data.name || name.value
        role.value = data.role || role.value
        localStorage.setItem('userName', name.value)
        localStorage.setItem('userRole', role.value)
        localStorage.setItem('userAccount', username.value)
      } else {
        clearStored()
        clearRowsCache()
        markLoggedOut()
      }
    } catch {
      // 后端暂时不可用时保留缓存态，避免误清登录
      if (!token) markLoggedOut()
    }
  }

  async function login(user: string, password: string, remember = false) {
    loginError.value = ''
    try {
      const data = await apiLogin(user, password, remember)
      if (data.success && data.token) {
        localStorage.setItem('token', data.token)
        localStorage.setItem('userName', data.name || '')
        localStorage.setItem('userRole', data.role || '')
        localStorage.setItem('userAccount', user)
        loggedIn.value = true
        username.value = user
        name.value = data.name || ''
        role.value = data.role || ''
        return true
      } else {
        loginError.value = data.message || '登录失败'
        return false
      }
    } catch {
      loginError.value = '网络错误'
      return false
    }
  }

  async function logout() {
    try {
      await apiLogout()
    } catch { /* ignore */ }
    clearStored()
    clearRowsCache()
    markLoggedOut()
  }

  return {
    loggedIn,
    loginError,
    username,
    name,
    role,
    isRoot,
    isAdmin,
    canEdit,
    canEditStyle,
    checkAuth,
    login,
    logout,
    markLoggedOut,
  }
})
