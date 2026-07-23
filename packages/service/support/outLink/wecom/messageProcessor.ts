import type { OutLinkSchemaType, WecomAppType } from '@fastgpt/global/support/outLink/type';
import type { UserChatItemValueItemType } from '@fastgpt/global/core/chat/type';
import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';
import { outlinkInvokeChat } from '../runtime/utils';
import { getLogger, LogCategories } from '../../../common/logger';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import type { WsFrame } from '@wecom/aibot-node-sdk';
import type { WecomWsClient } from './wsClient';
import { WecomWsStreamManager } from './wsStreamManager';
import { processFileMessage } from './utils';

const logger = getLogger(LogCategories.MODULE.OUTLINK.WECOM);

/**
 * 进程内 msgid 短期去重（兜底 outlinkInvokeChat 的 DB 持久排重）。
 *
 * 必要性：企微会重试推送相同 msgid 的消息。若不在发首帧前排重，重试消息会先发"思考中..."首帧占位，
 * 随后 outlinkInvokeChat 才排重 return，导致占位帧永不 finish、10 分钟后被企微强制结束，
 * 用户看到多条卡住的占位消息（参考 wechat 模块：排重必须先于任何对外输出）。
 *
 * 多实例下同一消息只推送到持有连接的一个 Pod（设计 9.2），进程内去重对该 Pod 已足够；
 * outlinkInvokeChat 内部按 chat histories 的 dataId(=msgid) 排重作为跨重启的持久兜底。
 *
 * 仅保留最近 5 分钟的 msgid（远大于企微重试窗口），用带过期时间的 Map 自清理。
 */
const RECENT_MSGID_TTL_MS = 5 * 60 * 1000;
const recentMsgids = new Map<string, number>();
// 周期性清理过期项，避免 Map 无界增长
let lastCleanupTs = 0;

function isDuplicateMsgid(msgid: string | undefined): boolean {
  if (!msgid) return false;
  const now = Date.now();
  // 每 5 分钟清理一次过期项
  if (now - lastCleanupTs > RECENT_MSGID_TTL_MS) {
    for (const [id, ts] of recentMsgids) {
      if (now - ts > RECENT_MSGID_TTL_MS) recentMsgids.delete(id);
    }
    lastCleanupTs = now;
  }
  if (recentMsgids.has(msgid)) return true;
  recentMsgids.set(msgid, now);
  return false;
}

/**
 * 企微长连接消息体（明文，无需 CallbackEncodingAesKey 解密）。
 * 仅声明本方案需要用到的字段，其余字段透传不处理。
 *
 * quote 为完整可递归的消息结构（对齐企业版 [token].ts:33-60 的 MessageType），
 * 支持引用消息里含 image/file/mixed（processMessageItems 会递归处理）。
 */
export interface WecomBody {
  msgid?: string;
  aibotid?: string;
  chatid?: string;
  chattype?: 'single' | 'group';
  from?: { userid?: string };
  msgtype?: string;
  text?: { content?: string };
  voice?: { content?: string };
  image?: { url?: string; aeskey?: string };
  file?: { url?: string; aeskey?: string };
  mixed?: {
    msg_item?: Array<{
      msgtype?: string;
      content?: string;
      image?: { url?: string; aeskey?: string };
    }>;
  };
  quote?: WecomBody;
}

/**
 * 长连接消息处理。
 *
 * 关键约束（设计 6.5，已验证 utils.ts:242-245）：
 * - 不传 streamId，只用 onStreamChunk + onReply（飞书推送模式）。
 * - 若传 streamId，onReply 会被跳过，流式消息永远收不到 finish=true。
 *
 * messageId（排重）= body.msgid，与 reqId / streamId 是三个独立 ID（设计 4.5）。
 */
export async function processWecomMessage({
  outLinkConfig,
  body,
  frame,
  wsClient
}: {
  outLinkConfig: OutLinkSchemaType<WecomAppType>;
  body: WecomBody;
  /** SDK 回调的原始 frame，透传给 streamManager，确保 replyStream 拿到完整外壳（cmd/body 等），不重建 dummy frame */
  frame: WsFrame;
  wsClient: WecomWsClient;
}): Promise<void> {
  // 排重必须先于首帧占位（参考 wechat 模块：排重先于任何对外输出）。
  // 企微重试推送相同 msgid 时直接 return，不发"思考中..."首帧，避免占位帧永不 finish。
  if (isDuplicateMsgid(body.msgid)) {
    logger.info('wecom ws duplicate msgid skipped', { msgid: body.msgid });
    return;
  }

  // stream.id 由 FastGPT 自生成，关联同一条流式消息的首帧/刷新/结束（设计 4.5）。
  const streamId = getNanoid();
  // 透传原始 frame（headers.req_id / cmd / body 等齐全），避免 replyStream 因缺少字段失败。
  const streamManager = new WecomWsStreamManager(wsClient, frame, streamId);

  // chatId = aibotid + (chatid || from.userid)，与 Webhook 对齐（无分隔符，见设计 6.5.2 / 企业版 [token].ts:120）
  const userKey = body.chatid || body.from?.userid || 'unknown';
  const chatId = (body.aibotid || '') + userKey;
  const chatUserId = body.from?.userid || userKey;
  // messageId（排重）= body.msgid，对齐企业版 [token].ts:257。
  // 不要回退到 reqId：reqId 是请求级，企微重试时会变，用它兜底会让重试被当成新消息而重复触发工作流。
  // msgid 极端缺失时用空串（最多这一次排重失效），也不用 reqId。
  const messageId = body.msgid || '';

  // 构建 query
  const query = await buildWecomQuery(body, wsClient, outLinkConfig.appId, chatId, chatUserId);

  // 首帧占位（对齐 Webhook 的 Loading...）
  await streamManager.initStream();

  // 长连接模式：不传 streamId，只用 onStreamChunk + onReply。
  // outlinkInvokeChat 内部已 catch 所有异常并调 onReply('App run error: ...')，
  // 即工作流出错时 onFinal 会被触发发一帧 finish=true 收尾，流式消息不会卡在未结束状态。
  // 因此此处无需再包一层 .catch 重复兜底（否则可能与内部 catch 重复发送 finish 帧）。
  await outlinkInvokeChat({
    outLinkConfig,
    chatId,
    query,
    messageId,
    chatUserId,
    onStreamChunk: (text) => streamManager.onChunk(text),
    onReply: (content) => streamManager.onFinal(content)
    // ⚠️ 不要传 streamId，否则 onReply 会被跳过
  });
}

