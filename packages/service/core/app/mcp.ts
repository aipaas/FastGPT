import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { EnvHttpProxyAgent, fetch as undiciFetch } from 'undici';
import type { AppSchemaType } from '@fastgpt/global/core/app/type';
import { type McpToolConfigType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import { retryFn } from '@fastgpt/global/common/system/utils';
import { AppToolSourceEnum } from '@fastgpt/global/core/app/tool/constants';
import { MongoApp } from './schema';
import type { McpToolDataType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import { UserError } from '@fastgpt/global/common/error/utils';
import $RefParser from '@apidevtools/json-schema-ref-parser';
import { getLogger, LogCategories } from '../../common/logger';

const logger = getLogger(LogCategories.MODULE.APP.MCP_TOOLS);

// 忽略 https 证书校验的 undici dispatcher(兼容自签名证书的 MCP 服务器)。
// 与 packages/service/common/file/image/utils.ts 中 axios 使用 rejectUnauthorized:false 的处理保持一致;
// 复用 EnvHttpProxyAgent 以便同时保留 HTTP(S)_PROXY / NO_PROXY 的代理行为。
const mcpInsecureDispatcher = new EnvHttpProxyAgent({
  connect: { rejectUnauthorized: false }, // 直连时的目标 TLS 校验关闭
  requestTls: { rejectUnauthorized: false } // 经代理转发时的目标 TLS 校验关闭
});

// MCP SDK transport 内部默认使用全局 fetch,无法按请求注入 dispatcher;
// 改用项目依赖的 undici v7 fetch 显式注入 dispatcher,保证在任意 Node 版本下都生效。
// undici 的 RequestInit/Response 类型与 DOM/全局类型存在重复定义差异,在此做一次类型收敛。
type UndiciFetch = typeof undiciFetch;
const mcpFetch = (url: string | URL, init?: RequestInit): Promise<Response> =>
  undiciFetch(url, {
    ...init,
    dispatcher: mcpInsecureDispatcher
  } as Parameters<UndiciFetch>[1]) as unknown as Promise<Response>;

export class MCPClient {
  private client: Client;
  private url: string;
  private headers: Record<string, any> = {};
  private connectionPromise: Promise<Client> | null = null;

  constructor(config: { url: string; headers: Record<string, any> }) {
    this.url = config.url;
    this.headers = config.headers;
    this.client = new Client({
      name: 'FastGPT-MCP-client',
      version: '1.0.0'
    });
  }

  private async getConnection(): Promise<Client> {
    if (this.connectionPromise) {
      return this.connectionPromise;
    }

    this.connectionPromise = this.doConnect().catch((error) => {
      // 连接失败时清除缓存，允许下次重试
      this.connectionPromise = null;
      throw error;
    });

    return this.connectionPromise;
  }

  private async doConnect(): Promise<Client> {
    // 避免连接重复，强制关闭一次
    await this.client.close().catch(() => {});

    logger.debug('Start connect mcp client', { url: this.url });
    try {
      const transport = new StreamableHTTPClientTransport(new URL(this.url), {
        requestInit: {
          // The SDK cancels its GET/SSE probe when a stateless server returns 405.
          // Do not reuse that connection for the following tools/call through a gateway.
          headers: {
            ...this.headers,
            connection: 'close'
          }
        },
        fetch: mcpFetch
      });
      await this.client.connect(transport);
    } catch (error) {
      await this.client.connect(
        new SSEClientTransport(new URL(this.url), {
          requestInit: {
            headers: this.headers
          },
          fetch: mcpFetch,
          eventSourceInit: {
            fetch: (url, init) => {
              const mergedHeaders: Record<string, string> = {
                ...this.headers
              };

              if (init?.headers) {
                if (init.headers instanceof Headers) {
                  init.headers.forEach((value, key) => {
                    mergedHeaders[key] = value;
                  });
                } else if (typeof init.headers === 'object') {
                  Object.assign(mergedHeaders, init.headers);
                }
              }

              return mcpFetch(url, {
                ...init,
                headers: mergedHeaders
              });
            }
          }
        })
      );
    }

    this.client.onerror = (error) => {
      // 忽略掉不支持 streamable 的错误
      if (error?.message?.includes('SSE stream: Not Found')) return;
      logger.warn('MCP client connection error', { url: this.url, error });
      this.connectionPromise = null;
    };
    this.client.onclose = () => {
      this.connectionPromise = null;
    };

    return this.client;
  }

  // 内部方法：关闭连接
  async closeConnection() {
    this.connectionPromise = null;
    try {
      await retryFn(() => this.client.close(), 3);
      logger.debug('MCP client connection closed', { url: this.url });
    } catch (error) {
      logger.error('MCP client failed to close connection', { url: this.url, error });
    }
  }

  /**
   * Get available tools list
   * @returns List of tools
   */
  public async getTools(): Promise<McpToolConfigType[]> {
    try {
      const client = await this.getConnection();
      const response = await client.listTools();

      if (!Array.isArray(response.tools)) {
        return Promise.reject(new UserError('[MCP Client] Get tools response is not an array'));
      }

      const tools = await Promise.all(
        response.tools.map(async (tool) => {
          const processedSchema = await (async () => {
            if (tool.inputSchema) {
              try {
                // Deep clone to avoid dereference() mutating the original object
                const schemaClone = JSON.parse(JSON.stringify(tool.inputSchema));
                return await $RefParser.dereference(schemaClone, {
                  resolve: {
                    // Disable file and HTTP $ref resolution to prevent SSRF
                    file: false,
                    http: false
                  }
                });
              } catch (error) {
                logger.error(`Failed to dereference schema for tool "${tool.name}":`, { error });
                return tool.inputSchema;
              }
            }
          })();

          return {
            name: tool.name,
            description: tool.description || '',
            inputSchema: processedSchema
              ? {
                  type: 'object',
                  ...processedSchema,
                  properties: processedSchema.properties || {}
                }
              : {
                  type: 'object',
                  properties: {}
                }
          };
        })
      );

      // @ts-ignore
      return tools;
    } catch (error) {
      logger.error('MCP client failed to get tools', { url: this.url, error });
      return Promise.reject(error);
    } finally {
      await this.closeConnection();
    }
  }

  /**
   * Call tool
   * @param toolName Tool name
   * @param params Parameters
   * @returns Tool execution result
   */
  public async toolCall({
    toolName,
    params,
    closeConnection = true
  }: {
    toolName: string;
    params: Record<string, any>;
    closeConnection?: boolean;
  }): Promise<any> {
    try {
      const client = await this.getConnection();
      logger.debug('MCP client calling tool', { url: this.url, toolName, params });

      return await client.callTool(
        {
          name: toolName,
          arguments: params
        },
        undefined,
        {
          timeout: 300000
        }
      );
    } catch (error) {
      logger.error('MCP client tool call failed', { url: this.url, toolName, error });
      return Promise.reject(error);
    } finally {
      if (closeConnection) {
        await this.closeConnection();
      }
    }
  }
}

export const getMCPChildren = async (app: AppSchemaType) => {
  const isNewMcp = !!app.modules[0].toolConfig?.mcpToolSet;
  const id = String(app._id);

  if (isNewMcp) {
    return (
      app.modules[0].toolConfig?.mcpToolSet?.toolList.map((item) => ({
        ...item,
        id: `${AppToolSourceEnum.mcp}-${id}/${item.name}`,
        avatar: app.avatar
      })) ?? []
    );
  } else {
    // Old mcp toolset
    const children = await MongoApp.find({
      teamId: app.teamId,
      parentId: id
    }).lean();

    return children.map((item) => {
      const node = item.modules[0];
      const toolData: McpToolDataType = node.inputs[0].value;

      return {
        avatar: app.avatar,
        id: `${AppToolSourceEnum.mcp}-${id}/${item.name}`,
        ...toolData
      };
    });
  }
};
