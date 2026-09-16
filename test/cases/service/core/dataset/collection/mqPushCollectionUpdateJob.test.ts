/**
 * collectionUpdate 队列去抖语义 + 存量僵尸清理的回归测试。
 *
 * 背景（真实故障）：
 *   BullMQ 对「已存在的 jobId」执行 add 是 no-op —— 既不新建、也不重排 delay。
 *   已从 vendor Lua 源码验证：
 *     node_modules/bullmq/dist/{cjs,esm}/commands/addDelayedJob-6.lua:84-88
 *       if rcall("EXISTS", jobIdKey) == 1 then
 *           return handleDuplicatedJob(...)   -- 不重排、不更新 delay
 *       end
 *   旧配置把失败的 job 保留 30 天，失败 job 的 key 一直占住 jobId，于是该 collection
 *   之后**所有** push 都被静默丢弃，stats 永久冻结在旧值（processedCount 偏小且不涨）。
 *
 * 现设计（本文件锁定）：
 *   1. worker 侧 removeOnComplete / removeOnFail 均为 { count: 0 }（终结即删）→ 不再产生僵尸；
 *   2. push 侧不做清理（热路径不查 job），去抖语义保持原样：在途 job 不被清掉重建；
 *   3. 存量僵尸由启动期 retryStaleFailedJobs 重试一次（重试而非删除，才能重算被冻结的 stats），
 *      且必须早于回填。
 *
 * Run (from repo root):
 *   node_modules/.bin/vitest run test/cases/service/core/dataset/collection/mqPushCollectionUpdateJob.test.ts
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Types } from '@fastgpt/service/common/mongo';
import { getQueue, getWorker } from '@fastgpt/service/common/bullmq';
import {
  initCollectionUpdateWorker,
  pushCollectionUpdateJob,
  retryStaleFailedJobs
} from '@fastgpt/service/core/dataset/collection/mq';

type FakeJobState = 'waiting' | 'active' | 'delayed' | 'completed' | 'failed';

class FakeJob {
  constructor(
    public readonly id: string,
    public state: FakeJobState,
    private readonly store: Map<string, FakeJob>
  ) {}

  async getState() {
    return this.state;
  }

  async remove() {
    if (this.store.get(this.id) !== this) {
      throw new Error(`Job ${this.id} could not be removed`);
    }
    this.store.delete(this.id);
  }
}

/**
 * 只实现本用例需要的最小契约，行为对齐真实 BullMQ：
 * - add：jobId 已存在（任意状态）→ 返回既有 job，不新建、不重排
 */
class FakeQueue {
  private jobs = new Map<string, FakeJob>();
  addCalls: Array<{ name: string; data: unknown; opts: Record<string, unknown> }> = [];

  seed(jobId: string, state: FakeJobState) {
    const job = new FakeJob(jobId, state, this.jobs);
    this.jobs.set(jobId, job);
    return job;
  }

  async getJob(jobId: string) {
    return this.jobs.get(jobId) ?? null;
  }

  async add(name: string, data: unknown, opts: Record<string, unknown>) {
    this.addCalls.push({ name, data, opts });

    const jobId = String(opts.jobId);
    const existing = this.jobs.get(jobId);
    if (existing) {
      // BullMQ 真实行为：EXISTS 命中即直接返回，调用方拿到的是旧 job
      return existing;
    }

    const delay = Number(opts.delay ?? 0);
    return this.seed(jobId, delay > 0 ? 'delayed' : 'waiting');
  }
}

const newId = () => new Types.ObjectId();

const makeData = () => {
  const collectionId = newId();
  return {
    data: {
      collectionId: String(collectionId),
      datasetId: String(newId()),
      teamId: String(newId())
    },
    jobId: `collection-update-${collectionId}`
  };
};

describe('pushCollectionUpdateJob debounce', () => {
  let queue: FakeQueue;

  beforeEach(() => {
    queue = new FakeQueue();
    vi.mocked(getQueue).mockReturnValue(queue as any);
  });

  it.each(['delayed', 'waiting', 'active'] as const)(
    '%s 状态的在途 job 保持去抖：不应被清掉重建',
    async (state) => {
      const { data, jobId } = makeData();
      const seeded = queue.seed(jobId, state);

      await pushCollectionUpdateJob(data);

      // 同一个实例 → 说明 add 走了 BullMQ 的 no-op 分支，去抖未被破坏
      expect(await queue.getJob(jobId)).toBe(seeded);
      expect(await seeded.getState()).toBe(state);
    }
  );

  it('push 热路径不再清理残留（清理已移至启动期）', async () => {
    const { data, jobId } = makeData();
    const seeded = queue.seed(jobId, 'failed');

    await pushCollectionUpdateJob(data);

    // 残留 job 原样保留；其被清掉是 cleanStaleDebounceJobs 的职责
    expect(await queue.getJob(jobId)).toBe(seeded);
    expect(await seeded.getState()).toBe('failed');
  });

  it('无残留 job 时正常入队，且保留 5s 去抖延迟、3 次重试与指数退避', async () => {
    const { data, jobId } = makeData();

    await pushCollectionUpdateJob(data);

    expect(queue.addCalls).toHaveLength(1);
    expect(queue.addCalls[0].opts).toMatchObject({
      jobId,
      delay: 5000,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 }
    });
  });
});

describe('retryStaleFailedJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('有存量失败 job 时调用 retryJobs（重试而非删除，以便重算被冻结的 stats）', async () => {
    const getFailedCount = vi.fn().mockResolvedValue(3);
    const retryJobs = vi.fn().mockResolvedValue(undefined);

    await expect(retryStaleFailedJobs({ getFailedCount, retryJobs } as any)).resolves.toEqual({
      retried: 3
    });
    expect(retryJobs).toHaveBeenCalledTimes(1);
  });

  it('无存量失败 job 时不做任何操作', async () => {
    const getFailedCount = vi.fn().mockResolvedValue(0);
    const retryJobs = vi.fn();

    await expect(retryStaleFailedJobs({ getFailedCount, retryJobs } as any)).resolves.toEqual({
      retried: 0
    });
    expect(retryJobs).not.toHaveBeenCalled();
  });
});

describe('worker 保留策略不变量', () => {
  const makeQueueMock = () => ({
    getFailedCount: vi.fn().mockResolvedValue(0),
    retryJobs: vi.fn().mockResolvedValue(undefined),
    add: vi.fn().mockResolvedValue({ id: '1' })
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getQueue).mockReturnValue(makeQueueMock() as any);
  });

  it('removeOnComplete / removeOnFail 必须都是 { count: 0 }', () => {
    initCollectionUpdateWorker();

    const workerOpts = vi.mocked(getWorker).mock.calls[0]?.[2];
    expect(workerOpts).toMatchObject({
      removeOnComplete: { count: 0 },
      removeOnFail: { count: 0 }
    });
  });

  it('启动时重试存量失败 job', async () => {
    const queue = makeQueueMock();
    queue.getFailedCount.mockResolvedValue(2);
    vi.mocked(getQueue).mockReturnValue(queue as any);

    initCollectionUpdateWorker();

    await vi.waitFor(() => {
      expect(queue.retryJobs).toHaveBeenCalledTimes(1);
    });
  });
});
