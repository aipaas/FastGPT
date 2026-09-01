export interface ColumnDef {
  key: string
  label: string
  nowrap?: boolean
  required?: boolean
  type?: 'fk_bare_metal' | 'fk_hci' | 'fk_fastgpt_env' | 'cron_time' | 'branch_select'
  options?: string[]
  link?: string
  autoFill?: 'creator' | 'maintainer'
  hideInCreate?: boolean  // 新增时不显示
  hideInEdit?: boolean    // 编辑时不显示
}

export type TableName = 'bare_metals' | 'models' | 'hci' | 'fastgpt_envs' | 'databases' | 'mock_models'
export type TabKey = TableName | 'desktops' | 'providers'

export interface TabItem {
  key: TabKey
  label: string
  icon: string
}

// ---------- 桌面 ----------

export interface DesktopProviderOption {
  id: number
  name: string
  kind: string
}

export interface DesktopProvider {
  id: number
  name: string
  kind: string
  host: string
  ssh_port: number
  ssh_user: string
  ssh_key_path: string
  docker_bin: string
  compose_bin: string
  data_dir: string
  host_ip: string
  port_scan_start: number | null
  port_scan_end: number | null
  reserved_bases: string
  remark: string
  creator: string
  created_at: string
}

export interface DesktopItem {
  id: number
  name: string
  provider_id: number
  provider_name: string
  provider_kind: string
  base_port: number
  ports: { http: number; https: number; ws: number }
  urls: { http: string; https: string }
  status: string
  auto_start: boolean
  image: string
  puid: number
  pgid: number
  tz: string
  shm_size: string
  owner: string
  created_at: string
  yaml?: string
}

export interface ExecStartResult {
  run_id: string
  status: string
}

export interface SshKeyEntry {
  name: string
  mode: string
  size: number
  is_dir: boolean
}

export interface ExecTemplate {
  id: number
  name: string
  description: string
  command: string
  owner: string
  created_at: string
}

export interface BareMetalOption {
  id: number
  ip_address: string
}

export interface HCIOption {
  id: number
  link: string
}

export interface FastGPTEnvOption {
  id: number
  env_ip: string
}

export interface TodoItem {
  text: string
  done: boolean
}

export interface LogEvent {
  level: string
  message: string
  code?: number
}

export interface DeployForm {
  belloUrl: string
  host: string
  port: string
  user: string
  password: string
}

export interface BelloDeployForm {
  hciId: number | null
  targetIp: string
  cpu: number
  memory: number
  vmaUrl: string
}

export interface AutoUpdateForm {
  host: string
  branch: string
  port?: string
  user?: string
  password?: string
}

export interface MonitorDeployForm {
  host: string
  port: string
  user: string
  password: string
  llmModelId: number | null  // 关联的 LLM 模型 ID
}

export interface MonitorUrls {
  ai?: string
  grafana?: string
  prometheus?: string
}

export interface MonitorHistoryItem {
  id: string
  ip: string
  port: string
  user: string
  /** 密码已脱敏，历史记录不保存明文；重新注入时需重新输入 */
  passwordMasked: boolean
  time: string
  urls?: MonitorUrls | null
  success?: boolean
}
