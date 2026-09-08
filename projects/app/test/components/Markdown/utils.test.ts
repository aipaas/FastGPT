import { describe, it, expect } from 'vitest';
import {
  mdTextFormat,
  CodeClassNameEnum,
  linkifyFileMentions,
  decodeObjectKeyFromJwt,
  repairSandboxFileUrls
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

  describe('decodeObjectKeyFromJwt', () => {
    const b64url = (s: string) => Buffer.from(s, 'utf-8').toString('base64url');
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const objectKey = 'chat/appId/userId/chatId/周报[2026]_AbCdEf.pdf';
    const payload = b64url(JSON.stringify({ objectKey }));
    const signature = b64url('0123456789abcdef0123456789abcdef');

    it('should decode objectKey from a valid token with CJK filename', () => {
      expect(decodeObjectKeyFromJwt(`${header}.${payload}.${signature}`)).toBe(objectKey);
    });

    it('should return undefined for garbage / missing segments', () => {
      expect(decodeObjectKeyFromJwt('not-a-jwt')).toBeUndefined();
      expect(decodeObjectKeyFromJwt('a.b')).toBeUndefined();
      expect(decodeObjectKeyFromJwt(`${header}.`)).toBeUndefined();
    });

    it('should return undefined when payload segment contains invalid chars', () => {
      const badPayload = `${payload.slice(0, 4)}中文${payload.slice(4)}`;
      expect(decodeObjectKeyFromJwt(`${header}.${badPayload}.${signature}`)).toBeUndefined();
      expect(decodeObjectKeyFromJwt(`${header}.abc*def.${signature}`)).toBeUndefined();
    });

    it('should return undefined when payload is not a valid objectKey token', () => {
      const noKey = b64url(JSON.stringify({ foo: 'bar' }));
      const emptyKey = b64url(JSON.stringify({ objectKey: '' }));
      const wrongType = b64url(JSON.stringify({ objectKey, type: 'download' }));
      expect(decodeObjectKeyFromJwt(`${header}.${noKey}.${signature}`)).toBeUndefined();
      expect(decodeObjectKeyFromJwt(`${header}.${emptyKey}.${signature}`)).toBeUndefined();
      expect(decodeObjectKeyFromJwt(`${header}.${wrongType}.${signature}`)).toBeUndefined();
    });

    it('should decode payload when token is truncated to 2 segments (no signature)', () => {
      expect(decodeObjectKeyFromJwt(`${header}.${payload}`)).toBe(objectKey);
    });
  });

  describe('repairSandboxFileUrls', () => {
    const b64url = (s: string) => Buffer.from(s, 'utf-8').toString('base64url');
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const signature = b64url('0123456789abcdef0123456789abcdef');
    const ENDPOINT = 'https://example.com/api/system/file/';
    // 展示名 ≠ objectKey 尾段:map key 为 周报(2026).pdf,objectKey 尾段为 S3 改写后的 周报[2026]_AbCdEf.pdf
    const objectKey = 'chat/appId/userId/chatId/周报[2026]_AbCdEf.pdf';
    const authorityUrl = `${ENDPOINT}${header}.${b64url(JSON.stringify({ objectKey }))}.${signature}`;
    const map = () => new Map([['周报(2026).pdf', authorityUrl]]);

    const buildBrokenUrl = ({
      corruptHeader = false,
      corruptSignature = false,
      brokenPayload
    }: {
      corruptHeader?: boolean;
      corruptSignature?: boolean;
      brokenPayload?: string;
    } = {}) => {
      let h = header;
      let s = signature;
      if (corruptHeader) {
        h = `${h.slice(0, 6)}${h[6] === 'Z' ? 'Y' : 'Z'}${h.slice(7)}`;
      }
      if (corruptSignature) {
        s = `${s.slice(0, 5)}${s[5] === 'Z' ? 'Y' : 'Z'}${s.slice(6)}`;
      }
      const payload = brokenPayload ?? b64url(JSON.stringify({ objectKey }));
      return `${ENDPOINT}${h}.${payload}.${s}`;
    };

    it('should leave an authoritative URL untouched (idempotent short-circuit)', () => {
      const text = `文件在这里:${authorityUrl} 请查收`;
      expect(repairSandboxFileUrls(text, map())).toBe(text);
    });

    it('should repair URL whose header has 1 char corrupted (reported case)', () => {
      const broken = buildBrokenUrl({ corruptHeader: true });
      const text = `下载链接:${broken}`;
      expect(repairSandboxFileUrls(text, map())).toBe(`下载链接:${authorityUrl}`);
    });

    it('should repair URL whose signature has 1 char corrupted', () => {
      const broken = buildBrokenUrl({ corruptSignature: true });
      const text = `下载链接:${broken}`;
      expect(repairSandboxFileUrls(text, map())).toBe(`下载链接:${authorityUrl}`);
    });

    it('should repair URL followed by Chinese punctuation / glued tail', () => {
      const broken = buildBrokenUrl({ corruptSignature: true });
      // 中文标点(URL 字符集天然排除)与粘连英文句号
      expect(repairSandboxFileUrls(`文件:${broken}。`, map())).toBe(`文件:${authorityUrl}。`);
      expect(repairSandboxFileUrls(`文件:${broken}.`, map())).toBe(`文件:${authorityUrl}.`);
      expect(repairSandboxFileUrls(`文件:${broken}.请下载`, map())).toBe(
        `文件:${authorityUrl}.请下载`
      );
      // 中文直接粘连(无空格无标点):截断于首个非 base64url 字符,正文保留
      expect(repairSandboxFileUrls(`文件:${broken}请查收`, map())).toBe(
        `文件:${authorityUrl}请查收`
      );
    });

    it('should repair multiple broken URLs and be idempotent', () => {
      const brokenA = buildBrokenUrl({ corruptHeader: true });
      const brokenB = buildBrokenUrl({ corruptSignature: true });
      const text = `链接A:${brokenA}\n链接B:${brokenB}`;
      const once = repairSandboxFileUrls(text, map());
      expect(once).toBe(`链接A:${authorityUrl}\n链接B:${authorityUrl}`);
      expect(repairSandboxFileUrls(once, map())).toBe(once);
    });

    it('should repair payload with ≤2 char corruption, keep longer corruption as-is', () => {
      const dist1Key = objectKey.replace('Ef.pdf', 'Ed.pdf'); // 1 字符
      const dist2Key = objectKey.replace('Ef.pdf', 'Dd.pdf'); // 2 字符
      const dist3Key = objectKey.replace('AbCd', 'zyxw'); // 4 字符
      const url1 = `${ENDPOINT}${header}.${b64url(JSON.stringify({ objectKey: dist1Key }))}.${signature}`;
      const url2 = `${ENDPOINT}${header}.${b64url(JSON.stringify({ objectKey: dist2Key }))}.${signature}`;
      const url3 = `${ENDPOINT}${header}.${b64url(JSON.stringify({ objectKey: dist3Key }))}.${signature}`;
      expect(repairSandboxFileUrls(`文件:${url1}`, map())).toBe(`文件:${authorityUrl}`);
      expect(repairSandboxFileUrls(`文件:${url2}`, map())).toBe(`文件:${authorityUrl}`);
      // 距离超限 → 原样保留
      expect(repairSandboxFileUrls(`文件:${url3}`, map())).toBe(`文件:${url3}`);
    });

    it('should repair href of markdown link and autolink while keeping label', () => {
      const broken = buildBrokenUrl({ corruptSignature: true });
      const labelBroken = buildBrokenUrl({ corruptSignature: true });
      expect(repairSandboxFileUrls(`[下载](<${broken}>)`, map())).toBe(`[下载](<${authorityUrl}>)`);
      expect(repairSandboxFileUrls(`见 <${broken}> 下载`, map())).toBe(`见 <${authorityUrl}> 下载`);
      // payload 完全抄坏 + label 唯一命中 map key → 仅换 href
      const garbled = `${ENDPOINT}${header}.xxxxxxxxxxxx.${signature}`;
      expect(repairSandboxFileUrls(`[周报(2026).pdf](<${garbled}>)`, map())).toBe(
        `[周报(2026).pdf](<${authorityUrl}>)`
      );
    });

    it('should skip damaged URLs inside code fences and inline code', () => {
      const broken = buildBrokenUrl({ corruptHeader: true });
      const fence = '```\n' + broken + '\n```';
      const inline = '`' + broken + '`';
      expect(repairSandboxFileUrls(fence, map())).toBe(fence);
      expect(repairSandboxFileUrls(inline, map())).toBe(inline);
      expect(repairSandboxFileUrls(`text ${broken} ${inline} end`, map())).toBe(
        `text ${authorityUrl} ${inline} end`
      );
    });

    it('should return input unchanged when map or text is empty', () => {
      const broken = buildBrokenUrl({ corruptHeader: true });
      expect(repairSandboxFileUrls(broken)).toBe(broken);
      expect(repairSandboxFileUrls(broken, new Map())).toBe(broken);
      expect(repairSandboxFileUrls('', map())).toBe('');
    });

    it('should keep external file URLs untouched while repairing chat ones', () => {
      const datasetUrl = `${ENDPOINT}${header}.${b64url(
        JSON.stringify({ objectKey: 'dataset/xxx/parsed/周报.pdf' })
      )}.${signature}`;
      const otherUrl = 'https://other.com/api/system/file/abc';
      const broken = buildBrokenUrl({ corruptHeader: true });
      const text = `外部:${datasetUrl} ${otherUrl} 沙箱:${broken}`;
      expect(repairSandboxFileUrls(text, map())).toBe(
        `外部:${datasetUrl} ${otherUrl} 沙箱:${authorityUrl}`
      );
    });

    it('should match by decoded objectKey rather than by filename', () => {
      // map key 周报(2026).pdf 展示名 ≠ objectKey 尾段 周报[2026]_AbCdEf.pdf,仍按 objectKey 全串命中修复
      const broken = buildBrokenUrl({ corruptHeader: true });
      const text = `文件:${broken}`;
      expect(repairSandboxFileUrls(text, map())).toBe(`文件:${authorityUrl}`);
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
