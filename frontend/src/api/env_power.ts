import client from './client'

export interface EnvPowerResult {
  vm_id: string
  action: 'start' | 'stop' | 'none'
  power_state_before: string
  message: string
}

export interface EnvReleaseResult {
  vm_id: string
  /** 释放完成后 IP 是否仍可 ping 通；null 表示本机无法 ping（走 HCI 状态判断） */
  ip_reachable: boolean | null
  message: string
}

/**
 * 关机/开机：后端按虚拟机当前电源状态自动取反。
 * HCI 登录 + 首次按 IP 反查 vmid 可能要十几秒，这里给足超时。
 */
export async function toggleEnvPower(envId: number) {
  const { data } = await client.post<EnvPowerResult>(
    `/fastgpt_envs/${envId}/hci-power`,
    {},
    { timeout: 180_000 },
  )
  return data
}

/**
 * 释放环境：关机 → 等待关闭 → 删除 HCI 虚拟机 → 移除资源记录。
 * 优雅关机超时还会兜底强停，最长约 3~4 分钟。
 */
export async function releaseEnv(envId: number) {
  const { data } = await client.post<EnvReleaseResult>(
    `/fastgpt_envs/${envId}/hci-release`,
    {},
    { timeout: 600_000 },
  )
  return data
}
