// sessionId: lowercase alphanumeric and hyphens, no leading/trailing hyphen, 1-253 chars
const SESSION_ID_RE = /^[a-z0-9]([a-z0-9-]{0,251}[a-z0-9])?$/;
// Kubernetes PVC 名称遵循 RFC 1123 DNS subdomain：单段（label）最长 63 字符，总长最长 253 字符。
const DNS_LABEL_MAX_LENGTH = 63;
const DNS_SUBDOMAIN_MAX_LENGTH = 253;
const DNS_LABEL_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * Normalize a volume name part to the DNS-1123 subdomain character set.
 *
 * 客户可以配置任意字符串作为卷名前缀；Kubernetes 模式必须先把大写、下划线、
 * 空格等非法字符规范化为连字符（点号是合法分隔符，保留），否则 API Server
 * 会直接拒绝创建 PVC。
 */
export function normalizeVolumeNamePart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .split('.')
    .map((part) => part.replace(/-+/g, '-').replace(/^-|-$/g, ''))
    .filter(Boolean)
    .join('.');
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
 * The prefix is normalized so customer values such as "MPJY_volume" produce
 * "mpjy-volume-..." instead of an invalid PVC name rejected by Kubernetes.
 */
export function toK8sVolumeName(prefix: string, sessionId: string): string {
  const normalizedPrefix = normalizeVolumeNamePart(prefix);
  const normalizedSessionId = sessionId.toLowerCase();

  if (!normalizedPrefix) {
    throw new Error(
      `Invalid VM_VOLUME_NAME_PREFIX: must contain at least one letter or digit, got "${prefix}"`
    );
  }
  if (!SESSION_ID_RE.test(normalizedSessionId)) {
    throw new Error(
      `Invalid sessionId: must be lowercase alphanumeric/hyphens, got "${sessionId}"`
    );
  }

  const name = `${normalizedPrefix}-${normalizedSessionId}`;
  if (!isValidPvcName(name)) {
    throw new Error(
      `Invalid PVC name: must be a valid RFC 1123 DNS subdomain (label <= ${DNS_LABEL_MAX_LENGTH}, total <= ${DNS_SUBDOMAIN_MAX_LENGTH}), got "${name}"`
    );
  }
  return name;
}
