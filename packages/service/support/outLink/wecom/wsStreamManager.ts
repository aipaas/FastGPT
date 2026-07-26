import type { WsFrame } from '@wecom/aibot-node-sdk';
import { delay } from '@fastgpt/global/common/system/utils';
import { removeDatasetCiteText } from '@fastgpt/global/core/ai/llm/utils';
import { getLogger, LogCategories } from '../../../common/logger';
import type { WecomWsClient } from './wsClient';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

/**
 * WecomWsStreamManager
 * 首帧占位 -> 节流flush -> 超时保护 -> 降级
 */
export class WecomWsStreamManager {
  static readonly THROTTLE_MS = 400;
  static readonly MAX_STREAM_DURATION_MS = 10 * 60 * 1000;
  static readonly INIT_PLACEHOLDER = 'Loading...';

  private accumulated = '';
  private flushTimer: NodeJS.Timeout | null = null;
  private lastFlushTime = 0;
  private flushing = false;
  private finishTimer: NodeJS.Timeout | null = null;
  private initialized = false;
  private streamDisabled = false;
  private done = false;

  constructor(
    private readonly wsClient: WecomWsClient,
    private readonly recvFrame: WsFrame,
    private readonly streamId: string
  ) {}

  /** 首帧占位，立即创建流式消息 */
  async initStream(): Promise<void> {
    if (this.initialized || this.streamDisabled) return;
    this.initialized = true;
    this.startFinishTimer();
    const ok = await this.sendFrame(WecomWsStreamManager.INIT_PLACEHOLDER, false);
    if (!ok) this.streamDisabled = true;
  }

  /** 收到工作流输出的 chunk */
  async onChunk(text: string): Promise<void> {
    if (this.streamDisabled || this.done) return;
    this.accumulated += text;
    if (this.flushing || this.flushTimer !== null) return;

    const elapsed = Date.now() - this.lastFlushTime;
    const wait = Math.max(0, WecomWsStreamManager.THROTTLE_MS - elapsed);

    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.streamDisabled || this.flushing) return;
      this.flushing = true;
      void this.flushNow(false).finally(() => {
        this.flushing = false;
      });
    }, wait);
  }

  /** 工作流结束，发最终帧 */
  async onFinal(fullContent: string): Promise<void> {
    if (this.done) return;
    this.clearFlushTimer();
    this.clearFinishTimer();
    this.accumulated = fullContent;
    while (this.flushing) {
      await delay(50);
    }
    await this.flushNow(true);
    this.done = true;
  }

  private async flushNow(finish: boolean): Promise<void> {
    if (!this.accumulated && !finish) return;
    const ok = await this.sendFrame(this.accumulated, finish);
    this.lastFlushTime = Date.now();
    if (!ok) this.streamDisabled = true;
    if (finish) this.done = true;
  }

  private async sendFrame(content: string, finish: boolean): Promise<boolean> {
    // 企微不支持渲染 [id](CITE) 引用标记，发送前统一清洗，避免最终帧刷新出引用 ID
    const cleanContent = removeDatasetCiteText(content, false);
    return this.wsClient.sendRespondMsg({
      frame: this.recvFrame,
      streamId: this.streamId,
      content: cleanContent,
      finish
    });
  }

  private startFinishTimer(): void {
    this.finishTimer = setTimeout(() => {
      this.streamDisabled = true;
      void this.sendFrame(this.accumulated || WecomWsStreamManager.INIT_PLACEHOLDER, true).catch(
        (e) => logger.error('finish timer send failed', { error: e })
      );
      this.done = true;
    }, WecomWsStreamManager.MAX_STREAM_DURATION_MS);
  }

  private clearFlushTimer(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private clearFinishTimer(): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
  }
}
