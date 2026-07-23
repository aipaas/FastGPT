import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { plusRequest } from '@fastgpt/service/common/api/plusRequest';
import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import type { WecomAppType } from '@fastgpt/global/support/outLink/type';

export type OutLinkWecomQuery = any;
export type OutLinkWecomBody = any;
export type OutLinkWecomResponse = {};

// 不做进程内缓存：模式切换（websocket ↔ webhook）后必须立即生效，
// 缓存会导致切回 webhook 后最长 TTL 内仍对企微 POST 返回 404，
// 企微可能将回调 URL 标记为不可用。每次请求直接查 MongoDB，开销极小（仅取 app.mode）。
async function isWebsocketChannel(token: string): Promise<boolean> {
  const outLink = (await MongoOutLink.findOne(
    { shareId: token },
    { 'app.mode': 1 }
  ).lean()) as unknown as { app?: WecomAppType } | null;
  return outLink?.app?.mode === 'websocket';
}

async function handler(
  req: ApiRequestProps<OutLinkWecomBody, OutLinkWecomQuery>,
  res: ApiResponseType<any>
): Promise<any> {
  const { token, type } = req.query;

  // 长连接模式：企微不会再 POST 这个 URL，直接返回 404（设计 6.11）。
  // MongoDB 不可用时返回 500，不降级走 plusRequest（开源版无 plus 服务），
  // 避免静默进入错误的 Webhook 路径。
  let isWs: boolean;
  try {
    isWs = await isWebsocketChannel(token);
  } catch (e) {
    res.status(500);
    res.end();
    return;
  }

  if (isWs) {
    res.status(404);
    res.end();
    return;
  }

  // 以下保持现有 Webhook 逻辑完全不变（plusRequest 代理转发）
  const result = await plusRequest({
    url: `support/outLink/wecom/${token}`,
    params: {
      ...req.query,
      type
    },
    data: req.body
  });
  if (result.data?.data?.message) {
    // chanllege
    res.send(result.data.data.message);
    res.end();
    return;
  }

  res.send('success');
  res.end();
}

export default handler;
