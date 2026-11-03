'use strict';

import https from 'node:https';
import crypto from 'node:crypto';
import { ATTACHMENT, TD } from './config.js';
import { STAGE, fail } from './errors.js';
import { normalizeModuleTree } from './infer.js';
import { fingerprint } from './util.js';

/**
 * TD 客户端：**token 由调用方注入，服务端不持有任何凭据**。
 *
 * 这一条是整个多用户方案的地基：`createApi({ token })` 每次调用现造，
 * 不进模块级变量、不落配置、不跨请求复用。TD 上的建单人因此永远是 token 的主人。
 */

function post(path, token, body, contentType = 'application/json;charset=UTF-8') {
  return send('POST', path, token, { body, contentType });
}

function get(path, token) {
  return send('GET', path, token, {});
}

function send(method, path, token, { body, contentType, timeoutMs = TD.requestTimeoutMs }) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${TD.base}/${path}`);
    const payload = body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8'));
    const headers = {
      // 只用 header 传 token：拼进 query string 会落进网关/访问日志
      token,
      'PRODUCT-ID': String(TD.productId),
      Accept: 'application/json',
    };
    if (payload) {
      headers['Content-Type'] = contentType;
      headers['Content-Length'] = String(payload.length);
    }
    const req = https.request({
      hostname: url.hostname,
      port: url.port ? Number(url.port) : 443,
      path: url.pathname + url.search,
      method,
      headers,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 401 || res.statusCode === 403) {
          return reject(fail(STAGE.AUTH, 'AUTH_INVALID', `TD 拒绝访问（HTTP ${res.statusCode}）：token 无效或过期`));
        }
        if (res.statusCode >= 400) {
          return reject(fail(STAGE.SUBMIT, 'TD_HTTP_ERROR', `TD 返回 HTTP ${res.statusCode}：${text.slice(0, 300)}`, { path }));
        }
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 由调用方判断 */ }
        return resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', (e) => reject(fail(STAGE.SUBMIT, 'TD_UNREACHABLE', `无法连接 TD：${e.message}`)));
    req.on('timeout', () => { req.destroy(); reject(fail(STAGE.SUBMIT, 'TD_TIMEOUT', `TD 请求超时（${timeoutMs}ms）`)); });
    if (payload) req.write(payload);
    req.end();
  });
}

/** 建单视图要拉的字段（照抄 TD 前端建单页，一次拉全） */
export const FIELD_OPTION_KEYS = Object.freeze([
  'test_features', 'discoverer_role', 'discovery_way', 'defect_type', 'case_analysis',
  'custom_field_10763', 'custom_field_10762', 'source', 'defect_category', 'discover_stage',
  'is_reappear', 'func_module', 'custom_field_10002', 'custom_field_10003', 'severity',
  'project_discovery_stage', 'perform_analysis', 'custom_field_10001', 'td_v2_version',
  'ipd_project', 'version',
]);

/** 用户目录缓存：只按 token 指纹分片，缓存的是**通讯录**不是凭据 */
const usersCache = new Map(); // fp -> { at, list }

// ── multipart ─────────────────────────────────────────────────────────────
/** ASCII 回退文件名 + RFC 5987 双写（中文名只有后者生效） */
function contentDisposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `form-data; name="file"; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function buildMultipart({ boundary, filename, content, fields }) {
  const parts = [];
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: ${contentDisposition(filename)}\r\n`
    + `Content-Type: application/octet-stream\r\n\r\n`,
    'utf8',
  ));
  parts.push(content);
  parts.push(Buffer.from('\r\n', 'utf8'));
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
      'utf8',
    ));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return Buffer.concat(parts);
}

// ── 工厂 ──────────────────────────────────────────────────────────────────
export function createApi({ token, productId = TD.productId, versionId = TD.versionId }) {
  if (!token) throw fail(STAGE.AUTH, 'TOKEN_MISSING', '缺少 IPD token');

  async function getSession() {
    const { json } = await get('sessions/current', token);
    return json?.data || json;
  }

  /**
   * 建单视图字段选项。**version_id 必传**，省略会返回 200 但空树。
   *
   * func_module 的响应形态在不同产品/版本上不一致（数组、{data|tree|children} 包装、
   * child 而非 children）。统一归一化成数组再返回，避免「接口有树、本地读成空」。
   */
  async function fetchFieldOptions({ fields = FIELD_OPTION_KEYS } = {}) {
    const { json, text } = await post(`field_option/create_defect_view?_t=${Date.now()}`, token, {
      product_id: productId,
      version_id: versionId,
      fields,
    });
    if (!json) throw fail(STAGE.DRAFT, 'FIELD_OPTIONS_BAD_RESPONSE', `字段选项响应非 JSON：${String(text).slice(0, 200)}`);
    const data = json.data?.data || json.data || json;
    if (!data || typeof data !== 'object') {
      throw fail(STAGE.DRAFT, 'FIELD_OPTIONS_BAD_RESPONSE', `字段选项响应形态异常：${String(text).slice(0, 200)}`);
    }
    const normalized = normalizeModuleTree(
      data.func_module ?? data.funcModule ?? data.module_tree ?? data.moduleTree,
    );
    if (!normalized.length) {
      throw fail(STAGE.DRAFT, 'FIELD_OPTIONS_EMPTY', `字段选项返回空模块树（通常是 version_id 缺失或无效；version_id=${versionId}）`);
    }
    return { ...data, func_module: normalized };
  }

  /** 全量用户目录：`/users` 只认 page_size，无服务端搜索，只能整拉再本地精确比对 */
  async function getUsers({ refresh = false } = {}) {
    const fp = fingerprint(token);
    const hit = usersCache.get(fp);
    if (!refresh && hit && Date.now() - hit.at < TD.usersCacheMs) return hit.list;

    const probe = await get('users?page_size=1', token);
    const total = Number(probe.json?.data?.total ?? probe.json?.total ?? 0);
    const list = total > 1
      ? (await get(`users?page_size=${total}`, token)).json?.data?.data
      : (probe.json?.data?.data || []);
    if (!Array.isArray(list) || !list.length) {
      throw fail(STAGE.DRAFT, 'USERS_EMPTY', 'TD 用户目录为空，无法解析指派对象');
    }
    usersCache.set(fp, { at: Date.now(), list });
    return list;
  }

  /** 精确匹配：display_name 全等 → username 全等 → email 全等；都不中返回 null（绝不取第一个人） */
  async function resolveUser(nameOrId) {
    const want = String(nameOrId || '').trim();
    if (!want) return null;
    const list = await getUsers();
    const byDisplay = list.find((u) => u.display_name === want);
    if (byDisplay) return { id: byDisplay.id, display_name: byDisplay.display_name, username: byDisplay.username, email: byDisplay.email };
    const byUsername = list.find((u) => String(u.username) === want);
    if (byUsername) return { id: byUsername.id, display_name: byUsername.display_name, username: byUsername.username, email: byUsername.email };
    // git 作者邮箱是最可靠的跨系统锚点（姓名常有别名/大小写差异）
    const byEmail = list.find((u) => String(u.email || '').toLowerCase() === want.toLowerCase());
    if (byEmail) return { id: byEmail.id, display_name: byEmail.display_name, username: byEmail.username, email: byEmail.email };
    const fuzzy = list.filter((u) => String(u.display_name || '').includes(want));
    return { notFound: true, fuzzyCount: fuzzy.length, fuzzySample: fuzzy.slice(0, 5).map((u) => u.display_name) };
  }

  /** 上传附件（先传后绑；建单场景 pojo_id/defect_id 传空串） */
  async function uploadAttachment({ fileName, buffer }) {
    if (!buffer?.length) throw fail(STAGE.SUBMIT, 'ATTACHMENT_EMPTY', `附件内容为空：${fileName}`);
    if (buffer.length > ATTACHMENT.maxFileBytes) {
      throw fail(STAGE.SUBMIT, 'ATTACHMENT_TOO_LARGE', `附件 ${fileName} 超过 ${ATTACHMENT.maxFileBytes} 字节（TD 上限 64MB）`);
    }
    const boundary = `----ctd${crypto.randomBytes(12).toString('hex')}`;
    const body = buildMultipart({
      boundary,
      filename: fileName,
      content: buffer,
      fields: {
        title: '',
        note: '',
        file_name: fileName,
        belong_type: 'defect',
        pojo_id: '',
        defect_id: '',
      },
    });
    const { json, text } = await post('attachment', token, body, `multipart/form-data; boundary=${boundary}`);
    const data = json?.data || json;
    if (!data?.id) {
      throw fail(STAGE.SUBMIT, 'ATTACHMENT_NO_ID', `附件 ${fileName} 上传未返回 id：${String(text).slice(0, 200)}`);
    }
    return { id: data.id, url: data.url || null, file_name: data.file_name || fileName };
  }

  async function createDefect(fields, attachmentIds = []) {
    const { json } = await post(`defect?_t=${Date.now()}`, token, {
      product_id: productId,
      attachment_ids: attachmentIds,
      fields,
      tp_case: [],
      is_draft: 0,
    });
    const data = json?.data || json;
    const created = data?.fields || data || {};
    const key = created.key || data?.key;
    const id = created.id ?? data?.id;
    if (!key) {
      throw fail(STAGE.SUBMIT, 'CREATE_NO_KEY', 'TD 建单成功但未返回单号（key），请到 TD 上确认是否已产生缺陷，避免重复提交', { raw: String(JSON.stringify(data)).slice(0, 400) });
    }
    return { id, key, url: getDefectUrl(key) };
  }

  async function addComment(defectId, html) {
    const { json } = await post(`defect/${defectId}/comment?_t=${Date.now()}`, token, { value: html, local: null });
    return json?.data || json;
  }

  return { getSession, fetchFieldOptions, getUsers, resolveUser, uploadAttachment, createDefect, addComment };
}

export function getDefectUrl(key) {
  return `${TD.displayUrl}/#/defect/details/${key}`;
}
