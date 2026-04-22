import { defaultMaxChunkSize } from '../../core/dataset/training/utils';
import { getErrText } from '../error/utils';
import { simpleText } from './tools';
import { getTextValidLength } from './utils';

export const CUSTOM_SPLIT_SIGN = '-----CUSTOM_SPLIT_SIGN-----';

export type SplitProps = {
  text: string;
  chunkSize: number;

  paragraphChunkDeep?: number; // Paragraph deep
  paragraphChunkMinSize?: number; // Paragraph min size, if too small, it will merge
  mergeRatio?: number; // Merge threshold ratio, mergeMinSize = max(paragraphChunkMinSize, chunkSize * mergeRatio)

  maxSize?: number;
  overlapRatio?: number;
  customReg?: string[];
};
export type TextSplitProps = Omit<SplitProps, 'text' | 'chunkSize' | 'mergeRatio'> & {
  chunkSize?: number;
};

export type SplitResponse = {
  chunks: string[];
  chars: number;
};

// 判断字符串是否为markdown的表格形式
const strIsMdTable = (str: string) => {
  // 检查是否包含表格分隔符 |
  if (!str.includes('|')) {
    return false;
  }

  const lines = str.split('\n');

  // 检查表格是否至少有两行
  if (lines.length < 2) {
    return false;
  }

  // 检查表头行是否包含 |
  const headerLine = lines[0].trim();
  if (!headerLine.startsWith('|') || !headerLine.endsWith('|')) {
    return false;
  }

  // 检查分隔行是否由 | 和 - 组成
  const separatorLine = lines[1].trim();
  const separatorRegex = /^(\|[\s:]*-+[\s:]*)+\|$/;
  if (!separatorRegex.test(separatorLine)) {
    return false;
  }

  // 检查数据行是否包含 |
  for (let i = 2; i < lines.length; i++) {
    const dataLine = lines[i].trim();
    if (dataLine && (!dataLine.startsWith('|') || !dataLine.endsWith('|'))) {
      return false;
    }
  }

  return true;
};
const markdownTableSplit = (props: SplitProps): SplitResponse => {
  let { text = '', chunkSize, maxSize = defaultMaxChunkSize } = props;

  // split by rows
  const splitText2Lines = text.split('\n').filter((line) => line.trim());

  // If there are not enough rows to form a table, return directly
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
  const defaultChunk = `${header}
${mdSplitString}
`;
  let chunk = defaultChunk;

  for (let i = 2; i < splitText2Lines.length; i++) {
    const chunkLength = getTextValidLength(chunk);
    const nextLineLength = getTextValidLength(splitText2Lines[i]);

    // Over size
    if (chunkLength + nextLineLength > chunkSize) {
      // 单行非常的长，直接分割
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

// 判断字符串是否为HTML的表格形式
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

/**
 * 构建HTML表格块
 */
const buildHtmlTableChunk = (
  headerPrefix: string,
  tableOpenTag: string,
  tableCloseTag: string,
  theadContent: string | null,
  headerRow: string,
  bodyContent: string
): string => {
  let chunk = `${headerPrefix}${tableOpenTag}\n`;
  if (theadContent) {
    chunk += `${theadContent}\n<tbody>\n`;
  } else {
    chunk += `<thead>\n${headerRow}\n</thead>\n<tbody>\n`;
  }
  chunk += `${bodyContent}</tbody>\n${tableCloseTag}`;
  return chunk;
};

const htmlTableSplit = (props: SplitProps & { headerPrefix?: string }): SplitResponse => {
  let { text = '', chunkSize, headerPrefix = '' } = props;

  // 将 finalChunks 提升到函数作用域，以便在 catch 块中访问
  let finalChunks: string[] = [];

  try {
    // 提取完整的 table 标签及其属性
    const tableMatch = text.match(/<table[^>]*>/);
    const tableOpenTag = tableMatch ? tableMatch[0] : '<table>';
    const tableCloseTag = '</table>';

    // 提取所有 tr 标签
    const trMatches = text.match(/<tr[^>]*>[\s\S]*?<\/tr>/g);
    if (!trMatches || trMatches.length === 0) {
      return { chunks: [text], chars: text.length };
    }

    // 第一个 tr 作为表头（可能在 thead 中，也可能直接在 tbody 中）
    const headerRow = trMatches[0];

    // 提取 thead（如果存在）
    const theadMatch = text.match(/<thead[^>]*>[\s\S]*?<\/thead>/);
    const theadContent = theadMatch ? theadMatch[0] : '';

    const chunks: string[] = [];

    // 如果有 thead，使用 thead；否则使用第一个 tr
    let currentBodyContent = '';

    // 从第二个 tr 开始遍历（如果有 thead 则从第一个开始）
    const startIndex = theadContent ? 0 : 1;

    for (let i = startIndex; i < trMatches.length; i++) {
      const currentRow = trMatches[i];
      const currentChunk = buildHtmlTableChunk(
        headerPrefix,
        tableOpenTag,
        tableCloseTag,
        theadContent,
        headerRow,
        currentBodyContent
      );
      const chunkLength = getTextValidLength(currentChunk);
      const rowLength = getTextValidLength(currentRow);

      // 超过大小限制，创建新块
      if (chunkLength + rowLength > chunkSize && i > startIndex) {
        chunks.push(currentChunk);

        // 开始新块，重置body内容
        currentBodyContent = '';
      }

      currentBodyContent += `${currentRow}\n`;
    }

    // 添加最后一个块
    if (currentBodyContent) {
      chunks.push(
        buildHtmlTableChunk(
          headerPrefix,
          tableOpenTag,
          tableCloseTag,
          theadContent,
          headerRow,
          currentBodyContent
        )
      );
    }

    // ========== 检查并切分超大的 chunk ==========
    // finalChunks 已在函数作用域声明，直接使用

    for (const tableChunk of chunks) {
      const chunkTokens = getTextValidLength(tableChunk);

      // 如果 chunk 超过 chunkSize，需要在单元格内部切分
      if (chunkTokens > chunkSize) {
        // 提取表格中的所有行
        const chunkTrMatches = tableChunk.match(/<tr[^>]*>[\s\S]*?<\/tr>/g);
        if (!chunkTrMatches || chunkTrMatches.length === 0) {
          finalChunks.push(tableChunk);
          continue;
        }

        // 找到表头行（第一个 tr 或 thead 中的 tr）
        const chunkTheadMatch = tableChunk.match(/<thead[^>]*>[\s\S]*?<\/thead>/);
        const chunkTheadContent = chunkTheadMatch ? chunkTheadMatch[0] : null;
        const chunkHeaderRow = chunkTheadMatch
          ? chunkTheadMatch[0].match(/<tr[^>]*>[\s\S]*?<\/tr>/)?.[0] || chunkTrMatches[0]
          : chunkTrMatches[0];

        // 遍历每一行，检查是否需要切分
        // 跳过 thead 中的行（它们已在 theadContent 中，不应重复处理）
        for (let j = chunkTheadMatch ? chunkTheadMatch[0].match(/<tr[^>]*>[\s\S]*?<\/tr>/g)?.length || 1 : 1; j < chunkTrMatches.length; j++) {
          const row = chunkTrMatches[j];
          const rowTokens = getTextValidLength(row);

          // 如果单行超过 chunkSize，需要在单元格内部切分
          if (rowTokens > chunkSize) {
            // 提取单元格内容
            const cellMatches = row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g);
            if (!cellMatches || cellMatches.length === 0) {
              // 无法解析单元格，保持原样
              finalChunks.push(
                buildHtmlTableChunk(
                  headerPrefix,
                  tableOpenTag,
                  tableCloseTag,
                  chunkTheadContent,
                  chunkHeaderRow,
                  `${row}\n`
                )
              );
              continue;
            }

            // 对每个单元格的内容进行切分
            const cellContents: { tag: string; content: string }[] = [];
            for (const cell of cellMatches) {
              const tagMatch = cell.match(/<(t[dh])([^>]*)>/);
              const contentMatch = cell.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/);
              if (tagMatch && contentMatch) {
                const tagName = tagMatch[1];
                const tagAttrs = tagMatch[2];
                const content = contentMatch[1];
                cellContents.push({
                  tag: `<${tagName}${tagAttrs}>`,
                  content: content
                });
              }
            }

            // 对长文本单元格进行切分
            const splitCells: string[][] = [];
            for (const cell of cellContents) {
              const cellTokens = getTextValidLength(cell.content);

              if (cellTokens > chunkSize) {
                // 单元格内容过长，需要切分
                // 使用简单的字符切分（按 chunkSize 切分）
                const cellChunks: string[] = [];
                const contentLength = cell.content.length;
                // 防止除零：HTML 标签多但可见内容少时，cellTokens 可能为 0
                const avgCharsPerToken =
                  cellTokens > 0 ? contentLength / cellTokens : contentLength;
                const charsPerChunk = Math.max(1, Math.floor(chunkSize * avgCharsPerToken));

                for (let pos = 0; pos < contentLength; pos += charsPerChunk) {
                  cellChunks.push(cell.content.slice(pos, pos + charsPerChunk));
                }
                splitCells.push(cellChunks);
              } else {
                // 单元格内容不长，保持原样
                splitCells.push([cell.content]);
              }
            }

            // 计算需要生成多少行（取最大的切分数量）
            const maxSplits = Math.max(...splitCells.map((c) => c.length));

            // 生成多行，每行包含对应的单元格切片
            for (let splitIndex = 0; splitIndex < maxSplits; splitIndex++) {
              const rowCells = cellContents.map((cell, cellIndex) => {
                const cellSplits = splitCells[cellIndex];
                const content = splitIndex < cellSplits.length ? cellSplits[splitIndex] : '';
                const closeTag = cell.tag.replace('<', '</').replace(/\s.*?>/, '>');
                return `${cell.tag}${content}${closeTag}`;
              });

              const newRow = `<tr>\n${rowCells.join('\n')}\n</tr>`;

              // 创建新的表格块
              finalChunks.push(
                buildHtmlTableChunk(
                  headerPrefix,
                  tableOpenTag,
                  tableCloseTag,
                  chunkTheadContent,
                  chunkHeaderRow,
                  `${newRow}\n`
                )
              );
            }
          } else {
            // 单行不超过 chunkSize，保持原样
            finalChunks.push(
              buildHtmlTableChunk(
                headerPrefix,
                tableOpenTag,
                tableCloseTag,
                chunkTheadContent,
                chunkHeaderRow,
                `${row}\n`
              )
            );
          }
        }
      } else {
        // chunk 不超过 chunkSize，保持原样
        finalChunks.push(tableChunk);
      }
    }

    return {
      chunks: finalChunks,
      chars: finalChunks.reduce((sum, chunk) => sum + chunk.length, 0)
    };
  } catch (error) {
    // 如果解析失败，尝试返回已处理的部分或原文本
    if (finalChunks.length > 0) {
      // 有部分处理成功的数据，返回这些数据而不是完全丢弃
      return {
        chunks: finalChunks,
        chars: finalChunks.reduce((sum, chunk) => sum + chunk.length, 0)
      };
    } else {
      // 完全失败，返回原文本作为降级处理
      return { chunks: [text], chars: text.length };
    }
  }
};

const mergeSmallChunks = (chunks: string[], minSize: number, maxSize: number): string[] => {
  if (chunks.length <= 1) return chunks;
  const result: string[] = [];
  for (const chunk of chunks) {
    const prev = result[result.length - 1];
    const chunkLen = getTextValidLength(chunk);
    if (prev !== undefined) {
      const mergedLen = getTextValidLength(prev) + chunkLen;
      // HTML table chunk 不能与其他 HTML table chunk 合并，避免行数据交叉
      const prevIsHtmlTable = prev.includes('</table>');
      const chunkIsHtmlTable = chunk.includes('<table');
      const bothHtmlTable = prevIsHtmlTable && chunkIsHtmlTable;
      // 当前 chunk 小于 minSize 且合并后不超过 maxSize → 向前合并
      if (chunkLen < minSize && mergedLen <= maxSize && !bothHtmlTable) {
        result[result.length - 1] += chunk;
        continue;
      }
    }
    result.push(chunk);
  }
  // 最后一个 chunk 太小，尝试向前合并（不超限）
  if (result.length >= 2) {
    const last = result[result.length - 1];
    const lastLen = getTextValidLength(last);
    if (lastLen < minSize) {
      const prev = result[result.length - 2];
      const prevIsHtmlTable = prev.includes('</table>');
      const lastIsHtmlTable = last.includes('<table');
      if (getTextValidLength(prev) + lastLen <= maxSize && !(prevIsHtmlTable && lastIsHtmlTable)) {
        result[result.length - 2] += last;
        result.pop();
      }
    }
  }
  return result;
};

/**
 * 按章节边界合并小块，防止跨章节合并
 * 使用章节标记（如标题前缀）来识别边界
 */
const mergeSmallChunksBySection = (
  chunks: string[],
  minSize: number,
  maxSize: number,
  sectionMarker?: string
): string[] => {
  if (chunks.length <= 1) return chunks;

  // 识别章节边界：包含特定标题标记的块
  const sectionBoundaries: number[] = [];
  const sectionPrefixRegex = /^#{1,6}\s/; // Markdown 标题前缀
  
  for (let i = 0; i < chunks.length; i++) {
    // 如果块以标题开头，标记为章节边界
    if (sectionPrefixRegex.test(chunks[i]) || (sectionMarker && chunks[i].includes(sectionMarker))) {
      sectionBoundaries.push(i);
    }
  }

  // 如果没有检测到边界，回退到普通合并
  if (sectionBoundaries.length <= 1) {
    return mergeSmallChunks(chunks, minSize, maxSize);
  }

  // 按章节分组合并
  const result: string[] = [];
  let currentGroup: string[] = [];
  
  for (let i = 0; i < chunks.length; i++) {
    // 如果是新章节的开始（且当前组非空），先合并当前组
    if (sectionBoundaries.includes(i) && currentGroup.length > 0) {
      const merged = mergeSmallChunks(currentGroup, minSize, maxSize);
      result.push(...merged);
      currentGroup = [];
    }
    currentGroup.push(chunks[i]);
  }
  
  // 合并最后一组
  if (currentGroup.length > 0) {
    const merged = mergeSmallChunks(currentGroup, minSize, maxSize);
    result.push(...merged);
  }

  return result;
};

/*
  1. 自定义分隔符：不需要重叠，不需要小块合并
  2. Markdown 标题：不需要重叠；标题嵌套共享，需要小块合并
  3. 特殊 markdown 语法：不需要重叠，需要小块合并
  4. 段落：尽可能保证它是一个完整的段落。
  5. 标点分割：重叠
*/
const commonSplit = (props: SplitProps): SplitResponse => {
  let {
    text = '',
    chunkSize,
    paragraphChunkDeep = 5,
    paragraphChunkMinSize = 400,
    mergeRatio = 0.4,
    maxSize = defaultMaxChunkSize,
    overlapRatio = 0.15,
    customReg = []
  } = props;

  // 合并阈值：当 paragraphChunkMinSize > 0 时，取 paragraphChunkMinSize 和 chunkSize * mergeRatio 的较大值；
  // 当 paragraphChunkMinSize = 0 时（用户明确表示不合并），mergeMinSize = 0
  const mergeMinSize =
    paragraphChunkMinSize > 0
      ? Math.max(paragraphChunkMinSize, Math.floor(chunkSize * mergeRatio))
      : 0;

  const splitMarker = 'SPLIT_HERE_SPLIT_HERE';
  const codeBlockMarker = 'CODE_BLOCK_LINE_MARKER';
  const overlapLen = Math.round(chunkSize * overlapRatio);

  // 特殊模块处理
  // 1. 代码块处理 - 去除空字符
  // replace code block all \n to codeBlockMarker
  text = text.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, function (match) {
    return match.replace(/\n/g, codeBlockMarker);
  });

  // replace invalid \n
  text = text.replace(/(\r?\n|\r){3,}/g, '\n\n\n');

  // The larger maxLen is, the next sentence is less likely to trigger splitting
  const customRegLen = customReg.length;
  const markdownIndex = paragraphChunkDeep - 1;
  const forbidOverlapIndex = customRegLen + markdownIndex + 4;

  const markdownHeaderRules = ((deep?: number): { reg: RegExp; maxLen: number }[] => {
    if (!deep || deep === 0) return [];

    const maxDeep = Math.min(deep, 8); // Maximum 8 levels
    const rules: { reg: RegExp; maxLen: number }[] = [];

    for (let i = 1; i <= maxDeep; i++) {
      const hashSymbols = '#'.repeat(i);
      rules.push({
        reg: new RegExp(`^(${hashSymbols}\\s[^\\n]+\\n)`, 'gm'),
        maxLen: chunkSize
      });
    }

    return rules;
  })(paragraphChunkDeep);

  const stepReges: { reg: RegExp | string; maxLen: number }[] = [
    ...customReg.map((text) => ({
      reg: text.replace(/\\n/g, '\n'),
      maxLen: maxSize
    })),
    ...markdownHeaderRules,

    { reg: /([\n](```[\s\S]*?```|~~~[\s\S]*?~~~))/g, maxLen: maxSize }, // code block
    { reg: /([\n]<table[\s\S]*?<\/table>)/gi, maxLen: chunkSize }, // HTML Table 尽可能保障完整
    {
      reg: /(\n\|(?:[^\n|]*\|)+\n\|(?:[:\-\s]*\|)+\n(?:\|(?:[^\n|]*\|)*\n)*)/g,
      maxLen: chunkSize
    }, // Markdown Table 尽可能保证完整性
    { reg: /(\n{2,})/g, maxLen: chunkSize },
    { reg: /([\n])/g, maxLen: chunkSize },
    // ------ There's no overlap on the top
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

  // if use markdown title split, Separate record title
  const getSplitTexts = ({ text, step }: { text: string; step: number }) => {
    if (step >= stepReges.length) {
      return [
        {
          text,
          title: '',
          chunkMaxSize: chunkSize
        }
      ];
    }

    const isCustomStep = checkIsCustomStep(step);
    const isMarkdownSplit = checkIsMarkdownSplit(step);

    const { reg, maxLen } = stepReges[step];

    const replaceText = (() => {
      if (typeof reg === 'string') {
        let tmpText = text;
        reg.split('|').forEach((itemReg) => {
          tmpText = tmpText.replaceAll(
            itemReg,
            (() => {
              if (isCustomStep) return splitMarker;
              if (isMarkdownSplit) return `${splitMarker}$1`;
              return `$1${splitMarker}`;
            })()
          );
        });
        return tmpText;
      }

      return text.replace(
        reg,
        (() => {
          if (isCustomStep) return splitMarker;
          if (isMarkdownSplit) return `${splitMarker}$1`;
          return `$1${splitMarker}`;
        })()
      );
    })();

    const splitTexts = replaceText.split(splitMarker).filter((part) => part.trim());

    return splitTexts
      .map((text) => {
        const matchTitle = isMarkdownSplit ? text.match(reg)?.[0] || '' : '';
        // 如果一个分块没有匹配到，则使用默认块大小，否则使用最大块大小
        const chunkMaxSize = (() => {
          if (isCustomStep) return maxLen;
          return text.match(reg) === null ? chunkSize : maxLen;
        })();

        return {
          text: isMarkdownSplit ? text.replace(matchTitle, '') : text,
          title: matchTitle,
          chunkMaxSize
        };
      })
      .filter((item) => !!item.title || !!item.text?.trim());
  };

  /* Gets the overlap at the end of a text as the beginning of the next block */
  const getOneTextOverlapText = ({ text, step }: { text: string; step: number }): string => {
    const forbidOverlap = checkForbidOverlap(step);
    const maxOverlapLen = chunkSize * 0.4;

    // step >= stepReges.length: Do not overlap incomplete sentences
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
    parentTitle = ''
  }: {
    text: string;
    step: number;
    lastText: string; // 上一个分块末尾数据会通过这个参数传入。
    parentTitle: string;
  }): string[] => {
    const isMarkdownStep = checkIsMarkdownSplit(step);
    const isCustomStep = checkIsCustomStep(step);
    const forbidConcat = isCustomStep; // forbid=true时候，lastText肯定为空

    // Over step
    if (step >= stepReges.length) {
      // Merge lastText with current text to prevent data loss
      const combinedText = lastText + text;
      const combinedLength = getTextValidLength(combinedText);

      if (combinedLength < maxSize) {
        return [combinedText];
      }
      // use slice-chunkSize to split text
      // Note: Use combinedText.length for slicing, not combinedLength
      const chunks: string[] = [];
      for (let i = 0; i < combinedText.length; i += chunkSize - overlapLen) {
        chunks.push(combinedText.slice(i, i + chunkSize));
      }
      return chunks;
    }

    // split text by special char
    const splitTexts = getSplitTexts({ text, step });

    const chunks: string[] = [];

    for (let i = 0; i < splitTexts.length; i++) {
      const item = splitTexts[i];

      const maxLen = item.chunkMaxSize; // 当前块最大长度

      const lastTextLen = getTextValidLength(lastText);
      const currentText = item.text;
      const newText = lastText + currentText;
      const newTextLen = getTextValidLength(newText);

      // split the current table if it will exceed after adding
      if ((strIsMdTable(currentText) || strIsHtmlTable(currentText)) && newTextLen > maxLen) {
        if (lastTextLen > 0) {
          chunks.push(lastText);
          lastText = '';
        }

        let tableChunks: string[];
        if (strIsHtmlTable(currentText)) {
          const { chunks: htmlChunks } = htmlTableSplit({
            text: currentText,
            chunkSize: chunkSize * 1.2,
            headerPrefix: parentTitle + (isMarkdownStep ? item.title : '')
          });
          tableChunks = htmlChunks;
        } else {
          const { chunks: mdChunks } = markdownTableSplit({
            text: currentText,
            chunkSize: chunkSize * 1.2
          });
          tableChunks = mdChunks;
        }

        chunks.push(...tableChunks);
        continue;
      }
      // HTML table 始终通过 htmlTableSplit 处理，即使大小未超限
      // 避免 table 累积到 lastText 中与后续内容合并导致结构破坏
      if (strIsHtmlTable(currentText)) {
        if (lastTextLen > 0) {
          chunks.push(lastText);
          lastText = '';
        }
        const { chunks: htmlChunks } = htmlTableSplit({
          text: currentText,
          chunkSize: chunkSize * 1.2,
          headerPrefix: parentTitle + (isMarkdownStep ? item.title : '')
        });
        chunks.push(...htmlChunks);
        continue;
      }
      // currentText 包含 HTML table 但不是纯 table（前面有非 table 文本）
      // 需要拆分出 table 部分，避免 table 结构被当作普通文本处理
      // 使用全局匹配提取所有 table，避免只取第一个导致后续 table 被遗漏
      if (currentText.match(/<table[\s>]/i)) {
        const tableRegex = /(<table[\s>][\s\S]*?<\/table>)/gi;
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        const parts: { type: 'text' | 'table'; content: string }[] = [];

        while ((match = tableRegex.exec(currentText)) !== null) {
          // match.index 之前的文本
          if (match.index > lastIndex) {
            const before = currentText.slice(lastIndex, match.index);
            if (before.trim()) {
              parts.push({ type: 'text', content: before });
            }
          }
          parts.push({ type: 'table', content: match[1] });
          lastIndex = match.index + match[0].length;
        }
        // 最后的非 table 文本
        if (lastIndex < currentText.length) {
          const remaining = currentText.slice(lastIndex);
          if (remaining.trim()) {
            parts.push({ type: 'text', content: remaining });
          }
        }

        if (parts.length > 0) {
          // 先 push lastText
          if (lastTextLen > 0) {
            chunks.push(lastText);
            lastText = '';
          }

          for (const part of parts) {
            if (part.type === 'table' && strIsHtmlTable(part.content)) {
              const { chunks: htmlChunks } = htmlTableSplit({
                text: part.content,
                chunkSize: chunkSize * 1.2,
                headerPrefix: parentTitle + (isMarkdownStep ? item.title : '')
              });
              chunks.push(...htmlChunks);
            } else {
              // 非表格文本，递归处理
              const innerChunks = splitTextRecursively({
                text: part.content,
                step: step + 1,
                lastText: '',
                parentTitle
              });
              chunks.push(...innerChunks);
            }
          }
          continue;
        }
      }
      // Markdown 模式下，会强制向下拆分最小块，并再最后一个标题深度，给小块都补充上所有标题（包含父级标题）
      if (isMarkdownStep) {
        // split new Text, split chunks must will greater 1 (small lastText)
        const innerChunks = splitTextRecursively({
          text: newText,
          step: step + 1,
          lastText: '',
          parentTitle: parentTitle + item.title
        });

        // ========== 修复 1：保留空标题节点，避免章节丢失 ==========
        // 如果只有标题没有内容，保留标题作为占位，防止与后续章节合并
        if (innerChunks.length === 0) {
          // 保留标题节点，避免丢失章节结构
          // 使用特殊标记让后续合并逻辑识别这是一个章节边界
          const titlePlaceholder = `${parentTitle}${item.title}`;
          if (titlePlaceholder.trim()) {
            chunks.push(titlePlaceholder);
          }
          continue;
        }

        // 在合并最深级标题时，需要补充标题
        chunks.push(
          ...innerChunks.map(
            (chunk) =>
              step === markdownIndex + customRegLen ? `${parentTitle}${item.title}${chunk}` : chunk // 合并进 Markdown 分块时，需要补标题
          )
        );

        continue;
      }

      // newText is too large(now, The lastText must be smaller than chunkSize)
      if (newTextLen > maxLen) {
        const minChunkLen = maxLen * 0.8; // 当前块最小长度
        const maxChunkLen = maxLen * 1.2; // 当前块最大长度

        // 新文本没有非常大，直接认为它是一个新的块
        if (newTextLen < maxChunkLen) {
          chunks.push(newText);
          lastText = getOneTextOverlapText({ text: newText, step }); // next chunk will start with overlayText
          continue;
        }
        // 上一个文本块已经挺大的，单独做一个块
        if (lastTextLen > minChunkLen) {
          chunks.push(lastText);

          lastText = getOneTextOverlapText({ text: lastText, step }); // next chunk will start with overlayText

          i--;
          continue;
        }

        // 说明是当前文本比较大，需要进一步拆分

        // 把新的文本块进行一个拆分，并追加到 latestText 中
        const innerChunks = splitTextRecursively({
          text: currentText,
          step: step + 1,
          lastText,
          parentTitle: parentTitle + item.title
        });
        const lastChunk = innerChunks[innerChunks.length - 1];

        if (!lastChunk) continue;

        // last chunk is too small, concat it to lastText(next chunk start)
        if (getTextValidLength(lastChunk) < minChunkLen) {
          chunks.push(...innerChunks.slice(0, -1));
          lastText = lastChunk;
          continue;
        }

        // Last chunk is large enough
        chunks.push(...innerChunks);
        // compute new overlapText
        lastText = getOneTextOverlapText({
          text: lastChunk,
          step
        });
        continue;
      }

      // New text is small

      // Not overlap
      if (forbidConcat) {
        chunks.push(currentText);
        continue;
      }

      lastText = newText;
    }

    /* If the last chunk is independent, it needs to be push chunks. */
    if (lastText && chunks[chunks.length - 1] && !chunks[chunks.length - 1].endsWith(lastText)) {
      if (getTextValidLength(lastText) < chunkSize * 0.4) {
        chunks[chunks.length - 1] = chunks[chunks.length - 1] + lastText;
      } else {
        chunks.push(lastText);
      }
    } else if (lastText && chunks.length === 0) {
      // 只分出一个很小的块，则直接追加到末尾（如果大于 1 个块，说明这个小块内容已经被上一个块拿到了）
      chunks.push(lastText);
    }

    // Markdown 模式下，对同一父节点内的小分片执行跨子节合并。
    // 使用 mergeMinSize（= max(paragraphChunkMinSize, chunkSize * mergeRatio)）作为合并阈值，
    // 确保远小于 chunkSize 的分片也能被合并。
    // ========== 修复 2：改进合并逻辑，防止跨章节合并 ==========
    if (isMarkdownStep && chunks.length > 1) {
      if (parentTitle !== '') {
        // 非顶层：按章节边界分组合并
        // 使用章节标记来识别边界，防止不同章节内容混在一起
        const sectionMarker = parentTitle; // 使用父标题作为章节标识
        
        // 先去除父标题前缀，准备合并
        const stripped = chunks.map((c) =>
          c.startsWith(parentTitle) ? c.slice(parentTitle.length) : c
        );
        
        // 使用按章节边界合并的版本，防止跨章节合并
        const merged = mergeSmallChunksBySection(stripped, mergeMinSize, chunkSize, sectionMarker);
        return merged.map((c) => parentTitle + c);
      } else {
        // 顶层：按 H1 标题分组，组内合并，组间不合并
        const h1Reg = /^# [^\n]+\n/;
        const groups: string[][] = [];
        let currentGroup: string[] = [];

        for (const chunk of chunks) {
          if (h1Reg.test(chunk) && currentGroup.length > 0) {
            groups.push(currentGroup);
            currentGroup = [];
          }
          currentGroup.push(chunk);
        }
        if (currentGroup.length > 0) groups.push(currentGroup);

        const result: string[] = [];
        for (const group of groups) {
          if (group.length === 1) {
            result.push(group[0]);
          } else {
            // 组内合并时使用普通合并
            const merged = mergeSmallChunks(group, mergeMinSize, chunkSize);
            result.push(...merged);
          }
        }
        return result;
      }
    }

    return chunks;
  };

  try {
    const chunks = splitTextRecursively({
      text,
      step: 0,
      lastText: '',
      parentTitle: ''
    }).map((chunk) => chunk?.replaceAll(codeBlockMarker, '\n')?.trim() || ''); // restore code block

    const chars = chunks.reduce((sum, chunk) => sum + chunk.length, 0);

    return {
      chunks,
      chars
    };
  } catch (err) {
    throw new Error(getErrText(err));
  }
};

/**
 * text split into chunks
 * chunkSize - one chunk len. max: 3500
 * overlapLen - The size of the before and after Text
 * chunkSize > overlapLen
 * markdown
 */
export const splitText2Chunks = (props: SplitProps): SplitResponse => {
  let { text = '' } = props;
  const splitWithCustomSign = text.split(CUSTOM_SPLIT_SIGN);

  const splitResult = splitWithCustomSign.map((item, index) => {
    let result: SplitResponse;
    if (strIsHtmlTable(item)) {
      result = htmlTableSplit({ ...props, text: item });
    } else if (strIsMdTable(item)) {
      result = markdownTableSplit({ ...props, text: item });
    } else {
      result = commonSplit({ ...props, text: item });
    }

    return result;
  });

  const finalChunks = splitResult
    .map((item) => item.chunks)
    .flat()
    .map((chunk) => simpleText(chunk));
  const totalChars = splitResult.reduce((sum, item) => sum + item.chars, 0);

  return {
    chunks: finalChunks,
    chars: totalChars
  };
};
