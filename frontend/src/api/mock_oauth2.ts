import client from './client'

export interface OAuth2Config {
  id: number
  name: string
  host: string
  port: number
  description: string
  keep_running: boolean
  client_id: string
  client_secret: string
  scope: string
  token_ttl: number
  code_ttl: number
  require_secret: boolean
  default_user: string
  users_json: string
  creator: string
}

export interface OAuth2User {
  username: string
  name?: string
  memberName?: string
  contact?: string
  email?: string
  avatar?: string
}

export interface OAuth2Status {
  running: boolean
  pid?: number | null
  host?: string
  port?: number
  ip?: string
  base_url?: string
  client_id?: string
  default_user?: string
  users?: OAuth2User[]
  endpoints?: { authorize: string; token: string; userinfo: string; userinfo_alias?: string }
  fastgpt_sso_config?: Record<string, string>
  params_endpoint?: string
  facts?: Record<string, any>
  facts_error?: string
  reason?: string
}

export interface OAuth2LogEntry {
  ts: string
  method: string
  path: string
  status: number
  duration_ms: number
  user?: string
  note?: string
}

export interface OAuth2Guide {
  instance: Record<string, any>
  facts: Record<string, any>
  users: OAuth2User[]
  endpoints: Record<string, string>
  fastgpt_sso_env: Record<string, string>
  fastgpt_sso_required?: Record<string, string>
  mock_params_endpoint?: string
  authorize_url_template: string
  user_switch_hint: string
  curl_flow: string
  pro_env_command: string
  scope_notes: string[]
  warnings: string[]
  generated_at?: string | null
}

export interface OAuth2DataUser extends OAuth2User {
  memberName?: string
  contact?: string
  authorize_url: string
}

export interface OAuth2Data {
  running: boolean
  instance: Record<string, any>
  users: OAuth2DataUser[]
  endpoints: Record<string, string>
  fastgpt_sso_config: Record<string, string>
  expected: Array<{ username: string; userinfo: Record<string, any> }>
  log: { entries: OAuth2LogEntry[]; counts: Record<string, number> }
  facts?: Record<string, any>
  facts_error?: string
  log_error?: string
}

export async function listOAuth2Configs() {
  const { data } = await client.get('/mock_oauth2s')
  return data as OAuth2Config[]
}

export async function createOAuth2Config(body: Partial<OAuth2Config>) {
  const { data } = await client.post('/mock_oauth2s', body)
  return data as OAuth2Config
}

export async function updateOAuth2Config(id: number, body: Partial<OAuth2Config>) {
  const { data } = await client.put(`/mock_oauth2s/${id}`, body)
  return data as OAuth2Config
}

export async function deleteOAuth2Config(id: number) {
  await client.delete(`/mock_oauth2s/${id}`)
}

export async function startOAuth2Server(id: number) {
  const { data } = await client.post(`/mock-oauth2s/${id}/start`)
  return data as OAuth2Status & { status: string }
}

export async function stopOAuth2Server(id: number) {
  const { data } = await client.post(`/mock-oauth2s/${id}/stop`)
  return data as { status: string; pid?: number }
}

export async function getOAuth2Status(id: number) {
  const { data } = await client.get(`/mock-oauth2s/${id}/status`)
  return data as OAuth2Status
}

export async function getAllOAuth2Status() {
  const { data } = await client.get('/mock-oauth2s/status/all')
  return data as Record<string, OAuth2Status>
}

export async function getOAuth2Log(id: number) {
  const { data } = await client.get(`/mock-oauth2s/${id}/log`)
  return data as { running: boolean; message?: string; entries: OAuth2LogEntry[]; counts: Record<string, number> }
}

export async function getOAuth2Guide(id: number) {
  const { data } = await client.get(`/mock-oauth2s/${id}/guide`)
  return data as OAuth2Guide
}

export async function getOAuth2Params(id: number) {
  const { data } = await client.get(`/mock-oauth2s/${id}/params`)
  return data as {
    running: boolean
    base_url: string
    params_endpoint: string
    OAUTH2_AUTHORIZE_URL: string
    OAUTH2_CLIENT_ID: string
    OAUTH2_CLIENT_SECRET: string
    OAUTH2_TOKEN_URL: string
    OAUTH2_USER_INFO_URL: string
    OAUTH2_USERNAME_MAP: string
  }
}

export async function getOAuth2Data(id: number) {
  const { data } = await client.get(`/mock-oauth2s/${id}/data`)
  return data as OAuth2Data
}

export async function applyOAuth2ToFastGPT(id: number, body: { env_id: number; namespace?: string }) {
  const { data } = await client.post(`/mock-oauth2s/${id}/apply-fastgpt-async`, body)
  return data as { task_id: number; message: string }
}

export async function getOAuth2AuthorizeUrl(id: number, user?: string, redirectUri?: string) {
  const { data } = await client.get(`/mock-oauth2s/${id}/authorize-url`, {
    params: { user: user || '', redirect_uri: redirectUri || '' },
  })
  return data as { url: string; redirect_uri: string; user: string }
}
