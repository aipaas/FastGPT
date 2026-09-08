export enum CodeClassNameEnum {
  guide = 'guide',
  questionguide = 'questionguide',
  mermaid = 'mermaid',
  echarts = 'echarts',
  quote = 'quote',
  files = 'files',
  latex = 'latex',
  iframe = 'iframe',
  html = 'html',
  svg = 'svg',
  video = 'video',
  audio = 'audio'
}

export const mdTextFormat = (text: string) => {
  // 处理 Windows 文件路径中的反斜杠，防止被 Markdown 转义：C:\path\file 或 c:\path\file
  text = text.replace(/([A-Za-z]:\\[^\s`\[\]()]*)/g, (match) => {
    return match.replace(/\\/g, '\\\\');
  });

  // 修复图片 alt 文本中含有未闭合的 [ 导致 CommonMark 解析失败的问题。
  // CommonMark 规则：alt 文本中的 [ 会打开嵌套层级，若对应的 ] 被转义为 \]，
  // 则嵌套永远无法关闭，导致图片整体解析失败（渲染为纯文本而非图片）。
  // 修复方式：将 alt 文本中未转义的 [ 替换为 \[，使其在 Markdown 中作为字面字符处理。
  // 注意：此步骤需在 LaTeX 转换之前执行，以便后续 \[...\] → $$...$$ 正常工作。
  text = text.replace(/!\[([^!]*?)\]\((https?:\/\/[^)\s]+)\)/g, (match, alt, url) => {
    if (!alt.includes('[')) return match;
    const fixedAlt = alt.replace(/(?<!\\)\[/g, '\\[');
    return `![${fixedAlt}](${url})`;
  });

  // NextChat function - Format latex to $$
  const pattern = /(```[\s\S]*?```|`.*?`)|\\\[([\s\S]*?[^\\])\\\]|\\\((.*?)\\\)/g;
  text = text.replace(pattern, (match, codeBlock, squareBracket, roundBracket) => {
    if (codeBlock) {
      return codeBlock;
    } else if (squareBracket) {
      return `$$${squareBracket}$$`;
    } else if (roundBracket) {
      return `$${roundBracket}$`;
    }
    return match;
  });

  // 处理 [quote:id] 格式引用，将 [quote:675934a198f46329dfc6d05a] 转换为 [675934a198f46329dfc6d05a](CITE)
  text = text
    // 处理 格式引用，将 [675934a198f46329dfc6d05a] 转换为 [675934a198f46329dfc6d05a](CITE)
    .replace(/\[([a-f0-9]{24})\](?!\()/g, '[$1](CITE)');
  // 将 "http://localhost:3000[675934a198f46329dfc6d05a](CITE)" -> "http://localhost:3000 [675934a198f46329dfc6d05a](CITE)"
  text = text.replace(
    /(https?:\/\/[^\s，。！？；：、\[\]]+?)(?=\[([a-f0-9]{24})\]\(CITE\))/g,
    '$1 '
  );

  // 处理链接后的中文标点符号，增加空格
  text = text.replace(/(https?:\/\/[^\s，。！？；：、]+)([，。！？；：、])/g, '$1 $2');

  // 去掉引用前多余的换行，防止引用徽章另起一行显示
  text = text.replace(/\n+((?:\[[a-f0-9]{24}\]\((?:CITE|QUOTE)[^)]*\)\s*)+)(?=\n|$)/g, '$1');

  return text;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 将文本中出现的、与本条消息沙箱文件( sandbox_get_file_url )匹配的文件名替换为可点击下载链接。
 * 跳过代码块、行内代码、已有链接/图片语法;长文件名优先,避免短名命中长名一部分。
 */
export const linkifyFileMentions = (text: string, fileLinkMap?: Map<string, string>): string => {
  if (!fileLinkMap || fileLinkMap.size === 0 || !text) return text;

  const entries = [...fileLinkMap.entries()].sort((a, b) => b[0].length - a[0].length);

  for (const [filename, url] of entries) {
    if (!filename.trim()) continue;
    const re = new RegExp(
      '(```[\\s\\S]*?```|`[^`\\n]*`|\\[[^\\]]*\\]\\([^)]*\\)|!\\[[^\\]]*\\]\\([^)]*\\)' +
        '|https?:\\/\\/[^\\s"\'<>“‘”’，。！？；：、\\[\\]()]*|www\\.[^\\s"\'<>“‘”’，。！？；：、\\[\\]()]*)' +
        `|((?<=^|[^\\w.\\\\-])((?:[\\w.\\/-]*\\/)?${escapeRegExp(filename)})(?![.\\w-]))`,
      'g'
    );
    text = text.replace(re, (full, skipRegion, token) => {
      if (skipRegion) return full;
      return `[${token}](<${url}>)`;
    });
  }

  return text;
};

