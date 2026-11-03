'use strict';

/**
 * 本地命令行壳（可选）：不开 MCP 客户端也能跑通整条链路。
 *
 *   set CTD_TOKEN=<你的 IPD token>
 *   node src/cli.js probe   --host 10.109.96.119 --version 1.6.0
 *   node src/cli.js inspect --session sess_xxx --op env.pods
 *   node src/cli.js draft   --evidence ev_xxx --symptom "..." --version 1.6.0 --localize skip|done \
 *                           --steps "工作台 → 模型提供商||点击右上角「新建」" --surface UI|接口 --severity P0-P4 \
 *                           [--indexed-commit <索引 commit> --files a.js,b.ts] [--td-version 10892|none]
 *                           [--code-origin auto|fastgpt|adapter|own] [--fastgpt-bug auto|是|否] [--owner 姓名/邮箱]
 *   node src/cli.js submit  --draft draft_xxx --confirm
 *
 * 它与 MCP 工具走的是同一批函数——所以这里是"验收测试的入口"，不是第二套逻辑。
 */

import { DOC_DEFAULTS, LIMITS } from './config.js';
import { toEnvelope } from './errors.js';
import { resolveActor } from './tdAuth.js';
import { openConnection, tcpProbe, closeConnection } from './ssh.js';
import { createSession, getSession } from './session.js';
import { putWithId, get, update } from './store.js';
import { collectEvidence, runRecipe, summarizeEvidence } from './evidence.js';
import { getRecipe } from './recipes/index.js';
import { buildDraft, renderEvidenceComment } from './draft.js';
import { createApi } from './td.js';
import { validateParams } from './util.js';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i += 1; }
  }
  return out;
}

const out = (v) => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const token = String(args.token || process.env.CTD_TOKEN || '');
  const needToken = ['probe', 'inspect', 'logs', 'draft', 'submit'];
  if (needToken.includes(cmd) && !token) {
    throw new Error('缺少 token：--token 或环境变量 CTD_TOKEN');
  }
  const actor = needToken.includes(cmd) ? await resolveActor(token) : null;
  const subject = actor?.fingerprint || '';
  const api = needToken.includes(cmd) ? createApi({ token }) : null;

  if (cmd === 'probe') {
    const host = args.host;
    if (!host) throw new Error('--host 必填');
    const target = { host, port: Number(args['ssh-port'] || DOC_DEFAULTS.sshPort), user: args.user || DOC_DEFAULTS.sshUser };
    await tcpProbe(target.host, target.port);
    const conn = await openConnection({ ...target, username: target.user, password: args.password || process.env.CTD_SSH_PASSWORD || DOC_DEFAULTS.sshPassword });
    try {
      const evidence = await collectEvidence({ conn, target, declaredVersion: args.version });
      // 与 server.js 同步的单一身份修法：存储键就是 value 里的 evidence_id（ev_…），
      // 否则草案绑的 id 与提交时查表的 id 分叉，永远 EVIDENCE_EXPIRED。
      const evidenceId = evidence.evidence_id;
      putWithId('evidence', evidenceId, subject, evidence, LIMITS.evidenceTtlMs);
      const sessionId = createSession({ subject, target, conn });
      out({ ok: true, actor, session_id: sessionId, ...summarizeEvidence(evidence) });
    } catch (err) {
      closeConnection(conn);
      throw err;
    }
    return;
  }

  if (cmd === 'inspect' || cmd === 'logs') {
    const rec = getSession(args.session, subject);
    const recipe = getRecipe(args.op);
    if (!recipe) throw new Error(`未知 op：${args.op}`);
    const params = validateParams(recipe.params || {}, args);
    const run = await runRecipe(rec.conn, recipe, params);
    out({ ok: true, op: recipe.id, result: run.parsed });
    return;
  }

  if (cmd === 'draft') {
    const evidence = get('evidence', args.evidence, subject);
    // CLI 的 --td-version 映射到入参 td_version（parseArgs 不做下划线转换）
    const input = {
      ...args,
      // 操作步骤必须来自页面真实路径：CLI 用 || 分隔多步（如 "工作台 → 模型提供商||点击「新建」"）
      steps: args.steps
        ? String(args.steps).split(/\s*\|\|\s*|\r?\n/).map((s) => s.trim()).filter(Boolean)
        : undefined,
      td_version: args.td_version || args['td-version'],
      code_origin: args.code_origin || args['code-origin'],
      fastgpt_bug: args.fastgpt_bug || args['fastgpt-bug'],
      assigner: args.assigner || args.owner,
      // 定位依据：--indexed-commit <索引 commit> --files a.js,b.ts（与 MCP 的 rca_basis 同义）
      rca_basis: args['indexed-commit']
        ? { indexed_commit: args['indexed-commit'], files: String(args.files || '').split(',').map((s) => s.trim()).filter(Boolean) }
        : undefined,
    };
    const draft = await buildDraft({ subject, actor, evidence, input, api });
    if (draft.blocked) {
      // 阻塞原因（计划版本 / 定位表态）由 draft 自带，CLI 不自己猜该怎么提示
      out({ ok: false, ...draft });
      process.exit(3);
    }
    putWithId('draft', draft.draft_id, subject, draft, LIMITS.draftTtlMs);
    out({
      ok: true,
      draft_id: draft.draft_id,
      digest: draft.digest,
      fields: draft.fields,
      attribution: draft.attribution,
      fastgpt_bug: draft.fastgpt_bug,
      suggested_assigners: draft.suggested_assigners,
      preview: draft.preview_markdown,
      warnings: draft.warnings,
      unresolved: draft.unresolved,
    });
    return;
  }

  if (cmd === 'submit') {
    if (args.confirm !== true) throw new Error('必须传 --confirm（建单不可逆）');
    const draft = get('draft', args.draft, subject);
    if (draft.submitted) { out({ ok: true, idempotent: true, td: draft.submitted }); return; }
    const uploads = [];
    if (draft.attach_evidence) {
      const evidence = get('evidence', draft.evidence_id, subject);
      uploads.push(await api.uploadAttachment({
        fileName: `evidence-${draft.target?.host || 'env'}-${Date.now()}.json`,
        buffer: Buffer.from(JSON.stringify(evidence, null, 2), 'utf8'),
      }));
    }
    const created = await api.createDefect(draft.fields, uploads.map((u) => u.id));
    update('draft', args.draft, { submitted: created });
    const warnings = [];
    if (args.comment !== 'false') {
      try {
        // 【环境版本】Pod 镜像随评论落库；正文只有一句指向评论
        await api.addComment(created.id, renderEvidenceComment(draft, actor, uploads.length));
      } catch (err) {
        warnings.push(`缺陷已创建，但评论写入失败：${err.message}`);
      }
    }
    out({ ok: true, actor, td: created, warnings });
    return;
  }

  process.stderr.write('用法：probe | inspect | logs | draft | submit\n');
  process.exit(2);
}

main().catch((err) => {
  out(toEnvelope(err));
  process.exit(1);
});
