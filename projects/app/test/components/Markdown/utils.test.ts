import { describe, it, expect } from 'vitest';
import { mdTextFormat, CodeClassNameEnum, linkifyFileMentions } from '@/components/Markdown/utils';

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

  describe('linkifyFileMentions', () => {
    const map = (obj: Record<string, string>) => new Map(Object.entries(obj));

    it('should linkify filename mentions', () => {
      const input = '详细报告文件已经生成 : foo.md (见上方下载卡片)';
      const expected = '详细报告文件已经生成 : [foo.md](<https://x.com/foo.md>) (见上方下载卡片)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should linkify filename with path prefix', () => {
      const input = '报告保存在 output/foo.md 中';
      const expected = '报告保存在 [output/foo.md](<https://x.com/foo.md>) 中';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should skip code blocks and inline code', () => {
      const input = '```\nfoo.md\n```\n`foo.md` foo.md';
      const expected = '```\nfoo.md\n```\n`foo.md` [foo.md](<https://x.com/foo.md>)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should skip existing markdown links and images', () => {
      const input = '[foo.md](https://old.com) ![foo.md](https://old.com/img) foo.md';
      const expected =
        '[foo.md](https://old.com) ![foo.md](https://old.com/img) [foo.md](<https://x.com/foo.md>)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should skip bare URLs containing the filename', () => {
      const input = '见 https://example.com/a/foo.md 和 foo.md';
      const expected = '见 https://example.com/a/foo.md 和 [foo.md](<https://x.com/foo.md>)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should prefer longer filename matches', () => {
      const input = '生成了 x_a.md';
      const expected = '生成了 [x_a.md](<https://x.com/x_a.md>)';
      expect(
        linkifyFileMentions(
          input,
          map({ 'a.md': 'https://x.com/a.md', 'x_a.md': 'https://x.com/x_a.md' })
        )
      ).toBe(expected);
    });

    it('should not match filename inside a longer name', () => {
      const input = '文件 x_a.md 和 foo.md.bak';
      expect(linkifyFileMentions(input, map({ 'a.md': 'https://x.com/a.md' }))).toBe(input);
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(input);
    });

    it('should linkify multiple files and tolerate punctuation', () => {
      const input = '已生成 foo.md，以及 bar.md。';
      const expected =
        '已生成 [foo.md](<https://x.com/foo.md>)，以及 [bar.md](<https://x.com/bar.md>)。';
      expect(
        linkifyFileMentions(
          input,
          map({ 'foo.md': 'https://x.com/foo.md', 'bar.md': 'https://x.com/bar.md' })
        )
      ).toBe(expected);
    });

    it('should return input unchanged when map is empty or undefined', () => {
      const input = '文件 foo.md 已生成';
      expect(linkifyFileMentions(input)).toBe(input);
      expect(linkifyFileMentions(input, new Map())).toBe(input);
      expect(linkifyFileMentions('', map({ 'foo.md': 'https://x.com/foo.md' }))).toBe('');
    });

    it('should linkify CJK filenames', () => {
      const input = '报告已生成:测试报告.md,请查收';
      const expected = '报告已生成:[测试报告.md](<https://x.com/测试报告.md>),请查收';
      expect(linkifyFileMentions(input, map({ '测试报告.md': 'https://x.com/测试报告.md' }))).toBe(
        expected
      );
    });

    it('should linkify filenames with spaces and parentheses', () => {
      const input = '文件 my report(2026).pdf 已保存';
      const expected = '文件 [my report(2026).pdf](<https://x.com/my%20report.pdf>) 已保存';
      expect(
        linkifyFileMentions(input, map({ 'my report(2026).pdf': 'https://x.com/my%20report.pdf' }))
      ).toBe(expected);
    });

    it('should ignore empty or whitespace-only filenames', () => {
      const input = '这是普通的中文文本,不该被插入链接。';
      expect(linkifyFileMentions(input, map({ '': 'https://x.com/empty' }))).toBe(input);
      expect(linkifyFileMentions(input, map({ '   ': 'https://x.com/blank' }))).toBe(input);
    });

    it('should be idempotent on repeated runs', () => {
      const input = '文件 foo.md 已生成';
      const once = linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }));
      const twice = linkifyFileMentions(once, map({ 'foo.md': 'https://x.com/foo.md' }));
      expect(twice).toBe(once);
    });

    it('should skip www bare URLs containing the filename', () => {
      const input = '见 www.example.com/a/foo.md 和 foo.md';
      const expected = '见 www.example.com/a/foo.md 和 [foo.md](<https://x.com/foo.md>)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
    });

    it('should handle mixed path prefixes and basenames', () => {
      const input = '生成了 output/foo.md 和 bar.md';
      const expected =
        '生成了 [output/foo.md](<https://x.com/foo.md>) 和 [bar.md](<https://x.com/bar.md>)';
      expect(
        linkifyFileMentions(
          input,
          map({ 'foo.md': 'https://x.com/foo.md', 'bar.md': 'https://x.com/bar.md' })
        )
      ).toBe(expected);
    });

    it('should not corrupt text when filename matches no boundary', () => {
      const input = '版本 foo.md.txt 更新了 foo.md';
      const expected = '版本 foo.md.txt 更新了 [foo.md](<https://x.com/foo.md>)';
      expect(linkifyFileMentions(input, map({ 'foo.md': 'https://x.com/foo.md' }))).toBe(expected);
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
