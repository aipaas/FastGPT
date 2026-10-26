'use strict';

import net from 'node:net';
import { STAGE, fail } from './errors.js';
import { LIMITS } from './config.js';

/**
 * SSH 传输层：连接 + 单条命令执行。
 *
 * 设计约束（见设计评审）：
 * - 只持"连接"，从不持密码——密码只在建立连接的那一瞬间存在于栈上；
 * - 每条命令都是 recipe 里的固定字符串，参数经白名单校验后由 quote() 拼入；
 * - 错误按层分类（拒绝/超时/DNS/认证/超长），让调用方拿到可行动的 stage 而不是一句 failed。
 */

/** TCP 预检：把"网络不通"和"账号不对"分开，避免一上来就 8s 超时 */
export function tcpProbe(host, port, timeoutMs = LIMITS.tcpProbeMs) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      sock.destroy();
      if (err) reject(err); else resolve();
    };
    sock.setTimeout(timeoutMs, () => finish(
      fail(STAGE.CONN, 'TIMEOUT', `TCP 连接 ${host}:${port} 超时（${timeoutMs}ms）`),
    ));
    sock.once('connect', () => finish(null));
    sock.once('error', (e) => {
      const code = e.code === 'ECONNREFUSED' ? 'REFUSED'
        : (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') ? 'DNS'
          : 'ERROR';
      finish(fail(STAGE.CONN, code, `TCP 连接 ${host}:${port} 失败：${e.code || e.message}`));
    });
  });
}

async function loadSsh2() {
  try {
    return await import('ssh2');
  } catch {
    throw fail(STAGE.INTERNAL, 'SSH2_MISSING', 'ssh2 未安装：请在服务端执行 npm i ssh2');
  }
}

/**
 * 建立 SSH 连接。
 * tryKeyboard：老平台 sshd 常只开 keyboard-interactive，不支持会直接 BAD_PASSWORD。
 */
export async function openConnection({ host, port, username, password }, { timeoutMs = LIMITS.sshConnectMs } = {}) {
  if (!password) {
    throw fail(STAGE.AUTH_SSH, 'NO_CREDENTIAL', '缺少 ssh_password（服务端不内置默认密码，请由调用方提供）');
  }
  const { Client } = await loadSsh2();
  const conn = new Client();
  await new Promise((resolve, reject) => {
    const onError = (e) => {
      conn.removeAllListeners();
      const level = e?.level || '';
      if (level === 'client-authentication') {
        return reject(fail(STAGE.AUTH_SSH, 'AUTH_FAILED', `SSH 认证失败（${username}@${host}:${port}）`));
      }
      if (level === 'client-timeout' || /timed out/i.test(e?.message || '')) {
        return reject(fail(STAGE.CONN, 'TIMEOUT', `SSH 握手超时（${host}:${port}，${timeoutMs}ms）`));
      }
      return reject(fail(STAGE.CONN, 'SSH_ERROR', `SSH 连接失败：${e?.message || e}`));
    };
    conn.once('ready', () => {
      conn.removeListener('error', onError);
      // 连接建立后仍可能异步报错（对端重置/网络抖动），不让它冒泡成 uncaught
      conn.on('error', () => {});
      resolve();
    });
    conn.once('error', onError);
    try {
      conn.connect({
        host, port, username, password,
        readyTimeout: timeoutMs,
        tryKeyboard: true,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 2,
      });
    } catch (e) {
      reject(fail(STAGE.CONN, 'SSH_ERROR', `SSH 发起失败：${e.message}`));
    }
  });
  return conn;
}

/** 执行单条固定命令，返回 stdout/stderr/exitCode，并按字节上限截断 */
export function exec(conn, cmd, { timeoutMs = LIMITS.cmdTimeoutMs, maxBytes = LIMITS.cmdMaxBytes } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };

    conn.exec(cmd, (err, stream) => {
      if (err) return done(reject, fail(STAGE.COLLECT, 'EXEC_FAILED', `命令执行失败：${err.message}`));

      const out = [];
      const errOut = [];
      let outBytes = 0;
      let truncated = false;

      const timer = setTimeout(() => {
        try { stream.close(); } catch { /* 已关闭 */ }
        done(resolve, {
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: `命令超时（${timeoutMs}ms）`,
          exitCode: 124,
          truncated,
        });
      }, timeoutMs);

      stream.on('data', (chunk) => {
        if (outBytes >= maxBytes) { truncated = true; return; }
        const room = maxBytes - outBytes;
        const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
        if (chunk.length > room) truncated = true;
        outBytes += part.length;
        out.push(part);
      });
      stream.stderr.on('data', (chunk) => {
        if (errOut.length < 64) errOut.push(chunk);
      });
      stream.on('close', (code) => {
        clearTimeout(timer);
        done(resolve, {
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(errOut).toString('utf8').slice(0, 8192),
          exitCode: code ?? 0,
          truncated,
        });
      });
      stream.on('error', (e) => {
        clearTimeout(timer);
        done(reject, fail(STAGE.COLLECT, 'STREAM_ERROR', `命令流错误：${e.message}`));
      });
    });
  });
}

/** kubectl 不可用时的判定：exit 127 / "command not found" / 权限拒绝 */
export function classifyKubectlFailure(res) {
  const text = `${res.stderr}\n${res.stdout}`.toLowerCase();
  if (res.exitCode === 127 || text.includes('command not found') || text.includes('not found: kubectl')) {
    return fail(STAGE.KUBECTL, 'MISSING', '目标主机上没有 kubectl');
  }
  if (text.includes('forbidden') || text.includes('must be logged in') || text.includes('unauthorized')) {
    return fail(STAGE.KUBECTL, 'FORBIDDEN', 'kubectl 无集群权限（forbidden/unauthorized）');
  }
  if (/unable to connect to the server|connection refused|couldn't get current server/.test(text)) {
    return fail(STAGE.KUBECTL, 'NO_CLUSTER', 'kubectl 连不上 K8s API（kubeconfig 或 API 不可达）');
  }
  return fail(STAGE.COLLECT, 'KUBECTL_FAILED', `kubectl 执行失败（exit ${res.exitCode}）：${res.stderr.slice(0, 300)}`);
}

export function closeConnection(conn) {
  try { conn?.end(); } catch { /* 已断开 */ }
}
