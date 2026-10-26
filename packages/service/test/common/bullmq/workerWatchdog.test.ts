import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// ---------- Fakes（vi.hoisted 保证 mock 工厂与测试共享同一份类定义） ----------
const { FakeWorker, FakeQueue } = vi.hoisted(() => {
  class FakeWorker {
    static instances: FakeWorker[] = [];
    name: string;
    processor: any;
    opts: any;
    listeners = new Map<string, Function[]>();
    running = true;
    pausedFlag = false;
    closingFlag = false;
    closedEmitted = false;
    counts = { wait: 0, active: 0, delayed: 0 };
    delayedJobs: any[] = [];
    closeError: Error | null = null;

    constructor(name: string, processor: any, opts: any) {
      this.name = name;
      this.processor = processor;
      this.opts = opts;
      FakeWorker.instances.push(this);
    }
    on(ev: string, fn: Function) {
      const arr = this.listeners.get(ev) ?? [];
      arr.push(fn);
      this.listeners.set(ev, arr);
      return this;
    }
    emit(ev: string, ...args: any[]) {
      for (const fn of [...(this.listeners.get(ev) ?? [])]) fn(...args);
    }
    removeAllListeners() {
      this.listeners.clear();
    }
    isRunning() {
      return this.running;
    }
    isPaused() {
      return this.pausedFlag;
    }
    async getJobCounts() {
      return { ...this.counts };
    }
    async close() {
      this.closingFlag = true;
      if (this.closeError) throw this.closeError;
      this.closedEmitted = true;
      this.emit('closed');
    }
  }

  class FakeQueue {
    static instances: FakeQueue[] = [];
    name: string;
    opts: any;
    delayedJobs: any[] = [];
    counts = { wait: 0, active: 0, delayed: 0 };
    on = () => this;

    constructor(name: string, opts: any) {
      this.name = name;
      this.opts = opts;
      FakeQueue.instances.push(this);
    }
    async getDelayed() {
      return this.delayedJobs;
    }
    async getJobCounts() {
      return { ...this.counts };
    }
  }

  return { FakeWorker, FakeQueue };
});

vi.mock('bullmq', () => ({
  Worker: FakeWorker,
  Queue: FakeQueue
}));

vi.mock('@fastgpt/service/common/redis', () => ({
  newQueueRedisConnection: () => ({ on: () => {} }),
  newWorkerRedisConnection: () => ({ on: () => {} })
}));

// 被测对象：watchdog.ts（test/mocks/common/bullmq.ts 全局 mock 的是 index 路径，
// 且 watchdog.ts 不反向依赖 index，单测可直接导入真实实现）
import {
  QueueNames,
  queues,
  getQueue,
  checkWorkerHealth,
  getWorker,
  rebuildWorker,
  startWorkerWatchdog,
  stopWorkerWatchdog,
  watchdogCheck,
  workerCreatedAt,
  workers,
  queueProgress
} from '@fastgpt/service/common/bullmq/watchdog';

const NAME = QueueNames.collectionUpdate;
const MINUTE = 60_000;

const processor = async () => {};

const resetState = () => {
  workers.clear();
  queues.clear();
  queueProgress.clear();
  (global as any).rebuildingWorkers?.clear();
  (global as any).workerRegistry?.clear();
  (global as any).workerWatchdogTimer = undefined;
  FakeWorker.instances.length = 0;
  FakeQueue.instances.length = 0;
};

beforeEach(() => {
  resetState();
  delete process.env.REDIS_CLUSTER_NODES;
});

afterEach(() => {
  stopWorkerWatchdog();
});

