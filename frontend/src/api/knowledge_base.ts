import client from './client'
import { runTaskForResult } from './tasks'

/** 可选仓库目录（创建同步任务的下拉来源，后端不落库） */
export interface KbCatalogItem {
  name: string
  remote: string
  default_branch: string
}

/** 仓库配置行（/kb/repos） */
export interface KbRepo {
  id: number
  name: string
  repo_url: string
  branch: string
  checkout_dir: string
  enabled: boolean
  schedule_mode: 'daily' | 'interval'
  interval_minutes: number
  cron_hour: number
  cron_minute: number
  include_pro: boolean
  max_retry: number
  workers: number
  embeddings_enabled: boolean
  embedding_model_id: number | null
  group_name: string
  cross_repo: boolean
  last_group_sync: string
  gitlab_project_id: string
  artifact_repo_url: string
  mcp_enabled: boolean
  mcp_port: number
  mcp_status: string
  /** MCP 服务名（后端按别名现算：gitnexus-<别名>；改名后客户端配置的 key 也要换） */
  mcp_name: string
  /** 服务快照（网关实际读的那一份）：空=仍未发布 */
  snapshot_status: string
  snapshot_at: string
  snapshot_commit: string
  snapshot_bytes: number
  last_status: string
  last_synced_commit: string
  last_indexed_commit: string
  last_run_time: string
  creator: string
  created_at: string
  remark: string
  /** 统一网关清单里的「用途说明」：多图谱/多分支并存时模型据此选图（界面可直接编辑） */
  scene: string
}

/** 新鲜度快照行（/kb/status，表格展示与轮询的主数据源） */
export interface KbStatusRow {
  id: number
  name: string
  branch: string
  repo_url: string
  enabled: boolean
  schedule_mode: 'daily' | 'interval'
  interval_minutes: number
  cron_hour: number
  cron_minute: number
  embeddings_enabled: boolean
  embedding_model_id: number | null
  group_name: string
  cross_repo: boolean
  include_pro: boolean
  last_group_sync: string
  last_status: string
  /** 运行中/排队中的 run id；0 = 无活动任务 */
  last_run_id: number
  /** 活动 run 的细分阶段（cloning/fetched/submodule_check/embedding_check/analyze…） */
  last_phase: string
  /** 活动 run 的索引模式（full=全量重建 / reembed=仅重建嵌入 / incremental / noop / repair_fts） */
  last_mode: string
  /** 活动 run 的整体进度 0-100（analyze 段为 gitnexus 真实百分比折算） */
  last_percent: number
  /** 活动 run 的进度明细，如 Parsing 1234/5000 files */
  last_detail: string
  checkout: string
  checkout_exists: boolean
  stale: boolean | null
  indexed_commit: string
  head_commit: string
  distance: number | null
  indexed_at: string
  last_run_time: string
  index_nodes: number
  index_embeddings: number
  /** meta.json 仍带 incrementalInProgress：上一次 analyze 被打断，图谱只写了一半 */
  index_incomplete: boolean
  /** 跨库组里按登记名解析不到的成员（同组同仓 / 成员已删）：跨库链接会静默为 0 */
  group_missing: string[]
  mcp_status: string
  mcp_port: number
  snapshot_status: string
  snapshot_commit: string
  snapshot_at: string
}

/** 单次执行记录（/kb/repos/{id}/runs、/kb/runs/{id}）：日志抽屉的数据源 */
export interface KbRun {
  id: number
  repo_id: number
  trigger: string
  status: string
  phase: string
  mode: string
  before_commit: string
  after_commit: string
  indexed_commit: string
  started_at: string
  finished_at: string
  duration_sec: number
  error_kind: string
  error_message: string
  retry_count: number
  submodule_partial: boolean
  publish_status: string
  artifact_url: string
  log_path: string
  /** 整体进度 0-100 */
  percent: number
  /** 进度明细（阶段文案或 analyze 的 Parsing N/M） */
  detail: string
}

/** JSONL 日志行（/kb/runs/{id}/log） */
export interface KbLogLine {
  ts: string
  level: string
  message: string
}

