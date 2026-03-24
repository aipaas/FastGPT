import type { NextApiRequest, NextApiResponse } from 'next';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { MongoSandboxInstance } from '@fastgpt/service/core/ai/sandbox/schema';
import { SandboxStatusEnum, SandboxTypeEnum } from '@fastgpt/global/core/agentSkills/constants';
import http from 'http';
import https from 'https';

/**
 * Reverse-proxy route for the skill edit-debug sandbox.
 *
 * URL pattern:  /api/core/agentSkills/sandbox/[skillId]/[...rest]
 * Example:      /api/core/agentSkills/sandbox/abc123/index.html
 *               /api/core/agentSkills/sandbox/abc123/static/js/main.js
 *
 * The first slug segment is always the skillId; everything after is forwarded
 * verbatim to the internal sandbox container.
 */
export const config = {
  api: {
    bodyParser: false,
    responseLimit: false,
    externalResolver: true
  }
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const { teamId } = await authUserPer({ req, authToken: true, authApiKey: true });

    // ── Parse slug ────────────────────────────────────────────────────────
    const slug = req.query.slug as string[];
    if (!slug || slug.length === 0) {
      return res.status(400).json({ error: 'Missing skillId' });
    }

    const [skillId, ...pathParts] = slug;
    const targetPath = pathParts.length > 0 ? '/' + pathParts.join('/') : '/';

    // Preserve query string
    const queryString = (req.url ?? '').split('?')[1];
    const fullTargetPath = queryString ? `${targetPath}?${queryString}` : targetPath;

    // ── Look up running sandbox endpoint from DB ───────────────────────────
    const instance = await MongoSandboxInstance.findOne(
      {
        appId: skillId,
        chatId: 'edit-debug',
        'detail.teamId': teamId,
        'detail.sandboxType': SandboxTypeEnum.editDebug,
        status: SandboxStatusEnum.running
      },
      { 'detail.endpoint': 1 }
    ).lean();

    if (!instance?.detail?.endpoint) {
      return res.status(404).json({ error: 'Sandbox not found or not running' });
    }

    const { host, port, protocol } = instance.detail.endpoint;
    const transport = protocol === 'https' ? https : http;

    // ── Proxy the request ─────────────────────────────────────────────────
    await new Promise<void>((resolve, reject) => {
      const proxyReq = transport.request(
        {
          host,
          port,
          path: fullTargetPath,
          method: req.method,
          headers: {
            ...req.headers,
            host: `${host}:${port}`,
            // Strip Next.js-specific headers
            'x-forwarded-host': undefined as unknown as string,
            'x-forwarded-proto': undefined as unknown as string
          }
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 200, proxyRes.headers);
          proxyRes.pipe(res, { end: true });
          proxyRes.on('end', resolve);
          proxyRes.on('error', reject);
        }
      );

      proxyReq.on('error', reject);

      // Pipe request body (POST / PUT / PATCH)
      req.pipe(proxyReq, { end: true });
    });
  } catch (err: any) {
    if (!res.headersSent) {
      console.error('[SandboxProxy] Error:', err?.message ?? err);
      res.status(502).json({ error: 'Proxy error', message: err?.message });
    }
  }
}
