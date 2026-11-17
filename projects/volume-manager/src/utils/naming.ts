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

/**
 * Kubernetes 模式下用「prefix + sessionId」拼 PVC 名。
 * provider 返回的 sandbox id 可能含下划线等非法字符（TD2026111700065），
 * 统一交给 normalizeVolumeNamePart 规范化 + 截断，不再抛错。
 */
export function toK8sVolumeName(prefix: string, sessionId: string): string {
  // 已经是合法 DNS-1123 label 且长度不超限时原样返回（存量 PVC 名不变）；
  // 含非法字符或超长时才交给 normalizeVolumeNamePart 规范化 + 截断（TD2026111700065）。
  const name = `${prefix}-${sessionId.toLowerCase()}`;
  return name.length <= 63 && DNS_LABEL_RE.test(name) ? name : normalizeVolumeNamePart(name);
}
