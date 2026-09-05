import client from './client'
import type { TableName, BareMetalOption, HCIOption, FastGPTEnvOption } from '../types'

export async function fetchRows(table: TableName) {
  const { data } = await client.get(`/${table}`)
  return data as Record<string, any>[]
}

export async function createRow(table: TableName, body: Record<string, any>) {
  const { data } = await client.post(`/${table}`, body)
  return data
}

export async function updateRow(table: TableName, id: number, body: Record<string, any>) {
  const { data } = await client.put(`/${table}/${id}`, body)
  return data
}

export async function deleteRow(table: TableName, id: number) {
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
