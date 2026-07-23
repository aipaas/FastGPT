import { WSAuthFailureError } from '@wecom/aibot-node-sdk';
import { getLogger, LogCategories } from '../../../common/logger';
import { MongoOutLink } from '../../../support/outLink/schema';
import type { OutLinkSchemaType, WecomAppType } from '@fastgpt/global/support/outLink/type';
import { MongoDistributedLock } from '../../../common/lock/mongoLock';
import { WecomWsClient } from './wsClient';
import { processWecomMessage } from './messageProcessor';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

const activeClients = new Map<string, { client: WecomWsClient; lock: MongoDistributedLock }>();

async function updateWecomStatus(
  shareId: string,
  status: 'connecting' | 'online' | 'offline' | 'error',
  lastError?: string
): Promise<void> {
  if (lastError !== undefined) {
    await MongoOutLink.updateOne(
      { shareId },
      { $set: { 'app.status': status, 'app.lastError': lastError } }
    );
  } else {
    await MongoOutLink.updateOne(
      { shareId },
      { $set: { 'app.status': status }, $unset: { 'app.lastError': '' } }
    );
  }
}

/**
 * 尝试建立企微长连接（统一入口）。
 * - 本实例已有活跃连接 → 跳过
 * - 渠道配置不全 / 非 websocket 模式 / 非 online → 跳过
 * - 抢锁失败 → 跳过（其他实例持有）
 * - 抢锁成功 → 建连，注册到进程内 Map
 */
async function tryConnect(shareId: string): Promise<void> {
  if (activeClients.has(shareId)) return;

  const doc = (await MongoOutLink.findOne({ shareId }).lean()) as unknown as
    | (OutLinkSchemaType<WecomAppType> & { app: WecomAppType })
    | null;
  if (!doc || doc.type !== 'wecom' || doc.app?.mode !== 'websocket') return;
  const botId = doc.app.botId;
  const secret = doc.app.secret;
  if (!botId || !secret) return;
  if (doc.app?.status !== 'online') return;

  const lock = new MongoDistributedLock({ key: `wecom-ws:${shareId}`, ttlMs: 60_000 });
  const acquired = await lock.acquire();
  if (!acquired) return;

  let connectSuccessful = false;
  let connectTimer: NodeJS.Timeout | null = null;

  // 统一清理：断开 client、释放锁、移除进程内 Map 占位。
  // 供认证失败（WSAuthFailureError）与首次建连超时两个不可恢复分支共用，
  // 避免漏掉 activeClients.delete 导致 Map 留下僵尸 entry、渠道卡死无人接管。
  const cleanupClient = async (c: WecomWsClient, reason: string) => {
    try {
      logger.error(`wecom ws cleanup: ${reason}`, { shareId });
      c.disconnect();
      await lock.release().catch(() => {});
      activeClients.delete(shareId);
    } catch (e) {
      logger.error('wecom ws cleanup failed', { shareId, reason, error: e });
    }
  };

  const client = new WecomWsClient({
    shareId,
    botId,
    secret,
    lock,
    onMessage: async ({ body, frame }) => {
      const outLink = doc as any;
      await processWecomMessage({
        outLinkConfig: outLink,
        body: body as any,
        frame,
        wsClient: client
      });
    },
    onRenewTick: async () => {
      // 续期时轻量重查 doc，比对 botId/secret。若配置已变更（多实例下另一实例修改），
      // 主动断开让本连接用新配置重新创建。
      const cur = (await MongoOutLink.findOne(
        { shareId },
        { 'app.botId': 1, 'app.secret': 1, 'app.mode': 1, 'app.status': 1 }
      ).lean()) as unknown as { app: WecomAppType } | null;
      if (!cur || cur.app?.mode !== 'websocket' || cur.app?.status !== 'online') return false;
      if (cur.app?.botId !== botId || cur.app?.secret !== secret) return false;
      return true;
    },
    onReady: async () => {
      connectSuccessful = true;
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      void updateWecomStatus(shareId, 'online');
    },
    onDisconnected: async ({ kicked }) => {
      const entry = activeClients.get(shareId);
      if (entry) {
        entry.client.disconnect();
        await entry.lock.release().catch(() => {});
        activeClients.delete(shareId);
      }
      // 被踢（disconnected_event）不重试，避免互踢死循环（设计 6.4.4/6.10）
      if (kicked) return;
      // 网络断开：重新查状态，仍是 online → 延迟重试
      const cur = (await MongoOutLink.findOne(
        { shareId },
        { 'app.status': 1, 'app.mode': 1 }
      ).lean()) as unknown as { app: WecomAppType } | null;
      if (cur?.app?.mode === 'websocket' && cur?.app?.status === 'online') {
        setTimeout(() => tryConnect(shareId), 5000);
      }
    },
    onError: (err) => {
      logger.error('wecom ws client error', { shareId, error: err.message });
      // 仅不可恢复错误（认证失败耗尽）写 error；瞬态错误（ws 协议、网络）只 log，
      // 等 SDK 自动重连 authenticated 后 onReady 会写回 online。
      if (err instanceof WSAuthFailureError) {
        connectSuccessful = true; // 取消 2 分钟超时定时器
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
        // SDK 已停止重连，主动清理 client/锁/Map 占位，否则 Map 留下僵尸 entry、
        // 渠道卡死无人接管（本实例 tryConnect 因 has() return，其他实例因 DB 置 error 查不到）。
        void (async () => {
          await cleanupClient(client, 'auth failure');
          await updateWecomStatus(shareId, 'error', err.message);
        })();
      }
    }
  });

  activeClients.set(shareId, { client, lock });
  client.connect();

  // 首次建连超时保护：2 分钟内未 authenticated 则标记 error
  connectTimer = setTimeout(() => {
    if (!connectSuccessful) {
      void (async () => {
        await cleanupClient(client, 'connect timeout (2min)');
        await updateWecomStatus(shareId, 'error', '首次建连超时，无法连接到企微服务器');
      })();
    }
  }, 120_000);
}

