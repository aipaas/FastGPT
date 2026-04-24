import * as fs from 'fs';
import * as cheerio from 'cheerio';

import { defaultMaxChunkSize } from '../../core/dataset/training/utils';
import { getErrText } from '../error/utils';
import { simpleText } from './tools';
import { getTextValidLength } from './utils';

export const CUSTOM_SPLIT_SIGN = '-----CUSTOM_SPLIT_SIGN-----';

// 简化版的 getTextValidLength 函数
const getTextValidLength = (text: string): number => {
  return text.length;
};


export type SplitProps = {
  text: string;
  chunkSize: number;
  paragraphChunkDeep?: number;
  paragraphChunkMinSize?: number;
  maxSize?: number;
  overlapRatio?: number;
  customReg?: string[];
};

export type TextSplitProps = Omit<SplitProps, 'text' | 'chunkSize'> & {
  chunkSize?: number;
};

export type SplitResponse = {
  chunks: string[];
  chars: number;
  mergeInfo?: {
    sourceIndex: number;
    sourceChunks: number;
    isTable: boolean;
  }[];
};

// 判断字符串是否为markdown的表格形式
const strIsMdTable = (str: string) => {
  if (!str.includes('|')) {
    return false;
  }
  const lines = str.split('\n');
  if (lines.length < 2) {
    return false;
  }
  const headerLine = lines[0].trim();
  if (!headerLine.startsWith('|') || !headerLine.endsWith('|')) {
    return false;
  }
  const separatorLine = lines[1].trim();
  const separatorRegex = /^(\|[\s:]*-+[\s:]*)+\|$/;
  if (!separatorRegex.test(separatorLine)) {
    return false;
  }
  for (let i = 2; i < lines.length; i++) {
    const dataLine = lines[i].trim();
    if (dataLine && (!dataLine.startsWith('|') || !dataLine.endsWith('|'))) {
      return false;
    }
  }
  return true;
};

// 判断字符串是否为HTML的表格形式（严格检查，与md表格一致）
const strIsHtmlTable = (str: string) => {
  const trimmedStr = str.trim();

  // 检查是否以 <table 开头（严格检查）
  if (!trimmedStr.match(/^<table[\s>]/i)) {
    return false;
  }

  // 检查是否以 </table> 结尾（严格检查）
  if (!trimmedStr.endsWith('</table>')) {
    return false;
  }

  // 检查是否包含 tr 标签
  if (!str.includes('<tr')) {
    return false;
  }

  // 简单验证：至少包含一个 td 或 th
  if (!str.includes('<td') && !str.includes('<th')) {
    return false;
  }

  return true;
};

// 简单文本处理
const simpleText = (text: string): string => {
  return text.replace(/\n+/g, '\n').trim();
};

const markdownTableSplit = (props: SplitProps): SplitResponse => {
  let { text = '', chunkSize, maxSize = defaultMaxChunkSize } = props;
  const splitText2Lines = text.split('\n').filter((line) => line.trim());

  if (splitText2Lines.length < 2) {
    return { chunks: [text], chars: text.length };
  }

  const header = splitText2Lines[0];
  const headerSize = header.split('|').length - 2;

  const mdSplitString = `| ${new Array(headerSize > 0 ? headerSize : 1)
    .fill(0)
    .map(() => '---')
    .join(' | ')} |`;

  const chunks: string[] = [];
  const defaultChunk = `${header}\n${mdSplitString}\n`;
  let chunk = defaultChunk;

  for (let i = 2; i < splitText2Lines.length; i++) {
    const chunkLength = getTextValidLength(chunk);
    const nextLineLength = getTextValidLength(splitText2Lines[i]);

    if (chunkLength + nextLineLength > chunkSize) {
      if (chunkLength > maxSize) {
        const newChunks = commonSplit({
          ...props,
          text: chunk.replace(defaultChunk, '').trim()
        }).chunks;
        chunks.push(...newChunks);
      } else {
        chunks.push(chunk);
      }
      chunk = defaultChunk;
    }
    chunk += `${splitText2Lines[i]}\n`;
  }

  if (chunk) {
    chunks.push(chunk);
  }

  return {
    chunks,
    chars: chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  };
};

