'use strict';

import { HTTP_LOCAL_HOSTS, LIMITS, READABLE_PATH_PREFIXES } from '../config.js';
import { STAGE, fail } from '../errors.js';
import {
  PATTERN, assertLocalHttpPath, assertReadablePath, quote, redact, truncateBytes,
} from '../util.js';

/**
 * 主机侧只读配方：读文件（白名单）、访问本机接口（仅回环 GET）、磁盘/端口/进程。
 *
 * 边界（用户 2026-10-26 确认要开这两项，但仍收窄）：
 * - 文件只读前缀白名单（/sf/data/local/ 与 /etc/os-release），不碰 /var/log、不碰 kubeconfig；
 * - http 只允许 127.0.0.1/localhost + GET，服务端不当内网扫描器；
 * - 两者输出都过脱敏 + 字节上限。
 */

export const cmdFileRead = (p) => `head -c ${LIMITS.fileMaxBytes} ${quote(p.path)}`;
export const cmdDisk = () => 'df -h';
export const cmdPort = () => 'ss -lntp 2>/dev/null || netstat -lntp 2>/dev/null';
export const cmdProcess = () => 'ps aux 2>/dev/null | head -n 30';

export const cmdHttpLocal = (p) => {
  const host = HTTP_LOCAL_HOSTS[0];
  const path = assertLocalHttpPath(p.path);
  const url = `http://${host}:${p.port}${path}`;
  // -w 尾部标记用于在不解析响应体的情况下拿到状态码
  return `curl -sS -m 5 -o - -w '\\n===HTTP_CODE:%{http_code}===' ${quote(url)}`;
};

export function parseHttpLocal(text) {
  const raw = String(text || '');
  const m = raw.match(/===HTTP_CODE:(\d{3})===$/m);
  const status = m ? Number(m[1]) : null;
  const body = m ? raw.slice(0, m.index).replace(/\n+$/, '') : raw;
  const t = truncateBytes(body, LIMITS.httpMaxBytes);
  return {
    status,
    body: redact(t.text),
    truncated: t.truncated,
    ok: status !== null && status < 400,
  };
}

export const recipeFileRead = {
  id: 'env.file.read',
  tool: 'inspect',
  title: '读取环境上的指定文件（只读，路径白名单）',
  readonly: true,
  params: {
    path: { required: true, maxLength: 200 },
  },
  build: (p) => cmdFileRead({ path: assertReadablePath(p.path, READABLE_PATH_PREFIXES) }),
  parse: (text) => {
    const t = truncateBytes(text, LIMITS.fileMaxBytes);
    return { text: redact(t.text), truncated: t.truncated };
  },
};

export const recipeHttpLocal = {
  id: 'env.http.local',
  tool: 'inspect',
  title: '访问环境本机 HTTP 接口（仅 127.0.0.1 + GET）',
  readonly: true,
  params: {
    port: { required: true, type: 'number', min: 1, max: 65535 },
    path: { default: '/', maxLength: 200 },
  },
  build: cmdHttpLocal,
  parse: parseHttpLocal,
};

export const recipeDisk = {
  id: 'env.disk',
  tool: 'inspect',
  title: '查看磁盘使用（df -h）',
  readonly: true,
  params: {},
  build: cmdDisk,
  parse: (text) => ({ text: truncateBytes(text, LIMITS.fileMaxBytes).text }),
};

export const recipePort = {
  id: 'env.port',
  tool: 'inspect',
  title: '查看监听端口（ss/netstat）',
  readonly: true,
  params: {},
  build: cmdPort,
  parse: (text) => ({ text: truncateBytes(text, LIMITS.fileMaxBytes).text }),
};

export const recipeProcess = {
  id: 'env.process',
  tool: 'inspect',
  title: '查看主机进程（ps aux，前 30 行）',
  readonly: true,
  params: {},
  build: cmdProcess,
  parse: (text) => ({ text: truncateBytes(text, LIMITS.fileMaxBytes).text }),
};

export const recipes = [recipeFileRead, recipeHttpLocal, recipeDisk, recipePort, recipeProcess];

export { PATTERN, fail, STAGE };
