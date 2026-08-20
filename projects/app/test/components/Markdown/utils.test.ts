import { describe, it, expect } from 'vitest';
import {
  mdTextFormat,
  CodeClassNameEnum,
  deduplicateAdjacentCites
} from '@/components/Markdown/utils';

describe('Markdown utils', () => {
  describe('mdTextFormat', () => {
    it('should format latex expressions correctly', () => {
      const input = 'Here is some math: \\[x^2 + y^2 = z^2\\] and inline \\(a+b=c\\)';
      const expected = 'Here is some math: $$x^2 + y^2 = z^2$$ and inline $a+b=c$';
      expect(mdTextFormat(input)).toBe(expected);
    });

    it('should not format latex expressions inside code blocks', () => {
      const input = '```math\n\\[x^2\\]\n```\n`\\[y^2\\]`';
      expect(mdTextFormat(input)).toBe(input);
    });

    it('should convert quote references to proper markdown links', () => {
      const input = '[123456789012345678901234]';
      const expected = '[123456789012345678901234](CITE)';
      expect(mdTextFormat(input)).toBe(expected);
    });

    it('should not convert invalid quote references', () => {
      const input = '[12345] [abcdef] [123456789012345678901234](test)';
      expect(mdTextFormat(input)).toBe(input);
    });

    it('should add spaces between URLs and Chinese punctuation', () => {
      const input = 'Check https://example.com，here。';
      const expected = 'Check https://example.com ，here。';
      expect(mdTextFormat(input)).toBe(expected);
    });

    it('should handle complex text with multiple patterns', () => {
      const input =
        'Math \\[x^2\\] with link https://test.com，and quote [123456789012345678901234]';
      const expected =
        'Math $$x^2$$ with link https://test.com ，and quote [123456789012345678901234](CITE)';
      expect(mdTextFormat(input)).toBe(expected);
    });
  });

  describe('deduplicateAdjacentCites', () => {
    const quoteA = '123456789012345678901234';
    const quoteB = 'abcdefabcdefabcdefabcdef';
    const quoteC = 'fedcbafedcbafedcbafedcba';
    const citeA = `[${quoteA}](CITE)`;
    const citeB = `[${quoteB}](QUOTE)`;
    const citeC = `[${quoteC}](CITE)`;
    const citeSourceMap = new Map([
      [quoteA, { collectionId: 'collection-1' }],
      [quoteB, { collectionId: 'collection-1' }],
      [quoteC, { collectionId: 'collection-2' }]
    ]);

    it('should remove adjacent citations with the same quote id', () => {
      expect(deduplicateAdjacentCites(`${citeA}${citeA}`, citeSourceMap)).toBe(citeA);
    });

    it('should remove whitespace-separated citations from the same collection', () => {
      expect(deduplicateAdjacentCites(`${citeA} \n${citeB}`, citeSourceMap)).toBe(citeA);
    });

    it('should keep non-adjacent citations from the same collection', () => {
      const input = `${citeA} some text ${citeB}`;
      expect(deduplicateAdjacentCites(input, citeSourceMap)).toBe(input);
    });

    it('should keep adjacent citations from different collections', () => {
      const input = `${citeA}${citeC}`;
      expect(deduplicateAdjacentCites(input, citeSourceMap)).toBe(input);
    });

    it('should keep citations missing from the source map', () => {
      const unknownCite = '[000000000000000000000000](CITE)';
      const input = `${unknownCite}${unknownCite}`;
      expect(deduplicateAdjacentCites(input, citeSourceMap)).toBe(input);
    });
  });

  describe('CodeClassNameEnum', () => {
    it('should have correct enum values', () => {
      expect(CodeClassNameEnum.guide).toBe('guide');
      expect(CodeClassNameEnum.questionguide).toBe('questionguide');
      expect(CodeClassNameEnum.mermaid).toBe('mermaid');
      expect(CodeClassNameEnum.echarts).toBe('echarts');
      expect(CodeClassNameEnum.quote).toBe('quote');
      expect(CodeClassNameEnum.files).toBe('files');
      expect(CodeClassNameEnum.latex).toBe('latex');
      expect(CodeClassNameEnum.iframe).toBe('iframe');
      expect(CodeClassNameEnum.html).toBe('html');
      expect(CodeClassNameEnum.svg).toBe('svg');
      expect(CodeClassNameEnum.video).toBe('video');
      expect(CodeClassNameEnum.audio).toBe('audio');
    });
  });
});
