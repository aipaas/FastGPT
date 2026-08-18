import client from './client'
import type { DesktopItem, DesktopProvider, DesktopProviderOption, ExecStartResult, ExecTemplate, SshKeyEntry } from '../types'

// ---------- 提供方 ----------

export function fetchProviders(): Promise<DesktopProvider[]> {
  return client.get('/desktop-providers').then((r) => r.data)
}

export function createProvider(body: Record<string, any>): Promise<DesktopProvider> {
  return client.post('/desktop-providers', body).then((r) => r.data)
}

export function updateProvider(id: number, body: Record<string, any>): Promise<DesktopProvider> {
  return client.put(`/desktop-providers/${id}`, body).then((r) => r.data)
}

export function deleteProvider(id: number): Promise<{ deleted: boolean }> {
  return client.delete(`/desktop-providers/${id}`).then((r) => r.data)
}

export function testProvider(id: number): Promise<{ ok: boolean; detail: string }> {
  return client.post(`/desktop-providers/${id}/test`).then((r) => r.data)
}

export function fetchProviderOptions(): Promise<DesktopProviderOption[]> {
  return client.get('/desktop-providers/options').then((r) => r.data)
}

// ---------- 桌面 ----------

export function fetchDesktops(): Promise<DesktopItem[]> {
  return client.get('/desktops').then((r) => r.data)
}

export function createDesktop(body: Record<string, any>): Promise<DesktopItem> {
  return client.post('/desktops', body).then((r) => r.data)
}

export function fetchDesktop(id: number): Promise<DesktopItem> {
  return client.get(`/desktops/${id}`).then((r) => r.data)
}

export function desktopAction(id: number, action: 'start' | 'stop' | 'restart'): Promise<any> {
  return client.post(`/desktops/${id}/${action}`).then((r) => r.data)
}

export function deleteDesktop(id: number, purge = false): Promise<{ deleted: boolean }> {
  return client.delete(`/desktops/${id}`, { params: { purge } }).then((r) => r.data)
}

// ---------- exec ----------

export function startExec(id: number, cmd: string, execUser = 'abc', timeoutSec = 300): Promise<ExecStartResult> {
  return client.post(`/desktops/${id}/exec`, {
    cmd, user: execUser, stream: true, timeout_sec: timeoutSec,
  }).then((r) => r.data)
}

export function stopExec(runId: string): Promise<{ stopped: boolean }> {
  return client.post(`/desktops/exec/${runId}/stop`).then((r) => r.data)
}

/**
 * 拉取流式执行输出（chunked text/plain，非 SSE）：
 * 按 `\n` 切行缓冲，遇 `__EXIT__:` 帧解析 JSON 后回调 onDone。
 */
export async function streamExec(
  runId: string,
  onChunk: (text: string) => void,
  onDone: (info: { exit_code: number; duration_ms: number }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const token = localStorage.getItem('token') || ''
  const resp = await fetch(`/api/desktops/exec/${runId}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  })
  if (!resp.ok || !resp.body) {
    throw new Error(`拉流失败: HTTP ${resp.status}`)
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        if (line.startsWith('__EXIT__:')) {
          const info = JSON.parse(line.slice('__EXIT__:'.length))
          onDone(info)
          return
        }
        if (line) onChunk(line + '\n')
      }
    }
  } finally {
    reader.releaseLock()
  }
}

// ---------- ssh-keys ----------

export function fetchSshKeys(id: number): Promise<SshKeyEntry[]> {
  return client.get(`/desktops/${id}/ssh-keys`).then((r) => r.data)
}

export function importSshKeys(id: number, body: { private_key?: string; public_key?: string; filename?: string }): Promise<{ imported: boolean; filename: string }> {
  return client.post(`/desktops/${id}/ssh-keys`, body).then((r) => r.data)
}

// ---------- 命令模板 ----------

export function fetchTemplates(): Promise<ExecTemplate[]> {
  return client.get('/exec-templates').then((r) => r.data)
}

export function createTemplate(body: { name: string; description?: string; command: string }): Promise<ExecTemplate> {
  return client.post('/exec-templates', body).then((r) => r.data)
}

export function updateTemplate(id: number, body: { name: string; description?: string; command: string }): Promise<ExecTemplate> {
  return client.put(`/exec-templates/${id}`, body).then((r) => r.data)
}

export function deleteTemplate(id: number): Promise<{ deleted: boolean }> {
  return client.delete(`/exec-templates/${id}`).then((r) => r.data)
}
