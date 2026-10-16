import { type Processor, Worker, Queue, type QueueOptions, type WorkerOptions } from 'bullmq';
import './type';
import { getLogger, LogCategories } from '../logger';
import { newQueueRedisConnection, newWorkerRedisConnection } from '../redis';
import { delay } from '@fastgpt/global/common/system/utils';
import { isClusterMode } from '../redis/config';
import { getErrText } from '@fastgpt/global/common/error/utils';

const logger = getLogger(LogCategories.INFRA.QUEUE);

export const defaultWorkerOpts = {
  removeOnComplete: {
    count: 0 // Delete jobs immediately on completion
  },
  removeOnFail: {
    count: 0 // Delete jobs immediately on failure
  }
};

export enum QueueNames {
  datasetSync = 'datasetSync',
  rerankTrainDataGenerate = 'rerankTrainDataGenerate',
  rerankTrainTask = 'rerankTrainTask',
  embeddingTrainDataGenerate = 'embeddingTrainDataGenerate',
  embeddingTrainTask = 'embeddingTrainTask',
  evalDatasetDataQuality = 'evalDatasetDataQuality',
  evalDatasetDataSynthesize = 'evalDatasetDataSynthesize',
  evalTask = 'evalTask',
  evalTaskItem = 'evalTaskitem',
  evaluationSummary = 'evaluationSummary',
  evaluation = 'evaluation',
  s3FileDelete = 's3FileDelete',
  collectionUpdate = 'collectionUpdate',

  // Delete Queue
  datasetDelete = 'datasetDelete',
  collectionDelete = 'collectionDelete',
  appDelete = 'appDelete',
  teamDelete = 'teamDelete',

  // Publish
  wechatPoll = 'wechatPoll',

  /** @deprecated */
  websiteSync = 'websiteSync'
}

export const queues = (() => {
  if (!global.queues) {
    global.queues = new Map<QueueNames, Queue>();
  }
  return global.queues;
})();

export function getQueue<DataType, ReturnType = void>(
  name: QueueNames,
  opts?: Omit<QueueOptions, 'connection'>
): Queue<DataType, ReturnType> {
  // check if global.queues has the queue
  const queue = queues.get(name);
  if (queue) {
    return queue as Queue<DataType, ReturnType>;
  }

  const queueOptions: QueueOptions = {
    connection: newQueueRedisConnection(),
    ...opts
  };

  // Add prefix for cluster mode to ensure hash tag grouping
  if (isClusterMode()) {
    queueOptions.prefix = '{bull}'; // Hash tag ensures same slot
  }

  const newQueue = new Queue<DataType, ReturnType>(name.toString(), queueOptions);

  // default error handler, to avoid unhandled exceptions
  newQueue.on('error', (error) => {
    logger.error('BullMQ queue error', {
      name,
      error
    });
  });
  queues.set(name, newQueue);
  return newQueue;
}

/*
  Worker watchdog
  背景：BullMQ Worker 的 run() 主循环异常退出时只 emit('error') 一次，running 静默归 false，
  不触发 'closed' 事件，连接层自愈后循环也不会重新拉起 → 队列静默卡死（2026-09-15 生产事故根因）。
  设计文档：.claude/design/bullmq-worker-watchdog-design.md
*/
// L1 run-loop 看门狗轮询间隔
export const WORKER_WATCHDOG_INTERVAL_MS = 30_000;
// 新建 worker 宽限期：避免把"刚创建还没进入 run 循环"误判为循环死亡
const WORKER_WATCHDOG_GRACE_MS = 60_000;
// L2 消费停滞判定：有积压但超过该时长无任何消费进度 → 告警并重建
const QUEUE_STALL_ALARM_MS = 10 * 60_000;
// 重建时 close() 的强制超时（连接半死时 close 可能永久挂起）
const REBUILD_CLOSE_TIMEOUT_MS = 10_000;
// delayed 头部 job 过期容忍度（job 应执行时间早于当前值该阈值即视为过期）
const OVERDUE_DELAYED_TOLERANCE_MS = 60_000;
// 重建失败重试的最大退避
const REBUILD_MAX_BACKOFF_MS = 30_000;

