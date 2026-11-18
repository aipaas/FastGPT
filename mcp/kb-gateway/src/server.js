'use strict';

/**
 * 代码图谱统一网关（kb-gateway）。
 *
 * 背景：平台每个开了 MCP 的仓库都会拉起一个独立 gitnexus 网关，客户端要逐个配置，
 * 而 gitnexus 每个网关暴露的工具名/描述完全一样——Claude 只能靠 mcpServers 的 key 猜
 * 哪个是哪个版本。本服务把全部图谱并到**一个** MCP 入口，并提供 list_graphs 让模型
 * 先看清单（名字/分支/图谱版本/用途说明）再带 repo 参数调用。
 *
 * 三条不变量：
 *  1. 工具清单**不手抄**：启动/首次请求时从一个运行中的上游网关拉 tools/list 镜像，
 *     gitnexus 升级后新增/改名的工具自动跟上；
 *  2. 路由**永不错配**：带 repo 的调用只发往该 repo 自己的网关；repo 缺失/不存在/目标
 *     网关没起时直接报错并把候选（含用途说明）回给模型，由它纠正——绝不静默回落默认值；
 *  3. 只读：本服务不提供任何写操作，写场景说明走平台界面。
 *
 * 清单来自平台写的 catalog.json（每次请求按 mtime 热读），所以编辑场景说明、启停网关、
 * 重建索引都不用重启本进程。
 */

import fs from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const VERSION = '1.0.0';
const MIRROR_TTL_MS = 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 120 * 1000;