export interface KbRunLog {
  lines: KbLogLine[]
  /** 下次请求的起始行偏移 */
  offset: number
}

export interface KbMcpConnection {
  repo: string
  status: string
  host: string
  host_source: string
  port: number
  transport: string
  url: string
  messages_endpoint: string
  sse_endpoint: string
  headers: Record<string, string>
  json_config: string
  /** 网关读的是服务快照还是构建槽：决定仓库重建索引期间查询会不会中断 */
  serves_snapshot: boolean
  serve_enabled: boolean
  snapshot_commit: string
  serve_note: string
}

export interface EmbeddingModelOption {
  id: number
  model_name: string
  api: string
  key: string
  creator: string
}

export interface KbGroupMember {
  id: number
  name: string
  indexed: boolean
  last_group_sync: string
}

export interface KbGroupEntry {
  group: string
  exists: boolean
  /** 组名不符合 GitNexus 规则（中文/点号等）时非空：该组在 gitnexus 侧建不出来，跨库链接为 0 */
  name_error?: string
  members: KbGroupMember[]
}

/** GET /kb/group 现返回命名组列表 */
export interface KbGroupList {
  groups: KbGroupEntry[]
}

export interface KbCreateParams {
  name: string
  repo_url: string
  branch: string
  enabled?: boolean
  schedule_mode?: 'daily' | 'interval'
  interval_minutes?: number
  cron_hour?: number
  cron_minute?: number
  include_pro: boolean
  embeddings_enabled: boolean
  embedding_model_id?: number | null
  group_name?: string
  cross_repo?: boolean
  remark?: string
  scene?: string
}

export type KbUpdateParams = Partial<KbCreateParams>

export async function listKbCatalog() {
  const { data } = await client.get('/kb/catalog')
  return data as KbCatalogItem[]
}

export async function listKbStatus() {
  const { data } = await client.get('/kb/status')
  return data as KbStatusRow[]
}

export async function createKbRepo(params: KbCreateParams, runNow = true) {
  const { data } = await client.post('/kb/repos', params, { params: { run_now: runNow } })
  return data as KbRepo
}

/** 批量创建（多选建任务/跨库组）：重名跳过不阻断整批 */
export interface KbBatchResult {
  created: KbRepo[]
  skipped: string[]
  failed: { name: string; error: string }[]
}
export async function createKbRepoBatch(items: KbCreateParams[], runNow = true) {
  const { data } = await client.post('/kb/repos/batch', { items, run_now: runNow })
  return data as KbBatchResult
}

export async function deleteKbRepo(configId: number) {
  const { data } = await client.delete(`/kb/repos/${configId}`)
  // checkout_purge: removed | absent | external_kept | partial_kept | error
  return data as { success: boolean; checkout_purge?: string }
}

export async function updateKbRepo(configId: number, params: KbUpdateParams) {
  const { data } = await client.put(`/kb/repos/${configId}`, params)
  return data as KbRepo
}

/** 跨库组共享设置（组级配置，一次写到组内全部成员） */
export interface KbGroupSettings {
  enabled?: boolean
  schedule_mode?: 'daily' | 'interval'
  interval_minutes?: number
  cron_hour?: number
  cron_minute?: number
  include_pro?: boolean
  embeddings_enabled?: boolean
  embedding_model_id?: number | null
}

export async function updateKbGroupSettings(group: string, settings: KbGroupSettings) {
  const { data } = await client.put('/kb/group/settings', settings, { params: { group } })
  return data as { group: string; updated: KbRepo[] }
}

/** 平台 embedding 模型下拉（复用 /models/options 的 embedding 分组） */
export async function listEmbeddingModels() {
  const { data } = await client.get('/models/options')
  return (data?.embedding ?? []) as EmbeddingModelOption[]
}

export async function getKbGroup() {
  const { data } = await client.get('/kb/group')
  return data as KbGroupList
}

export interface KbGroupSyncResult {
  groups: { group: string; members: number; synced: number; links: number; error?: string }[]
  error?: string
}