// Worker 重建登记项：processor/opts 由 getWorker 首次创建时登记，看门狗重建时复用
export type WorkerRegistryItem = {
  processor: Processor<any, any>;
  opts?: Omit<WorkerOptions, 'connection'>;
};

export const workers = (() => {
  if (!global.workers) {
    global.workers = new Map<QueueNames, Worker>();
  }
  return global.workers;
})();
const workerRegistry = (() => {
  if (!global.workerRegistry) {
    global.workerRegistry = new Map<QueueNames, WorkerRegistryItem>();
  }
  return global.workerRegistry;
})();
// 队列最近一次消费活动时间；key 为队列名，跨 worker 实例复用（重建后进度基线连续）
export const queueProgress = (() => {
  if (!global.queueProgress) {
    global.queueProgress = new Map<QueueNames, number>();
  }
  return global.queueProgress;
})();
const rebuildingWorkers = (() => {
  if (!global.rebuildingWorkers) {
    global.rebuildingWorkers = new Set<QueueNames>();
  }
  return global.rebuildingWorkers;
})();
// worker 实例创建时间（看门狗宽限期判定用；导出以便单测构造超龄实例）
export const workerCreatedAt = new WeakMap<Worker, number>();
const rebuildFailures = new Map<QueueNames, number>();

export function getWorker<DataType, ReturnType = void>(
  name: QueueNames,
  processor: Processor<DataType, ReturnType>,
  opts?: Omit<WorkerOptions, 'connection'>
): Worker<DataType, ReturnType> {
  const worker = workers.get(name);
  if (worker) {
    return worker as Worker<DataType, ReturnType>;
  }

  // 登记 processor/opts，供看门狗重建时复用
  workerRegistry.set(name, {
    processor: processor as Processor<any, any>,
    opts
  });
  startWorkerWatchdog();

  const createWorker = () => {
    const workerOptions: WorkerOptions = {
      connection: newWorkerRedisConnection(),
      ...defaultWorkerOpts,
      // BullMQ Worker important settings
      lockDuration: 600000, // 10 minutes for large file operations
      stalledInterval: 30000, // Check for stalled jobs every 30s
      maxStalledCount: 3, // Move job to failed after 1 stall (default behavior)
      ...opts
    };

    // Add prefix for cluster mode (must match queue prefix)
    if (isClusterMode()) {
      workerOptions.prefix = '{bull}'; // Must match queue prefix
    }

    const newWorker = new Worker<DataType, ReturnType>(name.toString(), processor, workerOptions);
    workerCreatedAt.set(newWorker, Date.now());

    // Worker is ready to process jobs (fired on initial connection and after reconnection)
    newWorker.on('ready', () => {
      logger.info('BullMQ worker ready', { name });
    });
    // default error handler, to avoid unhandled exceptions
    // 注意：不在此处重建 worker。error 事件在 Redis 抖动期间会高频触发，
    // 回调里重建会引发重建风暴；run 循环死亡由看门狗(L1)在 30s 内接管。
    newWorker.on('error', (error) => {
      logger.error('BullMQ worker error', {
        name,
        error
      });
    });
    newWorker.on('active', () => {
      queueProgress.set(name, Date.now());
    });
    newWorker.on('completed', () => {
      queueProgress.set(name, Date.now());
    });
    newWorker.on('failed', (_, error) => {
      queueProgress.set(name, Date.now());
      logger.error(`MQ Worker [${name}]: ${error.message}`, error);
    });
    // Critical: Worker has been closed - remove from pool and restart
    newWorker.on('closed', () => {
      // 仅当关闭的实例仍是当前登记实例时才重建；
      // 若已被看门狗重建流程摘除（rebuildWorker 先 delete 再 close），此处跳过，避免重复重建
      if (workers.get(name) !== newWorker) return;
      logger.warn('BullMQ worker closed, attempting rebuild', { name });
      newWorker.removeAllListeners();
      void rebuildWorker(name);
    });
    newWorker.on('paused', async () => {
      logger.warn('BullMQ worker paused', { name });
      await delay(1000);
      newWorker.resume();
    });

    return newWorker;
  };

  const newWorker = createWorker();
  workers.set(name, newWorker);
  // 进度基线：新 worker 上线时刻（此后由事件驱动刷新）
  if (!queueProgress.has(name)) {
    queueProgress.set(name, Date.now());
  }
  return newWorker;
}

