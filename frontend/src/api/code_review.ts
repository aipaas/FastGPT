import client from './client'
import type { I18nScanIssue, I18nScanTask } from './i18n_scan'

/**
 * FastGPT 代码 review（agent 检视）：任务模型与中英文扫描同源（同一张任务/问题表），
 * 端点族与 /kb/* 同构（configs 批量建 / repos 选仓 / 日志增量读），所以界面能沿用
 * 代码图谱那一套排版。这里只补 review 独有的字段与接口，避免复制类型定义后各自漂移。
 */

/** 一次扫描任务的最新执行摘要（列表行的「状态/实时进度/问题数量」来源） */
export interface ReviewLastTask {
  id: number
  task_no: string
  status: string
  stage: string
  progress: number
  issue_count: number
  scan_branch: string
  base_commit: string
  head_commit: string
  include_submodule: boolean
  agent_tool: string
  agent_model: string
  trigger: string
  error_message: string
}

/** 扫描任务行（/review-scan/configs）：一任务一仓；next_run_time 由后端调度器现取 */
export interface ReviewTaskConfig {
  id: number
  pipeline_code: string
  name: string
  repo_name: string
  enabled: number
  schedule_mode: 'daily' | 'interval'
  cron_hour: number
  cron_minute: number
  interval_minutes: number
  schedule_desc: string
  next_run_time: string | null
  scan_branch: string
  include_submodule: boolean
  diff_local_commits: number
  diff_upstream_submodule: number
  /** commit 窗口：since_last=上一任务截止..最新 | recent_n=最近 X 条 | range=指定区间 */
  window_mode: 'since_last' | 'recent_n' | 'range'
  window_recent: number
  /** range 起点（短 sha 前缀可用） */
  window_from_commit: string
  /** range 终点；空=快照最新 */
  window_to_commit: string
  /** 同仓同分支是否已有 since_last 成功基准：false 时「上一任务截止」不可选 */
  has_history: boolean
  agent_tool: string
  agent_model: string
  /** 绑定的平台开放 API Key（仅归属/外部触发鉴权，不注入 CLI）；null=不绑定 */
  api_key_id: number | null
  /** 图谱更新时间：不落库，现取 kb_repo_configs / meta.json */
  graph_updated_at: string
  snapshot_status: string
  last_task_id: number | null
  last_run_time: string
  last_run_status: 'never' | 'running' | 'success' | 'failed' | 'skipped'
  last_error: string
  /** 最近一次扫描的落库时间（无任务记录时回落 last_run_time） */
  last_scan_time: string
  last_task: ReviewLastTask | null
  creator: string
  created_at: string
  remark: string
}

/** 建任务体（批量项）：仓名与分支来自 /review-scan/repos */
export interface ReviewTaskCreatePayload {
  name: string
  repo_name: string
  scan_branch: string
  enabled?: boolean
  schedule_mode?: 'daily' | 'interval'
  cron_hour?: number
  cron_minute?: number
  interval_minutes?: number
  include_submodule?: boolean
  window_mode?: 'since_last' | 'recent_n' | 'range'
  window_recent?: number
  window_from_commit?: string
  window_to_commit?: string
  agent_tool?: 'claude' | 'csc'
  agent_model?: string
  api_key_id?: number | null
  remark?: string
}

/** 改任务体：缺省字段即不覆盖（与 KBRepoUpdate 同语义） */
export type ReviewTaskUpdatePayload = Partial<ReviewTaskCreatePayload>

/** 多选仓库批量建任务：逐条结果，重名/同仓同分支是 skipped 而不是 failed */
export interface ReviewTaskBatchResult {
  created: ReviewTaskConfig[]
  skipped: { name: string; reason: string }[]
  failed: { name: string; error: string }[]
  run_skipped: { name: string; reason: string }[]
}

export interface ReviewTask extends I18nScanTask {
  repo_name: string
  agent_tool: string
  agent_model: string
  trigger: string
  config_id: number | null
  scan_mode: string
  base_commit: string
  diff_local: number
  diff_upstream: number
  /** 窗口父任务拆出的提交单元数；父任务成功的前提是覆盖度 100% */
  parent_task_id: number | null
  commit_subject: string
  commit_index: number
  commit_total: number
  coverage_files: number
  coverage_total: number
}

/** 一个提交单元：父任务详情里展示“审到第几个、各自覆盖多少” */
export interface ReviewCommit {
  id: number
  task_no: string
  commit_index: number
  commit_total: number
  commit_hash: string
  commit_subject: string
  status: string
  stage: string
  progress: number
  scanned_files: number
  total_files: number
  coverage_files: number
  coverage_total: number
  issue_count: number
  error_message: string
  started_at: string
  finished_at: string
}

