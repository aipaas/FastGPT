import client from './client'

export interface FastgptImageComponent {
  key: string
  name: string
  repo: string
  description: string
  /** 完整镜像前缀：docker.sangfor.com/<repo>（不含 tag） */
  image: string
  tags: string[]
  tagCount: number
  latest: string
  error: string | null
}

export interface FastgptImagesResponse {
  registry: string
  components: FastgptImageComponent[]
  fetchedAt: string
  cached: boolean
}

export async function fetchFastgptImages(refresh = false) {
  const { data } = await client.get('/fastgpt-images', { params: refresh ? { refresh: true } : {} })
  return data as FastgptImagesResponse
}
