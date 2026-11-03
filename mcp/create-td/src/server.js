'use strict';

import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

import { ATTACHMENT, DOC_DEFAULTS, LIMITS } from './config.js';
import { STAGE, fail, toEnvelope } from './errors.js';
import { fingerprint, validateParams } from './util.js';
import { openConnection, tcpProbe, closeConnection } from './ssh.js';
import { createSession, getSession, closeSession, sessionStats } from './session.js';
import { put, putWithId, get, update, stats as storeStats } from './store.js';
import { resolveActor } from './tdAuth.js';
import { collectEvidence, runRecipe, summarizeEvidence } from './evidence.js';
import { buildDraft, renderEvidenceComment } from './draft.js';
import { createApi } from './td.js';
import { getRecipe, assertReadonlyCorpus, INSPECT_OPS, LOG_OPS, opsCatalog } from './recipes/index.js';

/**
 * MCP 入口：6 个工具，薄壳。
 *
 * 全部判断都在 src/ 的纯函数里，这一层只做三件事：
 * 鉴权（token → actor 指纹，fail-closed）、取凭据（每次调用自带，不落盘）、转发。
 *
 * 「不可逆」只有一处——td_submit_defect。它要求服务端已登记的 draft_id，
 * 所以 MCP 协议没有"人工确认"这件事就不再是问题：确认发生在 draft 与 submit 之间。
 */

// 出厂默认密码仅供内网平台环境开箱即用；环境改过密码就必须显式传
const SSH_PASSWORD_FALLBACK = process.env.CTD_SSH_PASSWORD || DOC_DEFAULTS.sshPassword;
const DEFAULT_SSH_PORT = Number(process.env.CTD_SSH_PORT || DOC_DEFAULTS.sshPort);