// HTML表格切分函数（使用cheerio正确解析表格结构）
const htmlTableSplit = (props: SplitProps & { headerPrefix?: string }): SplitResponse => {
  let { text = '', chunkSize, headerPrefix = '' } = props;

  let finalChunks: string[] = [];

  try {
    // 使用cheerio解析HTML表格
    const $ = cheerio.load(text, { xml: true, decodeEntities: false });
    const table = $('table').first();

    if (table.length === 0) {
      return { chunks: [text], chars: text.length };
    }

    // 获取所有tr行
    const rows = table.find('tr');
    if (rows.length === 0) {
      return { chunks: [text], chars: text.length };
    }

    const chunks: string[] = [];
    let currentBodyContent = '';
    const headerRow = rows.first().prop('outerHTML') || '';

    // 构建表格块
    const buildTableChunk = (prefix: string, header: string, body: string): string => {
      let result = prefix;
      result += '<table>\n<tbody>\n';
      result += header + '\n';
      result += body;
      result += '</tbody>\n</table>';
      return result;
    };

    // 从第二行开始遍历（跳过表头）
    for (let i = 1; i < rows.length; i++) {
      const currentRow = rows.eq(i).prop('outerHTML') || '';
      if (!currentRow) continue;

      const newBodyContent = currentBodyContent ? `${currentBodyContent}${currentRow}\n` : `${currentRow}\n`;
      const testChunk = buildTableChunk(headerPrefix, headerRow, newBodyContent);
      const chunkLength = getTextValidLength(testChunk);

      if (chunkLength > chunkSize && currentBodyContent) {
        // 提交当前块（不包含当前行）
        chunks.push(buildTableChunk(headerPrefix, headerRow, currentBodyContent));
        // 新块从当前行开始
        currentBodyContent = `${currentRow}\n`;
      } else {
        currentBodyContent = newBodyContent;
      }
    }

    // 处理最后一块
    if (currentBodyContent) {
      const lastChunk = buildTableChunk(headerPrefix, headerRow, currentBodyContent);
      if (lastChunk.length > chunkSize && chunks.length > 0) {
        const rows = currentBodyContent.trim().split('\n');
        const lastRow = rows.pop();
        chunks.push(buildTableChunk(headerPrefix, headerRow, rows.join('\n') + '\n'));
        currentBodyContent = lastRow ? `${lastRow}\n` : '';
      }
    }

    if (chunks.length === 0 && currentBodyContent) {
      chunks.push(buildTableChunk(headerPrefix, headerRow, currentBodyContent));
    } else if (chunks.length > 0 && currentBodyContent) {
      chunks.push(buildTableChunk(headerPrefix, headerRow, currentBodyContent));
    }

    if (chunks.length === 0) {
      return { chunks: [text], chars: text.length };
    }

    finalChunks = chunks;
  } catch (err) {
    finalChunks = [text];
  }

  return {
    chunks: finalChunks,
    chars: finalChunks.reduce((sum, chunk) => sum + chunk.length, 0)
  };
};

