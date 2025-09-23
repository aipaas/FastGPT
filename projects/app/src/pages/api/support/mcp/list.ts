import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { authCert } from '@fastgpt/service/support/permission/auth/common';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { MongoMcpKey } from '@fastgpt/service/support/mcp/schema';
import { type McpKeyType } from '@fastgpt/global/support/mcp/type';
import { addLog } from '@fastgpt/service/common/system/log';

export type listQuery = {};

export type listBody = {};

export type listResponse = McpKeyType[];

async function handler(
  req: ApiRequestProps<listBody, listQuery>,
  res: ApiResponseType<any>
): Promise<listResponse> {
  addLog.info(`the NEXT_PUBLIC_MCP_SERVER_HTTP_BASE_API is: ${process.env.NEXT_PUBLIC_MCP_SERVER_HTTP_BASE_API}`);
  const { teamId, tmbId, permission } = await authUserPer({
    req,
    authToken: true,
    authApiKey: true
  });

  const list = await (async () => {
    if (permission.hasManagePer) {
      return await MongoMcpKey.find({ teamId }).lean().sort({ _id: -1 });
    }
    return await MongoMcpKey.find({ teamId, tmbId }).lean().sort({ _id: -1 });
  })();

  return list;
}

export default NextAPI(handler);
