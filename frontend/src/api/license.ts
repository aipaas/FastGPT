import client from './client'
import { runTaskForResult } from './tasks'

/**
 * 部署后授权：环境列表手动「申请授权」+ 平台设置里的授权平台配置。
 * 流程由后端 tools/fastgpt_license.py 编排：网关序号/设备信息 →
 * 授权平台申请/激活/下载 → 导回 FastGPT。
 */

export interface LicenseSettings {
  enabled: number
  base_url: string
  platform_type: string
  platform_key: string
  /** 临时：浏览器 lic_sid 会话（HMAC 身份到位前走 Web 口） */
  session_cookie: string
  product: string
  version: string
  customer: string
  duration_months: number
  max_users: string
  max_apps: string
  max_datasets: string
  feature_sso: number
  feature_pay: number
  feature_custom_templates: number
  feature_dataset_enhance: number
  feature_batch_eval: number
  feature_ha: number
  updated_at?: string
  updater?: string
}

export interface ApplyLicenseResult {
  success: boolean
  skipped: boolean
  ip: string
  gateway_id?: string
  licno?: string
  expired_time?: string
  file_path?: string
  message?: string
}

export interface ApplyLicenseOptions {
  force?: boolean
  remark?: string
  /** YYYY-MM-DD；留空 = 申请当天起 duration_months 个月 */
  expired_time?: string
  customer?: string
}

/** 申请授权（后台任务）：提交后等到 RESULT；已授权的环境默认跳过（force 强制重签）。 */
export async function applyEnvLicense(envId: number, opts: ApplyLicenseOptions = {}) {
  return runTaskForResult<ApplyLicenseResult>(`/fastgpt_envs/${envId}/apply-license`, {
    force: !!opts.force,
    remark: opts.remark || '',
    expired_time: opts.expired_time || '',
    customer: opts.customer || '',
  })
}

export async function getLicenseSettings() {
  const { data } = await client.get('/platform/license')
  return data as LicenseSettings
}

export async function updateLicenseSettings(payload: Partial<LicenseSettings>) {
  const { data } = await client.put('/platform/license', payload)
  return data as LicenseSettings
}
