import { getS3ChatSource } from '../../../common/s3/sources/chat';
import { getLogger, LogCategories } from '../../../common/logger';
import type { WecomWsClient } from './wsClient';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

/**
 * 企微长连接文件处理工具。
 * 1. 通过 WecomWsClient.downloadFile 下载并解密（SDK 内置 AES-256-CBC）
 * 2. 上传到 S3 Chat bucket
 */
export async function processFileMessage({
  url,
  aesKey,
  wsClient,
  appId,
  chatId,
  uId
}: {
  url: string;
  aesKey?: string;
  wsClient: WecomWsClient;
  appId: string;
  chatId: string;
  uId: string;
}): Promise<{ key: string; name: string } | undefined> {
  if (!url) return undefined;

  const downloaded = await wsClient.downloadFile(url, aesKey);
  if (!downloaded?.buffer) {
    logger.error('processFileMessage: downloaded buffer empty', { url });
    return undefined;
  }

  const name = downloaded.filename || `wecom_file_${Date.now()}`;
  const bucket = getS3ChatSource();
  const result = await bucket.uploadChatFile({
    body: downloaded.buffer,
    filename: name,
    appId,
    chatId,
    uId
  });

  return { key: result.key, name };
}