/* ==================== 沙箱文件 URL 损坏修复(渲染层兜底) ==================== */
/* LLM 把 sandbox_get_file_url 返回的长 fileUrl 抄进回复正文时可能错 1 字符,导致签名校验失败。
   本条消息的工具输出(fileLinkMap)是权威来源:通过解码损坏 URL 的 payload(仅读 payload 段,免疫 header/signature 错字),
   与权威 objectKey 全串比对后整体替换为权威 URL。 */

const FILE_URL_MARKER = '/api/system/file/';

const BASE64URL_CHARS = /^[A-Za-z0-9_-]+$/;

/**
 * 解码 JWT 的 payload 段,返回 objectKey。不校验 header/signature 与签名(渲染层无密钥),
 * 因此天然容忍 header/signature 转录错误;payload 段被抄坏或结构非法时返回 undefined(fail-closed)。
 */
export function decodeObjectKeyFromJwt(token: string): string | undefined {
  const parts = token.split('.');
  const payloadPart = parts[1];
  if (!payloadPart || !BASE64URL_CHARS.test(payloadPart)) return undefined;

  try {
    const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const payload = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    const isValid = (val: unknown): val is { objectKey: string } =>
      !!val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      typeof (val as { objectKey?: unknown }).objectKey === 'string' &&
      (val as { objectKey: string }).objectKey.length > 0 &&
      (val as { type?: unknown }).type === undefined;
    if (isValid(payload)) {
      return payload.objectKey;
    }
  } catch (error) {
    return undefined;
  }
  return undefined;
}

/**
 * JWT 由 header.payload.signature 三段组成(仅 2 个内部 dot,每段只含 base64url 字符);
 * 其后若粘连正文(英文句号/单词、中文、查询串等)无法在 URL 捕获中区分时,
 * 以第 3 个 dot 或首个非 base64url 字符为 JWT 边界,剩余部分作为 tail 保留,避免替换时误删正文。
 */
const extractJwtTail = (raw: string): { jwt: string; tail: string } => {
  let dotCount = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '.') {
      dotCount++;
      if (dotCount === 3) return { jwt: raw.slice(0, i), tail: raw.slice(i) };
    } else if (!BASE64URL_CHARS.test(ch)) {
      // 非 base64url 字符(中文、通配符等)视为 URL 结束后的粘连正文,从该处截断
      return { jwt: raw.slice(0, i), tail: raw.slice(i) };
    }
  }
  return { jwt: raw, tail: '' };
};

const levenshteinAtMost2 = (a: string, b: string): boolean => {
  // 长度差 >2 时编辑距离必 >2
  if (Math.abs(a.length - b.length) > 2) return false;
  if (a === b) return true;
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] <= 2;
};

type AuthorityFileUrl = { url: string; objectKey: string };

/**
 * 把正文中转录损坏的沙箱文件 URL(权威比对见下方阶梯)替换为 fileLinkMap 中的权威 URL。
 * 只处理解码出的 objectKey 以 chat/ 开头的本类文件 URL;代码块/行内代码内不修;
 * 无法与权威比对(解码失败且无文件名兜底等)一律原样保留。
 */