/*
  重建指定队列的 worker（L1/L2 看门狗与 closed 事件共用，幂等）
  流程：互斥检查 → 从池中摘除旧实例 → close(带超时保护) → 依登记表创建新实例
*/
export const rebuildWorker = async (name: QueueNames): Promise<void> => {
  if (rebuildingWorkers.has(name)) return;
  const oldWorker = workers.get(name);
  if (!oldWorker) return;

  rebuildingWorkers.add(name);
  try {
    // 先摘除再 close：close 触发的 'closed' 事件会因 workers.get(name) !== oldWorker 而跳过
    workers.delete(name);
    await Promise.race([
      oldWorker.close().catch((error) => {
        logger.warn('BullMQ worker close error during rebuild (ignored)', { name, error });
      }),
      delay(REBUILD_CLOSE_TIMEOUT_MS)
    ]);
    oldWorker.removeAllListeners();
  } finally {
    rebuildingWorkers.delete(name);
  }

  const registry = workerRegistry.get(name);
  if (!registry) {
    logger.warn('BullMQ worker registry missing, skip rebuild', { name });
    return;
  }

  try {
    // 防御：重建期间若有代码直调 getWorker 创建了新实例，则不重复创建
    if (workers.get(name)) {
      logger.info('BullMQ worker already recreated by others, skip rebuild', { name });
      rebuildFailures.delete(name);
      return;
    }
    getWorker(name, registry.processor, registry.opts);
    rebuildFailures.delete(name);
    logger.info('BullMQ worker rebuilt', { name });
  } catch (error) {
    const fails = (rebuildFailures.get(name) ?? 0) + 1;
    rebuildFailures.set(name, fails);
    const backoffMs = Math.min(1000 * 2 ** Math.min(fails - 1, 5), REBUILD_MAX_BACKOFF_MS);
    logger.error('BullMQ worker rebuild failed, will retry', {
      name,
      backoffMs,
      error: getErrText(error)
    });
    const timer = setTimeout(() => {
      void rebuildWorker(name);
    }, backoffMs);
    timer.unref?.();
  }
};

/*
  健康判定（纯函数，便于单测）
  L1：run 循环死亡（isRunning=false 且不在关闭/暂停流程、过了宽限期）
  L2：消费停滞（有积压且超过 staleMs 无进度；delayed-only 时要求头部 job 已过期）
*/
export type WorkerHealthCheckParams = {
  isRunning: boolean;
  isPaused: boolean;
  closing: boolean;
  ageMs: number;
  /** bullmq getJobCounts 返回索引签名对象（{[key: string]: number}），用宽松类型兼容 5.52/5.63 的类型差异 */
  counts?: Record<string, number>;
  /** 距最近一次消费进度的时长；未提供时用 ageMs 作为基线 */
  idleMs?: number;
  hasOverdueDelayed?: boolean;
  graceMs?: number;
  staleMs?: number;
};
export type WorkerHealthDecision = {
  rebuild: boolean;
  reason?: 'run-loop-dead' | 'stall-backlog' | 'stall-overdue-delayed';
};

export const checkWorkerHealth = (params: WorkerHealthCheckParams): WorkerHealthDecision => {
  const { isRunning, isPaused, closing, ageMs, counts, idleMs, hasOverdueDelayed } = params;
  const graceMs = params.graceMs ?? WORKER_WATCHDOG_GRACE_MS;
  const staleMs = params.staleMs ?? QUEUE_STALL_ALARM_MS;

  // 正常关闭/暂停流程、或还在宽限期内 → 不判定
  if (closing || isPaused) return { rebuild: false };
  if (ageMs < graceMs) return { rebuild: false };

  // L1: run 循环已死
  if (!isRunning) return { rebuild: true, reason: 'run-loop-dead' };

  // L2: 消费停滞（需要 counts 数据）
  if (!counts) return { rebuild: false };
  const effectiveIdleMs = idleMs ?? ageMs;
  if (effectiveIdleMs < staleMs) return { rebuild: false };
  // 空队列：无从判断，不重建
  if (!counts.wait && !counts.active && !counts.delayed) return { rebuild: false };
  // 有待取/在途 job 却长时间无进度 → 异常
  if (counts.wait > 0 || counts.active > 0) {
    return { rebuild: true, reason: 'stall-backlog' };
  }
  // 仅 delayed 有量：仅当头部 job 已过期才判定（未来调度的 delayed 是正常状态）
  return hasOverdueDelayed
    ? { rebuild: true, reason: 'stall-overdue-delayed' }
    : { rebuild: false };
};

