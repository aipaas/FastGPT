'use strict';

/**
 * 服务端常量与上限。
 *
 * TD/IPD token 只来自每次调用的 Authorization 头，服务端不存。SSH 密码则不同：
 * 优先级为「调用方显式传入 > 请求头 X-Env-SSH-Password > env CTD_SSH_PASSWORD >
 * 下面的出厂默认值」——最后一级确实是共享密码（与平台 backend/app/config.py 的
 * default_ssh_pass 同源），环境改过密就必须显式传，否则会先吃到这份再报 BAD_PASSWORD。
 */

/** SSH 连接默认值：既用于工具描述/hint 文案，也是未传密码时的实际兜底 */
export const DOC_DEFAULTS = Object.freeze({
  sshPort: 22345,
  sshUser: 'root',
  sshPassword: 'adminsangfornetwork', // 出厂共享密码兜底，与平台 config.py default_ssh_pass 同值
});

export const TD = Object.freeze({
  base: 'https://td.sangfor.com/api/v1',
  /** 缺陷详情页（拼 key 用） */
  displayUrl: 'https://td.sangfor.com',
  productId: 10321,
  /** SF-FASTGPT 产品版本对象 id（field_option 的 version_id 必传项） */
  versionId: 17127,
  ipdProjectId: 102566,
  workflowId: 10734,
  testFeaturesId: 29047,
  /** token 校验缓存（只缓存指纹与 actor，不缓存 token 本身） */
  authCacheMs: 60_000,
  requestTimeoutMs: 15_000,
  /** 用户目录缓存：全量 ~2.3MB / 1.5s，一天内基本不变 */
  usersCacheMs: 24 * 60 * 60 * 1000,
});

/** TD 附件限制（照抄前端常量） */
export const ATTACHMENT = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  maxCount: 5,
  /** agent 内联传图的硬上限：再大就超出模型上下文，属于设计错误而非能力缺失 */
  inlineMaxBytes: 4 * 1024 * 1024,
});

export const LIMITS = Object.freeze({
  sshConnectMs: 8_000,
  tcpProbeMs: 3_000,
  cmdTimeoutMs: 20_000,
  cmdMaxBytes: 512 * 1024,
  logMaxLines: 200,
  logMaxBytes: 40 * 1024,
  fileMaxBytes: 64 * 1024,
  httpMaxBytes: 64 * 1024,
  yamlMaxBytes: 200 * 1024,
  podListMaxRows: 200,
  /** 会话：只持连接，不持密码 */
  sessionIdleMs: 90_000,
  sessionTtlMs: 30 * 60_000,
  sessionMaxPerSubject: 2,
  sessionMaxGlobal: 50,
  /** 证据/观察记录 TTL */
  evidenceTtlMs: 2 * 60 * 60_000,
  observationTtlMs: 2 * 60 * 60_000,
  /** 草稿：确认窗口 30min，过期即不可提交 */
  draftTtlMs: 30 * 60_000,
  storeMaxEntries: 500,
});

/** 允许读取的文件前缀（白名单，只读）。/var/log 与 kubeconfig 一律不在其中。 */
export const READABLE_PATH_PREFIXES = Object.freeze([
  '/sf/data/local/',
  '/etc/os-release',
]);

/** 允许 http_get 的 host：只允许回环，避免把服务端当内网扫描器 */
export const HTTP_LOCAL_HOSTS = Object.freeze(['127.0.0.1', 'localhost']);

/** k8s_get 允许的 kind（Secret 刻意不在列） */
export const K8S_KINDS = Object.freeze([
  'deployment', 'statefulset', 'daemonset', 'replicaset',
  'configmap', 'service', 'ingress', 'endpoints',
  'persistentvolumeclaim', 'job', 'cronjob',
]);
