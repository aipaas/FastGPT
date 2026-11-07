// sessionId: lowercase alphanumeric and hyphens, no leading/trailing hyphen, 1-253 chars
const SESSION_ID_RE = /^[a-z0-9]([a-z0-9-]{0,251}[a-z0-9])?$/;
// Kubernetes PVC 名称遵循 RFC 1123 DNS subdomain：单段（label）最长 63 字符，总长最长 253 字符。
const DNS_LABEL_MAX_LENGTH = 63;
const DNS_SUBDOMAIN_MAX_LENGTH = 253;
const DNS_LABEL_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * Truncate a DNS-1123 subdomain to the total / per-label length limits.
 *
 * 截断可能发生在 label 中间，因此先按每个 label 截断，再按总长度截断，
 * 并清理末尾可能残留的点号或连字符。
 */
function truncateDnsSubdomain(value: string, maxLength: number): string {
  const labels = value.split('.').map((label) => label.slice(0, DNS_LABEL_MAX_LENGTH));
  let truncated = labels.join('.');
  if (truncated.length > maxLength) {
    truncated = truncated.slice(0, maxLength).replace(/[.-]+$/, '');
  }
  return truncated;
}

/**
 * Normalize a volume name part to the DNS-1123 subdomain character set and limits.
 *
 * 客户可以配置任意字符串作为卷名前缀；Kubernetes 模式必须先把大写、下划线、
 * 空格等非法字符规范化为连字符（点号是合法分隔符，保留），并按 DNS-1123
 * 的 253/63 长度限制截断，否则 API Server 会直接拒绝创建 PVC。
 */
export function normalizeVolumeNamePart(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .split('.')
    .map((part) => part.replace(/-+/g, '-').replace(/^-|-$/g, ''))
    .filter(Boolean)
    .join('.');

  return truncateDnsSubdomain(normalized, DNS_SUBDOMAIN_MAX_LENGTH);
}

export function toVolumeName(prefix: string, sessionId: string): string {
  const normalized = sessionId.toLowerCase();
  if (!SESSION_ID_RE.test(normalized)) {
    throw new Error(
      `Invalid sessionId: must be lowercase alphanumeric/hyphens, got "${sessionId}"`
    );
  }
  return `${prefix}-${normalized}`;
}

function isValidPvcName(name: string): boolean {
  if (name.length > DNS_SUBDOMAIN_MAX_LENGTH) return false;
  return name
    .split('.')
    .every((label) => label.length <= DNS_LABEL_MAX_LENGTH && DNS_LABEL_RE.test(label));
}

/**
 * Build a Kubernetes PVC name from the configured prefix and session id.
 *
 * The prefix is normalized and truncated so customer values such as
 * "MPJY_volume" produce "mpjy-volume-..." instead of an invalid PVC name
 * rejected by Kubernetes. The session id suffix is preserved while fitting
 * the final name into the DNS-1123 limits.
 */
export function toK8sVolumeName(prefix: string, sessionId: string): string {
  const normalizedSessionId = sessionId.toLowerCase();
  if (!SESSION_ID_RE.test(normalizedSessionId)) {
    throw new Error(
      `Invalid sessionId: must be lowercase alphanumeric/hyphens, got "${sessionId}"`
    );
  }

  const suffix = `-${normalizedSessionId}`;
  const maxPrefixLength = DNS_SUBDOMAIN_MAX_LENGTH - suffix.length;
  const maxLastLabelPrefixLength = DNS_LABEL_MAX_LENGTH - suffix.length;
  if (maxPrefixLength < 1 || maxLastLabelPrefixLength < 1) {
    throw new Error(`Invalid PVC name: sessionId is too long to append to a PVC name`);
  }

  let normalizedPrefix = normalizeVolumeNamePart(prefix);
  if (!normalizedPrefix) {
    throw new Error(
      `Invalid VM_VOLUME_NAME_PREFIX: must contain at least one letter or digit, got "${prefix}"`
    );
  }
  if (normalizedPrefix.length > maxPrefixLength) {
    normalizedPrefix = truncateDnsSubdomain(normalizedPrefix, maxPrefixLength);
  }

  // suffix 会拼接在最后一个 label 上，额外保证该 label 不超过 63 字符。
  const lastDot = normalizedPrefix.lastIndexOf('.');
  const lastLabelStart = lastDot + 1;
  if (normalizedPrefix.length - lastLabelStart > maxLastLabelPrefixLength) {
    normalizedPrefix = normalizedPrefix.slice(0, lastLabelStart + maxLastLabelPrefixLength);
  }
  normalizedPrefix = normalizedPrefix.replace(/[.-]+$/, '');
  if (!normalizedPrefix) {
    throw new Error(
      `Invalid VM_VOLUME_NAME_PREFIX: cannot produce a valid PVC name from "${prefix}"`
    );
  }

  const name = `${normalizedPrefix}${suffix}`;
  if (!isValidPvcName(name)) {
    throw new Error(
      `Invalid PVC name: must be a valid RFC 1123 DNS subdomain (label <= ${DNS_LABEL_MAX_LENGTH}, total <= ${DNS_SUBDOMAIN_MAX_LENGTH}), got "${name}"`
    );
  }
  return name;
}
