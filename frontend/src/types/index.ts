export interface ColumnDef {
  key: string
  label: string
  nowrap?: boolean
  multiline?: boolean  // 保留内容里的换行，表单侧用 textarea
  required?: boolean
  type?: 'fk_bare_metal' | 'fk_hci' | 'fk_fastgpt_env' | 'cron_time' | 'branch_select'
    | 'probe_status' | 'cap' | 'readonly' | 'image_list'
  options?: Array<string | { label: string; value: string }>
  inputType?: 'text' | 'password' | 'number'
  section?: string
  link?: string
  autoFill?: 'creator' | 'maintainer'
  hideInCreate?: boolean  // 新增时不显示
  hideInEdit?: boolean    // 编辑时不显示
  formHidden?: boolean    // 只在表格展示，不进新增/编辑表单（探测字段）
  hideInTable?: boolean   // 表格里默认隐藏（详情里仍可见，可通过列开关恢复显示）
  hint?: string           // 表单字段下方的填写提示
  defaultValue?: string   // 新增表单的默认值（编辑仍回填行数据）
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
  ssh_port?: string
  ssh_username?: string
  ssh_password?: string
  login_info?: string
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
  /** 部署成功后是否按 IP 写入 FastGPT 资源管理。 */
  registerResource: boolean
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
