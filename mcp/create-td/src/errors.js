'use strict';

/**
 * 统一失败信封：{ ok:false, stage, code, message, hint?, details? }
 *
 * stage 是契约的一部分——agent 依赖它决定下一步（改账号 / 换主机 / 不再重试），
 * 所以任何失败都必须落到一个确定的 stage，而不是抛裸 Error。
 */
export const STAGE = Object.freeze({
  AUTH: 'auth',            // token 无效
  PARAMS: 'params',        // 入参缺失/非法
  CONN: 'conn',            // TCP 不可达
  AUTH_SSH: 'auth_ssh',    // SSH 账号密码错
  KUBECTL: 'kubectl',      // 主机上没有 kubectl / 无权限
  COLLECT: 'collect',      // 采集命令失败
  SESSION: 'session',      // session_id 不存在/过期/不属于调用者
  EVIDENCE: 'evidence',    // evidence_id 无效
  OBS: 'obs',              // observation_id 无效
  DRAFT: 'draft',          // 草稿守卫
  SUBMIT: 'submit',        // 建单失败
  INTERNAL: 'internal',
});

const HINTS = Object.freeze({
  [`${STAGE.CONN}:TIMEOUT`]: '网络不可达：确认 host 属于本内网、目标端口已放行。',
  [`${STAGE.CONN}:REFUSED`]: '端口未监听：FastGPT 平台环境 SSH 通常为 22345；普通 Linux 主机为 22。',
  [`${STAGE.AUTH_SSH}:AUTH_FAILED`]: 'SSH 账号或密码错误。平台环境常用 root / adminsangfornetwork；如已改密请显式传入。',
  [`${STAGE.KUBECTL}:MISSING`]: '该主机没有 kubectl：请改连 K8s master 节点，或提供具备 kubectl 的主机。',
  [`${STAGE.KUBECTL}:FORBIDDEN`]: 'kubectl 存在但无集群权限：请确认账号的 kubeconfig/集群角色。',
});

export class ToolError extends Error {
  constructor(stage, code, message, details) {
    super(message);
    this.name = 'ToolError';
    this.stage = stage;
    this.code = code;
    this.details = details;
  }

  get hint() {
    return HINTS[`${this.stage}:${this.code}`] || undefined;
  }

  toJSON() {
    return {
      ok: false,
      stage: this.stage,
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export const fail = (stage, code, message, details) => new ToolError(stage, code, message, details);

/** 把任意异常转成信封（未知异常落 internal，但仍带 message） */
export function toEnvelope(err) {
  if (err instanceof ToolError) return err.toJSON();
  return {
    ok: false,
    stage: STAGE.INTERNAL,
    code: 'UNEXPECTED',
    message: String(err?.message || err),
  };
}
