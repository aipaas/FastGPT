// BullMQ 封装门面。
// 实现拆分说明：队列（Queue）与 worker/watchdog 逻辑集中在 ./watchdog.ts（单向依赖、无循环引用），
// 本文件仅做 re-export。拆分的另一个目的：单测可通过模块路径绕过 test/mocks 的全局 mock。
export * from './watchdog';

export * from 'bullmq';
