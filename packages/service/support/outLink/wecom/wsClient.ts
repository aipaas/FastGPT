/**
 * WecomWsClient：企业微信长连接客户端
 *
 * 基于 @wecom/aibot-node-sdk 的 WSClient 封装：
 * - 连接 / 认证 / 心跳 / 重连：由 SDK 自带
 * - 事件分发：消息回调转发给 onMessage，断开事件转发给 onDisconnected
 * - 分布式锁续期：authenticated 后启动 30s 定时器，续期失败主动断开
 * - 流式回复：透传原始 frame 调用 SDK replyStream
 * - 被踢检测：event.disconnected_event → markKicked，停止本连接重连
 *
 * SDK 已覆盖（无需手写）：wss 连接 / 自动认证 / 心跳 / 指数退避重连 /
 * 三层外壳 {cmd, headers:{req_id}, body} 解析 / 按类型分发 /
 * downloadFile 下载+解密 / replyStream 流式发送
 */
import AiBot from '@wecom/aibot-node-sdk';
import type { WsFrame } from '@wecom/aibot-node-sdk';
import { getLogger, LogCategories } from '../../../common/logger';
import type { MongoDistributedLock } from '../../../common/lock/mongoLock';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

type WsClientInstance = InstanceType<typeof AiBot.WSClient>;

export type WecomWsClientOptions = {
  shareId: string;
  botId: string;
  secret: string;
  lock: MongoDistributedLock;
  /** 认证失败最大重试次数（默认 5）。verify 场景可设低以加速反馈。 */
  maxAuthFailureAttempts?: number;
  /** 收到 aibot_msg_callback 时外部处理 */
  onMessage: (params: {
    reqId: string;
    body: WsFrame['body'];
    frame: WsFrame;
  }) => Promise<void> | void;
  /** 认证成功（订阅成功）时回调 */
  onReady?: () => void;
  /** 断开回调。kicked=true 表示被新连接踢掉（disconnected_event），不应重新调度 */
  onDisconnected?: (params: { kicked: boolean }) => void;
  /**
   * 锁续期 tick 时调用（约 30s 一次）。返回 false 表示配置已变更或不再应持有，
   * wsClient 会主动断开并触发 onDisconnected（kicked=false）让上层用新配置重新调度。
   * 用于多实例下配置变更尽快生效（否则要等下次重连）。
   */
  onRenewTick?: () => Promise<boolean> | boolean;
  /** 错误回调 */
  onError?: (error: Error) => void;
};

export type WsClientState = 'idle' | 'connecting' | 'subscribed' | 'closed';

