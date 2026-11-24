import client from './client'
import { runTaskForResult } from './tasks'

export interface ModelOption {
  id: number
  model_name: string
  api: string
  key: string
  creator: string
}

export interface ModelOptionsByType {
  embedding?: ModelOption[]
  rerank?: ModelOption[]
  p2t?: ModelOption[]
  LLM?: ModelOption[]
  [key: string]: ModelOption[] | undefined
}

export async function fetchModelOptions(): Promise<ModelOptionsByType> {
  const resp = await client.get('/models/options')
  return resp.data
}

export async function probeModel(body: {
  api: string
  key: string
  model_name: string
  model_type: string
}): Promise<{ ok: boolean; message: string }> {
  const resp = await client.post('/model-probe', body)
  return resp.data
}

export async function configFastGPTModels(body: {
  fastgpt_ip: string
  embedding_id?: number | null
  rerank_id?: number | null
  p2t_id?: number | null
  llm_id?: number | null
}): Promise<{ ok: boolean; results: string[]; errors: string[] }> {
  return runTaskForResult('/fastgpt-model-config', body)
}
