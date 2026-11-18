import type { DeployForm, BelloDeployForm, BelloVma, AutoUpdateForm, LogEvent, MonitorDeployForm, MonitorUrls } from '../types'
import client from './client'

export async function startDeploy(
  form: DeployForm,
  onLog: (event: LogEvent) => void,
  onDone: () => void,
) {
  const token = localStorage.getItem('token')
  const response = await fetch('/api/fastgpt-deploy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      belloUrl: form.belloUrl,
      host: form.host,
      // 留空不传：后端按「环境行 > 约定默认值」解析 SSH 连接。
      // 不要在这里填 22345/root/密码，否则会盖掉环境里实际配置的凭据。
      ...(form.port ? { port: form.port } : {}),
      ...(form.user ? { user: form.user } : {}),
      ...(form.password ? { password: form.password } : {}),
    }),
  })

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      onDone()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (match) {
        try {
          const data: LogEvent = JSON.parse(match[1])
          onLog(data)
          if (data.level === 'END') {
            onDone()
          }
        } catch { /* ignore parse errors */ }
      }
    }
  }
}

export async function startAutoUpdate(
  form: AutoUpdateForm,
  onLog: (event: LogEvent) => void,
  onDone: () => void,
) {
  const token = localStorage.getItem('token')
  const response = await fetch('/api/fastgpt-auto-update', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      host: form.host,
      branch: form.branch || 'aipaas-develop-1.6.0',
      // 同上：不传即由后端按环境行解析，避免前端快照里的旧凭据覆盖真实配置。
      ...(form.port ? { port: form.port } : {}),
      ...(form.user ? { user: form.user } : {}),
      ...(form.password ? { password: form.password } : {}),
    }),
  })

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      onDone()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (match) {
        try {
          const data: LogEvent = JSON.parse(match[1])
          onLog(data)
          if (data.level === 'END') {
            onDone()
          }
        } catch { /* ignore parse errors */ }
      }
    }
  }
}

export async function startMonitorDeploy(
  form: MonitorDeployForm,
  onLog: (event: LogEvent) => void,
  onResult: (urls: MonitorUrls) => void,
  onDone: () => void,
) {
  const token = localStorage.getItem('token')
  const response = await fetch('/api/k8s-monitor-inject', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      host: form.host.trim(),
      port: form.port || '22345',
      user: form.user || 'root',
      password: form.password || 'adminsangfornetwork',
      // 多节点模式：后端见 nodes 非空则优先用它，每节点各带自己的凭据
      nodes: (form.nodes || []).map((n) => ({
        host: n.host.trim(),
        port: n.port || '22345',
        user: n.user || 'root',
        password: n.password,
      })),
      access_ip: (form.accessIp || '').trim(),
      llm_model_id: form.llmModelId || null,
    }),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`HTTP ${response.status}: ${text}`)
  }

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    onDone()
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      finish()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (match) {
        try {
          const data: LogEvent & { urls?: MonitorUrls } = JSON.parse(match[1])
          onLog(data)
          if (data.level === 'RESULT' && data.urls) {
            onResult(data.urls)
          }
          if (data.level === 'END') {
            finish()
          }
        } catch { /* ignore parse errors */ }
      }
    }
  }
}

export async function pingIP(ip: string): Promise<{ reachable: boolean }> {
  const resp = await client.get(`/ping/${encodeURIComponent(ip)}`)
  return resp.data
}

/** 按渠道（main / release）取最近一次打包里的 VMA 地址；找不到时后端回 400 + 审核轨迹。 */
export async function fetchBelloVma(channel: 'main' | 'release'): Promise<BelloVma> {
  const resp = await client.get('/bello-vma', { params: { channel } })
  return resp.data
}

export async function startBelloDeploy(
  form: BelloDeployForm,
  onLog: (event: LogEvent) => void,
  onDone: () => void,
  onSuccess?: () => void,
  signal?: AbortSignal,
) {
  const token = localStorage.getItem('token')
  const response = await fetch('/api/fastgpt-bello-deploy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      hci_id: form.hciId,
      target_ip: form.targetIp,
      cpu: form.cpu,
      memory: form.memory,
      vma_url: form.vmaUrl,
      register_resource: form.registerResource,
    }),
    signal,
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`HTTP ${response.status}: ${text}`)
  }

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let deploySucceeded = false

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      if (deploySucceeded) onSuccess?.()
      onDone()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop()!
    for (const part of parts) {
      const match = part.match(/^data:\s*(.+)$/m)
      if (match) {
        try {
          const data: LogEvent = JSON.parse(match[1])
          onLog(data)
          if (data.level === 'END') {
            if (data.code === 0) deploySucceeded = true
            onDone()
          }
        } catch { /* ignore parse errors */ }
      }
    }
  }
}
