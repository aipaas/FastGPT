/**
 * 通用 MongoDB 分布式锁。
 *
 * 复用 packages/service/core/agentSkills/editLock.ts 已验证的 upsert 抢锁模式，
 * 抽象为独立集合 wecom_ws_locks，供企微长连接等多实例单连接场景使用。
 *
 * 锁生命周期：acquire →（运行中按需 renew）→ release
 *
 * - 过期锁（expiresAt < now）被下一个 acquire 透明 steal。
 * - TTL 索引（expireAfterSeconds: 0）自动清理已过期文档。
 * - lockToken 随机生成，只有持有者能 renew/release，防止误释放他人锁。
 * - 11000 唯一键竞态被 catch，转为 acquire 失败（返回 false），不抛错。
 */
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { connectionMongo, getMongoModel } from '../mongo';
import type { Model } from 'mongoose';

const { Schema } = connectionMongo;

// ---- Mongoose schema -------------------------------------------------------

export const wecomWsLocksCollectionName = 'wecom_ws_locks';

export type WecomWsLockDoc = {
  key: string;
  lockToken: string;
  lockedBy: string;
  lockedAt: Date;
  expiresAt: Date;
};

const WecomWsLockSchema = new Schema<WecomWsLockDoc>({
  key: { type: String, required: true, unique: true },
  lockToken: { type: String, required: true },
  lockedBy: { type: String, required: true },
  lockedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true }
});

// TTL 索引：expiresAt 过期后 MongoDB 自动删除文档
WecomWsLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const MongoWecomWsLock: Model<WecomWsLockDoc> = getMongoModel(
  wecomWsLocksCollectionName,
  WecomWsLockSchema
);

// ---- Helpers ---------------------------------------------------------------

function instanceId(): string {
  return `${os.hostname()}:${process.pid}`;
}

// ---- Public API ------------------------------------------------------------

/**
 * 通用 MongoDB 分布式锁。
 *
 * 用法：
 *   const lock = new MongoDistributedLock({ key: `wecom-ws:${shareId}`, ttlMs: 60_000 });
 *   if (await lock.acquire()) { ...持有期间定期 renew... await lock.release(); }
 *
 * renew 失败（锁被 steal 或过期）返回 false，调用方应主动断开并释放资源。
 */
export class MongoDistributedLock {
  private lockToken: string | null = null;
  private lockedBy: string;

  constructor(private options: { key: string; ttlMs: number }) {
    this.lockedBy = instanceId();
  }

  /** 尝试获取锁，返回是否成功。过期锁会被透明 steal。 */
  async acquire(): Promise<boolean> {
    this.lockToken = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(1000, this.options.ttlMs));

    try {
      const result = await MongoWecomWsLock.updateOne(
        {
          key: this.options.key,
          $or: [
            { lockToken: { $exists: false } }, // 无文档（upsert 插入）
            { expiresAt: { $lt: now } } // 旧锁已过期，steal
          ]
        },
        {
          $set: { lockToken: this.lockToken, lockedBy: this.lockedBy, lockedAt: now, expiresAt },
          $setOnInsert: { key: this.options.key }
        },
        { upsert: true }
      );

      // 匹配到（过期锁被 steal）或新插入 → 抢到
      const acquired = result.matchedCount > 0 || result.upsertedCount > 0;
      if (!acquired) this.lockToken = null;
      return acquired;
    } catch (e: any) {
      // 11000：两个实例同时 upsert，第二个撞唯一键 → 抢锁失败
      if (e.code === 11000) {
        this.lockToken = null;
        return false;
      }
      throw e;
    }
  }

  /**
   * 续期，失败（被 steal / 过期）返回 false。
   * 调用方应在 false 时主动断开连接并释放资源，不要继续使用该锁。
   */
  async renew(): Promise<boolean> {
    if (!this.lockToken) return false;
    const expiresAt = new Date(Date.now() + Math.max(1000, this.options.ttlMs));

    const result = await MongoWecomWsLock.updateOne(
      { key: this.options.key, lockToken: this.lockToken }, // 仅持有者能续期
      { $set: { expiresAt } }
    );
    return result.matchedCount > 0;
  }

  /** 释放锁（仅持有者能释放）。未持有或已过期时为空操作。 */
  async release(): Promise<void> {
    if (!this.lockToken) return;
    await MongoWecomWsLock.deleteOne({
      key: this.options.key,
      lockToken: this.lockToken
    });
    this.lockToken = null;
  }

  /** 当前是否持有可能有效的锁（仅本地状态，不查询远端）。 */
  isHeld(): boolean {
    return this.lockToken !== null;
  }
}
