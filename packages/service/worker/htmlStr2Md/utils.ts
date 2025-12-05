import TurndownService from 'turndown';
import { type ImageType } from '../readFile/type';
import { matchMdImg } from '@fastgpt/global/common/string/markdown';
import { getNanoid } from '@fastgpt/global/common/string/tools';
// @ts-ignore
const turndownPluginGfm = require('joplin-turndown-plugin-gfm');

const processBase64Images = (htmlContent: string) => {
  const base64Regex = /src="data:([^;]+);base64,([^"]+)"/g;
  const images: ImageType[] = [];

  const processedHtml = htmlContent.replace(base64Regex, (match, mime, base64Data) => {
    const uuid = `IMAGE_${getNanoid(12)}_IMAGE`;
    images.push({
      uuid,
      base64: base64Data,
      mime
    });
    return `src="${uuid}"`;
  });

  return { processedHtml, images };
};

export const html2md = (
  html: string
): {
  rawText: string;
  imageList: ImageType[];
} => {
  const turndownService = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '_',
    strongDelimiter: '**',
    linkStyle: 'inlined',
    linkReferenceStyle: 'full'
  });

  try {
    turndownService.remove(['i', 'script', 'iframe', 'style']);
    turndownService.use(turndownPluginGfm.gfm);

    // Keep table HTML format instead of converting to Markdown
    turndownService.addRule('keepTableAsHtml', {
      filter: ['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'],
      replacement: (_content: any, node: any) => {
        return node.outerHTML;
      }
    });

    // 处理包含标题的 ol 元素
    turndownService.addRule('headingContainerOl', {
      filter: (node: any) => {
        if (node.nodeName !== 'OL') return false;

        // 检查 ol 的子元素中是否包含带 bookmark 的 li
        if (node.children) {
          for (let i = 0; i < node.children.length; i++) {
            const child = node.children[i];
            if (child.nodeName === 'LI') {
              const firstChild = child.firstChild;
              if (
                firstChild &&
                firstChild.nodeName === 'A' &&
                firstChild.getAttribute &&
                firstChild.getAttribute('id')
              ) {
                return true;
              }
            }
          }
        }
        return false;
      },
      replacement: (content: any, node: any) => {
        // 直接返回内容，不添加列表包装
        return content;
      }
    });

    // 处理带编号的标题（ol > li 结构）
    turndownService.addRule('numberedHeadings', {
      filter: (node: any) => {
        // 检查是否是 li 元素，且其父元素是 ol
        if (node.nodeName !== 'LI' || !node.parentNode || node.parentNode.nodeName !== 'OL') {
          return false;
        }
        // 检查 li 的第一个子元素是否是 bookmark anchor
        const firstChild = node.firstChild;
        if (
          firstChild &&
          firstChild.nodeName === 'A' &&
          firstChild.getAttribute &&
          firstChild.getAttribute('id')
        ) {
          // 只匹配以 _Toc 开头的 bookmark（这些是目录/标题）
          // 排除 _Hlk 开头的 bookmark（这些是超链接/正文书签）
          const bookmarkId = firstChild.getAttribute('id');
          if (bookmarkId && bookmarkId.startsWith('_Toc')) {
            return true;
          }
        }
        return false;
      },
      replacement: (content: any, node: any) => {
        // 从文档结构计算层级（根据嵌套深度）
        let currentOl = node.parentNode;

        // 从最外层开始收集嵌套深度
        const olStack: any[] = [];
        while (currentOl && currentOl.nodeName === 'OL') {
          olStack.unshift(currentOl);
          if (currentOl.parentNode && currentOl.parentNode.nodeName === 'LI') {
            currentOl = currentOl.parentNode.parentNode;
          } else {
            break;
          }
        }

        // 层级由嵌套深度决定
        const level = Math.min(olStack.length, 6);
        const hashes = '#'.repeat(level);

        // 检查内容本身是否已包含编号（如 "1.1 标题" 或 "1 标题"）
        // 如果内容已有编号，直接使用；否则不添加编号
        const trimmedContent = content.trim();

        // 返回纯标题，不带任何列表标记
        return `\n\n${hashes} ${trimmedContent}\n\n`;
      }
    });

    // 移除嵌套在 ol > li 中的内容的列表标记
    turndownService.addRule('removeListMarkersFromHeadings', {
      filter: (node: any) => {
        // 检查是否是包含标题的 li 元素
        if (node.nodeName !== 'LI' || !node.parentNode || node.parentNode.nodeName !== 'OL') {
          return false;
        }
        // 检查是否已经被 numberedHeadings 处理过
        const firstChild = node.firstChild;
        if (
          firstChild &&
          firstChild.nodeName === 'A' &&
          firstChild.getAttribute &&
          firstChild.getAttribute('id')
        ) {
          return false; // 已经被 numberedHeadings 处理，跳过
        }
        return false; // 其他情况也跳过，让默认规则处理
      },
      replacement: () => {
        return ''; // 不应该到达这里
      }
    });

    // Handle empty paragraphs
    turndownService.addRule('emptyParagraph', {
      filter: (node: any) => {
        if (node.nodeName !== 'P') {
          return false;
        }
        const text = node.textContent || '';
        const innerHTML = node.innerHTML || '';

        // 如果段落包含图片，不视为空段落
        if (innerHTML.includes('<img')) {
          return false;
        }

        // 如果段落只包含空白字符或只有 br 标签
        if (text.trim() === '' || innerHTML.trim() === '<br>') {
          return true;
        }
        return false;
      },
      replacement: () => {
        // 返回两个换行符，产生一个空行
        return '\n\n';
      }
    });

    // add custom handling for media tag
    turndownService.addRule('media', {
      filter: ['video', 'source', 'audio'],
      replacement: function (content, node) {
        const mediaNode = node as HTMLVideoElement | HTMLAudioElement | HTMLSourceElement;
        const src = mediaNode.getAttribute('src');
        const sources = mediaNode.getElementsByTagName('source');
        const firstSourceSrc = sources.length > 0 ? sources[0].getAttribute('src') : null;
        const mediaSrc = src || firstSourceSrc;

        if (mediaSrc) {
          return `[${mediaSrc}](${mediaSrc}) `;
        }

        return content;
      }
    });

    // Base64 img to id, otherwise it will occupy memory when going to md
    const { processedHtml, images } = processBase64Images(html);
    const md = turndownService.turndown(processedHtml);
    const { text, imageList } = matchMdImg(md);

    return {
      rawText: text,
      imageList: [...images, ...imageList]
    };
  } catch (error) {
    console.log('html 2 markdown error', error);
    return {
      rawText: '',
      imageList: []
    };
  }
};