// ---------- 纯函数：checkWorkerHealth ----------
describe('checkWorkerHealth', () => {
  it('L1: run 循环死亡且超过宽限期 → 重建', () => {
    const d = checkWorkerHealth({
      isRunning: false,
      isPaused: false,
      closing: false,
      ageMs: 5 * MINUTE
    });
    expect(d.rebuild).toBe(true);
    expect(d.reason).toBe('run-loop-dead');
  });

  it('L1: 宽限期内不判定（刚创建尚未进入 run 循环）', () => {
    const d = checkWorkerHealth({
      isRunning: false,
      isPaused: false,
      closing: false,
      ageMs: 10_000
    });
    expect(d.rebuild).toBe(false);
  });

  it('closing / paused 状态不判定', () => {
    const base = { isRunning: false, ageMs: 5 * MINUTE };
    expect(checkWorkerHealth({ ...base, isPaused: true, closing: false }).rebuild).toBe(false);
    expect(checkWorkerHealth({ ...base, isPaused: false, closing: true }).rebuild).toBe(false);
  });

  it('L2: wait 有积压且停滞超阈值 → 重建；未超阈值不重建', () => {
    const base = {
      isRunning: true,
      isPaused: false,
      closing: false,
      ageMs: 30 * MINUTE,
      counts: { wait: 5, active: 0, delayed: 0 }
    };
    expect(
      checkWorkerHealth({ ...base, idleMs: 11 * MINUTE }).reason
    ).toBe('stall-backlog');
    expect(checkWorkerHealth({ ...base, idleMs: 1 * MINUTE }).rebuild).toBe(false);
  });

  it('L2: 空队列不重建', () => {
    const d = checkWorkerHealth({
      isRunning: true,
      isPaused: false,
      closing: false,
      ageMs: 30 * MINUTE,
      idleMs: 11 * MINUTE,
      counts: { wait: 0, active: 0, delayed: 0 }
    });
    expect(d.rebuild).toBe(false);
  });

  it('L2: 仅 delayed 且为未来调度（未过期）→ 不重建；头部过期 → 重建', () => {
    const base = {
      isRunning: true,
      isPaused: false,
      closing: false,
      ageMs: 30 * MINUTE,
      counts: { wait: 0, active: 0, delayed: 100 }
    };
    expect(
      checkWorkerHealth({ ...base, idleMs: 11 * MINUTE, hasOverdueDelayed: false }).rebuild
    ).toBe(false);
    const d = checkWorkerHealth({ ...base, idleMs: 11 * MINUTE, hasOverdueDelayed: true });
    expect(d.rebuild).toBe(true);
    expect(d.reason).toBe('stall-overdue-delayed');
  });
});

