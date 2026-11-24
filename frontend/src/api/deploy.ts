import type { DeployForm, BelloDeployForm, BelloVma, AutoUpdateForm, MonitorDeployForm } from '../types'
import client from './client'
import { runTaskForResult, submitTask } from './tasks'

/**
 * 部署/更新类接口已改为「后台任务」模式：
 * POST 立刻返回 { task_id }，这里只负责提交并把任务交给右下角「操作审计」。
 * 页面不再内嵌日志流——关掉弹窗、刷新页面都不会中止任务，进度与日志统一在
 * 操作审计面板里回看；需要结果的流程自己用 followTask 在后台等。
 */
export function startDeploy(form: DeployForm): Promise<number> {
  return submitTask('/fastgpt-deploy', {
    belloUrl: form.belloUrl,
    host: form.host,
    // 留空不传：后端按「环境行 > 约定默认值」解析 SSH 连接。
    // 不要在这里填 22345/root/密码，否则会盖掉环境里实际配置的凭据。
    ...(form.port ? { port: form.port } : {}),
    ...(form.user ? { user: form.user } : {}),
    ...(form.password ? { password: form.password } : {}),
  })
}

export function startAutoUpdate(form: AutoUpdateForm): Promise<number> {
  return submitTask('/fastgpt-auto-update', {
    host: form.host,
    branch: form.branch || 'aipaas-develop-1.6.0',
    // 同上：不传即由后端按环境行解析，避免前端快照里的旧凭据覆盖真实配置。
    ...(form.port ? { port: form.port } : {}),
    ...(form.user ? { user: form.user } : {}),
    ...(form.password ? { password: form.password } : {}),
  })
}

/** 定时任务「立即执行」：与自动更新同一个后台任务通道。 */
export function startAutoUpdateNow(configId: number): Promise<number> {
  return submitTask(`/fastgpt_auto_update_configs/${configId}/run-now`, {})
}

export function startMonitorDeploy(form: MonitorDeployForm): Promise<number> {
  return submitTask('/k8s-monitor-inject', {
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
  })
}

export async function pingIP(ip: string): Promise<{ reachable: boolean }> {
  const resp = await client.get(`/ping/${encodeURIComponent(ip)}`)
  return resp.data
}

/** 按渠道（main / release）取最近一次打包里的 VMA 地址；找不到时任务失败并带回审核轨迹。 */
export async function fetchBelloVma(channel: 'main' | 'release'): Promise<BelloVma> {
  return runTaskForResult<BelloVma>('/bello-vma', { channel })
}

export function startBelloDeploy(form: BelloDeployForm): Promise<number> {
  return submitTask('/fastgpt-bello-deploy', {
    hci_id: form.hciId,
    target_ip: form.targetIp,
    cpu: form.cpu,
    memory: form.memory,
    vma_url: form.vmaUrl,
    register_resource: form.registerResource,
    auto_license: form.autoLicense,
  })
}
