import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import { callMcpServerTool, getMcpServerTools } from '@/service/support/mcp/utils';
import { type toolCallProps } from '@/service/support/mcp/type';
import { getErrText } from '@fastgpt/global/common/error/utils';
const logger = getLogger(LogCategories.MODULE.MCP.APP);

export type mcpQuery = { key: string };

export type mcpBody = toolCallProps;

const handlePost = async (req: ApiRequestProps<mcpBody, mcpQuery>, res: ApiResponseType<any>) => {
  const key = req.query.key;
  const server = new Server(
    {
      name: 'fastgpt-mcp-server-http-streamable',
      version: '1.0.0'
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );
  // stateless(无会话) + JSON 单响应模式:
  // 长耗时 tools/call 若走 SSE 流式并保持连接,经 APISIX 等网关缓冲时结果可能迟迟
  // 无法到达客户端(表现为调用一直转圈但应用已完成);enableJsonResponse 让每个请求
  // 返回一个完整 JSON body,客户端(SDK)原生支持,更稳健。
  const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  res.on('close', () => {
    logger.debug('[MCP server] Close connection');
    transport.close();
    server.close();
  });

  try {
    const tools = await getMcpServerTools(key);
    // Register list tools
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools
    }));

    // Register call tool
    const handleToolCall = async (
      name: string,
      args: Record<string, any>
    ): Promise<CallToolResult> => {
      try {
        logger.debug(`Call tool: ${name} with args: ${JSON.stringify(args)}`);
        const result = await callMcpServerTool({ key, toolName: name, inputs: args });

        return {
          content: [
            {
              type: 'text',
              text: typeof result === 'string' ? result : JSON.stringify(result)
            }
          ],
          isError: false
        };
      } catch (error) {
        return {
          message: getErrText(error),
          content: [],
          isError: true
        };
      }
    };
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      return handleToolCall(request.params.name, request.params.arguments ?? {});
    });

    // Connect to transport
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    logger.error('[MCP server] Error handling MCP request:', { error });
    if (!res.writableFinished) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal server error'
        },
        id: null
      });
    }
  }
};

async function handler(req: ApiRequestProps<mcpBody, mcpQuery>, res: ApiResponseType<any>) {
  const method = req.method;

  if (method === 'POST') {
    return handlePost(req, res);
  }

  res.writeHead(405).end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed.'
      },
      id: null
    })
  );
  return;
}

export default handler;
