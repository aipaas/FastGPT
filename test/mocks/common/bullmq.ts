import { vi } from 'vitest';

// Mock BullMQ to prevent queue connection errors
vi.mock('@fastgpt/service/common/bullmq', async (importOriginal) => {
  const actual = (await importOriginal()) as any;

  const mockQueue = {
    add: vi.fn().mockResolvedValue({ id: '1' }),
    // 多个队列的实现会调 queue.getJob，保持可用以免测试路径 TypeError
    getJob: vi.fn().mockResolvedValue(null),
    // retryStaleFailedJobs 会在 worker 启动时重试存量失败 job
    getFailedCount: vi.fn().mockResolvedValue(0),
    retryJobs: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    on: vi.fn()
  };

  const mockWorker = {
    close: vi.fn().mockResolvedValue(undefined),
    on: vi.fn()
  };

  return {
    ...actual,
    getQueue: vi.fn(() => mockQueue),
    getWorker: vi.fn(() => mockWorker)
  };
});
