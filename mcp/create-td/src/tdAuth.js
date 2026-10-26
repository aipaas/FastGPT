'use strict';

import https from 'node:https';
import { TD } from './config.js';
import { STAGE, fail } from './errors.js';
import { fingerprint } from './util.js';

/**
 * 使用者身份解析：token → TD 当前登录人。
 *
 * 两个作用（缺一不可）：
 * 1) 鉴权：没有有效 token 的请求连 SSH 都不发起——否则本服务就是"拿着任意 token 就能
 *    登录内网"的跳板；
 * 2) 回显：让使用者在草案里看到"以谁的身份建单"。TD 上缺陷的创建人就是这个账号。
 *
 * 缓存只存 token 的 sha256 指纹与 actor，**从不缓存 token 本身**，60s 过期。
 */

const cache = new Map(); // fingerprint -> { actor, expiresAt }

function tdGet(path, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${TD.base}/${path}`);
    const req = https.request({
      hostname: url.hostname,
      port: url.port ? Number(url.port) : 443,
      path: url.pathname + url.search,
      method: 'GET',
      headers: {
        // 只用 header 传 token：现有脚本把 token 拼进 query string，会落进网关/访问日志
        token,
        'PRODUCT-ID': String(TD.productId),
        Accept: 'application/json',
      },
      timeout: TD.requestTimeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 401 || res.statusCode === 403) {
          return reject(fail(STAGE.AUTH, 'AUTH_INVALID', 'token 无效或无权限（TD 返回 401/403）'));
        }
        if (res.statusCode >= 400) {
          return reject(fail(STAGE.AUTH, 'TD_ERROR', `TD 返回 HTTP ${res.statusCode}：${text.slice(0, 200)}`));
        }
        try {
          const json = text ? JSON.parse(text) : {};
          return resolve(json.data || json);
        } catch {
          return reject(fail(STAGE.AUTH, 'TD_BAD_RESPONSE', `TD 响应非 JSON：${text.slice(0, 200)}`));
        }
      });
    });
    req.on('error', (e) => reject(fail(STAGE.AUTH, 'TD_UNREACHABLE', `无法连接 TD：${e.message}`)));
    req.on('timeout', () => { req.destroy(); reject(fail(STAGE.AUTH, 'TD_TIMEOUT', 'TD 校验 token 超时')); });
    req.end();
  });
}

/** 解析并缓存 actor；失败一律 fail-closed（stage=auth，不进入 SSH） */
export async function resolveActor(token) {
  if (!token || String(token).trim().length < 8) {
    throw fail(STAGE.AUTH, 'TOKEN_MISSING', '缺少 Authorization: Bearer <你自己的 IPD token（IPD 左下角头像 → 个人设置 → token）>');
  }
  const fp = fingerprint(token);
  const hit = cache.get(fp);
  if (hit && hit.expiresAt > Date.now()) return { ...hit.actor, fingerprint: fp };

  const data = await tdGet('sessions/current', token);
  const actor = {
    id: data.id ?? data.user_id ?? null,
    username: data.username ?? data.user_name ?? null,
    display_name: data.display_name ?? data.name ?? null,
  };
  if (!actor.id && !actor.username) {
    throw fail(STAGE.AUTH, 'ACTOR_UNKNOWN', 'TD 未返回当前登录人，无法确认建单身份');
  }
  cache.set(fp, { actor, expiresAt: Date.now() + TD.authCacheMs });
  return { ...actor, fingerprint: fp };
}

export function clearAuthCache() {
  cache.clear();
}
