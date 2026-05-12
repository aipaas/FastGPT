import client from './client'

export async function startMockServer(configId: number) {
  const { data } = await client.post(`/mock-llm/${configId}/start`)
  return data as { status: string; pid?: number; host?: string; port?: number }
}

export async function stopMockServer(configId: number) {
  const { data } = await client.post(`/mock-llm/${configId}/stop`)
  return data as { status: string }
}

export async function getMockStatus(configId: number) {
  const { data } = await client.get(`/mock-llm/${configId}/status`)
  return data as { running: boolean; pid?: number }
}

export async function getAllMockStatus() {
  const { data } = await client.get('/mock-llm/status/all')
  return data as Record<string, { running: boolean; pid?: number }>
}