export const repairSandboxFileUrls = (text: string, fileLinkMap?: Map<string, string>): string => {
  if (!text || !fileLinkMap || fileLinkMap.size === 0) return text;

  const authorities: AuthorityFileUrl[] = [];
  for (const url of fileLinkMap.values()) {
    const markerIdx = url.lastIndexOf(FILE_URL_MARKER);
    if (markerIdx === -1) continue;
    const objectKey = decodeObjectKeyFromJwt(url.slice(markerIdx + FILE_URL_MARKER.length));
    if (objectKey?.startsWith('chat/')) {
      authorities.push({ url, objectKey });
    }
  }
  if (authorities.length === 0) return text;

  // 跳过代码块/行内代码,其余 URL 均扫描(不跳过 [...](url) 与 <url>,以便修复链接目标)
  const scanRe = /(```[\s\S]*?```|`[^\n]*`)|https?:\/\/[^\s"'<>“‘”’，。！？；：、\[\]()]*/g;

  const edits: { start: number; end: number; replacement: string }[] = [];
  let match: RegExpExecArray | null;

  while ((match = scanRe.exec(text)) !== null) {
    const [full, codeRegion] = match;
    if (codeRegion) continue; // 代码块/行内代码内不修

    const url = full;
    const start = match.index;
    const captureEnd = match.index + full.length;
    const markerIdx = url.lastIndexOf(FILE_URL_MARKER);
    if (markerIdx === -1) continue; // 非 /api/system/file/ 形态 URL 不动
    const raw = url.slice(markerIdx + FILE_URL_MARKER.length);
    const { jwt } = extractJwtTail(raw);
    const jwtEnd = start + markerIdx + FILE_URL_MARKER.length + jwt.length;
    const decodedObjectKey = decodeObjectKeyFromJwt(jwt);

    let edit: { start: number; end: number; replacement: string } | undefined;

    // 阶梯1:URL 与权威 URL 逐字符相等 → 不动(幂等短路,也覆盖 linkify 已产出的权威链接)
    const authorityEqual = authorities.find((a) => a.url === url);

    if (!authorityEqual && decodedObjectKey) {
      // 阶梯2:objectKey 全串相等 → 整体替换
      const exact = authorities.find((a) => a.objectKey === decodedObjectKey);
      if (exact) {
        // 替换区间只到 JWT 结束,粘连的尾巴(英文句号/单词)留在区间外原样保留
        edit = { start, end: jwtEnd, replacement: exact.url };
      } else if (decodedObjectKey.startsWith('chat/')) {
        // 阶梯3:payload 段少量错抄(编辑距离 ≤2)且唯一命中 → 替换
        const candidates = authorities.filter((a) =>
          levenshteinAtMost2(decodedObjectKey, a.objectKey)
        );
        if (candidates.length === 1) {
          edit = { start, end: jwtEnd, replacement: candidates[0].url };
        }
      }
    }

    // 阶梯4:payload 整体抄坏(解码失败/结构非法)+ 位于 [...](label) markdown 链接内且 label 唯一命中 map key
    // → 无法定位 JWT 边界,整体替换 URL 捕获区间(捕获以 ) / > / 空白 / 标点等为界)
    if (!edit && !decodedObjectKey) {
      const labelMatch = /\[([^\]\n]*)\]\s*\(\s*<?$/.exec(text.slice(0, start));
      const label = labelMatch?.[1];
      if (label && fileLinkMap.has(label)) {
        edit = { start, end: captureEnd, replacement: fileLinkMap.get(label)! };
      }
    }

    // 替换内容与原文一致时跳过(幂等短路,保持原字符串引用)
    if (edit && text.slice(edit.start, edit.end) !== edit.replacement) {
      edits.push(edit);
    }
  }

  if (edits.length === 0) return text;

  let result = '';
  let cursor = 0;
  for (const edit of edits) {
    result += text.slice(cursor, edit.start);
    result += edit.replacement;
    cursor = edit.end;
  }
  return result + text.slice(cursor);
};

/**
 * 将 Markdown 图片语法转换为 HTML img 标签
 * 修复图片在 HTML 块（如 <table>、<div>）内无法渲染的问题：
 * remark 不处理原始 HTML 块内的内联 Markdown 语法，
 * 转换为 <img> 后 rehype-raw 可以正确解析。
 * 代码块内的图片语法会被跳过。
 */
export const convertMdImagesToHtml = (text: string): string => {
  const pattern = /(```[\s\S]*?```|`[^`]+`)|(!\[([^\]]*)\]\(([^)]+)\))/g;
  return text.replace(pattern, (match, codeBlock, _imageMatch, alt, src) => {
    if (codeBlock) return codeBlock;
    const escapedAlt = (alt || '').replace(/"/g, '&quot;');
    return `<img src="${src}" alt="${escapedAlt}">`;
  });
};

const SHIMMER_DIV =
  '<div class="img-stream-placeholder"><div class="img-stream-placeholder-inner"></div></div>';

const COMPLETE_IMG_RE = /!\[[^\]]*\]\([^)]+\)/g;
const INCOMPLETE_IMG_RE = /!\[[^\]]*(?:\](?:\([^)]*)?)?$/;

/**
 * 流式输出过程中检测末尾不完整的图片语法（如 ![](url 还没闭合)，
 * 替换为 shimmer 占位符，避免用户看到逐字输出的原始图片 markdown 文本。
 * 仅在 showAnimation 为 true 时处理；历史消息中图片语法都是完整的，不受影响。
 */
export const resolveImgStreamPlaceholder = (text: string, showAnimation: boolean): string => {
  if (!showAnimation) return text;

  let result = '';
  let lastEnd = 0;

  COMPLETE_IMG_RE.lastIndex = 0;
  let completeMatch: RegExpExecArray | null;

  while ((completeMatch = COMPLETE_IMG_RE.exec(text)) !== null) {
    // Check the segment before this complete match for incomplete syntax
    const segment = text.slice(lastEnd, completeMatch.index);
    const incompleteMatch = INCOMPLETE_IMG_RE.exec(segment);

    if (incompleteMatch) {
      result += segment.slice(0, incompleteMatch.index) + SHIMMER_DIV;
      result += segment.slice(incompleteMatch.index + incompleteMatch[0].length);
    } else {
      result += segment;
    }

    result += completeMatch[0];
    lastEnd = completeMatch.index + completeMatch[0].length;
  }

  // Handle the final segment after the last complete match
  const finalSegment = text.slice(lastEnd);
  const finalIncomplete = INCOMPLETE_IMG_RE.exec(finalSegment);

  if (finalIncomplete) {
    result += finalSegment.slice(0, finalIncomplete.index) + SHIMMER_DIV;
    result += finalSegment.slice(finalIncomplete.index + finalIncomplete[0].length);
  } else {
    result += finalSegment;
  }

  return result;
};
