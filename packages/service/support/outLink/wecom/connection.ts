import { WSAuthFailureError } from '@wecom/aibot-node-sdk';
import { getLogger, LogCategories } from '../../../common/logger';
import { MongoOutLink } from '../../../support/outLink/schema';
import type { OutLinkSchemaType, WecomAppType } from '@fastgpt/global/support/outLink/type';
import { MongoDistributedLock } from '../../../common/lock/mongoLock';
import { WecomWsClient } from './wsClient';
import { processWecomMessage } from './messageProcessor';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

const activeClients = new Map<string, { client: WecomWsClient; lock: MongoDistributedLock }>();

/**
 * 内联配置：创建场景专用（成功才落库）。
 * 传入后 tryConnect 跳过 DB 读取 / status 检查，直接用传入的 botId/secret 建连。
 * onCreate 在认证成功（onReady）时触发，由调用方落库。
 */
type InlineConfig = {
  botId: string;
  secret: string;
  onCreate: () => Promise<void>;
};

async function updateWecomStatus(
  shareId: string,
  status: 'connecting' | 'online' | 'offline' | 'error' | 'expired',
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
async function tryConnect(
  shareId: string,
  authCallbacks?: {
    onAuthSuccess?: () => void;
    onAuthFailure?: (err: Error) => void;
  },
  maxAuthFailureAttempts?: number,
  inlineConfig?: InlineConfig
): Promise<boolean> {
  // 已持有连接 → 成功但未发起新连接
  if (activeClients.has(shareId)) return false;

  let botId: string;
  let secret: string;
  // 非内联场景的缓存配置（每条消息不必重查库）；内联场景在落库前为 null，需按需查
  let cachedDoc: (OutLinkSchemaType<WecomAppType> & { app: WecomAppType }) | null = null;

  if (inlineConfig) {
    // 内联配置：跳过 DB 读取与 status 检查（创建场景，成功才落库）
    botId = inlineConfig.botId;
    secret = inlineConfig.secret;
  } else {
    const doc = (await MongoOutLink.findOne({ shareId }).lean()) as unknown as
      | (OutLinkSchemaType<WecomAppType> & { app: WecomAppType })
      | null;
    if (!doc || doc.type !== 'wecom' || doc.app?.mode !== 'websocket') return false;
    botId = doc.app.botId!;
    secret = doc.app.secret!;
    if (!botId || !secret) return false;
    if (!['online', 'connecting'].includes(doc.app?.status || '')) return false;
    cachedDoc = doc;
  }

  const lock = new MongoDistributedLock({ key: `wecom-ws:${shareId}`, ttlMs: 60_000 });
  const acquired = await lock.acquire();
  if (!acquired) return false;

  let connectSuccessful = false;
  let connectTimer: NodeJS.Timeout | null = null;
  // 认证结果回调是否已触发（onReady / 认证失败 / 超时三选一，避免重复 resolve/reject）
  let authResultResolved = false;
  const triggerAuthResult = (succeed: boolean, err?: Error) => {
    if (authResultResolved) return;
    authResultResolved = true;
    if (succeed) authCallbacks?.onAuthSuccess?.();
    else authCallbacks?.onAuthFailure?.(err || new Error('unknown'));
  };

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
    maxAuthFailureAttempts,
    onMessage: async ({ body, frame }) => {
      // 非内联场景：直接用建连时缓存的 doc，每条消息零额外查库。
      // 内联场景：认证成功→落库完成之间 doc 为 null（毫秒级窗口），懒加载一次；
      // 若仍查不到（落库失败已 cleanup），丢弃本条消息。
      const doc = cachedDoc
        ? cachedDoc
        : ((await MongoOutLink.findOne({ shareId }).lean()) as unknown as
            | (OutLinkSchemaType<WecomAppType> & { app: WecomAppType })
            | null);
      if (!doc) {
        logger.warn('wecom ws onMessage: doc not found (pre-create window), drop message', {
          shareId
        });
        return;
      }
      await processWecomMessage({
        outLinkConfig: doc as any,
        body: body as any,
        frame,
        wsClient: client
      });
    },
    onRenewTick: async () => {
      // 内联场景：onCreate 落库前 tick 触发 → 跳过，等下一次（30s 一次，创建 ~1s 就完成）
      if (inlineConfig) {
        const exists = await MongoOutLink.findOne({ shareId }, { _id: 1 }).lean();
        if (!exists) return true;
      }
      // 续期时轻量重查 doc，比对 botId/secret。若配置已变更（多实例下另一实例修改），
      // 主动断开让本连接用新配置重新创建。
      const cur = (await MongoOutLink.findOne(
        { shareId },
        { 'app.botId': 1, 'app.secret': 1, 'app.mode': 1, 'app.status': 1, limit: 1 }
      ).lean()) as unknown as (OutLinkSchemaType<WecomAppType> & { app: WecomAppType }) | null;
      if (!cur || cur.app?.mode !== 'websocket' || cur.app?.status !== 'online') return false;
      if (cur.app?.botId !== botId || cur.app?.secret !== secret) return false;

      // 分享链接过期检查：过期则置 expired 并断开（return false 触发 wsClient.disconnect）。
      // 置 expired 而非保留 online，避免 onDisconnected 5s 重连 → 下个 tick 又过期 → 死循环；
      // 健康检查只接管 online 渠道，不会碰 expired，靠用户改回有效 expiredTime 后 update.ts 置 online 恢复。
      const expiredTime = cur.limit?.expiredTime;
      if (expiredTime && new Date(expiredTime).getTime() < Date.now()) {
        logger.warn('wecom ws outlink expired, disconnecting', { shareId });
        await updateWecomStatus(shareId, 'expired');
        return false;
      }
      return true;
    },
    onReady: async () => {
      connectSuccessful = true;
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      // 内联场景：认证成功才落库（成功才写库）。落库失败必须 cleanup 断开连接，
      // 否则留一条孤立活跃连接占着企微 botId（一 bot 一连接），且渠道卡死。
      if (inlineConfig) {
        // 竞态防护：15s 超时路径已 reject 并 disconnectWecomWsClient（从 activeClients 移除），
        // 若 SDK 的 authenticated 恰在之后到达，此处再落库会与"失败不落库"矛盾。
        // 检查连接仍在本实例持有才落库，否则视为已被超时放弃，直接断开。
        if (!activeClients.has(shareId)) {
          logger.warn('wecom ws onReady after timeout/abandon, skip persist and disconnect', {
            shareId
          });
          await cleanupClient(client, 'onReady after abandon');
          return;
        }
        try {
          await inlineConfig.onCreate();
        } catch (e: any) {
          logger.error('wecom ws onCreate (persist after auth success) failed', {
            shareId,
            error: e?.message || e
          });
          await cleanupClient(client, 'onCreate failed');
          triggerAuthResult(false, e instanceof Error ? e : new Error(String(e)));
          return;
        }
      } else {
        void updateWecomStatus(shareId, 'online');
      }
      triggerAuthResult(true);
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
      // 内联场景：onCreate 落库前 doc 不存在，下方 findOne 返回 null → 不会误重连。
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
      // 认证失败有两种信号：
      // 1. 首次认证帧被企微拒绝（errcode!==0）：SDK 立即回调普通 Error，message 形如
      //    "Authentication failed: <errmsg> (code: <errcode>)"，带企微真实错误原因。
      //    此时凭证必然无效，重试无意义，立即 reject 反馈。
      // 2. 认证重试耗尽：SDK 抛 WSAuthFailureError。
      // 其余瞬态错误（ws 协议、网络）只 log，等 SDK 自动重连 authenticated 后 onReady 写回 online。
      const isAuthFailedMsg = err?.message?.startsWith('Authentication failed:');
      if (
        isAuthFailedMsg ||
        err instanceof WSAuthFailureError ||
        err?.name === 'WSAuthFailureError'
      ) {
        connectSuccessful = true; // 取消 2 分钟超时定时器
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
        // SDK 已停止重连，主动清理 client/锁/Map 占位，否则 Map 留下僵尸 entry、
        // 渠道卡死无人接管（本实例 tryConnect 因 has() return，其他实例因 DB 置 error 查不到）。
        void (async () => {
          await cleanupClient(client, 'auth failure');
          // 内联场景不落库，无需置 error（create.ts 会直接 reject）
          if (!inlineConfig) {
            await updateWecomStatus(shareId, 'error', err.message);
          }
          triggerAuthResult(false, err);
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
        // 内联场景不落库，无需置 error
        if (!inlineConfig) {
          await updateWecomStatus(shareId, 'error', '首次建连超时，无法连接到企微服务器');
        }
        triggerAuthResult(false, new Error('首次建连超时，无法连接到企微服务器'));
      })();
    }
  }, 120_000);

  return true;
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
 * 建连并同步等待首次认证结果（用于创建/编辑接口校验 botId/secret 是否有效）。
 *
 * - 认证成功 → resolve
 * - 认证失败（WSAuthFailureError / 首次认证帧被拒）→ reject，错误信息为企微返回的 errmsg
 * - 超时（默认 15s）→ reject
 * - 抢锁失败 / 已持有连接 / 配置不全等未真正发起建连 → 视为成功
 *   （多实例下已被其他实例接管，或配置本就不该建连，交由既有机制管理）
 *
 * 注意：reject 时连接已由 tryConnect 内部清理，调用方无需再处理。
 *
 * inlineConfig（创建场景）：传入后 tryConnect 跳过 DB 读取，直接用传入的 botId/secret 建连，
 * 认证成功才由 onCreate 落库。失败不落库，调用方直接 reject。
 */
export async function connectWecomWsAndVerify(
  shareId: string,
  timeoutMs = 15_000,
  inlineConfig?: InlineConfig
): Promise<void> {
  let resolveFn!: () => void;
  let rejectFn!: (err: Error) => void;
  const authPromise = new Promise<void>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });

  const timer = setTimeout(() => {
    // 验证超时：主动断开停止 SDK 后台重试。
    // 内联场景不落库，无需置 error（create.ts 会直接 reject）；非内联场景标记 error。
    // 注意：必须先 disconnect 再 updateWecomStatus，否则 onReady 可能在两者之间到达、
    // 看到 activeClients 仍在而执行 onCreate 落库，与"失败不落库"矛盾。
    void (async () => {
      await disconnectWecomWsClient(shareId);
      if (!inlineConfig) {
        await updateWecomStatus(shareId, 'error', `企微连接验证超时（${timeoutMs / 1000}s）`);
      }
      rejectFn(new Error(`企微连接验证超时（${timeoutMs / 1000}s）`));
    })();
  }, timeoutMs);

  const started = await tryConnect(
    shareId,
    {
      onAuthSuccess: () => {
        clearTimeout(timer);
        resolveFn();
      },
      onAuthFailure: (err) => {
        clearTimeout(timer);
        rejectFn(err);
      }
    },
    3,
    inlineConfig
  );

  // 未真正发起建连（已持有连接 / 抢锁失败 / 配置不全等），没有认证结果回调。
  // 非内联模式：视为成功（多实例下已被其他实例接管，或配置本就不该建连，交由既有机制管理）。
  // 内联模式：连接未建立则 onCreate 不会执行、无记录落库，此时必须 reject，
  // 否则调用方（create.ts）返回成功但列表无记录——成功态与数据不一致。
  if (!started) {
    clearTimeout(timer);
    if (inlineConfig) {
      rejectFn(new Error('连接建立失败，请稍后重试'));
    } else {
      resolveFn();
    }
  }

  await authPromise;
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
