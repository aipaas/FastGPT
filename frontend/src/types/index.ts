export interface ColumnDef {
  key: string
  label: string
  nowrap?: boolean
  required?: boolean
  type?: 'fk_bare_metal' | 'fk_hci'
  options?: string[]
  link?: string
  autoFill?: 'creator' | 'maintainer'
}

export type TableName = 'bare_metals' | 'models' | 'hci' | 'fastgpt_envs' | 'databases'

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
  belloCode: string
}
