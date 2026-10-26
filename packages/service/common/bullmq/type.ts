import type { Queue, Worker } from 'bullmq';
import type { QueueNames, WorkerRegistryItem } from './watchdog';

declare global {
  var queues: Map<QueueNames, Queue> | undefined;
  var workers: Map<QueueNames, Worker> | undefined;
  // worker 创建登记表（重建用）
  var workerRegistry: Map<QueueNames, WorkerRegistryItem> | undefined;
  // 队列最近一次消费活动时间（active/completed/failed 事件驱动），消费停滞检测用
  var queueProgress: Map<QueueNames, number> | undefined;
  // 正在重建中的队列（互斥，防止 closed 事件与看门狗并发重复重建）
  var rebuildingWorkers: Set<QueueNames> | undefined;
  var workerWatchdogTimer: ReturnType<typeof setInterval> | undefined;
}

export {};