export class WecomWsClient {
  private sdkClient: WsClientInstance | null = null;
  private state: WsClientState = 'idle';
  private closed = false;
  private kicked = false;
  private lockRenewTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private options: WecomWsClientOptions) {}

  getState(): WsClientState {
    return this.state;
  }

  isActive(): boolean {
    return this.state === 'subscribed' && !this.closed && this.sdkClient !== null;
  }

  isKicked(): boolean {
    return this.kicked;
  }

  /** 建立 WebSocket 连接 */
  connect(): void {
    if (this.sdkClient) return;

    this.state = 'connecting';
    this.closed = false;
    this.kicked = false;

    const sdkClient = new AiBot.WSClient({
      botId: this.options.botId,
      secret: this.options.secret,
      reconnectInterval: 1000,
      maxReconnectAttempts: -1, // 无限重连，由 closed/kicked 控制停止
      maxAuthFailureAttempts: this.options.maxAuthFailureAttempts,
      heartbeatInterval: 25_000,
      logger: {
        debug: () => {},
        info: (msg) => logger.info(`[WecomWsClient] ${msg}`, { shareId: this.options.shareId }),
        warn: (msg) => logger.warn(`[WecomWsClient] ${msg}`, { shareId: this.options.shareId }),
        error: (msg) => logger.error(`[WecomWsClient] ${msg}`, { shareId: this.options.shareId })
      }
    });
    this.sdkClient = sdkClient;
    this.bindEvents(sdkClient);
    sdkClient.connect();
  }

  /** 主动断开 */
  disconnect(): void {
    this.closed = true;
    this.stopLockRenew();
    if (this.sdkClient) {
      this.sdkClient.disconnect();
      this.sdkClient = null;
    }
    this.state = 'closed';
  }

  /** 标记被踢（disconnected_event）：停止本连接重连 */
  markKicked(): void {
    this.kicked = true;
    this.stopLockRenew();
    if (this.sdkClient) {
      this.sdkClient.disconnect();
      this.sdkClient = null;
    }
    this.state = 'closed';
  }

  /**
   * 发送流式回复，透传原始 frame 的 headers.req_id。
   * 用 streamManager.onChunk / onFinal 调用。
   *
   * 采用 SDK 的 replyStreamNonBlocking（非阻塞）：
   * - 中间帧（finish=false）：若上一条同 reqId 的帧尚未收到 ack，SDK 会跳过本次发送返回 'skipped'，
   *   避免串行队列积压导致流式卡顿 / 触发企微 10 分钟超时。跳过视为成功（返回 true），
   *   不触发 streamDisabled 降级——节流管理器会在下一轮 flush 时补发最新累积内容。
   * - 结束帧（finish=true）：SDK 始终保证发送（走正常队列），不受 ack 积压影响。
   */
  async sendRespondMsg(params: {
    frame: WsFrame;
    streamId: string;
    content: string;
    finish?: boolean;
  }): Promise<boolean> {
    const client = this.sdkClient;
    if (!client || this.state !== 'subscribed') return false;
    try {
      await client.replyStreamNonBlocking(
        params.frame,
        params.streamId,
        params.content,
        params.finish ?? false
      );
      // SDK 成功返回 WsFrame、跳过返回 'skipped'，均视为发送成功；
      // 失败时 SDK 抛异常，由下方 catch 返回 false 触发降级。
      return true;
    } catch (e) {
      logger.error('sendRespondMsg failed', {
        shareId: this.options.shareId,
        reqId: params.frame.headers?.req_id,
        error: e
      });
      return false;
    }
  }

  /**
   * 下载并解密文件/图片（SDK 内置 AES-256-CBC 解密）。
   * 不依赖 ws 连接状态，SDK downloadFile 走 HTTP。
   */
  async downloadFile(
    url: string,
    aesKey?: string
  ): Promise<{ buffer: Buffer; filename?: string } | undefined> {
    const client = this.sdkClient;
    if (!client || !url) return undefined;
    try {
      return await client.downloadFile(url, aesKey);
    } catch (e) {
      logger.error('downloadFile failed', { shareId: this.options.shareId, url, error: e });
      return undefined;
    }
  }

  private bindEvents(sdkClient: WsClientInstance): void {
    sdkClient.on('connected', () => {
      logger.info('wecom ws connected', { shareId: this.options.shareId });
    });

    sdkClient.on('authenticated', () => {
      logger.info('wecom ws authenticated(subscribed)', { shareId: this.options.shareId });
      this.state = 'subscribed';
      this.startLockRenew();
      this.options.onReady?.();
    });

    sdkClient.on('message', (frame: WsFrame) => {
      if (!frame?.body) return;
      const reqId = frame.headers?.req_id || '';
      Promise.resolve(this.options.onMessage({ reqId, body: frame.body, frame })).catch((e) => {
        logger.error('onMessage handler failed', {
          shareId: this.options.shareId,
          reqId,
          error: e
        });
      });
    });

    sdkClient.on('event.disconnected_event', () => {
      logger.warn('wecom ws disconnected_event (kicked)', { shareId: this.options.shareId });
      this.markKicked();
      // 不写 status: offline，交给上层 onDisconnected 释放锁（6.13）
      this.options.onDisconnected?.({ kicked: true });
    });

    sdkClient.on('disconnected', (reason: string) => {
      logger.warn('wecom ws disconnected', { shareId: this.options.shareId, reason });
      this.stopLockRenew();
      if (this.closed || this.kicked) return;
      // 非主动断开：通知上层重新调度
      this.options.onDisconnected?.({ kicked: false });
    });

    sdkClient.on('error', (error: Error) => {
      logger.error('wecom ws error', { shareId: this.options.shareId, error });
      this.options.onError?.(error);
    });
  }

  /** 30s 锁续期定时器，续期失败主动断开（6.4.3） */
  private startLockRenew(): void {
    this.stopLockRenew();
    this.lockRenewTimer = setInterval(async () => {
      if (!this.isActive()) return;

      // 1. 配置校验：上层比对 botId/secret 是否变更，变了返回 false 主动断开重连
      if (this.options.onRenewTick) {
        try {
          const ok = await this.options.onRenewTick();
          if (!ok) {
            logger.warn('wecom ws config changed or no longer valid, disconnecting', {
              shareId: this.options.shareId
            });
            this.disconnect();
            this.options.onDisconnected?.({ kicked: false });
            return;
          }
        } catch (e) {
          logger.error('wecom ws onRenewTick error', { shareId: this.options.shareId, error: e });
        }
      }

      // 2. 续期分布式锁
      try {
        const renewed = await this.options.lock.renew();
        if (!renewed) {
          logger.error('wecom ws lock renew failed, disconnecting', {
            shareId: this.options.shareId
          });
          this.disconnect();
          this.options.onDisconnected?.({ kicked: false });
        }
      } catch (e) {
        logger.error('wecom ws lock renew error, disconnecting', {
          shareId: this.options.shareId,
          error: e
        });
        this.disconnect();
        this.options.onDisconnected?.({ kicked: false });
      }
    }, 30_000);
  }

  private stopLockRenew(): void {
    if (this.lockRenewTimer) {
      clearInterval(this.lockRenewTimer);
      this.lockRenewTimer = null;
    }
  }
}