const textResult = (payload, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

/** 任何异常都转成带 stage 的信封；agent 靠 stage 决定下一步，而不是靠字符串猜 */
async function guard(fn) {
  try {
    return textResult(await fn());
  } catch (err) {
    return textResult(toEnvelope(err), true);
  }
}

/** token 来源：优先传输层头（HTTP 挂载），其次每次调用的参数（stdio / 本地） */
function resolveToken(args, extra) {
  const headers = extra?.requestInfo?.headers || {};
  const auth = headers.authorization || headers.Authorization;
  if (auth) return String(auth).replace(/^Bearer\s+/i, '').trim();
  const alt = headers['x-td-token'] || headers['X-TD-Token'];
  if (alt) return String(alt).trim();
  return String(args?.token || '').trim();
}

async function actorOf(args, extra) {
  const token = resolveToken(args, extra);
  const actor = await resolveActor(token);
  return { token, actor, subject: actor.fingerprint || fingerprint(token) };
}

/** 建连：先 TCP 预检（把"网络不通"和"账号不对"分开），再 SSH 握手 */
async function openTarget({ host, ssh_port, ssh_user, ssh_password }) {
  const target = {
    host,
    port: Number(ssh_port || DEFAULT_SSH_PORT),
    user: ssh_user || DOC_DEFAULTS.sshUser,
  };
  await tcpProbe(target.host, target.port);
  const conn = await openConnection({
    host: target.host,
    port: target.port,
    username: target.user,
    password: ssh_password || SSH_PASSWORD_FALLBACK,
  });
  return { conn, target };
}

/** 单条配方 → 一句话摘要（让 agent 不用读全量 JSON 就知道拿到了什么） */
function summarizeOp(recipeId, parsed) {
  if (recipeId === 'env.pods') {
    return {
      components: (parsed.components || []).length,
      prod: (parsed.components || []).filter((c) => c.kind !== '依赖').length,
      pods: (parsed.pods || []).length,
      namespaces: parsed.namespaces || [],
    };
  }
  if (recipeId === 'env.events') return { total: parsed.total, returned: (parsed.events || []).length };
  if (recipeId.startsWith('env.logs')) return { matched: parsed.matched, scanned: parsed.scanned, truncated: parsed.truncated };
  if (recipeId === 'env.version') return parsed.platform || { platform: null };
  if (recipeId === 'env.http.local') return { status: parsed.status, ok: parsed.ok };
  return { truncated: Boolean(parsed.truncated) };
}

// ── 工具定义 ──────────────────────────────────────────────────────────────
/**
 * 常驻指令：随 initialize 下发，客户端每次连上本服务都会拿到。
 *
 * 代码索引定位的要求必须写在这里（而不是只写在一次性的接入话术里）：
 * 否则新会话、换客户端、隔一周再提单，就没任何人提醒 agent 去查代码。
 */
const SERVER_INSTRUCTIONS = [
  '本服务把「环境取证 + TD 建单」拆成固定工具；命令都是服务端预置的只读配方，不要自己拼 shell。',
  '标准顺序：td_env_probe（取证）→ td_env_inspect / td_env_logs（补证据）→ td_draft_defect（出稿）→ 给使用者确认 → td_submit_defect（唯一不可逆）→ td_env_close。',
  '缺陷标题必须标清表面：页面/交互问题用【UI】，API/后端返回问题用【接口】；调用 td_draft_defect 时传 surface="UI" 或 surface="接口"，没传会按现象推断并在预览里提示。',
  '操作步骤必须按页面实际操作路径逐条填写（菜单 → 页签 → 按钮 → 弹窗），不要写「进入相关页面」这类泛化步骤；本服务不推断页面路径，没给 steps 直接拦下。',
  'Pod 镜像版本属于环境信息：服务端会把平台版本与各组件完整镜像写入建单后的「自动取证摘要」评论，缺陷正文只留一句指向评论，不重复镜像清单。',
  '归属判定由服务端按可疑代码路径自动完成：全部落在 FastGPT/ 子模块=FastGPT 开源问题（TD FastgptBug=是）；同时涉及 FastGPT/ 与 projects/=适配问题（FastgptBug=否）；全部在 projects/=纯自研问题（FastgptBug=否）。可疑代码位置来自 rca_basis.files，所以做代码级定位时不要漏填。',
  '服务端会读 FastGPT 子模块指针/版本，并按每个嫌疑文件取 git 最近提交作者，再用邮箱/姓名匹配 TD 用户目录，给出可直接指派的「直接关系人」；只做建议，不自动改 assigner。',
  '严重性按《深信服P0-P4定级标准V3.2》：P0 事故、P1 严重、P2 重大、P3 一般、P4 轻微；拿不准时宁可按低级别并让使用者复核。',
  '代码级根因定位不在本服务里做，但本服务会拦：td_draft_defect 未带 localize 表态直接返回 blocked+next=ask_user，必须先问使用者“这一单要不要做代码级定位”再重调。',
  '答“要定位”：先用本机挂的代码索引 MCP（gitnexus-*）的只读工具（query / context / impact）查平台同步下来的最新代码，再带 localize="done" + rca + rca_basis={indexed_commit, files}；依据不齐本服务不放行。',
  '答“不定位”或本机没挂索引、版本对不上查不动：带 localize="skip" 且 rca 留空，缺陷正文会写明「未做代码级定位」，不要把推测当根因。',
  '建单用的 Authorization 是调用者本人的 IPD token（IPD 左下角头像 → 个人设置 → token）；TD 上的创建人就是这个 token 的账号。',
].join('\n');

function buildServer() {
  assertReadonlyCorpus();
  const server = new McpServer({ name: 'create-td-mcp', version: '0.5.0' }, { instructions: SERVER_INSTRUCTIONS });

  // 1) 取证入口：一次调用完成 连接 + 平台版本 + 全命名空间 Pod 镜像
  server.registerTool('td_env_probe', {
    title: '连接目标环境并采集结构化版本证据',
    description: [
      '建立 SSH 会话（后续 inspect/logs 复用），并采集：平台发布版本、补丁号、全命名空间 Pod 镜像（镜像地址/tag/digest/版本/commit/部署时间/重启次数）。',
      '同时完成连通性与权限检查：网络不可达返回 stage=conn，账号密码错返回 stage=auth_ssh，主机没有 kubectl 返回 stage=kubectl。',
      '调用方只需给 host；其余默认值：ssh_port=22345（普通 Linux 主机为 22）、ssh_user=root、ssh_password=平台出厂密码（环境已改密则显式传）。',
      '鉴权：Authorization: Bearer <你自己的 IPD token>（stdio 场景可改用参数 token；IPD 左下角头像 → 个人设置 → token）。token 只用于确认"以谁的身份建单"，不落盘、不缓存。',
      '只读：只执行固定的版本文件读取与 kubectl get，不做任何写操作。',
    ].join('\n'),
    inputSchema: {
      host: z.string().describe('目标主机 IP 或主机名（必填，每次都要给）'),
      ssh_port: z.number().int().min(1).max(65535).optional().describe(`SSH 端口，默认 ${DEFAULT_SSH_PORT}`),
      ssh_user: z.string().optional().describe(`SSH 用户，默认 ${DOC_DEFAULTS.sshUser}`),
      ssh_password: z.string().optional().describe('SSH 密码；不传则用平台出厂默认密码（环境改密时必须传）'),
      version: z.string().optional().describe('发现版本（如 1.6.0 / 2026-09-30-v1.6.0）：与实测版本比对，并作为后续出草案时匹配计划版本的默认值；这里给一次即可'),
      kubectl_context: z.string().optional().describe('kubectl context（多集群时指定，默认当前 context）'),
      token: z.string().optional().describe('IPD token（仅 stdio/本地直连时用；HTTP 挂载请走 Authorization 头）'),
    },
  }, (args, extra) => guard(async () => {
    const { actor, subject } = await actorOf(args, extra);
    const { conn, target } = await openTarget(args);
    try {
      const evidence = await collectEvidence({ conn, target, declaredVersion: args.version });
      // 单一身份：value 自带的 evidence_id 就是存储键。用 put() 登记会让 store 另造一个键，
      // 而 draft 绑的是 value 里那个 id、submit 再拿它去查表 → 必然 EVIDENCE_EXPIRED。
      const evidenceId = evidence.evidence_id;
      putWithId('evidence', evidenceId, subject, evidence, LIMITS.evidenceTtlMs);
      const sessionId = createSession({ subject, target, conn });
      return {
        ok: true,
        stage: 'evidence',
        actor,
        session_id: sessionId,
        ...summarizeEvidence(evidence),
        next: '用 td_env_inspect / td_env_logs 补充证据；确认后调 td_draft_defect 出草案（计划版本需唯一确定，否则会返回候选待选）',
      };
    } catch (err) {
      closeConnection(conn);
      throw err;
    }
  }));

  // 2) 只读巡检：op 枚举来自配方表
  server.registerTool('td_env_inspect', {
    title: '在目标环境执行只读巡检（Pod/节点/事件/对象/文件/磁盘/端口）',
    description: [
      '命令是服务端预置的固定配方（可在 git 里评审），你只需选 op 并填参数——不要自己拼 shell。',
      '全部只读：只有 kubectl get/describe、ls/cat/head、df/ss/ps、curl 本机回环 GET。',
      '返回值含 obs_id（可在草稿里引用）与解析后的结构化结果。',
      '',
      opsCatalog(INSPECT_OPS),
    ].join('\n'),
    inputSchema: {
      session_id: z.string().describe('td_env_probe 返回的 session_id'),
      op: z.enum([...INSPECT_OPS]).describe('要执行的只读动作'),
      kubectl_context: z.string().optional(),
      namespace: z.string().optional().describe('命名空间（env.pods 不需要）'),
      pod: z.string().optional().describe('Pod 名（env.pod.describe / env.logs.pod 需要）'),
      container: z.string().optional().describe('容器名（多容器 Pod 时指定）'),
      kind: z.string().optional().describe('K8s 资源类型（env.k8s.get，Secret 不可读）'),
      name: z.string().optional().describe('资源名（env.k8s.get）'),
      path: z.string().optional().describe('文件路径（env.file.read，仅 /sf/data/local/ 与 /etc/os-release）或 HTTP 路径（env.http.local）'),
      port: z.number().int().min(1).max(65535).optional().describe('本机端口（env.http.local）'),
      since: z.string().optional().describe('时间窗口，如 10m / 1h'),
      tail: z.number().int().min(1).max(1000).optional(),
      token: z.string().optional(),
    },
  }, (args, extra) => guard(async () => {
    const { actor, subject } = await actorOf(args, extra);
    const rec = getSession(args.session_id, subject);
    const recipe = getRecipe(args.op);
    if (!recipe || recipe.tool !== 'inspect') {
      throw fail(STAGE.PARAMS, 'OP_NOT_ALLOWED', `op 不在此工具支持范围内：${args.op}`, { allowed: INSPECT_OPS });
    }
    const params = validateParams(recipe.params || {}, args);
    const run = await runRecipe(rec.conn, recipe, params);
    const obsId = put('obs', subject, { op: recipe.id, cmd: run.cmd, result: run.parsed, at: new Date().toISOString() }, LIMITS.observationTtlMs);
    return {
      ok: true,
      stage: 'inspect',
      actor,
      op: recipe.id,
      obs_id: obsId,
      summary: summarizeOp(recipe.id, run.parsed),
      truncated: run.truncated || Boolean(run.parsed?.truncated),
      result: run.parsed,
      readonly: true,
    };
  }));

  // 3) 日志：单独一个工具，因为它是"看日志"这个动作直给的入口
  server.registerTool('td_env_logs', {
    title: '读取 Pod 日志或主机 systemd 日志（结构化 + 本地过滤）',
    description: [
      '远端只跑固定的 kubectl logs / journalctl；grep 与 level 在服务端本地过滤，不会拼进 shell。',
      '返回结构化行（ts / level / msg，已脱敏）。默认取最近 10 分钟、最多 200 行。',
      '',
      opsCatalog(LOG_OPS),
    ].join('\n'),
    inputSchema: {
      session_id: z.string().describe('td_env_probe 返回的 session_id'),
      op: z.enum([...LOG_OPS]).describe('日志来源：Pod 或主机 systemd'),
      namespace: z.string().optional(),
      pod: z.string().optional(),
      container: z.string().optional(),
      unit: z.string().optional().describe('systemd unit（env.logs.node 必填）'),
      since: z.string().optional().describe('时间窗口，默认 10m'),
      tail: z.number().int().min(1).max(1000).optional().describe('最多取/返回多少行，默认 200'),
      grep: z.string().optional().describe('本地正则过滤（不入远端命令）'),
      level: z.enum(['ERROR', 'WARN', 'INFO', 'DEBUG', 'FATAL', 'TRACE', 'PANIC']).optional(),
      token: z.string().optional(),
    },
  }, (args, extra) => guard(async () => {
    const { actor, subject } = await actorOf(args, extra);
    const rec = getSession(args.session_id, subject);
    const recipe = getRecipe(args.op);
    if (!recipe || recipe.tool !== 'logs') {
      throw fail(STAGE.PARAMS, 'OP_NOT_ALLOWED', `op 不在此工具支持范围内：${args.op}`, { allowed: LOG_OPS });
    }
    const params = validateParams(recipe.params || {}, args);
    const run = await runRecipe(rec.conn, recipe, params);
    const obsId = put('obs', subject, { op: recipe.id, cmd: run.cmd, result: run.parsed, at: new Date().toISOString() }, LIMITS.observationTtlMs);
    return {
      ok: true,
      stage: 'logs',
      actor,
      op: recipe.id,
      obs_id: obsId,
      summary: summarizeOp(recipe.id, run.parsed),
      hint: run.parsed?.hint,
      lines: run.parsed?.lines || [],
      readonly: true,
    };
  }));

  // 4) 出草案：无副作用，可反复重算
  server.registerTool('td_draft_defect', {
    title: '生成 TD 缺陷草案（不提交）',
    description: [
      '把证据 + 现象汇总成一份可提交的 TD 草案，返回 draft_id、逐字段取值、置信度、未确定字段与 Markdown 预览。',
      '这一步不会在 TD 上创建任何东西。请把 preview_markdown 给使用者确认后再调 td_submit_defect。',
      '**操作步骤必须来自真实页面路径**：steps 按「菜单 → 页签 → 按钮 → 弹窗」逐步填写，每一步都能在页面上找到；没给 steps 返回 blocked=true + need=steps，不产生 draft_id。服务端不再按关键词推断步骤。',
      '**缺陷标题必须标清表面**：页面/交互问题用【UI】，API/后端返回问题用【接口】；surface="UI" 或 surface="接口" 会作为标题前缀，标题示例「【UI】【系统配置】模型列表默认排序把旧版本排在最前」。',
      '**严重性按《深信服P0-P4定级标准V3.2》**：P0 事故（经济损失/监管/媒体舆情/批量共性）、P1 严重（核心/生产大范围中断、数据丢失）、P2 重大（局部/少量影响）、P3 一般（轻微影响/展示交互）、P4 轻微（UI 展示/文案/咨询建议）。',
      '**Pod 镜像版本不进正文**：平台版本与各组件完整镜像会在提交后写入「自动取证摘要」评论的【环境版本】段，正文只留一句指向评论。',
      '**本工具会先拦一道定位表态**：没带 localize 时返回 blocked=true + need=localize + next=ask_user，不产生 draft_id。必须先把「这一单要不要做代码级根因定位」问使用者，再带答案重调。',
      'localize="done"（要定位）：先用本机挂的代码索引 MCP（gitnexus-*）的只读工具 query / context / impact 查平台同步下来的最新代码，然后必须同时给 rca 与 rca_basis={indexed_commit, files}——indexed_commit 用索引返回的那个 commit 原样填，files 填你实际查过的仓库内路径；依据不齐返回 blocked + need=rca_basis。',
      'localize="skip"（不定位）：不要给 rca，缺陷正文【备注】会写明「未做代码级定位」；本机没挂索引、或索引分支与环境版本对不上时走这条，不要把推测当根因。',
      '**归属与责任自动判定**：服务端按 rca_basis.files 判断——全部在 FastGPT/ 子模块=FastGPT 开源问题（自动把 TD 字段 FastgptBug 设为「是」）；同时涉及 FastGPT/ 与 projects/=backend/UI 与开源的适配问题（FastgptBug=否）；全部在 projects/=纯自研问题（FastgptBug=否）。可用 code_origin 覆盖判定、用 fastgpt_bug 直接指定是/否。',
      '**功能模块**：模块 id 只从 TD 实时建单视图的可用叶子里取；推断路径对不上时留空并返回 candidates，不再提交一个 TD 上选不到的模块。可用 module 传完整路径、末级名或 TD 模块 id。',
      '**直接关系人**：服务端读 FastGPT 子模块指纹，并按每个嫌疑文件取 git 最近提交作者，用邮箱/姓名匹配 TD 用户目录；结果在 suggested_assigners 与预览里，只做建议、不自动指派（要指派请把名字传给 assigner）。',
      '计划版本（td_v2_version）必须能唯一确定才会出草案：若 version 匹配不到、或没给 version，本工具返回 blocked=true + candidates，不产生 draft_id。',
      '此时把 candidates 列给使用者选，再用 td_version 传回（id 或名称）；确实不挂计划版本时传 td_version="none"。',
      '枚举 id 全部来自 TD 实时接口（建单视图字段选项 + 用户目录）；取不到的字段留空并进 unresolved，不做兜底猜测。',
      '未给 expected 时默认"应与同类功能/历史版本一致"。',
    ].join('\n'),
    inputSchema: {
      evidence_id: z.string().describe('td_env_probe 返回的 evidence_id（证据与草案必须同源）'),
      symptom: z.string().describe('现象原陈述：哪里、什么现象、和什么不一致（标题与实际结果都由它推）'),
      version: z.string().optional().describe('发现版本（只需一个）：产品版本或期望版本，如 1.6.0 / 2026-09-30-v1.6.0；同时用于匹配计划版本'),
      td_version: z.string().optional().describe('计划版本：从上次返回的 candidates 里选（传 id 或名称）；传 "none" 表示不挂计划版本'),
      title: z.string().optional().describe('直接给标题（覆盖自动推断；格式【UI/接口】【模块】现象）。标题必须能看出是页面还是接口问题'),
      expected: z.string().optional().describe('期望结果'),
      actual: z.string().optional().describe('实际结果（默认取 symptom）'),
      steps: z.array(z.string()).optional().describe('复现步骤（必填，缺失会 blocked）：按页面真实操作路径逐步填写，如「工作台 → 模型提供商」「点击右上角『新建』」「填写名称后点击『确定』」；不要写「进入相关页面」这类泛化步骤'),
      severity: z.string().optional().describe('P0-P4（按《深信服P0-P4定级标准V3.2》；覆盖推断；非法值直接报错，不静默回落）'),
      surface: z.enum(['UI', '接口']).optional().describe('缺陷表面：UI=页面/交互问题，接口=API/后端返回问题；会作为标题前缀【UI】/【接口】。不传则按现象推断'),
      module: z.string().optional().describe('功能模块：完整路径、末级模块名或 TD 模块 id 都可以；不传则按现象推断'),
      code_origin: z.enum(['auto', 'fastgpt', 'adapter', 'own']).optional().describe('归属判定覆盖：auto=按可疑文件自动判（默认）；fastgpt=FastGPT 子模块；adapter=本仓与开源的适配；own=纯自研'),
      fastgpt_bug: z.enum(['auto', '是', '否']).optional().describe('TD FastgptBug 字段：auto=按归属自动填（纯 FastGPT 子模块=是，适配/自研=否）；也可显式指定'),
      assigner: z.string().optional().describe('指派对象「姓名+工号」、工号或邮箱；精确匹配不到会留空（suggested_assigners 里会给候选）'),
      env_url: z.string().optional().describe('测试环境访问地址（写进描述【测试环境】段）'),
      env_type: z.string().optional().describe('环境类型：测试/正式/生产/预研，用于严重性加权'),
      rca: z.string().optional().describe('根因结论；只能在 localize="done" 时给，且必须配 rca_basis'),
      localize: z.enum(['done', 'skip']).optional().describe('代码级定位表态（必填一道，不传本工具直接阻塞）：done=已查代码索引并交出依据；skip=使用者确认不定位'),
      rca_basis: z.object({
        indexed_commit: z.string().describe('代码定位所依据的索引 commit（索引 MCP 返回的 indexed_commit 原样填，7-40 位十六进制）'),
        files: z.array(z.string()).min(1).max(20).describe('真的查过的仓库内路径（至少一个）；服务端用这些路径判 FastGPT/本仓归属'),
        owners: z.array(z.object({
          name: z.string().describe('作者/责任人姓名'),
          email: z.string().optional().describe('邮箱（有则优先用它匹配 TD 用户目录）'),
          file: z.string().optional().describe('对应嫌疑文件'),
          commit: z.string().optional(),
          date: z.string().optional(),
        })).max(20).optional().describe('可选：已从索引/评审结果拿到的责任人；不填则由服务端读 git 最近提交作者'),
      }).optional().describe('localize="done" 时必给：根因的代码依据'),
      attach_evidence: z.boolean().optional().describe('提交时是否附带结构化证据 JSON（默认 true）'),
      attachments: z.array(z.object({
        file_name: z.string(),
        content_base64: z.string(),
      })).max(ATTACHMENT.maxCount).optional().describe('额外附件（≤5 个、单个 ≤4MB base64）'),
      token: z.string().optional(),
    },
  }, (args, extra) => guard(async () => {
    const { token, actor, subject } = await actorOf(args, extra);
    const evidence = get('evidence', args.evidence_id, subject);
    const api = createApi({ token });
    const draft = await buildDraft({ subject, actor, evidence, input: args, api });
    if (draft.blocked) {
      // 不是失败：缺一个只能由人拍板的输入（计划版本 / 定位表态）。
      // 阻塞文案（need / message / how_to / next）由 draft 自己带，两个调用方不各自重描一遍。
      const { blocked, ...rest } = draft;
      return { ok: false, blocked: true, stage: 'draft', actor, evidence_id: args.evidence_id, ...rest };
    }
    putWithId('draft', draft.draft_id, subject, draft, LIMITS.draftTtlMs);
    return {
      ok: true,
      stage: 'draft',
      draft_id: draft.draft_id,
      digest: draft.digest,
      actor,
      evidence: draft.evidence_summary,
      summary: draft.summary,
      fields: draft.fields,
      enumerate: draft.enumerate,
      confidence: draft.confidence,
      rules: draft.rules,
      localization: draft.localization,
      attribution: draft.attribution,
      fastgpt_bug: draft.fastgpt_bug,
      suggested_assigners: draft.suggested_assigners,
      unresolved: draft.unresolved,
      warnings: draft.warnings,
      preview_markdown: draft.preview_markdown,
      confirm_hint: '请使用者确认 preview_markdown；确认后调用 td_submit_defect 并传 confirm=true',
    };
  }));

  // 5) 提交：唯一不可逆动作，需要已登记的 draft_id + 显式 confirm
  server.registerTool('td_submit_defect', {
    title: '用使用者本人 token 提交 TD 缺陷（不可逆）',
    description: [
      '以 Authorization 里的 token 身份在 TD 建单，返回单号与链接。TD 上的创建人就是该 token 的账号。',
      '必须显式确认：confirm=true 且传上一步得到的 draft_id；草稿由服务端保管 30 分钟、单次有效。',
      '幂等：同一 draft_id 重复提交不会重复建单，直接返回第一次的单号。',
      '失败语义：附件上传阶段失败 → 不建单（不留半截单，附件保持游离）；建单后写评论失败 → 不重建缺陷，只回 warning。',
    ].join('\n'),
    inputSchema: {
      draft_id: z.string().describe('td_draft_defect 返回的 draft_id'),
      confirm: z.boolean().describe('必须为 true，表示使用者已确认草稿内容'),
      digest: z.string().optional().describe('若提供则校验草稿校验摘要，不一致拒绝提交'),
      comment: z.boolean().optional().describe('建单后是否写一条取证摘要评论（含【环境版本】Pod 镜像信息，默认 true，失败不回滚）'),
      token: z.string().optional(),
    },
  }, (args, extra) => guard(async () => {
    const { token, actor, subject } = await actorOf(args, extra);
    if (args.confirm !== true) {
      throw fail(STAGE.DRAFT, 'CONFIRM_REQUIRED', '拒绝提交：confirm 必须为 true（建单不可逆，需使用者确认后重新调用）');
    }
    const draft = get('draft', args.draft_id, subject);
    if (draft.submitted) {
      return { ok: true, idempotent: true, stage: 'submit', actor, td: draft.submitted };
    }
    if (args.digest && args.digest !== draft.digest) {
      throw fail(STAGE.DRAFT, 'DIGEST_MISMATCH', `草稿摘要不一致（当前 ${draft.digest}），请重新生成草稿`);
    }

    const api = createApi({ token });

    // 附件先传后绑：任何一个失败都不建单
    const uploads = [];
    const files = [];
    if (draft.attach_evidence) {
      const evidence = get('evidence', draft.evidence_id, subject);
      const name = `evidence-${String(draft.target?.host || 'env').replace(/[^\w.-]/g, '_')}-${Date.now()}.json`;
      files.push({ fileName: name, buffer: Buffer.from(JSON.stringify(evidence, null, 2), 'utf8') });
    }
    for (const a of draft.attachments || []) {
      const buffer = Buffer.from(String(a.content_base64 || ''), 'base64');
      if (buffer.length > ATTACHMENT.inlineMaxBytes) {
        throw fail(STAGE.SUBMIT, 'ATTACHMENT_TOO_LARGE', `附件 ${a.file_name} 超过内联上限 ${ATTACHMENT.inlineMaxBytes} 字节`);
      }
      files.push({ fileName: a.file_name, buffer });
    }
    for (const f of files) uploads.push(await api.uploadAttachment(f));

    const created = await api.createDefect(draft.fields, uploads.map((u) => u.id));
    const result = { id: created.id, key: created.key, url: created.url, attachments: uploads.length, at: new Date().toISOString() };
    update('draft', args.draft_id, { submitted: result });

    const warnings = [];
    if (args.comment !== false) {
      try {
        await api.addComment(created.id, renderEvidenceComment(draft, actor, uploads.length));
      } catch (err) {
        // TD 没有回滚接口：评论失败只记账，绝不重建缺陷
        warnings.push(`缺陷已创建，但评论写入失败：${err.message}`);
      }
    }
    update('draft', args.draft_id, { submitted: result, comment_warning: warnings[0] || null });

    return { ok: true, stage: 'submit', actor, td: result, warnings };
  }));

  // 6) 释放会话
  server.registerTool('td_env_close', {
    title: '关闭环境会话',
    description: '释放 td_env_probe 建立的 SSH 连接。空闲 90s 会自动回收，主动关闭更干净。',
    inputSchema: {
      session_id: z.string(),
      token: z.string().optional(),
    },
  }, (args, extra) => guard(async () => {
    const { subject } = await actorOf(args, extra);
    const rec = getSession(args.session_id, subject);
    closeSession(rec.id);
    return { ok: true, stage: 'session', closed: rec.id };
  }));

  return server;
}

// ── 传输层 ────────────────────────────────────────────────────────────────
async function runStdio() {
  const server = buildServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write('[create-td-mcp] stdio ready\n');
}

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

/**
 * 服务级访问令牌闸门。
 *
 * 两种来源：
 *   --mcp-auth-token  值写死在启动参数里（本地/固定部署）
 *   --mcp-auth-file   每次都读文件（平台托管时重置令牌不用重启进程）
 *
 * 给了 file 就必须能读到且非空，否则**启动即失败**——平台部署却因路径写错而裸奔，是最坏的结果。
 * 监听 0.0.0.0 且两种都没配时同样拒绝启动；127.0.0.1 放行（本地调试）。
 */
function makeAuthGuard({ mcpAuthToken, authFile, host }) {
  if (!authFile && !mcpAuthToken) {
    if (host && host !== '127.0.0.1' && host !== 'localhost') {
      throw new Error('监听非回环地址却未配置 X-MCP-Auth 令牌：请传 --mcp-auth-token 或 --mcp-auth-file');
    }
    return null;
  }
  if (!authFile) return (given) => given === mcpAuthToken;

  let cache = { mtimeMs: -1, value: '' };
  const read = () => {
    const stat = fs.statSync(authFile);
    if (stat.mtimeMs !== cache.mtimeMs) {
      cache = { mtimeMs: stat.mtimeMs, value: fs.readFileSync(authFile, 'utf8').trim() };
    }
    return cache.value;
  };
  if (!read()) throw new Error(`--mcp-auth-file 内容为空：${authFile}`);
  return (given) => {
    try { return given === read(); } catch { return false; }
  };
}

/**
 * HTTP 传输（streamable，无状态：每个请求一个 server 实例）。
 *
 * 无状态是有意的：多用户各自带 token，服务端不持有会话态之外的东西；
 * 也避免"某人的连接被另一个人的请求复用"这种最难排查的串号。
 */
async function runHttp({ port, host, mcpAuthToken, authFile }) {
  const authGuard = makeAuthGuard({ mcpAuthToken, authFile, host });
  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, sessions: sessionStats(), store: storeStats() }));
      return;
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'not found' }));
      return;
    }
    if (authGuard && !authGuard(req.headers['x-mcp-auth'] || '')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, stage: 'auth', error: '缺少或错误的 X-MCP-Auth' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ ok: false, error: 'stateless mode: only POST /mcp' }));
      return;
    }

    const server = buildServer();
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
  process.stderr.write(`[create-td-mcp] http ready on http://${host}:${port}/mcp (auth: ${authFile ? 'file' : (mcpAuthToken ? 'token' : 'off')})\n`);
  return httpServer;
}

function parseArgs(argv) {
  const out = {
    http: false,
    port: 3921,
    // 默认只绑回环：要供跨机接入必须显式 --host 0.0.0.0，届时强制要求令牌
    host: '127.0.0.1',
    mcpAuthToken: process.env.CTD_MCP_AUTH_TOKEN || null,
    authFile: process.env.CTD_MCP_AUTH_FILE || null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--http') out.http = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--mcp-auth-token') out.mcpAuthToken = argv[++i];
    else if (a === '--mcp-auth-file') out.authFile = argv[++i];
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.http) await runHttp(opts);
  else await runStdio();
}

export { buildServer };