/**
 * 初始化企微长连接管理。
 * 替之前的 BullMQ Worker + 启动恢复，改为直接函数调用 + 定时健康检查。
 */
export async function initWecomWsConnection(): Promise<void> {
  // 1. 启动时恢复 online 渠道
  await resumeWecomWsConnections();

  // 2. 启动定时健康检查（崩溃接管）
  setInterval(async () => {
    try {
      // 找出模式为 websocket、状态为 online、但本实例未持有连接的渠道
      const channels = await MongoOutLink.find(
        {
          type: 'wecom',
          'app.mode': 'websocket',
          'app.status': 'online',
          ...(activeClients.size > 0 ? { shareId: { $nin: [...activeClients.keys()] } } : {})
        },
        { shareId: 1 }
      ).lean();

      for (const ch of channels) {
        // fire-and-forget：健康检查一轮并发触发接管，抢锁失败自动 return。
        // 补 .catch 防止 tryConnect 内异常逃逸成 unhandled rejection
        // （外层 try-catch 只包到 MongoOutLink.find，for 内 Promise 逃逸其外）。
        tryConnect(ch.shareId).catch((e) => {
          logger.error('wecom ws health check connect failed', { shareId: ch.shareId, error: e });
        });
      }
    } catch (e) {
      logger.error('wecom ws health check failed', { error: e });
    }
  }, 30_000);
}

async function resumeWecomWsConnections(): Promise<void> {
  const onlineChannels = await MongoOutLink.find(
    {
      type: 'wecom',
      'app.mode': 'websocket',
      'app.status': { $in: ['online', 'connecting'] },
      'app.botId': { $exists: true, $ne: '' },
      'app.secret': { $exists: true, $ne: '' }
    },
    { shareId: 1 }
  ).lean();

  logger.info('resume wecom ws connections', { count: onlineChannels.length });

  for (const ch of onlineChannels) {
    // 串行恢复 + 单渠道异常隔离：tryConnect 内 findOne/lock.acquire 抛错时
    // 不中断后续渠道恢复（启动关键路径，DB/锁服务短暂抖动不应连带全部渠道）。
    try {
      await tryConnect(ch.shareId);
    } catch (e) {
      logger.error('resume wecom ws connection failed', { shareId: ch.shareId, error: e });
    }
  }
}

/**
 * 触发某个渠道建连（保存接口 / 配置变更时调用）。
 * 断线重连由 onDisconnected 回调内部处理（setTimeout + tryConnect），不走此入口。
 */
export async function connectWecomWs(shareId: string): Promise<void> {
  await tryConnect(shareId);
}

/**
 * 断开本实例持有的某个渠道连接（切回 webhook / 删除时调用）。
 */
export async function disconnectWecomWsClient(shareId: string): Promise<void> {
  const entry = activeClients.get(shareId);
  if (entry) {
    entry.client.disconnect();
    await entry.lock.release().catch(() => {});
    activeClients.delete(shareId);
  }
}