/** 跨库链接重建是分钟级任务：提交后等待 RESULT 事件（进度见右下角操作审计） */
export function syncKbGroup(group = '') {
  const qs = group ? `?group=${encodeURIComponent(group)}` : ''
  return runTaskForResult<KbGroupSyncResult>(`/kb/group/sync${qs}`, {})
}

/** 跨库组改名：组内全部成员一起迁移，旧名在 gitnexus 的组产物会被清掉；随后需再调 syncKbGroup 按新名重建链接 */
export async function renameKbGroup(oldGroup: string, newGroup: string) {
  const { data } = await client.post('/kb/group/rename', { group_name: newGroup }, { params: { group: oldGroup } })
  return data as { group: string; previous: string; renamed: number; removed: string[] }
}

export async function runKbRepo(configId: number, mode: 'auto' | 'incremental' | 'full' = 'auto') {
  const { data } = await client.post(`/kb/repos/${configId}/run`, null, { params: { mode } })
  return data
}

/** 取消（或强制终结僵尸）一次运行；终态前由调用方轮询 getKbRun */
export async function cancelKbRun(runId: number) {
  const { data } = await client.post(`/kb/runs/${runId}/cancel`)
  return data as { success: boolean; zombie: boolean; message: string }
}

/** 单次运行详情（删除前确认取消已落终态用） */
export async function getKbRun(runId: number) {
  const { data } = await client.get(`/kb/runs/${runId}`)
  return data as KbRun
}

/** 某仓最近的执行历史（id 倒序，日志抽屉的“历史执行”下拉） */
export async function listKbRuns(configId: number, limit = 20) {
  const { data } = await client.get(`/kb/repos/${configId}/runs`, { params: { limit } })
  return data as KbRun[]
}

/** 增量读取 JSONL 日志：offset 是行号，按 limit 往后取 */
export async function getKbRunLog(runId: number, offset = 0, limit = 500) {
  const { data } = await client.get(`/kb/runs/${runId}/log`, { params: { offset, limit } })
  return data as KbRunLog
}

export async function getKbMcp(configId: number) {
  const { data } = await client.get(`/kb/repos/${configId}/mcp`)
  return data as KbMcpConnection
}

export async function accessKbMcp(configId: number) {
  const { data } = await client.post(`/kb/repos/${configId}/mcp/access`)
  return data as KbMcpConnection
}

export async function stopKbMcp(configId: number) {
  const { data } = await client.post(`/kb/repos/${configId}/mcp/stop`)
  return data as { success: boolean; status: string }
}

// ---------------------------------------------------------------- 统一网关（一个入口聚合全部图谱）

/** 清单里的一条图谱（已剔除各仓 url/token：客户端只需要统一网关的令牌） */
export interface KbGatewayGraph {
  /** 仓库配置 id：界面就地编辑用途说明时用它调 UPDATE /kb/repos/{id} */
  id: number
  name: string
  server_key: string
  branch: string
  scene: string
  /** 网关实际服务的版本（有快照时取快照 commit） */
  indexed_commit: string
  /** 构建槽当前 HEAD；与 indexed_commit 不同 = 图谱落后 */
  head_commit: string
  indexed_at: string
  status: string
  group: string
  snapshot: boolean
}

export interface KbGatewayConnection {
  status: string
  host: string
  host_source: string
  port: number
  endpoint: string
  transport: string
  headers: Record<string, string>
  json_config: string
  /** mcpServers 里的 key：gitnexus-all */
  server_name: string
  tools: { name: string; title: string; readonly: boolean }[]
  dir: string
  catalog_path: string
  graphs: KbGatewayGraph[]
  group_name: string
  global_enabled: boolean
}

export async function getKbGateway() {
  const { data } = await client.get('/kb/mcp/gateway')
  return data as KbGatewayConnection
}

export async function startKbGateway() {
  const { data } = await client.post('/kb/mcp/gateway/start')
  return data as KbGatewayConnection
}

export async function stopKbGateway() {
  const { data } = await client.post('/kb/mcp/gateway/stop')
  return data as { success: boolean; status: string }
}

export async function restartKbGateway() {
  const { data } = await client.post('/kb/mcp/gateway/restart')
  return data as KbGatewayConnection
}
