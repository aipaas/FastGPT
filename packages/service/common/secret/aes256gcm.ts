import crypto from 'crypto';
import { memoize } from 'lodash';
import { AES256_SECRET_KEY } from './constants';

/**
 * 派生 AES-256-GCM 使用的 32 字节密钥。
 *
 * `scryptSync` 是高 CPU/内存开销的同步 KDF（单次约 60ms），每次加解密都重算会阻塞
 * 事件循环；`AES256_SECRET_KEY` 在进程生命周期内固定，因此缓存派生结果。
 * 用 secret 作为缓存 key，兼容单测等场景下动态切换密钥。
 */
export const getDerivedKey = memoize(
  (secret: string = AES256_SECRET_KEY): Buffer => {
    return crypto.scryptSync(secret, 'salt', 32);
  },
  (secret: string = AES256_SECRET_KEY) => secret
);

export const encryptSecret = (text: string) => {
  const iv = crypto.randomBytes(16);
  const key = getDerivedKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${encrypted.toString('hex')}:${authTag.toString('hex')}`;
};

export const decryptSecret = (encryptedText?: string) => {
  if (!encryptedText) {
    return '';
  }

  const [ivHex, encryptedHex, authTagHex] = encryptedText.split(':');

  if (!ivHex || !encryptedHex || !authTagHex) {
    return '';
  }

  const iv = Buffer.from(ivHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const key = getDerivedKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
};
