import { describe, it, expect } from 'vitest';
import { toK8sVolumeName, normalizeVolumeNamePart } from '../../src/utils/naming';

// base（!1474）的实现，仅用于对比「旧实现本来能生成的名字是否逐字节不变」。不要改成调用新实现。
const LEGACY_SESSION_ID_RE = /^[a-z0-9]([a-z0-9-]{0,251}[a-z0-9])?$/;
function legacyToK8sVolumeName(prefix: string, sessionId: string): string {
  const normalized = sessionId.toLowerCase();
  if (!LEGACY_SESSION_ID_RE.test(normalized)) {
    throw new Error(
      `Invalid sessionId: must be lowercase alphanumeric/hyphens, got "${sessionId}"`
    );
  }
  return `${normalizeVolumeNamePart(prefix)}-${normalized}`;
}

const DNS1123_LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
// 旧实现可用于逐字节对比的前提：id 全为 [a-z0-9-]，拼出的名字是合法 DNS label。
function legacyComparable(prefix: string, sessionId: string): boolean {
  const name = legacyToK8sVolumeName(prefix, sessionId);
  return (
    /^[a-z0-9-]+$/.test(sessionId.toLowerCase()) &&
    name.length <= 63 &&
    DNS1123_LABEL_RE.test(name)
  );
}

const PREFIX = 'fastgpt-session';
const PROVIDER_ID = 'aibvob-4IIJ5g-PZfADyveZTg_hCYLaLlaJ20903030';

describe('toK8sVolumeName - TD2026111700065', () => {
  it('provider sandbox id 含下划线时被规范化，而不是抛错', () => {
    const name = toK8sVolumeName(PREFIX, PROVIDER_ID);
    expect(name).toBe(`${PREFIX}-aibvob-4iij5g-pzfadyveztg-hcylallaj20903030`);
    expect(name.length).toBe(59);
    expect(name).toMatch(DNS1123_LABEL_RE);
  });

  it('合法 id 与旧实现逐字节一致（含连续连字符/大小写）', () => {
    for (const id of ['chat-abc123', 'abc--123', 'Debug-7BdojPlukIQw', 'a1b2c3']) {
      expect(legacyComparable(PREFIX, id)).toBe(true);
      expect(toK8sVolumeName(PREFIX, id)).toBe(legacyToK8sVolumeName(PREFIX, id));
    }
  });

  it('prefix 先规范化：fastgpt- / fastgpt--vol / fastgpt. 与旧实现逐字节一致', () => {
    for (const prefix of ['fastgpt-', 'fastgpt--vol', 'fastgpt.']) {
      expect(legacyComparable(prefix, 'abc123')).toBe(true);
      expect(toK8sVolumeName(prefix, 'abc123')).toBe(legacyToK8sVolumeName(prefix, 'abc123'));
    }
    expect(toK8sVolumeName('fastgpt-', 'abc123')).toBe('fastgpt-abc123');
    expect(toK8sVolumeName('fastgpt--vol', 'abc123')).toBe('fastgpt-vol-abc123');
    expect(toK8sVolumeName('fastgpt.', 'abc123')).toBe('fastgpt-abc123');
  });

  it('带点 prefix 保留点号（合法 DNS subdomain）', () => {
    expect(toK8sVolumeName('my.company', 'abc123')).toBe('my.company-abc123');
  });

  it('prefix 侧沿用 !1474 的规范化（下划线 → 连字符）', () => {
    expect(toK8sVolumeName('MPJY_volume', 'a1b2c3')).toBe('mpjy-volume-a1b2c3');
  });

  it('非法字符替换为 - 后仍是合法 label（不抛错）', () => {
    expect(toK8sVolumeName(PREFIX, 'a_b')).toBe(`${PREFIX}-a-b`);
    for (const id of ['a_b', 'a___b', '_abc_']) {
      const name = toK8sVolumeName(PREFIX, id);
      expect(name.length).toBeLessThanOrEqual(63);
      expect(name).toMatch(DNS1123_LABEL_RE);
    }
  });

  it('超长 id 优先截断 prefix、保留完整 sessionId', () => {
    const id = 'b'.repeat(48);
    const name = toK8sVolumeName(PREFIX, id);
    expect(name.endsWith(id)).toBe(true);
    expect(name.length).toBeLessThanOrEqual(63);
  });

  it('80 字符 id 用哈希后缀，不同长 id 不撞名', () => {
    const base = 'a'.repeat(50);
    const name1 = toK8sVolumeName(PREFIX, `${base}${'b'.repeat(30)}`);
    const name2 = toK8sVolumeName(PREFIX, `${base}${'c'.repeat(30)}`);
    expect(name1.length).toBeLessThanOrEqual(63);
    expect(name2.length).toBeLessThanOrEqual(63);
    expect(name1).toMatch(DNS1123_LABEL_RE);
    expect(name2).toMatch(DNS1123_LABEL_RE);
    expect(name1).not.toBe(name2);
  });

  it('prefix 规范化后为空时不产生空名', () => {
    const name = toK8sVolumeName('___', 'abc123');
    expect(name).toBe('abc123');
    expect(name).toMatch(DNS1123_LABEL_RE);
  });

  it('同一输入多次调用结果稳定', () => {
    expect(toK8sVolumeName(PREFIX, PROVIDER_ID)).toBe(toK8sVolumeName(PREFIX, PROVIDER_ID));
  });
});
