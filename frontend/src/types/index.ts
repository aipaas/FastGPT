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
