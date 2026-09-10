import { describe, expect, it, vi } from 'vitest';

const get = vi.fn().mockResolvedValue({});

vi.mock('@/web/common/api/request', () => ({
  GET: get,
  PUT: vi.fn(),
  POST: vi.fn(),
  DELETE: vi.fn()
}));

describe('getSystemModelDefaultConfig', () => {
  it('sends the model id using the API query field id', async () => {
    const { getSystemModelDefaultConfig } = await import('@/web/core/ai/config');

    await getSystemModelDefaultConfig('model-id');

    expect(get).toHaveBeenCalledWith('/core/ai/model/getDefaultConfig', { id: 'model-id' });
  });
});
