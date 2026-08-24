import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { login as apiLogin, getAuthStatus, logout as apiLogout } from '../api/auth'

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

  async function checkAuth() {
    try {
      const data = await getAuthStatus()
      loggedIn.value = data.loggedIn
      if (data.loggedIn) {
        username.value = data.username || ''
        name.value = data.name || localStorage.getItem('userName') || ''
        role.value = data.role || localStorage.getItem('userRole') || ''
      }
    } catch {
      loggedIn.value = false
    }
  }

  async function login(user: string, password: string) {
    loginError.value = ''
    try {
      const data = await apiLogin(user, password)
      if (data.success && data.token) {
        localStorage.setItem('token', data.token)
        localStorage.setItem('userName', data.name || '')
        localStorage.setItem('userRole', data.role || '')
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
    localStorage.removeItem('token')
    localStorage.removeItem('userName')
    localStorage.removeItem('userRole')
    loggedIn.value = false
    username.value = ''
    name.value = ''
    role.value = ''
  }

  return { loggedIn, loginError, username, name, role, isRoot, isAdmin, canEdit, canEditStyle, checkAuth, login, logout }
})