/** 任务详情比列表多一个现取的图谱更新时间 */
export interface ReviewTaskDetail extends ReviewTask {
  graph_updated_at: string
}

export interface ReviewIssue extends I18nScanIssue {
  seq_no: number
  surface_kind: '' | 'ui' | 'backend' | 'both'
  expected_symptom: string
  repro_path: string
  backend_entry: string
  impact: string
  /** 一句话白话：哪个功能/哪类用户，在什么场景下会遇到什么 */
  plain_summary: string
  /** 业务影响：受影响的功能/流程/用户会怎样 */
  business_impact: string
  /** 受影响的接口/页面/业务流程（图谱口径） */
  affected_entries: string
  code_snippet: string
  confidence: string
  /** 该问题在当前扫描任务历次运行里出现过几次（含本次） */
  history_occurrences: number
  /** 首次发现它的那次运行（父任务） */
  history_first_run_id: number
  history_first_task_no: string
}

/** 历史问题页：同一扫描任务历次运行的问题按内容去重后的发现记录 */
export interface ReviewIssueHistoryEntry {
  fingerprint: string
  /** 最近一次运行的记录，字段与问题清单同源 */
  issue: ReviewIssue
  /** 在几次不同的运行里出现过 */
  occurrences: number
  first_seen: ReviewIssueHistoryRun
  last_seen: ReviewIssueHistoryRun
}

export interface ReviewIssueHistoryRun {
  task_id: number
  task_no: string
  time: string
  trigger: string
  status: string
}

export interface ReviewIssueHistoryPage {
  items: ReviewIssueHistoryEntry[]
  total: number
  offset: number
  limit: number
  /** 该扫描任务一共跑过几次 */
  runs: number
}

export interface ReviewIssueFilter {
  issue_type?: string
  severity?: string
  target?: string
  surface_kind?: string
  confidence?: string
  file_path?: string
  page_path?: string
  keyword?: string
}

export interface ReviewFacetItem {
  value: string
  count: number
}

/** 筛选项候选值：issue_type 由 agent 自由填写，后端不再做 code↔label 折算 */
export interface ReviewFacets {
  issue_types: ReviewFacetItem[]
  severities: ReviewFacetItem[]
  targets: ReviewFacetItem[]
  surface_kinds: ReviewFacetItem[]
  confidences: ReviewFacetItem[]
  page_paths: ReviewFacetItem[]
}

/** 建任务的选仓来源：图谱已登记的仓在前，内置目录未建图谱的仓补在后 */
export interface ReviewRepoOption {
  name: string
  remote: string
  default_branch: string
  branch: string
  /** 快照 ready：能真的扫；false 时任务会以「快照不可用」跳过 */
  has_graph: boolean
  snapshot_status: string
  graph_updated_at: string
  indexed_commit: string
  in_kb: boolean
  enabled: boolean
}

/** agent CLI 配置：固定跟随本机登录，只有 CLI 路径跨平台需要配置 */
export interface ReviewAgentSettings {
  tool: 'claude' | 'csc'
  /** 显式 CLI 路径；空 = 按 tool 名在 PATH 里探测 */
  executable: string
  /** 后端主机平台（win32 / linux / darwin），用于给路径示例 */
  platform: string
  /** 后端现取的实际解析结果；路径填错时这里为空 */
  detected_path: string
  permission_flag: string
  timeout_seconds: number
  concurrency: number
  updated_at: string
  updater: string
}

export interface ReviewAgentUpdatePayload {
  tool?: 'claude' | 'csc'
  executable?: string
  permission_flag?: string
  timeout_seconds?: number
}

/** 登录态预检：CLI 是否找到 + 真跑一次冒烟，detail 透传 CLI 原文 */
export interface ReviewAgentCheck {
  tool: string
  platform: string
  executable: string
  installed: boolean
  configured: boolean
  reachable: boolean
  path: string
  detail: string
}

/** 一键探测的单个候选：ok 表示 --version 真跑通了，不只是文件存在 */
export interface ReviewAgentCandidate {
  path: string
  source: string
  ok: boolean
  version: string
  error: string
}

/** 登录态：对推荐候选真跑一次最小 prompt，ok 才算「装好且登录可用」 */
export interface ReviewAgentLogin {
  ok: boolean
  detail: string
}

export interface ReviewAgentDetect {
  tool: string
  platform: string
  candidates: ReviewAgentCandidate[]
  recommended: string
  login: ReviewAgentLogin
  searched: string[]
}

/** JSONL 日志行（与 /kb/runs/{id}/log 同形态） */
export interface ReviewLogLine {
  ts: string
  level: string
  message: string
}

export interface ReviewTaskLog {
  lines: ReviewLogLine[]
  /** 下次请求的起始行偏移 */
  offset: number
}

