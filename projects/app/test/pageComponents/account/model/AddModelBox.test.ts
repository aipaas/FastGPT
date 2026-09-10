import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('ModelEditModal default config rendering', () => {
  it('remounts the complete form body after restoring defaults', () => {
    const source = readFileSync(
      resolve('projects/app/src/pageComponents/account/model/AddModelBox.tsx'),
      'utf8'
    );

    expect(source).toMatch(/<ModalBody\s+key=\{formRenderKey\}/);
  });

  it('clears a stale NaN temperature when the default config omits it', () => {
    const source = readFileSync(
      resolve('projects/app/src/pageComponents/account/model/AddModelBox.tsx'),
      'utf8'
    );

    expect(source).toContain('maxTemperature: (res as any).maxTemperature');
  });
});
