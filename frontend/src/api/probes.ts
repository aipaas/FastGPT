import client from './client'

/** 一键配置：把在线模型（可按类型过滤，缺省全部类型）推到指定 FastGPT 环境 */
export function configModelsBatch(body: { env_id: number; model_types?: string[] }) {
  return client.post('/fastgpt-config-models-batch', body)
    .then((r) => r.data)
}

/** 重探单条记录（models/hci/bare_metals/fastgpt_envs/databases） */
export function probeSingle(table: string, id: number) {
  return client.post(`/probes/trigger/${table}/${id}`)
    .then((r) => r.data)
}

/** 手动探测单条模型能力（vision/function_call/reasoning 等） */
export function probeCapabilitiesSingle(table: string, id: number) {
  return client.post(`/probes/capabilities/${table}/${id}`)
    .then((r) => r.data)
}

/** 一键探测全部模型能力（并发执行，含各模型结果摘要） */
export function probeCapabilitiesAll() {
  return client.post('/probes/capabilities')
    .then((r) => r.data)
}

/** 手动触发一类探测 */
export function triggerProbe(kind: 'models' | 'caps' | 'infra' | 'fastgpt' | 'databases') {
  return client.post(`/probes/trigger?kind=${kind}`)
    .then((r) => r.data)
}

/** 部署/新建/更新后即时探测单个 FastGPT 环境 */
export function refreshFastgptEnv(env_id: number) {
  return client.post('/fastgpt-env-probe-refresh', { env_id })
    .then((r) => r.data)
}

/** LDAP 一键对接 FastGPT */
export function applyLdapToFastgpt(
  configId: number,
  body: { env_id: number; mode: string; sso_image?: string },
) {
  return client.post(`/mock-ldaps/${configId}/apply-fastgpt`, body)
    .then((r) => r.data)
}
