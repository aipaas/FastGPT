export interface ColumnDef {
  key: string
  label: string
  nowrap?: boolean
  multiline?: boolean  // 保留内容里的换行，表单侧用 textarea
  required?: boolean
  type?: 'fk_bare_metal' | 'fk_hci' | 'fk_fastgpt_env' | 'cron_time' | 'branch_select'
  options?: string[]
  link?: string
  autoFill?: 'creator' | 'maintainer'
  hideInCreate?: boolean  // 新增时不显示
  hideInEdit?: boolean    // 编辑时不显示
}

export type TableName = 'bare_metals' | 'models' | 'hci' | 'fastgpt_envs' | 'databases' | 'mock_models'
export type TabKey = TableName

export interface TabItem {
  key: TableName
  label: string
  icon: string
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

export interface MonitorNodeForm {
  host: string
  port: string
  user: string
  password: string
}

export interface MonitorDeployForm {
  host: string
  port: string
  user: string
  password: string
  /** 多节点模式：每个节点各带自己的端口/用户名/密码；非空时后端优先用它 */
  nodes?: MonitorNodeForm[]
  /** 回显访问地址用的 IP；留空取第一个节点 */
  accessIp?: string
  llmModelId: number | null  // 关联的 LLM 模型 ID
}

export interface MonitorUrls {
  ai?: string
  grafana?: string
  prometheus?: string
}

/** 历史记录里保存的节点（不含密码） */
export interface MonitorHistoryNode {
  ip: string
  port: string
  user: string
}

export interface MonitorHistoryItem {
  id: string
  /** 入口节点 IP（多节点记录时为第一个节点） */
  ip: string
  port: string
  user: string
  /** 多节点记录才有；旧记录为 undefined，按单节点展示 */
  nodes?: MonitorHistoryNode[]
  accessIp?: string
  /** 密码已脱敏，历史记录不保存明文；重新注入时需重新输入 */
  passwordMasked: boolean
  time: string
  urls?: MonitorUrls | null
  success?: boolean
}