// delayed 头部 job 是否已过期（只取 1 条，成本可控）
const hasOverdueDelayedJob = async (name: QueueNames): Promise<boolean> => {
  const queue = queues.get(name);
  if (!queue) return false;
  const jobs = await queue.getDelayed(0, 0);
  const head = jobs[0];
  if (!head) return false;
  return head.timestamp + head.delay < Date.now() - OVERDUE_DELAYED_TOLERANCE_MS;
};

/*
  执行一轮看门狗检查（导出以便单测直接调用）
  runLoopCheck: L1；stallCheck: L2
*/
export const watchdogCheck = async (opts?: {
  runLoopCheck?: boolean;
  stallCheck?: boolean;
}): Promise<void> => {
  const { runLoopCheck = true, stallCheck = false } = opts ?? {};

  for (const [name, worker] of workers) {
    try {
      // 幂等：已在重建中 / 实例已被替换则跳过
      if (rebuildingWorkers.has(name)) continue;
      if (workers.get(name) !== worker) continue;

      const ageMs = Date.now() - (workerCreatedAt.get(worker) ?? Date.now());

      // L1: run 循环存活检查
      if (runLoopCheck) {
        const decision = checkWorkerHealth({
          isRunning: worker.isRunning(),
          isPaused: worker.isPaused(),
          closing: (worker as unknown as { closing?: boolean }).closing === true,
          ageMs
        });
        if (decision.rebuild) {
          logger.error('BullMQ worker run loop dead, force rebuild', {
            name,
            reason: decision.reason
          });
          void rebuildWorker(name);
          continue;
        }
      }

      // L2: 消费停滞检查
      if (!stallCheck) continue;
      // 注意：counts 从 Queue 侧获取而非 Worker.getJobCounts —— 后者在 bullmq 5.52 类型中不存在
      const queue = queues.get(name);
      if (!queue) continue;
      const counts = await queue.getJobCounts('wait', 'active', 'delayed');
      const lastProgress = queueProgress.get(name);

      if (counts.wait === 0 && counts.active === 0 && counts.delayed === 0) {
        // 空队列：无从判断，刷新基线
        queueProgress.set(name, Date.now());
        continue;
      }

      let hasOverdueDelayed = false;
      if (counts.delayed > 0 && counts.wait === 0 && counts.active === 0) {
        hasOverdueDelayed = await hasOverdueDelayedJob(name);
        if (!hasOverdueDelayed) {
          // 全部是未来调度的 delayed job，正常状态，刷新基线
          queueProgress.set(name, Date.now());
          continue;
        }
      }

      const idleMs = lastProgress !== undefined ? Date.now() - lastProgress : undefined;
      const decision = checkWorkerHealth({
        isRunning: true, // L1 已检查通过
        isPaused: false,
        closing: false,
        ageMs,
        counts,
        idleMs,
        hasOverdueDelayed
      });
      if (decision.rebuild) {
        logger.error('BullMQ queue stall detected, force rebuild', {
          name,
          counts,
          reason: decision.reason
        });
        void rebuildWorker(name);
      }
    } catch (error) {
      logger.error('BullMQ watchdog check error', { name, error });
    }
  }
};

export const startWorkerWatchdog = () => {
  if (global.workerWatchdogTimer) return;
  logger.info('BullMQ worker watchdog started', { intervalMs: WORKER_WATCHDOG_INTERVAL_MS });
  let tick = 0;
  global.workerWatchdogTimer = setInterval(() => {
    tick += 1;
    // L1 每轮检查；L2 每 2 轮（60s）检查一次
    void watchdogCheck({ runLoopCheck: true, stallCheck: tick % 2 === 0 });
  }, WORKER_WATCHDOG_INTERVAL_MS);
  global.workerWatchdogTimer.unref?.();
};

export const stopWorkerWatchdog = () => {
  if (global.workerWatchdogTimer) {
    clearInterval(global.workerWatchdogTimer);
    global.workerWatchdogTimer = undefined;
  }
};
