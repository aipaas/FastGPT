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

    // Handle numbered headings (ol > li structure)
    turndownService.addRule('numberedHeadings', {
      filter: (node: any) => {
        if (node.nodeName !== 'LI' || !node.parentNode || node.parentNode.nodeName !== 'OL') {
          return false;
        }
        const firstChild = node.firstChild;
        if (
          firstChild &&
          firstChild.nodeName === 'A' &&
          firstChild.getAttribute &&
          firstChild.getAttribute('id')
        ) {
          return true;
        }
        return false;
      },
      replacement: (content: any, node: any) => {
        let currentOl = node.parentNode;
        const olStack: any[] = [];
        while (currentOl && currentOl.nodeName === 'OL') {
          olStack.unshift(currentOl);
          if (currentOl.parentNode && currentOl.parentNode.nodeName === 'LI') {
            currentOl = currentOl.parentNode.parentNode;
          } else {
            break;
          }
        }
        const level = Math.min(olStack.length, 6);
        const hashes = '#'.repeat(level);
        const trimmedContent = content.trim();
        return `\n\n${hashes} ${trimmedContent}\n\n`;
      }
    });

    // Handle empty paragraphs
    turndownService.addRule('emptyParagraph', {
      filter: (node: any) => {
        if (node.nodeName !== 'P') {
          return false;
        }
        const text = node.textContent || '';
        if (text.trim() === '' || (node.innerHTML && node.innerHTML.trim() === '<br>')) {
          return true;
        }
        return false;
      },
      replacement: () => {
        return '\n\n';
      }
    });

    // // Uniform image handling
    // turndownService.addRule('uniformImage', {
    //   filter: 'img',
    //   replacement: (_content: any, node: any) => {
    //     const alt = node.getAttribute('alt') || '';
    //     const src = node.getAttribute('src') || '';
    //     // Keep original src for processing, will be replaced by processBase64Images
    //     return `![${alt}](${src})`;
    //   }
    // });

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
