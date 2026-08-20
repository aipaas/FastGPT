import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  fetchDesktops, createDesktop as apiCreate, desktopAction, deleteDesktop as apiDelete,
  fetchProviderOptions, fetchProviders, createProvider as apiCreateProvider,
  updateProvider as apiUpdateProvider, deleteProvider as apiDeleteProvider,
  testProvider as apiTestProvider,
} from '../api/desktops'
import type { DesktopItem, DesktopProvider, DesktopProviderOption } from '../types'

export const useDesktopsStore = defineStore('desktops', () => {
  const desktops = ref<DesktopItem[]>([])
  const providers = ref<DesktopProvider[]>([])
  const providerOptions = ref<DesktopProviderOption[]>([])
  const loading = ref(false)
  const error = ref('')
  let pollTimer: ReturnType<typeof setInterval> | null = null

  async function fetchDesktopsList() {
    try {
      desktops.value = await fetchDesktops()
    } catch (e: any) {
      error.value = e?.response?.data?.detail || e?.message || '获取桌面列表失败'
    }
  }

  async function loadProviders() {
    try {
      providers.value = await fetchProviders()
      providerOptions.value = await fetchProviderOptions()
    } catch { /* 非管理员无权限，忽略 */ }
  }

  async function createDesktop(body: Record<string, any>): Promise<boolean> {
    try {
      await apiCreate(body)
      await fetchDesktopsList()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '创建失败'
      return false
    }
  }

  async function action(id: number, act: 'start' | 'stop' | 'restart'): Promise<boolean> {
    try {
      await desktopAction(id, act)
      await fetchDesktopsList()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '操作失败'
      return false
    }
  }

  async function removeDesktop(id: number, purge: boolean): Promise<boolean> {
    try {
      await apiDelete(id, purge)
      await fetchDesktopsList()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '删除失败'
      return false
    }
  }

  async function createProvider(body: Record<string, any>): Promise<boolean> {
    try {
      await apiCreateProvider(body)
      await loadProviders()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '创建失败'
      return false
    }
  }

  async function updateProvider(id: number, body: Record<string, any>): Promise<boolean> {
    try {
      await apiUpdateProvider(id, body)
      await loadProviders()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '更新失败'
      return false
    }
  }

  async function removeProvider(id: number): Promise<boolean> {
    try {
      await apiDeleteProvider(id)
      await loadProviders()
      return true
    } catch (e: any) {
      error.value = e?.response?.data?.detail || '删除失败'
      return false
    }
  }

  async function testProvider(id: number): Promise<{ ok: boolean; detail: string }> {
    try {
      return await apiTestProvider(id)
    } catch (e: any) {
      return { ok: false, detail: e?.response?.data?.detail || '测试失败' }
    }
  }

  // ---------- 轮询（状态刷新） ----------

  function startPolling() {
    stopPolling()
    pollTimer = setInterval(() => { fetchDesktopsList() }, 10000)
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
  }

  return {
    desktops, providers, providerOptions, loading, error,
    fetchDesktopsList, loadProviders, createDesktop, action, removeDesktop,
    createProvider, updateProvider, removeProvider, testProvider,
    startPolling, stopPolling,
  }
})
