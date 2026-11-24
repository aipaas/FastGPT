import client from './client'

/** MCP 暴露的工具（后端与 src/server.js 同源维护） */
export interface DefectMcpTool {
  name: string
  title: string
  readonly: boolean
}

/** 接入信息（/defect/mcp） */
export interface DefectMcpInfo {
  status: 'running' | 'stopped' | 'error'
  host: string
  host_source: 'config' | 'auto' | 'request' | 'fallback'
  port: number
  endpoint: string
  transport: string
  /** 服务级令牌：只拦“谁能连这个端口”，身份仍由调用方自带的 IPD token 决定 */
  token: string
  headers: Record<string, string>
  json_config: string
  tools: DefectMcpTool[]
  dir: string
}

export async function getDefectMcp() {
  const { data } = await client.get('/defect/mcp')
  return data as DefectMcpInfo
}

/** 可与 create-td 一并挂载的代码索引：统一网关（gitnexus-all）单条 + 图谱清单 */
/** 统一网关清单里的一个图谱：name 与「代码图谱」页的别名一致 */
export interface DefectMcpCodeIndexGraph {
  name: string
  branch: string
  /** 索引是基于哪个 commit 建的：定位结论要注明依据 */
  indexed_commit: string
  status: 'running' | 'stopped'
  scene: string
}

/** 可与缺陷 MCP 一并挂载的代码索引入口：只下发统一网关一条 */
export interface DefectMcpCodeIndexItem {
  /** mcpServers 的 key，固定 gitnexus-all */
  server_name: string
  status: 'running' | 'stopped'
  endpoint: string
  entry: { type: string; url: string; headers: Record<string, string> }
  graphs: DefectMcpCodeIndexGraph[]
  global_enabled: boolean
}

export async function getDefectMcpCodeIndex() {
  const { data } = await client.get('/defect/mcp/code-index')
  return data as { items: DefectMcpCodeIndexItem[] }
}

export async function startDefectMcp() {
  const { data } = await client.post('/defect/mcp/start')
  return data as DefectMcpInfo
}

export async function restartDefectMcp() {
  const { data } = await client.post('/defect/mcp/restart')
  return data as DefectMcpInfo
}

export async function stopDefectMcp() {
  const { data } = await client.post('/defect/mcp/stop')
  return data as DefectMcpInfo
}

/** 重置服务级令牌：全员旧配置立即失效（MCP 热读文件，不重启进程） */
export async function resetDefectMcpToken() {
  const { data } = await client.post('/defect/mcp/token')
  return data as DefectMcpInfo
}