/*
  关键修改：
  - 最顶层标题层级之间的分片不进行合并
  - 最顶层标题层级之内的分片可以合并
  - 只有分片大小小于chunkSize * 0.4时进行合并
*/
const commonSplit = (props: SplitProps): SplitResponse => {
  let {
    text = '',
    chunkSize,
    paragraphChunkDeep = 5,
    paragraphChunkMinSize = 100,
    maxSize = defaultMaxChunkSize,
    overlapRatio = 0.15,
    customReg = []
  } = props;

  const splitMarker = 'SPLIT_HERE_SPLIT_HERE';
  const codeBlockMarker = 'CODE_BLOCK_LINE_MARKER';
  const overlapLen = Math.round(chunkSize * overlapRatio);

  // 代码块处理
  text = text.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, function (match) {
    return match.replace(/\n/g, codeBlockMarker);
  });

  // replace invalid \n
  text = text.replace(/(\r?\n|\r){3,}/g, '\n\n\n');

  const customRegLen = customReg.length;
  const markdownIndex = paragraphChunkDeep - 1;
  const forbidOverlapIndex = customRegLen + markdownIndex + 4;

  const markdownHeaderRules = (() => {
    if (!paragraphChunkDeep || paragraphChunkDeep === 0) return [];
    const maxDeep = Math.min(paragraphChunkDeep, 8);
    const rules: { reg: RegExp; maxLen: number }[] = [];

    for (let i = 1; i <= maxDeep; i++) {
      const hashSymbols = '#'.repeat(i);
      rules.push({
        reg: new RegExp(`^(${hashSymbols}\\s[^\\n]+\\n)`, 'gm'),
        maxLen: chunkSize
      });
    }
    return rules;
  })();

  // HTML表格正则
  const htmlTableReg = /(<table[\s\S]*?<\/table>)/gi;

  const stepReges: { reg: RegExp | string; maxLen: number }[] = [
    ...customReg.map((text) => ({
      reg: text.replace(/\\n/g, '\n'),
      maxLen: maxSize
    })),
    ...markdownHeaderRules,
    { reg: /([\n](```[\s\S]*?```|~~~[\s\S]*?~~~))/g, maxLen: maxSize },
    {
      reg: /(\n\|(?:[^\n|]*\|)+\n\|(?:[:\-\s]*\|)+\n(?:\|(?:[^\n|]*\|)*\n)*)/g,
      maxLen: chunkSize
    },
    { reg: /(\n{2,})/g, maxLen: chunkSize },
    { reg: /([\n])/g, maxLen: chunkSize },
    { reg: /([。]|([a-zA-Z])\.\s)/g, maxLen: chunkSize },
    { reg: /([！]|!\s)/g, maxLen: chunkSize },
    { reg: /([？]|\?\s)/g, maxLen: chunkSize },
    { reg: /([；]|;\s)/g, maxLen: chunkSize },
    { reg: /([，]|,\s)/g, maxLen: chunkSize }
  ];

  const checkIsCustomStep = (step: number) => step < customRegLen;
  const checkIsMarkdownSplit = (step: number) =>
    step >= customRegLen && step <= markdownIndex + customRegLen;
  const checkForbidOverlap = (step: number) => step <= forbidOverlapIndex;

  // 检查是否为最顶层标题（h1，深度为1）
  const checkIsTopLevelMarkdownSplit = (step: number) => {
    if (!checkIsMarkdownSplit(step)) return false;
    const markdownStep = step - customRegLen;
    return markdownStep === 0;
  };

  const getSplitTexts = ({ text, step }: { text: string; step: number }) => {
    if (step >= stepReges.length) {
      // 在最后阶段，检测HTML表格
      if (strIsHtmlTable(text)) {
        return [{
          text,
          title: '',
          chunkMaxSize: chunkSize,
          isTopLevelMarkdown: false,
          isHtmlTable: true
        }];
      }
      return [{ text, title: '', chunkMaxSize: chunkSize, isTopLevelMarkdown: false, isHtmlTable: false }];
    }

    const isCustomStep = checkIsCustomStep(step);
    const isMarkdownSplit = checkIsMarkdownSplit(step);
    const isTopLevelMarkdown = checkIsTopLevelMarkdownSplit(step);

    const { reg, maxLen } = stepReges[step];

    // 对HTML表格进行特殊处理
    let processedText = text;
    if (strIsHtmlTable(text)) {
      processedText = text.replace(htmlTableReg, (match) => `${splitMarker}${match}${splitMarker}`);
    }

    const replaceText = (() => {
      if (typeof reg === 'string') {
        let tmpText = processedText;
        reg.split('|').forEach((itemReg) => {
          tmpText = tmpText.replaceAll(
            itemReg,
            isCustomStep ? splitMarker : isMarkdownSplit ? `${splitMarker}$1` : `$1${splitMarker}`
          );
        });
        return tmpText;
      }

      return processedText.replace(
        reg,
        isCustomStep ? splitMarker : isMarkdownSplit ? `${splitMarker}$1` : `$1${splitMarker}`
      );
    })();

    const splitTexts = replaceText.split(splitMarker).filter((part) => part.trim());

    return splitTexts
      .map((text) => {
        const matchTitle = isMarkdownSplit ? text.match(reg)?.[0] || '' : '';
        const chunkMaxSize = isCustomStep ? maxLen : text.match(reg) === null ? chunkSize : maxLen;
        const isHtmlTable = strIsHtmlTable(text);

        return {
          text: isMarkdownSplit ? text.replace(matchTitle, '') : text,
          title: matchTitle,
          chunkMaxSize,
          isTopLevelMarkdown,
          isHtmlTable
        };
      })
      .filter((item) => !!item.title || !!item.text?.trim());
  };

  const getOneTextOverlapText = ({ text, step }: { text: string; step: number }): string => {
    const forbidOverlap = checkForbidOverlap(step);
    const maxOverlapLen = chunkSize * 0.4;

    if (forbidOverlap || overlapLen === 0 || step >= stepReges.length) return '';

    const splitTexts = getSplitTexts({ text, step });
    let overlayText = '';

    for (let i = splitTexts.length - 1; i >= 0; i--) {
      const currentText = splitTexts[i].text;
      const newText = currentText + overlayText;
      const newTextLen = getTextValidLength(newText);

      if (newTextLen > overlapLen) {
        if (newTextLen > maxOverlapLen) {
          const text = getOneTextOverlapText({ text: newText, step: step + 1 });
          return text || overlayText;
        }
        return newText;
      }

      overlayText = newText;
    }
    return overlayText;
  };

  const splitTextRecursively = ({
    text = '',
    step,
    lastText,
    parentTitle = '',
    isTopLevelSection = false
  }: {
    text: string;
    step: number;
    lastText: string;
    parentTitle: string;
    isTopLevelSection?: boolean;
  }): string[] => {
    const isMarkdownStep = checkIsMarkdownSplit(step);
    const isTopLevelMarkdown = checkIsTopLevelMarkdownSplit(step);
    const isCustomStep = checkIsCustomStep(step);
    const forbidConcat = isCustomStep;

    if (step >= stepReges.length) {
      const combinedText = lastText + text;
      const combinedLength = getTextValidLength(combinedText);

      if (combinedLength < maxSize) {
        return [combinedText];
      }
      const chunks: string[] = [];
      for (let i = 0; i < combinedText.length; i += chunkSize - overlapLen) {
        chunks.push(combinedText.slice(i, i + chunkSize));
      }
      return chunks;
    }

    const splitTexts = getSplitTexts({ text, step });
    const chunks: string[] = [];

    for (let i = 0; i < splitTexts.length; i++) {
      const item = splitTexts[i];
      const maxLen = item.chunkMaxSize;
      const isInTopLevelSection = item.isTopLevelMarkdown || isTopLevelSection;
      const isHtmlTable = item.isHtmlTable;

      const lastTextLen = getTextValidLength(lastText);
      const currentText = item.text;
      const newText = lastText + currentText;
      const newTextLen = getTextValidLength(newText);

      // split the current table if it will exceed after adding
      if (strIsMdTable(currentText) && newTextLen > maxLen) {
        if (lastTextLen > 0) {
          chunks.push(lastText);
          lastText = '';
        }
        const { chunks: tableChunks } = markdownTableSplit({
          text: currentText,
          chunkSize: chunkSize * 1.2
        });
        chunks.push(...tableChunks);
        continue;
      }

      // 处理HTML表格：使用专门的htmlTableSplit进行切分
      if (isHtmlTable && newTextLen > maxLen) {
        if (lastTextLen > 0) {
          chunks.push(lastText);
          lastText = '';
        }
        // 使用HTML表格切分函数
        const { chunks: htmlTableChunks } = htmlTableSplit({
          text: currentText,
          chunkSize: maxLen,
          headerPrefix: parentTitle
        });
        chunks.push(...htmlTableChunks);
        continue;
      }

      if (isMarkdownStep) {
        const innerChunks = splitTextRecursively({
          text: newText,
          step: step + 1,
          lastText: '',
          parentTitle: parentTitle + item.title,
          isTopLevelSection: isTopLevelMarkdown
        });

        if (innerChunks.length === 0) {
          chunks.push(`${parentTitle}${item.title}`);
          continue;
        }

        chunks.push(
          ...innerChunks.map(
            (chunk) =>
              step === markdownIndex + customRegLen ? `${parentTitle}${item.title}${chunk}` : chunk
          )
        );

        continue;
      }

      if (newTextLen > maxLen) {
        const minChunkLen = maxLen * 0.8;
        const maxChunkLen = maxLen * 1.2;

        if (newTextLen < maxChunkLen) {
          chunks.push(newText);
          lastText = getOneTextOverlapText({ text: newText, step });
          continue;
        }

        if (lastTextLen > minChunkLen) {
          chunks.push(lastText);
          lastText = getOneTextOverlapText({ text: lastText, step });
          i--;
          continue;
        }

        const innerChunks = splitTextRecursively({
          text: currentText,
          step: step + 1,
          lastText,
          parentTitle: parentTitle + item.title,
          isTopLevelSection: isInTopLevelSection
        });
        const lastChunk = innerChunks[innerChunks.length - 1];

        if (!lastChunk) continue;

        if (getTextValidLength(lastChunk) < minChunkLen) {
          chunks.push(...innerChunks.slice(0, -1));
          lastText = lastChunk;
          continue;
        }

        chunks.push(...innerChunks);
        lastText = getOneTextOverlapText({
          text: lastChunk,
          step
        });
        continue;
      }

      if (forbidConcat) {
        chunks.push(currentText);
        continue;
      }

      lastText = newText;
    }

    /* If the last chunk is independent, it needs to be push chunks. */
    if (lastText && chunks[chunks.length - 1] && !chunks[chunks.length - 1].endsWith(lastText)) {
      const lastTextLen = getTextValidLength(lastText);
      const mergeThreshold = chunkSize * 0.4;

      if (lastTextLen < mergeThreshold) {
        // 分片大小小于 chunkSize * 0.4，合并到前一个块
        chunks[chunks.length - 1] = chunks[chunks.length - 1] + lastText;
      } else if (isTopLevelSection && lastTextLen > mergeThreshold) {
        // 最顶层标题层级之间（分片大于0.4倍时）不合并，创建新块
        chunks.push(lastText);
      } else {
        // 其他情况：小于 chunkSize 可以合并，大于等于 chunkSize 则创建新块
        if (lastTextLen < chunkSize) {
          chunks[chunks.length - 1] = chunks[chunks.length - 1] + lastText;
        } else {
          chunks.push(lastText);
        }
      }
    } else if (lastText && chunks.length === 0) {
      // 只分出一个很小的块，则直接追加到末尾
      if (getTextValidLength(lastText) < chunkSize * 0.4) {
        chunks.push(lastText);
      } else {
        chunks.push(lastText);
      }
    }

    // 后处理：对返回的 chunks 进行小分片合并
    // 从后往前遍历，将小于 0.4 倍的小分片合并到前一个块
    const mergeThreshold = chunkSize * 0.4;

    for (let i = chunks.length - 1; i > 0; i--) {
      const currentChunkLen = getTextValidLength(chunks[i]);

      if (currentChunkLen < mergeThreshold) {
        // 小于 0.4 倍，合并到前一个块
        chunks[i - 1] = chunks[i - 1] + chunks[i];
        chunks.splice(i, 1);
      }
    }

    return chunks;
  };

  try {
    const chunks = splitTextRecursively({
      text,
      step: 0,
      lastText: '',
      parentTitle: '',
      isTopLevelSection: false
    }).map((chunk) => chunk?.replaceAll(codeBlockMarker, '\n')?.trim() || '');

    const chars = chunks.reduce((sum, chunk) => sum + chunk.length, 0);

    return { chunks, chars };
  } catch (err) {
    throw new Error(String(err));
  }
};

