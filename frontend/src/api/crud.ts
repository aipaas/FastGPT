import client from './client'
import type { TabKey, BareMetalOption, HCIOption, FastGPTEnvOption } from '../types'

export async function fetchRows(table: TabKey) {
  const { data } = await client.get(`/${table}`)
  return data as Record<string, any>[]
}

export async function createRow(table: TabKey, body: Record<string, any>) {
  const { data } = await client.post(`/${table}`, body)
  return data
}

export async function updateRow(table: TabKey, id: number, body: Record<string, any>) {
  const { data } = await client.put(`/${table}/${id}`, body)
  return data
}

export async function deleteRow(table: TabKey, id: number) {
  await client.delete(`/${table}/${id}`)
}

export async function fetchOptions() {
  const [bm, hci, fg] = await Promise.all([
    client.get('/bare_metals/options').then((r) => r.data as BareMetalOption[]),
    client.get('/hci/options').then((r) => r.data as HCIOption[]),
    client.get('/fastgpt_envs/options').then((r) => r.data as FastGPTEnvOption[]),
  ])
  return { bareMetalOptions: bm, hciOptions: hci, fastgptEnvOptions: fg }
}