/**
 * 处理 text/voice/image/file/mixed，构建 UserChatItemValueItemType[]。
 * 参考 Webhook 模式的 processMessage 行为（企业版 [token].ts:130-223，设计 3.2）。
 * 抽成递归函数以支持 quote 引用消息里含 image/file 的情况（企业版 [token].ts:230 递归调用）。
 */
async function buildWecomQuery(
  body: WecomBody,
  wsClient: WecomWsClient,
  appId: string,
  chatId: string,
  chatUserId: string
): Promise<UserChatItemValueItemType[]> {
  const query: UserChatItemValueItemType[] = [];

  // 1. quote 先处理且放 query 最前（对齐企业版 [token].ts:228-244：引用在前、主消息在后）
  if (body.quote) {
    const quoteItems = await processMessageItems(body.quote, wsClient, appId, chatId, chatUserId);
    // item 级 `> ` 前缀：对每个 text item 的 content 整体加一个 `> `（企业版 [token].ts:232-242），
    // 不是按行 split 后逐行加。
    const quotePrefixed = quoteItems.map((item) => {
      if (item.text?.content) {
        return { ...item, text: { content: `> ${item.text.content}` } };
      }
      return item;
    });
    query.push(...quotePrefixed);
  }

  // 2. 主消息
  const mainItems = await processMessageItems(body, wsClient, appId, chatId, chatUserId);
  query.push(...mainItems);

  return query;
}

/**
 * 递归处理单个消息（text/voice/image/file/mixed），返回 UserChatItemValueItemType[]。
 * 对齐企业版 [token].ts:130-223 的 processMessage：
 * - UserChatItemValueItemType 真实结构（type.ts:159-175）无外层 type，有可选 planId；
 *   text 项写 { text: { content } }，file 项写 { file: { type: ChatFileTypeEnum, name, url, key } }。
 * - quote 递归：引用消息里可能含 image/file，这里同样处理。
 */
async function processMessageItems(
  msg: WecomBody | undefined,
  wsClient: WecomWsClient,
  appId: string,
  chatId: string,
  chatUserId: string
): Promise<UserChatItemValueItemType[]> {
  const items: UserChatItemValueItemType[] = [];
  const msgtype = msg?.msgtype;

  const addText = (text: string) => {
    if (text) items.push({ text: { content: text } });
  };

  if (msgtype === 'text') {
    addText(msg!.text?.content || '');
  } else if (msgtype === 'voice') {
    addText(msg!.voice?.content || '');
  } else if (msgtype === 'image') {
    const file = await processFileMessage({
      url: msg!.image?.url || '',
      aesKey: msg!.image?.aeskey,
      wsClient,
      appId,
      chatId,
      uId: chatUserId
    }).catch((e) => {
      logger.error('process image failed', { error: e, chatId });
      return undefined;
    });
    if (file) {
      items.push({
        file: { type: ChatFileTypeEnum.image, name: file.name, url: '', key: file.key }
      });
    }
  } else if (msgtype === 'file') {
    const file = await processFileMessage({
      url: msg!.file?.url || '',
      aesKey: msg!.file?.aeskey,
      wsClient,
      appId,
      chatId,
      uId: chatUserId
    }).catch((e) => {
      logger.error('process file failed', { error: e, chatId });
      return undefined;
    });
    if (file) {
      items.push({
        file: { type: ChatFileTypeEnum.file, name: file.name, url: '', key: file.key }
      });
    }
  } else if (msgtype === 'mixed' && msg!.mixed?.msg_item) {
    const mixedResults = await Promise.all(
      msg!.mixed.msg_item.map(async (item) => {
        if (item.msgtype === 'text') {
          return item.content
            ? ({ text: { content: item.content } } as UserChatItemValueItemType)
            : null;
        } else if (item.msgtype === 'image' && item.image?.url) {
          const file = await processFileMessage({
            url: item.image.url,
            aesKey: item.image.aeskey,
            wsClient,
            appId,
            chatId,
            uId: chatUserId
          }).catch((e) => {
            logger.error('process mixed image failed', { error: e, chatId });
            return undefined;
          });
          if (!file) return null;
          return {
            file: { type: ChatFileTypeEnum.image, name: file.name, url: '', key: file.key }
          } as UserChatItemValueItemType;
        }
        return null;
      })
    );
    items.push(...(mixedResults.filter((x) => x !== null) as UserChatItemValueItemType[]));
  }

  return items;
}
