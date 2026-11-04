import { describe, it, expect } from 'vitest';
import { toK8sVolumeName, toVolumeName } from '../../src/utils/naming';

describe('toVolumeName', () => {
  it('returns prefix-sessionId for valid 24-char hex', () => {
    const id = 'a'.repeat(24);
    expect(toVolumeName('fastgpt-session', id)).toBe(`fastgpt-session-${id}`);
  });

  it('normalizes uppercase to lowercase', () => {
    expect(toVolumeName('pfx', 'ABC123')).toBe('pfx-abc123');
  });

  it('accepts debug-mode sessionId', () => {
    const id = 'debug-69bb6a1aee77d10e6fb58e2d-7BdojPlukIQw';
    expect(toVolumeName('fastgpt-session', id)).toBe(`fastgpt-session-${id.toLowerCase()}`);
  });

  it('accepts single character sessionId', () => {
    expect(toVolumeName('pfx', 'a')).toBe('pfx-a');
  });

  it('throws for sessionId with leading hyphen', () => {
    expect(() => toVolumeName('pfx', '-abc123')).toThrow('Invalid sessionId');
  });

  it('throws for sessionId with trailing hyphen', () => {
    expect(() => toVolumeName('pfx', 'abc123-')).toThrow('Invalid sessionId');
  });

  it('throws for empty sessionId', () => {
    expect(() => toVolumeName('pfx', '')).toThrow('Invalid sessionId');
  });

  it('throws for sessionId with invalid characters', () => {
    expect(() => toVolumeName('pfx', 'abc_123')).toThrow('Invalid sessionId');
  });
});

describe('toK8sVolumeName', () => {
  it('returns a valid PVC name for a valid prefix', () => {
    expect(toK8sVolumeName('fastgpt-session', 'ABC123')).toBe('fastgpt-session-abc123');
  });

  it('normalizes uppercase and underscores in prefix', () => {
    expect(toK8sVolumeName('MPJY_volume', 'a1b2c3')).toBe('mpjy-volume-a1b2c3');
  });

  it('collapses separators and trims leading/trailing hyphens', () => {
    expect(toK8sVolumeName('--My__Prefix--', 'abc')).toBe('my-prefix-abc');
  });

  it('keeps legal dot separators in the prefix', () => {
    expect(toK8sVolumeName('my.company', 'abc')).toBe('my.company-abc');
  });

  it('throws when prefix contains no valid characters', () => {
    expect(() => toK8sVolumeName('___', 'abc')).toThrow('Invalid VM_VOLUME_NAME_PREFIX');
  });

  it('throws when the final PVC name exceeds 63 characters in one label', () => {
    expect(() => toK8sVolumeName('a'.repeat(50), 'b'.repeat(20))).toThrow('Invalid PVC name');
  });
});