export async function listReviewConfigs() {
  const { data } = await client.get('/review-scan/configs')
  return data as ReviewTaskConfig[]
}

export async function createReviewConfigs(items: ReviewTaskCreatePayload[], runNow = true) {
  const { data } = await client.post('/review-scan/configs/batch', { items, run_now: runNow })
  return data as ReviewTaskBatchResult
}

export async function updateReviewConfig(configId: number, payload: ReviewTaskUpdatePayload) {
  const { data } = await client.put(`/review-scan/configs/${configId}`, payload)
  return data as ReviewTaskConfig
}

export async function deleteReviewConfig(configId: number) {
  const { data } = await client.delete(`/review-scan/configs/${configId}`)
  return data as { success: boolean }
}

export async function toggleReviewConfig(configId: number, enabled: boolean) {
  const { data } = await client.post(`/review-scan/configs/${configId}/toggle`, null, {
    params: { enabled: enabled ? 1 : 0 },
  })
  return data as ReviewTaskConfig
}

/** 行内「立即执行」：与 cron 走同一建任务入口，窗口与跳过判据完全同源。
 *  force=true 跳过「同一窗口已扫描成功」的判据（agent 模型/提示词升级后重判）。 */
export async function runReviewConfigNow(configId: number, force = false) {
  const { data } = await client.post(`/review-scan/configs/${configId}/run-now`, null, {
    params: { force },
  })
  return data as ReviewTask
}

export async function listReviewRepos() {
  const { data } = await client.get('/review-scan/repos')
  return data as ReviewRepoOption[]
}

export async function getReviewAgent() {
  const { data } = await client.get('/review-scan/agent')
  return data as ReviewAgentSettings
}

export async function updateReviewAgent(payload: ReviewAgentUpdatePayload) {
  const { data } = await client.put('/review-scan/agent', payload)
  return data as ReviewAgentSettings
}

export async function checkReviewAgent() {
  const { data } = await client.post('/review-scan/agent/check')
  return data as ReviewAgentCheck
}

/** 一键探测：只读，返回候选 CLI 路径与 --version 结果 */
export async function detectReviewAgent(tool: 'claude' | 'csc' = 'claude') {
  const { data } = await client.get('/review-scan/agent/detect', { params: { tool } })
  return data as ReviewAgentDetect
}

export async function listReviewTasks(params: { config_id?: number; limit?: number } = {}) {
  const { data } = await client.get('/review-scan/tasks', { params })
  return data as ReviewTask[]
}

export async function getReviewTask(taskId: number) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}`)
  return data as ReviewTaskDetail
}

/** 窗口父任务拆出的提交单元列表（父任务才有；子任务返回空） */
export async function listReviewCommits(taskId: number) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}/commits`)
  return data as ReviewCommit[]
}

/** 增量读取 JSONL 日志：offset 是行号，按 limit 往后取 */
export async function getReviewTaskLog(taskId: number, offset = 0, limit = 500) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}/log`, { params: { offset, limit } })
  return data as ReviewTaskLog
}

export async function listReviewIssues(taskId: number, offset = 0, limit = 20, filter: ReviewIssueFilter = {}) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}/issues`, {
    params: { offset, limit, ...filter },
  })
  return data as { items: ReviewIssue[]; total: number; offset: number; limit: number }
}

/** 历史问题：把该扫描任务历次运行的问题汇总去重，昨日的问题不会因今天又跑一次而消失 */
export async function listReviewIssueHistory(configId: number, offset = 0, limit = 20) {
  const { data } = await client.get(`/review-scan/configs/${configId}/issue-history`, {
    params: { offset, limit },
  })
  return data as ReviewIssueHistoryPage
}

export async function getReviewFacets(taskId: number) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}/facets`)
  return data as ReviewFacets
}

/** 导出与详情同一套筛选参数：所见即所导 */
export async function exportReviewJson(taskId: number, filter: ReviewIssueFilter = {}) {
  const { data } = await client.get(`/review-scan/tasks/${taskId}/export.json`, {
    params: filter, responseType: 'blob',
  })
  return data as Blob
}

export async function cancelReviewTask(taskId: number) {
  const { data } = await client.post(`/review-scan/tasks/${taskId}/cancel`)
  return data as { success: boolean }
}

/** 续跑失败任务：已成功的提交单元跳过，只重跑未完成/失败的 */
export async function resumeReviewTask(taskId: number) {
  const { data } = await client.post(`/review-scan/tasks/${taskId}/resume`)
  return data as ReviewTask
}

export async function deleteReviewTask(taskId: number) {
  const { data } = await client.delete(`/review-scan/tasks/${taskId}`)
  return data as { success: boolean }
}
