import { describe, it, expect } from 'vitest';
import { toK8sVolumeName } from '../../src/utils/naming';

// base（!1474）的实现，仅用于对比「合法 id 的输出是否保持不变」。不要改成调用新实现。
const LEGACY_SESSION_ID_RE = /^[a-z0-9]([a-z0-9-]{0,251}[a-z0-9])?$/;
function legacyToK8sVolumeName(prefix: string, sessionId: string): string {
  const normalized = sessionId.toLowerCase();
  if (!LEGACY_SESSION_ID_RE.test(normalized)) {
    throw new Error(
      `Invalid sessionId: must be lowercase alphanumeric/hyphens, got "${sessionId}"`
    );
  }
  return `${prefix}-${normalized}`;
}

const DNS1123_LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PREFIX = 'fastgpt-session';
const PROVIDER_ID = 'aibvob-4IIJ5g-PZfADyveZTg_hCYLaLlaJ20903030';

describe('toK8sVolumeName - TD2026111700065', () => {
  it('provider sandbox id 含下划线时被规范化，而不是抛错', () => {
    const name = toK8sVolumeName(PREFIX, PROVIDER_ID);
    expect(name).toBe(`${PREFIX}-aibvob-4iij5g-pzfadyveztg-hcylallaj20903030`);
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(DNS1123_LABEL_RE);
  });

  it('合法 id 的输出与 base 实现逐字节一致', () => {
    for (const id of ['chat-abc123', 'Debug-7BdojPlukIQw']) {
      expect(toK8sVolumeName(PREFIX, id)).toBe(legacyToK8sVolumeName(PREFIX, id));
    }
  });

  it('连续连字符会被折叠（与 base 的已知差异；此类 id 此前无存量 PVC）', () => {
    expect(legacyToK8sVolumeName(PREFIX, 'abc--123')).toBe(`${PREFIX}-abc--123`);
    expect(toK8sVolumeName(PREFIX, 'abc--123')).toBe(`${PREFIX}-abc-123`);
  });

  it('超长 id 截断到 63 字符而不是抛错', () => {
    const name = toK8sVolumeName(PREFIX, 'a'.repeat(80));
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(DNS1123_LABEL_RE);
  });

  it('大写 id 转小写', () => {
    expect(toK8sVolumeName(PREFIX, 'Debug-7BdojPlukIQw')).toBe(
      `${PREFIX}-debug-7bdojplukiqw`
    );
  });

  it('prefix 侧沿用 !1474 的规范化（下划线 → 连字符）', () => {
    expect(toK8sVolumeName('MPJY_volume', 'a1b2c3')).toBe('mpjy-volume-a1b2c3');
  });

  it('同一输入多次调用结果稳定', () => {
    expect(toK8sVolumeName(PREFIX, PROVIDER_ID)).toBe(toK8sVolumeName(PREFIX, PROVIDER_ID));
  });
});
