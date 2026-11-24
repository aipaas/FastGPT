'use strict';

/**
 * 统一网关测试：纯路由逻辑 + 真起 HTTP 的全链路（含镜像工具与按 repo 转发）。
 *
 * 用假 gitnexus 上游（同一份 SDK，低层 Server）代替真 gitnexus 进程：
 * 本网关的契约是"工具定义照抄上游、调用按 repo 转发"，与上游内部实现无关。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { decorate, pickGraph, runHttp } from '../src/server.js';

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

/** 假 gitnexus 网关：query 工具把收到的参数原样回声（含 repo），用于断言转发目标。 */
async function startFakeUpstream(name) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body = JSON.parse((await readBody(req)) || '{}');
    const mcp = new Server({ name: `fake-${name}`, version: '0.0.0' }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'query',
          description: '按自然语言查询代码图谱',
          inputSchema: {
            type: 'object',
            properties: { repo: { type: 'string' }, q: { type: 'string' } },
            required: ['repo', 'q'],
          },
        },
        // 真 gitnexus 也暴露 list_repos：验证统一网关用合并版覆盖它、且工具表不出现重名
        { name: 'list_repos', description: 'gitnexus 原生列表', inputSchema: { type: 'object', properties: {} } },
      ],
    }));
    mcp.setRequestHandler(CallToolRequestSchema, async (r) => {
      calls.push(r.params.arguments || {});
      return {
        content: [{ type: 'text', text: JSON.stringify({ upstream: name, args: r.params.arguments || {} }) }],
      };
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, calls, close: () => new Promise((r) => server.close(r)) };
}

const graph = (over) => ({
  id: 0, name: '', server_key: '', branch: 'main', scene: '', indexed_commit: 'abcdef123',
  head_commit: 'abcdef123', indexed_at: '', status: 'running', url: '', token: '',
  group: '', snapshot: true, ...over,
});

test('pickGraph：显式 repo 大小写不敏感，绝不静默回落第一个', () => {
  const catalog = { graphs: [
    graph({ id: 1, name: 'alpha', url: 'http://127.0.0.1:1/mcp' }),
    graph({ id: 2, name: 'beta', url: 'http://127.0.0.1:2/mcp' }),
  ] };
  const hit = pickGraph(catalog, { repo: 'ALPHA' });
  assert.equal(hit.graph.name, 'alpha');
  assert.equal(hit.forwarded.repo, 'alpha');   // 转发时统一成规范名，上游不用再猜大小写

  const missing = pickGraph(catalog, {});
  assert.match(missing.error, /未指定 repo/);
  assert.match(missing.error, /alpha/);
  assert.match(missing.error, /beta/);

  const unknown = pickGraph(catalog, { repo: 'gamma' });
  assert.match(unknown.error, /没有名为/);
});

test('pickGraph：server_key 可当 repo 传；未运行的图谱明确拒绝', () => {
  const catalog = { graphs: [
    graph({ id: 1, name: 'alpha', server_key: 'gitnexus-alpha', url: 'http://127.0.0.1:1/mcp' }),
    graph({ id: 2, name: 'idle', status: 'stopped', url: 'http://127.0.0.1:2/mcp' }),
  ] };
  assert.equal(pickGraph(catalog, { repo: 'gitnexus-alpha' }).graph.name, 'alpha');
  const stopped = pickGraph(catalog, { repo: 'idle' });
  assert.match(stopped.error, /未运行/);
});

test('pickGraph：只有一个运行中的图谱也不猜——仍要求显式 repo；@组走任一运行网关', () => {
  const catalog = { graphs: [
    graph({ id: 1, name: 'alpha', url: 'http://127.0.0.1:1/mcp' }),
    graph({ id: 2, name: 'idle', status: 'stopped', url: '' }),
  ] };
  // 只有一个在跑也不行：省略 repo 一律报错，避免图谱增减/重启瞬间把 A 的结果当 B
  assert.match(pickGraph(catalog, {}).error, /未指定 repo/);
  assert.match(pickGraph({ graphs: [graph({ id: 1, name: 'alpha', url: 'http://127.0.0.1:1/mcp' })] }, {}).error,
    /未指定 repo/);
  // 跨库组：组注册表在共享 HOME 里，任一运行中的网关都能查
  assert.equal(pickGraph(catalog, { repo: '@kb-all' }).graph.name, 'alpha');
});

test('decorate：给镜像工具补 repo 语义，不改上游其它字段', () => {
  const tool = decorate({
    name: 'impact', description: '影响面分析',
    inputSchema: { type: 'object', properties: { repo: { type: 'string' }, symbol: { type: 'string' } } },
  });
  assert.match(tool.description, /list_graphs/);
  assert.equal(tool.name, 'impact');
  assert.equal(tool.inputSchema.properties.symbol.type, 'string');
  assert.match(tool.inputSchema.properties.repo.description, /list_graphs/);
  // 上游没有 properties 的工具原样放行（不硬塞不存在的结构）
  assert.deepEqual(decorate({ name: 'x', inputSchema: { type: 'object' } }).inputSchema.properties, {});
});

