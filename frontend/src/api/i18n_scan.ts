import client from './client'

export interface I18nExclusionRule {
  id: string
  name: string
  patterns: string[]
  action: string
  action_label: string
  reason: string
}

export interface I18nScanScope {
  target: string
  label: string
  is_upstream: boolean
  source_dirs: string[]
  i18n_root: string
  mode: string
  note: string
}

export interface I18nScanConfig {
  code: string
  name: string
  repository: string
  source_root: string
  locale_root: string
  languages: string[]
  exclusion_rules?: I18nExclusionRule[]
  scan_scopes?: I18nScanScope[]
}

export interface I18nScanTask {
  id: number
  task_no: string
  pipeline_code: string
  pipeline_name: string
  repository: string
  scan_branch: string
  scan_languages: string
  ai_enabled: boolean
  ai_model_id: number | null
  commit_hash: string
  status: string
  stage: string
  progress: number
  scanned_files: number
  total_files: number
  issue_count: number
  deterministic_issue_count: number
  ai_issue_count: number
  page_coverage: string
  error_message: string
  created_at: string
  started_at: string
  finished_at: string
  creator: string
}

export interface I18nScanIssue {
  id: number
  task_id: number
  target: string
  severity: string
  issue_type: string
  detail: string
  scan_result: string
  page_path: string
  import_chain: string
  code_location: string
  translation_key: string
  zh_value: string
  en_value: string
  zh_hant_value: string
  ai_result: string
  issue_status: string
  evidence: string
  created_at: string
}

export interface I18nScanPageGroup {
  path: string
  count: number
}

export interface I18nScanTargetGroup {
  target: string
  label: string
  count: number
}

export async function getI18nScanConfig() {
  const { data } = await client.get('/i18n-scan/config')
  return data as I18nScanConfig
}

export async function listI18nScanTasks() {
  const { data } = await client.get('/i18n-scan/tasks')
  return data as I18nScanTask[]
}

export interface I18nScanTaskParams {
  task_name: string
  branch: string
  languages: string[]
  ai_enabled: boolean
  ai_model_id: number | null
  exclusion_rules?: string[]
}

export async function createI18nScanTask(params: I18nScanTaskParams) {
  const { data } = await client.post('/i18n-scan/tasks', params)
  return data as I18nScanTask
}

export async function getI18nScanTask(taskId: number) {
  const { data } = await client.get(`/i18n-scan/tasks/${taskId}`)
  return data as I18nScanTask
}

export async function listI18nScanIssues(taskId: number, offset = 0, limit = 50, pagePath = '', pagePaths: string[] = [], target = '') {
  const { data } = await client.get(`/i18n-scan/tasks/${taskId}/issues`, {
    params: {
      offset, limit,
      page_path: pagePath || undefined,
      page_paths: pagePaths.length ? pagePaths.join('\n') : undefined,
      target: target || undefined,
    },
  })
  return data as { items: I18nScanIssue[]; total: number; offset: number; limit: number }
}

export async function listI18nScanPages(taskId: number, target = '') {
  const { data } = await client.get(`/i18n-scan/tasks/${taskId}/pages`, {
    params: { target: target || undefined },
  })
  return data as I18nScanPageGroup[]
}

export async function listI18nScanTargets(taskId: number) {
  const { data } = await client.get(`/i18n-scan/tasks/${taskId}/targets`)
  return data as I18nScanTargetGroup[]
}

export async function exportI18nScanYaml(taskId: number) {
  const { data } = await client.get(`/i18n-scan/tasks/${taskId}/export.yaml`, { responseType: 'blob' })
  return data as Blob
}

export async function cancelI18nScanTask(taskId: number) {
  const { data } = await client.post(`/i18n-scan/tasks/${taskId}/cancel`)
  return data as { success: boolean }
}

export async function deleteI18nScanTask(taskId: number) {
  const { data } = await client.delete(`/i18n-scan/tasks/${taskId}`)
  return data as { success: boolean }
}