const text = (payload, isError = false) => ({
  content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

// ── 清单 ──────────────────────────────────────────────────────────────────

function readCatalog(path) {
  const stat = fs.statSync(path);
  if (catalogCache.path === path && stat.mtimeMs === catalogCache.mtimeMs) return catalogCache.value;
  const value = JSON.parse(fs.readFileSync(path, 'utf8'));
  catalogCache = { path, mtimeMs: stat.mtimeMs, value };
  return value;
}

let catalogCache = { path: null, mtimeMs: -1, value: { graphs: [] } };

const graphsOf = (catalog) => (Array.isArray(catalog?.graphs) ? catalog.graphs : []);
const isRunning = (g) => g && g.status === 'running' && g.url;
const runningGraphs = (catalog) => graphsOf(catalog).filter(isRunning);

function shortCommit(c) {
  return String(c || '').slice(0, 9);
}

/** 一行图谱摘要：模型选版本就靠这些字段（scene 是平台里人工写的用途说明） */
function graphLine(g) {
  const bits = [
    `- ${g.name}`,
    g.branch ? `分支 ${g.branch}` : '',
    g.indexed_commit ? `图谱版本 ${shortCommit(g.indexed_commit)}` : '',
    g.head_commit && g.indexed_commit && !String(g.indexed_commit).startsWith(g.head_commit)
      ? `⚠ 落后于 HEAD ${g.head_commit}` : '',
    g.indexed_at ? `索引时间 ${g.indexed_at}` : '',
    g.snapshot === false ? '（构建槽，重建索引期间会暂停）' : '',
    g.status === 'running' ? '' : '（网关未运行，暂时不可查）',
  ].filter(Boolean);
  const scene = String(g.scene || '').trim();
  return `${bits.join(' | ')}${scene ? `\n  用途：${scene}` : ''}`;
}

function graphTable(catalog) {
  const graphs = graphsOf(catalog);
  if (!graphs.length) {
    return '当前没有任何已索引的代码图谱。请先到平台的「代码知识库」里建任务并完成索引。';
  }
  return [
    `可用代码图谱 ${graphs.length} 个（调用其它工具时用 repo 参数填 name）：`,
    ...graphs.map(graphLine),
    '',
    '选择方法：按用途说明与版本/分支匹配；拿不准就先问使用者，不要默认用第一个。',
  ].join('\n');
}

/** 平台侧候选清单：出错时回给模型，它据此重选 */
function candidates(catalog) {
  return graphsOf(catalog).map((g) => ({
    name: g.name,
    branch: g.branch || '',
    indexed_commit: shortCommit(g.indexed_commit),
    scene: g.scene || '',
    status: g.status || 'stopped',
  }));
}

// ── 上游 gitnexus 网关 ────────────────────────────────────────────────────

async function withUpstream(graph, fn) {
  const headers = graph.token ? { authorization: `Bearer ${graph.token}` } : {};
  const transport = new StreamableHTTPClientTransport(new URL(graph.url), {
    requestInit: { headers },
  });
  const client = new Client({ name: 'kb-gateway', version: VERSION }, { capabilities: {} });
  const timer = setTimeout(() => { try { client.close(); } catch { /* ignore */ } }, UPSTREAM_TIMEOUT_MS);
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    clearTimeout(timer);
    try { await client.close(); } catch { /* 上游断开不影响本次结果 */ }
  }
}

const mirrorCache = { url: '', at: 0, tools: [] };

/**
 * 工具清单镜像：任取一个运行中的上游拉一次，缓存 60s。
 *
 * 镜像的是**工具定义**，不是调用通道——每个调用仍按 repo 路由到对应网关，
 * 所以镜像来源与真正执行者可以是不同仓（工具集本来就一样）。
 */
async function mirrorTools(catalog, { force = false } = {}) {
  const candidatesList = runningGraphs(catalog);
  if (!candidatesList.length) return [];
  const src = candidatesList[0];
  if (!force && mirrorCache.url === src.url && Date.now() - mirrorCache.at < MIRROR_TTL_MS) {
    return mirrorCache.tools;
  }
  try {
    const res = await withUpstream(src, (client) => client.listTools());
    const tools = Array.isArray(res?.tools) ? res.tools : [];
    mirrorCache.url = src.url;
    mirrorCache.at = Date.now();
    mirrorCache.tools = tools;
    process.stderr.write(`[kb-gateway] 工具清单镜像更新：${tools.length} 个（源 ${src.name}）\n`);
    return tools;
  } catch (err) {
    process.stderr.write(`[kb-gateway] 拉取上游工具清单失败（${src.name}）：${err.message}\n`);
    // 有旧缓存就继续用：上游一时抖动不该让整个入口不可用
    return mirrorCache.tools;
  }
}

// ── 本地工具 ──────────────────────────────────────────────────────────────

const LIST_GRAPHS_TOOL = {
  name: 'list_graphs',
  title: '列出全部代码图谱（名字/分支/图谱版本/用途）',
  description: [
    '列出平台已索引的全部代码图谱，每个含：name（后续调用填进 repo 参数）、分支、图谱版本 commit、索引时间、是否落后于 HEAD、网关是否在运行，以及人工维护的「用途」说明。',
    '**在调用任何代码图谱工具（query / context / impact / explain / trace 等）之前，必须先调用本工具**，按用途说明与版本/分支选定一个 name；不确定时把清单交给使用者选。',
    '本工具只读，不产生任何副作用。',
  ].join('\n'),
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
};

const LIST_REPOS_TOOL = {
  name: 'list_repos',
  title: '列出全部代码图谱（合并视图）',
  description: '列出本网关聚合的全部代码图谱，等价于 list_graphs 的机读版本（保持与 gitnexus 原生 list_repos 的习惯一致）。repo 参数取这里的 name。',
  inputSchema: {
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, description: '最多返回多少个（默认全部）' },
      offset: { type: 'integer', minimum: 0, description: '跳过多少个（默认 0）' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};

/** 为镜像工具补一句「repo 取 list_graphs 的 name」，其它字段一律照抄上游 */
function decorate(tool) {
  const input = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const props = input.properties && typeof input.properties === 'object' ? { ...input.properties } : {};
  if (input.properties && typeof input.properties === 'object') {
    props.repo = {
      type: 'string',
      description: '要查询的代码图谱 name（取 list_graphs 返回的 name；跨库组用 @组名）。本网关要求显式指定，不要省略。',
    };
  }
  return {
    ...tool,
    description: `${tool.description || ''}\n\n【统一网关】repo 必须是 list_graphs 返回的 name；不确定就先调用 list_graphs。`.trim(),
    inputSchema: { ...input, properties: props },
  };
}

// ── 路由 ──────────────────────────────────────────────────────────────────

function pickGraph(catalog, args) {
  const graphs = graphsOf(catalog);
  const repo = typeof args?.repo === 'string' ? args.repo.trim() : '';
  if (repo.startsWith('@')) {
    // 跨库组的工具（group_query / group_impact / trace …）：组注册表在平台共享 HOME 里，
    // 任一运行中的网关都能访问，取第一个即可
    const first = runningGraphs(catalog)[0];
    return first
      ? { graph: first, forwarded: args }
      : { error: `跨库组查询不可用：没有任何图谱网关在运行。\n\n${graphTable(catalog)}` };
  }
  if (!repo) {
    // 哪怕清单里只有一个在跑的图谱也不猜：模型该显式说清查哪一版，
    // "反正只有一个就给它"在图谱增减/重启的瞬间会把 A 版本的结果当成 B 版本。
    return {
      error: `未指定 repo：本网关聚合了 ${graphs.length} 个图谱，必须显式选择。\n\n${graphTable(catalog)}`,
    };
  }
  const hit = graphs.find((g) => String(g.name).toLowerCase() === repo.toLowerCase())
    || graphs.find((g) => g.server_key && g.server_key === repo);
  if (!hit) {
    return {
      error: `没有名为「${repo}」的图谱。可用候选：${graphs.map((g) => g.name).join('、') || '（无）'}\n\n${graphTable(catalog)}`,
    };
  }
  if (!isRunning(hit)) {
    return {
      error: `图谱「${hit.name}」的网关未运行，暂时无法查询。请到平台「代码知识库 → MCP接入」启动它，或改用其它图谱。\n\n${graphTable(catalog)}`,
    };
  }
  return { graph: hit, forwarded: { ...args, repo: hit.name } };
}

// ── 服务器 ────────────────────────────────────────────────────────────────

function buildServer({ catalogPath }) {
  const server = new Server(
    { name: 'gitnexus-all', version: VERSION },
    {
      capabilities: { tools: {} },
      instructions: [
        '本服务是平台全部代码图谱的统一入口，一个连接即可查询所有仓库/版本的图谱。',
        '调用顺序：先 list_graphs 查看图谱清单（名字、分支、图谱版本、用途说明），选定 name；再把该 name 填进目标工具的 repo 参数。',
        'repo 必填：省略、写错或选中未运行的图谱，工具会返回可用候选清单——按提示重选，不要猜。',
        '只读：本服务不提供任何写操作。',
      ].join('\n'),
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const catalog = readCatalog(catalogPath);
    // 上游自己也暴露 list_repos（gitnexus 原生工具）：同名会撞车，客户端工具表里
    // 出现两条同名字段没人知道该用哪条。统一网关的合并版列表覆盖它，故本地工具优先。
    const local = new Map([[LIST_GRAPHS_TOOL.name, LIST_GRAPHS_TOOL], [LIST_REPOS_TOOL.name, LIST_REPOS_TOOL]]);
    const merged = new Map(local);
    for (const tool of await mirrorTools(catalog)) {
      if (!tool?.name || merged.has(tool.name)) continue;
      merged.set(tool.name, decorate(tool));
    }
    return { tools: [...merged.values()] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params?.name;
    const args = req.params?.arguments || {};
    let catalog;
    try {
      catalog = readCatalog(catalogPath);
    } catch (err) {
      return text(`读取图谱清单失败（平台还没生成 catalog.json？）：${err.message}`, true);
    }

    if (name === 'list_graphs') return text(graphTable(catalog));
    if (name === 'list_repos') {
      const offset = Math.max(0, Number(args.offset) || 0);
      const limit = Number(args.limit) > 0 ? Number(args.limit) : undefined;
      const all = graphsOf(catalog).map((g) => ({
        name: g.name,
        branch: g.branch || '',
        scene: g.scene || '',
        indexedAt: g.indexed_at || '',
        lastCommit: g.indexed_commit || '',
        headCommit: g.head_commit || '',
        status: g.status || 'stopped',
        snapshot: g.snapshot !== false,
      }));
      const page = all.slice(offset, limit ? offset + limit : undefined);
      return text({ repositories: page, pagination: { total: all.length, offset, returned: page.length } });
    }

    const picked = pickGraph(catalog, args);
    if (picked.error) return text(picked.error, true);

    try {
      const result = await withUpstream(picked.graph, (client) =>
        client.callTool({ name, arguments: picked.forwarded }));
      return result;
    } catch (err) {
      // 上游可能刚重启（快照切换会重拉网关）：刷一次清单再试一次
      let retryGraph = picked.graph;
      try {
        const fresh = readCatalog(catalogPath);
        retryGraph = graphsOf(fresh).find((g) => g.name === picked.graph.name) || picked.graph;
      } catch { /* 沿用旧清单 */ }
      if (retryGraph !== picked.graph && isRunning(retryGraph)) {
        try {
          const result = await withUpstream(retryGraph, (client) =>
            client.callTool({ name, arguments: { ...args, repo: retryGraph.name } }));
          return result;
        } catch { /* 落到下面的报错 */ }
      }
      return text(
        `调用图谱「${picked.graph.name}」失败：${err.message}\n`
        + `该网关可能刚重启或已停止。可先调用 list_graphs 确认状态后重试。`,
        true,
      );
    }
  });

  return server;
}

// ── 传输层 ────────────────────────────────────────────────────────────────

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 8 * 1024 * 1024) { reject(new Error('request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function makeAuthGuard({ mcpAuthToken, authFile, host }) {
  if (!authFile && !mcpAuthToken) {
    if (host && host !== '127.0.0.1' && host !== 'localhost') {
      throw new Error('监听非回环地址却未配置令牌：请传 --mcp-auth-token 或 --mcp-auth-file');
    }
    return null;
  }

  // 兼容两种头：Authorization: Bearer <token>（与各仓网关一致）与 X-MCP-Auth
  const presented = (headers) => [
    String(headers.authorization || '').replace(/^Bearer\s+/i, '').trim(),
    String(headers['x-mcp-auth'] || '').trim(),
  ].filter(Boolean);

  if (!authFile) return (headers) => presented(headers).includes(mcpAuthToken);

  let cache = { mtimeMs: -1, value: '' };
  const read = () => {
    const stat = fs.statSync(authFile);
    if (stat.mtimeMs !== cache.mtimeMs) {
      cache = { mtimeMs: stat.mtimeMs, value: fs.readFileSync(authFile, 'utf8').trim() };
    }
    return cache.value;
  };
  if (!read()) throw new Error(`--mcp-auth-file 内容为空：${authFile}`);
  return (headers) => {
    try {
      const want = read();
      return presented(headers).includes(want);
    } catch {
      return false;
    }
  };
}

async function runHttp({ port, host, mcpAuthToken, authFile, catalogPath }) {
  const authGuard = makeAuthGuard({ mcpAuthToken, authFile, host });
  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname === '/health') {
      let summary = { graphs: 0, running: 0, generated_at: '' };
      try {
        const catalog = readCatalog(catalogPath);
        summary = {
          graphs: graphsOf(catalog).length,
          running: runningGraphs(catalog).length,
          generated_at: catalog.generated_at || '',
        };
      } catch { /* 未生成清单也回 200：进程本身是健康的 */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...summary, mirror_tools: mirrorCache.tools.length }));
      return;
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'not found' }));
      return;
    }
    if (authGuard && !authGuard(req.headers)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, stage: 'auth', error: '缺少或错误的 Authorization / X-MCP-Auth' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ ok: false, error: 'stateless mode: only POST /mcp' }));
      return;
    }

    const server = buildServer({ catalogPath });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    let body;
    try {
      body = JSON.parse(await readBody(req) || '{}');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'invalid JSON' }, id: null }));
      return;
    }
    await transport.handleRequest(req, res, body);
  });

  await new Promise((resolve) => httpServer.listen(port, host, resolve));
  process.stderr.write(
    `[kb-gateway] http ready on http://${host}:${port}/mcp `
    + `(catalog: ${catalogPath}, auth: ${authFile ? 'file' : (mcpAuthToken ? 'token' : 'off')})\n`);
  return httpServer;
}

function parseArgs(argv) {
  const out = {
    http: false,
    port: 4900,
    host: '127.0.0.1',
    catalogPath: process.env.KB_GATEWAY_CATALOG || '',
    mcpAuthToken: process.env.KB_GATEWAY_AUTH_TOKEN || null,
    authFile: process.env.KB_GATEWAY_AUTH_FILE || null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--http') out.http = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--catalog') out.catalogPath = argv[++i];
    else if (a === '--mcp-auth-token') out.mcpAuthToken = argv[++i];
    else if (a === '--mcp-auth-file') out.authFile = argv[++i];
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.catalogPath) {
    process.stderr.write('[kb-gateway] 缺少 --catalog <path>（平台生成的图谱清单 JSON）\n');
    process.exit(2);
  }
  if (!opts.http) {
    process.stderr.write('[kb-gateway] 仅支持 --http（统一网关由平台托管，不提供 stdio 模式）\n');
    process.exit(2);
  }
  await runHttp(opts);
}

export { buildServer, graphTable, pickGraph, decorate, runHttp };