export const splitText2Chunks = (props: SplitProps): SplitResponse => {
  let { text = '', chunkSize, maxSize = defaultMaxChunkSize } = props;

  // 确保 maxSize 不小于 chunkSize，否则会导致不分裂
  const effectiveMaxSize = Math.max(maxSize, chunkSize * 2);

  // 使用自定义分隔符将 HTML 表格和非表格文本分开处理
  // 策略：将 HTML 表格作为一个整体保留，同时保留表格之间的文本
  const htmlTableReg = /(<table[\s\S]*?<\/table>)/gi;
  const parts: { isTable: boolean; content: string }[] = [];

  let lastIndex = 0;
  let match;
  const regex = new RegExp(htmlTableReg.source, 'gi');

  while ((match = regex.exec(text)) !== null) {
    // 先处理表格之前的非表格文本
    if (match.index > lastIndex) {
      const nonTableText = text.slice(lastIndex, match.index).trim();
      if (nonTableText) {
        parts.push({ isTable: false, content: nonTableText });
      }
    }
    // 处理表格
    parts.push({ isTable: true, content: match[0] });
    lastIndex = match.index + match[0].length;
  }

  // 处理最后剩余的非表格文本
  if (lastIndex < text.length) {
    const remainingText = text.slice(lastIndex).trim();
    if (remainingText) {
      parts.push({ isTable: false, content: remainingText });
    }
  }

  // 如果没有找到表格，直接用 commonSplit 处理
  if (parts.length === 0) {
    return commonSplit({ ...props, text, maxSize: effectiveMaxSize });
  }

  const splitResult: { chunks: string[]; chars: number }[] = [];

  for (const part of parts) {
    if (part.isTable) {
      // HTML 表格：使用专门的 htmlTableSplit 进行切分
      const result = htmlTableSplit({ ...props, text: part.content, maxSize: effectiveMaxSize });
      splitResult.push(result);
    } else {
      // 非表格文本：使用 commonSplit 处理
      const result = commonSplit({ ...props, text: part.content, maxSize: effectiveMaxSize });
      splitResult.push(result);
    }
  }

  // 对最终结果进行后处理：合并小于 threshold 的小分片
  // 关键：保持标题和其后的表格在一起
  const mergeThreshold = chunkSize * 0.4;
  const finalChunks: string[] = [];

  // 依次处理每个 chunk
  for (const chunk of splitResult.flatMap(item => item.chunks)) {
    if (finalChunks.length === 0) {
      finalChunks.push(chunk);
    } else {
      const lastChunk = finalChunks[finalChunks.length - 1];

      // 检查前一个块是否是非表格文本（非 HTML 表格开头）
      const lastIsNonTable = !lastChunk.trim().startsWith('<table');
      const currentIsTable = chunk.trim().startsWith('<table');

      // 如果前一个是非表格文本（特别是标题），当前是表格，应该合并
      if (lastIsNonTable && currentIsTable) {
        // 检查前一个块是否以标题结尾（## 或 ### 开头）
        const lastLines = lastChunk.trim().split('\n');
        const lastLine = lastLines[lastLines.length - 1] || '';
        const isEndingWithHeader = /^#{1,3}\s+/.test(lastLine);

        if (isEndingWithHeader || lastChunk.length < chunkSize) {
          finalChunks[finalChunks.length - 1] = lastChunk + chunk;
          continue;
        }
      }

      // 只有当最后一个 chunk 加上当前 chunk 都小于 chunkSize 时才合并
      if (lastChunk.length + chunk.length < chunkSize) {
        finalChunks[finalChunks.length - 1] = lastChunk + chunk;
      } else {
        finalChunks.push(chunk);
      }
    }
  }

  // 再做一轮小分片合并（从后往前）
  for (let i = finalChunks.length - 1; i > 0; i--) {
    const currentLen = finalChunks[i].length;
    const currentContent = finalChunks[i].trim();

    // 不合并独立的表格块（以 <table 开头的）
    if (currentContent.startsWith('<table')) {
      continue;
    }

    if (currentLen < mergeThreshold) {
      finalChunks[i - 1] = finalChunks[i - 1] + finalChunks[i];
      finalChunks.splice(i, 1);
    }
  }

  return {
    chunks: finalChunks.map((chunk) => simpleText(chunk)),
    chars: finalChunks.reduce((sum, chunk) => sum + chunk.length, 0)
  };
};