// ---------- 集成：getWorker + 看门狗 glue ----------
describe('worker watchdog integration', () => {
  it('L1: run 循环死亡 → 看门狗自动重建', async () => {
    const old = getWorker(NAME, processor);
    expect(FakeWorker.instances.length).toBe(1);

    // 模拟 run 循环死亡 + 超过宽限期
    old.running = false;
    workerCreatedAt.set(old as any, Date.now() - 5 * MINUTE);

    await watchdogCheck({ runLoopCheck: true, stallCheck: false });

    await vi.waitFor(() => {
      expect(FakeWorker.instances.length).toBe(2);
    });
    const fresh = workers.get(NAME);
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(old);
    // 旧实例已被 close 清理
    expect(old.closedEmitted).toBe(true);
    // 新实例处于运行状态并带有完整事件绑定（能继续消费）
    expect((fresh as any).running).toBe(true);
  });

  it('L1: 宽限期内的新 worker 不触发重建', async () => {
    const w = getWorker(NAME, processor);
    w.running = false; // 刚创建就"死亡"（ageMs ≈ 0 < grace）
    await watchdogCheck({ runLoopCheck: true, stallCheck: false });
    expect(FakeWorker.instances.length).toBe(1);
    expect(workers.get(NAME)).toBe(w);
  });

  it('closed 事件触发重建；已被替换的旧实例 close 不再引发二次重建', async () => {
    const old = getWorker(NAME, processor);
    expect(FakeWorker.instances.length).toBe(1);

    // 模拟正常关闭路径（如底层连接关闭触发 closed）
    old.emit('closed');

    // 等待 rebuildWorker 异步完成
    await vi.waitFor(() => {
      expect(FakeWorker.instances.length).toBe(2);
    });

    // 旧实例已被替换；此时旧实例再 emit closed 不应产生第三个 worker
    old.emit('closed');
    await new Promise((r) => setTimeout(r, 50));
    expect(FakeWorker.instances.length).toBe(2);
    expect(workers.get(NAME)).toBe(FakeWorker.instances[1]);
  });

  it('重建互斥：closed 与看门狗并发触发只重建一次', async () => {
    const old = getWorker(NAME, processor);
    old.running = false;
    workerCreatedAt.set(old as any, Date.now() - 5 * MINUTE);

    // 看门狗与 closed 事件同帧触发
    await Promise.all([
      watchdogCheck({ runLoopCheck: true }),
      (async () => old.emit('closed'))()
    ]);
    await vi.waitFor(() => {
      expect(FakeWorker.instances.length).toBe(2);
    });
    await new Promise((r) => setTimeout(r, 50));
    // 不会出现第三个实例
    expect(FakeWorker.instances.length).toBe(2);
  });

  it('L2: wait 积压且长期无进度 → 重建并告警', async () => {
    const w = getWorker(NAME, processor);
    getQueue(NAME); // 注册队列（FakeQueue），watchdogCheck 从 Queue 侧取 counts
    (queues.get(NAME) as any).counts = { wait: 5, active: 0, delayed: 0 };
    // 消费停滞 11 分钟（无 active/completed/failed 事件刷新 queueProgress）
    queueProgress.set(NAME, Date.now() - 11 * MINUTE);
    workerCreatedAt.set(w, Date.now() - 30 * MINUTE);

    await watchdogCheck({ runLoopCheck: false, stallCheck: true });

    await vi.waitFor(() => {
      expect(FakeWorker.instances.length).toBe(2);
    });
  });

  it('L2: 空队列刷新进度基线，不重建', async () => {
    getWorker(NAME, processor);
    getQueue(NAME);
    (queues.get(NAME) as any).counts = { wait: 0, active: 0, delayed: 0 };
    const stale = Date.now() - 30 * MINUTE;
    queueProgress.set(NAME, stale);

    await watchdogCheck({ runLoopCheck: false, stallCheck: true });

    expect(FakeWorker.instances.length).toBe(1);
    expect(queueProgress.get(NAME)!).toBeGreaterThan(stale);
  });

  it('L2: delayed 全部为未来调度 → 不重建；头部 job 已过期 → 重建', async () => {
    const w = getWorker(NAME, processor);
    getQueue(NAME); // 注册队列（FakeQueue），供 hasOverdueDelayedJob 查询头部 delayed job
    (queues.get(NAME) as any).counts = { wait: 0, active: 0, delayed: 3 };
    workerCreatedAt.set(w, Date.now() - 30 * MINUTE); // 超过宽限期
    queueProgress.set(NAME, Date.now() - 11 * MINUTE);

    // 场景1：delayed 为未来调度（正常）
    (queues.get(NAME) as any).delayedJobs = [{ timestamp: Date.now() + 3600_000, delay: 5000 }];
    await watchdogCheck({ runLoopCheck: false, stallCheck: true });
    expect(FakeWorker.instances.length).toBe(1);

    // 场景2：delayed 头部已过期（9/15 故障形态）；重置停滞基线（场景1 已刷新）
    (queues.get(NAME) as any).delayedJobs = [{ timestamp: Date.now() - 10 * MINUTE, delay: 5000 }];
    queueProgress.set(NAME, Date.now() - 11 * MINUTE);
    await watchdogCheck({ runLoopCheck: false, stallCheck: true });
    await vi.waitFor(() => {
      expect(FakeWorker.instances.length).toBe(2);
    });
  });

  it('正在重建中的队列，看门狗跳过检查（幂等）', async () => {
    const w = getWorker(NAME, processor);
    w.running = false;
    workerCreatedAt.set(w, Date.now() - 5 * MINUTE);
    (global as any).rebuildingWorkers.add(NAME);

    await watchdogCheck({ runLoopCheck: true, stallCheck: false });

    expect(FakeWorker.instances.length).toBe(1);
  });

  it('close 挂死时重建不被卡住（超时保护）', async () => {
    const old = getWorker(NAME, processor);
    // 模拟连接半死导致 close 永久挂起
    (old as any).close = () => new Promise(() => {});

    const start = Date.now();
    await rebuildWorker(NAME);
    const elapsed = Date.now() - start;

    // close 超时 10s 太长，测试里直接断言 rebuild 最终完成且新实例已创建
    expect(FakeWorker.instances.length).toBe(2);
    expect(workers.get(NAME)).not.toBe(old);
    expect(elapsed).toBeLessThan(60_000);
  }, 30_000);

  it('startWorkerWatchdog: 全局单例，重复调用不叠加定时器', () => {
    startWorkerWatchdog();
    const t1 = (global as any).workerWatchdogTimer;
    startWorkerWatchdog();
    expect((global as any).workerWatchdogTimer).toBe(t1);
  });
});
