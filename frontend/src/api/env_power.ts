import client from './client'
import { runTaskForResult } from './tasks'

export interface EnvPowerResult {
  vm_id: string
  action: 'start' | 'stop' | 'none'
  power_state_before: string
  message: string
}

export interface EnvReleaseStart {
  task_id: number
  message: string
}

/**
 * 关机/开机：后端按虚拟机当前电源状态自动取反。
 * HCI 登录 + 首次按 IP 反查 vmid 可能要十几秒，已改为后台任务，
 * 提交后等待 RESULT 事件；进度可在右下角操作审计里看到。
 */
export async function toggleEnvPower(envId: number) {
  return runTaskForResult<EnvPowerResult>(`/fastgpt_envs/${envId}/hci-power`, {})
}

/**
 * 释放环境（后台任务）：关机 → 等待关闭 → 删除 HCI 虚拟机 → 移除资源记录。
 * 立刻返回 task_id，进度看 /api/tasks/{id}/log 或右下角任务面板。
 */
export async function releaseEnv(envId: number) {
  const { data } = await client.post<EnvReleaseStart>(
    `/fastgpt_envs/${envId}/hci-release`,
    {},
  )
  return data
}