test('HTTP 全链路：镜像工具 + 按 repo 路由 + 报错回候选 + Bearer 鉴权', async (t) => {
  const upA = await startFakeUpstream('A');
  const upB = await startFakeUpstream('B');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-gateway-test-'));
  const catalogPath = path.join(tmp, 'catalog.json');
  fs.writeFileSync(catalogPath, JSON.stringify({
    generated_at: '2026-11-17 10:00:00',
    graphs: [
      graph({ id: 1, name: 'agent-builder', server_key: 'gitnexus-agent-builder',
        branch: 'main', scene: '主分支，查线上问题', url: `http://127.0.0.1:${upA.port}/mcp` }),
      graph({ id: 2, name: 'agent-builder-1.5', server_key: 'gitnexus-agent-builder-1.5',
        branch: 'release/1.5', scene: '1.5 版本客户问题', indexed_commit: '1234567890',
        url: `http://127.0.0.1:${upB.port}/mcp` }),
      graph({ id: 3, name: 'idle-graph', branch: 'develop', status: 'stopped', url: '' }),
    ],
  }), 'utf8');

  const gw = await runHttp({ port: 0, host: '127.0.0.1', mcpAuthToken: 'secret', catalogPath });
  const gwPort = gw.address().port;
  const endpoint = new URL(`http://127.0.0.1:${gwPort}/mcp`);
  const opened = [];
  t.after(async () => {
    for (const c of opened) await c.close().catch(() => {});
    await new Promise((r) => gw.close(r));
    await upA.close();
    await upB.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const connect = async (headers = { authorization: 'Bearer secret' }) => {
    const client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }));
    opened.push(client);
    return client;
  };

  // 未带令牌 → 401（用裸 HTTP 断言：SDK 客户端对 401 会重试，不适合做断言入口）
  const unauth = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  assert.equal(unauth.status, 401);

  const client = await connect();

  // 1) 工具清单：本地两个 + 从上游镜像来的 query（带 repo 说明）；上游同名 list_repos 被覆盖、不重名
  const listed = await client.listTools();
  const names = listed.tools.map((x) => x.name);
  assert.deepEqual(names.slice(0, 2), ['list_graphs', 'list_repos']);
  assert.ok(names.includes('query'));
  assert.equal(names.filter((n) => n === 'list_repos').length, 1);
  const query = listed.tools.find((x) => x.name === 'query');
  assert.match(query.inputSchema.properties.repo.description, /list_graphs/);
  assert.match(query.description, /统一网关/);

  // 2) list_graphs：用途说明与"未运行"都要露出来，模型才知道怎么选
  const graphs = await client.callTool({ name: 'list_graphs', arguments: {} });
  const text = graphs.content[0].text;
  assert.match(text, /agent-builder/);
  assert.match(text, /主分支，查线上问题/);
  assert.match(text, /1\.5 版本客户问题/);
  assert.match(text, /idle-graph[\s\S]*未运行/);

  // 3) 按 repo 路由：1.5 的调用必须进 B，不能进 A
  const routed = await client.callTool({
    name: 'query', arguments: { repo: 'agent-builder-1.5', q: '登录流程' },
  });
  const routedPayload = JSON.parse(routed.content[0].text);
  assert.equal(routedPayload.upstream, 'B');
  assert.equal(routedPayload.args.q, '登录流程');
  assert.equal(upB.calls.length, 1);
  assert.equal(upA.calls.length, 0);

  // 4) 不存在的图谱 → isError + 候选清单（含用途），模型据此自我纠正
  const unknown = await client.callTool({ name: 'query', arguments: { repo: 'nope', q: 'x' } });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /没有名为「nope」/);
  assert.match(unknown.content[0].text, /主分支，查线上问题/);

  // 5) 未启动的图谱 → 明确说"查不了"，不是沉默或乱路由
  const stopped = await client.callTool({ name: 'query', arguments: { repo: 'idle-graph', q: 'x' } });
  assert.equal(stopped.isError, true);
  assert.match(stopped.content[0].text, /未运行/);
  assert.equal(upA.calls.length, 0);
  assert.equal(upB.calls.length, 1);

  // 6) list_repos：机读清单同样带 scene / 落后标记所需字段
  const repos = JSON.parse((await client.callTool({ name: 'list_repos', arguments: {} })).content[0].text);
  assert.equal(repos.repositories.length, 3);
  const oneFive = repos.repositories.find((r) => r.name === 'agent-builder-1.5');
  assert.equal(oneFive.scene, '1.5 版本客户问题');
  assert.equal(oneFive.lastCommit, '1234567890');
});

test('HTTP /health 不带鉴权也能探（供平台就绪判断）', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-gateway-health-'));
  const catalogPath = path.join(tmp, 'catalog.json');
  fs.writeFileSync(catalogPath, JSON.stringify({ graphs: [] }), 'utf8');
  const gw = await runHttp({ port: 0, host: '127.0.0.1', mcpAuthToken: 'secret', catalogPath });
  t.after(async () => {
    await new Promise((r) => gw.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const res = await fetch(`http://127.0.0.1:${gw.address().port}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.graphs, 0);
});
