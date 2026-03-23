/**
 * @file 版本切换动作
 */

import * as readline from 'readline';
import { useALog, useGit } from '../../service';
import { flattenSeqLogStructure, getLatestPath, getSiblings } from '../../utils/tree';
import { resolveAndValidatePath } from '../../utils/resolve';
import type { CommandResult, SASLog, SeqTreeNodeWithIndex } from '../../interface';
import { validateSync } from '../validate_sync';

// 屏幕最大显示个数
const SCREEN_NUM = 3;

/**
 * 执行版本切换
 */
export async function execSwtich(): Promise<CommandResult> {
  const { success, message, targetPath, rawLog } = validateSync();

  if (!success) {
    return {
      status: 'error',
      message: '[sas switch] 版本切换失败',
      error: {
        message
      }
    };
  }

  // 获取当前 HEAD 的 hash
  const currentHash = useGit.getLatestCommit(targetPath);

  // 查找当前版本路径
  const currentPath = getLatestPath(rawLog, currentHash);
  if (!currentPath) {
    return {
      status: 'warning',
      message: '[sas switch] 当前版本不在版本树中，无法切换'
    };
  }

  const nodes = flattenSeqLogStructure(currentPath);

  // 启动交互界面
  return await startInteractiveSwitch(targetPath, currentHash, nodes, rawLog);
}

/**
 * 启动交互式切换界面
 */
async function startInteractiveSwitch(
  targetPath: string,
  iCurrentHash: string,
  iDisplayNodes: SeqTreeNodeWithIndex[],
  logTree: SASLog[]
) {
  return new Promise<CommandResult>((resolve) => {
    let currentHash = iCurrentHash;
    let displayNodes = iDisplayNodes;
    let selectedIndex = displayNodes.findIndex((i) => i.hash === currentHash);
    let siblings = getSiblings(displayNodes[selectedIndex].hash, logTree);
    let siblingIndex = siblings.findIndex((i) => i.hash === displayNodes[selectedIndex].hash);
    // 固定显示3个位置，确保当前选中项在视野内（优先在中间）
    let scrollOffset = Math.max(0, Math.min(selectedIndex - 1, displayNodes.length - 3));

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    // 清屏函数 - 更彻底的清屏
    function clearScreen() {
      process.stdout.write('\x1B[2J\x1B[0f');
    }

    // 渲染界面
    function render() {
      clearScreen();

      // 顶部标题
      console.log('╔' + '═'.repeat(70) + '╗');
      console.log('║' + ' '.repeat(25) + '版本切换系统' + ' '.repeat(33) + '║');
      console.log('╠' + '═'.repeat(70) + '╣');
      console.log('║  操作说明: ↑↓ 移动光标 | ←→ 切换同级版本 | Enter 确认 | ESC 退出     ║');
      console.log('╚' + '═'.repeat(70) + '╝');
      console.log('');

      // 显示版本列表（显示3个）
      const visibleNodes = displayNodes.slice(scrollOffset, scrollOffset + SCREEN_NUM);

      // 计算最大索引的位数（用于格式化对齐）
      const maxIndex = displayNodes.length - 1;
      const maxIndexDigits = maxIndex.toString().length;

      let selectedHasSibling = false;

      // 第一步：构建所有行的数据结构（包括表头）
      type RowData = {
        cursorIndexStr: string;
        hash: string;
        siblingInfo: string;
        title: string;
        isCurrent: boolean;
        isHeader: boolean;
      };
      const rowsData: RowData[] = [];

      // 添加表头作为第一行
      rowsData.push({
        cursorIndexStr: '序列',
        hash: 'HASH(同级)',
        siblingInfo: '',
        title: '版本信息',
        isCurrent: false,
        isHeader: true
      });

      // 添加数据行
      for (let i = 0; i < visibleNodes.length; i++) {
        const displayNode = visibleNodes[i];
        const globalIndex = scrollOffset + i;

        const isSelected = globalIndex === selectedIndex;
        const isCurrent = displayNode.hash === iCurrentHash;

        // 序号：右对齐
        const indexStr = 'L' + String(globalIndex).padStart(maxIndexDigits, ' ');

        // 序号适配光标标记
        const cursorIndexStr = isSelected ? `\x1b[95m► ${indexStr}\x1b[0m` : `  ${indexStr}`;

        // Hash（前8位）
        const hash = displayNode.hash.substring(0, 8);

        // 同级版本信息
        const parentChildLen = (i > 0 ? visibleNodes[i - 1] : undefined)?.child_len || 0;
        const siblingInfo =
          parentChildLen > 1
            ? `[\x1b[94m${(displayNode.parent_index || 0) + 1}\x1b[0m/${parentChildLen}]`
            : ``;

        if (isSelected) {
          selectedHasSibling = !!siblingInfo;
        }

        rowsData.push({
          cursorIndexStr,
          hash,
          siblingInfo,
          title: displayNode.title,
          isCurrent,
          isHeader: false
        });
      }

      // 第二步：计算各列最大宽度（包括表头）
      const gap = '  '; // 列间距

      // 计算字符串显示宽度（中文=2，英文=1，ANSI码不计入）
      function getDisplayWidth(str: string): number {
        // 去除 ANSI 颜色码
        const cleanStr = str.replace(/\x1b\[[0-9;]*m/g, '');
        let width = 0;
        for (const char of cleanStr) {
          // 中文字符（包括中文标点）
          if (/[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]/.test(char)) {
            width += 2;
          } else {
            width += 1;
          }
        }
        return width;
      }

      const maxCursorIndexWidth = Math.max(
        ...rowsData.map((row) => getDisplayWidth(row.cursorIndexStr))
      );

      const maxHashSiblingWidth = Math.max(
        ...rowsData.map((row) =>
          getDisplayWidth(
            row.isHeader ? row.hash + row.siblingInfo : `(${row.hash})${row.siblingInfo}`
          )
        )
      );

      // 第三步：渲染所有行（统一处理）
      for (let i = 0; i < rowsData.length; i++) {
        const row = rowsData[i];

        // 表头后添加分隔线
        if (i === 1) {
          const maxTitleWidth = Math.max(...rowsData.map((r) => getDisplayWidth(r.title)));
          console.log(
            ' ' +
              '-'.repeat(maxCursorIndexWidth) +
              gap +
              '-'.repeat(maxHashSiblingWidth) +
              gap +
              '-'.repeat(maxTitleWidth)
          );
        }

        // 计算实际显示宽度
        const cursorIndexDisplayWidth = getDisplayWidth(row.cursorIndexStr);
        const hashSiblingStr = row.isHeader
          ? row.hash + row.siblingInfo
          : `(${row.hash})${row.siblingInfo}`;
        const hashSiblingDisplayWidth = getDisplayWidth(hashSiblingStr);

        // 计算对齐所需的空格数
        const gap1 = ' '.repeat(maxCursorIndexWidth - cursorIndexDisplayWidth + gap.length);
        const gap2 = ' '.repeat(maxHashSiblingWidth - hashSiblingDisplayWidth + gap.length);

        // 构建对齐后的行
        let line = ` ${row.cursorIndexStr}${gap1}${hashSiblingStr}${gap2}${row.title}`;

        if (row.isCurrent) {
          line += ' \x1b[32m←当前版本\x1b[0m';
        }

        console.log(line);
      }

      if (selectedHasSibling) {
        console.log('');
        console.log('\x1b[3m\x1b[90m当前选中存在同级分支,请使用 ←/→ 切换\x1b[0m');
      }
    }

    // 处理输入
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    // 光标固定位置（中间位置，0-based 索引）
    const CURSOR_POSITION = 1;

    // 辅助函数：将值限制在指定范围内
    function clamp(value: number, min: number, max: number): number {
      return Math.max(min, Math.min(max, value));
    }

    // 更新滚动偏移量，确保光标始终尽可能在中间位置
    function updateScrollOffset() {
      // 理想情况：scrollOffset = selectedIndex - CURSOR_POSITION
      // 但要限制在合理范围内：[0, displayNodes.length - SCREEN_NUM]
      const idealScrollOffset = selectedIndex - CURSOR_POSITION;
      scrollOffset = clamp(idealScrollOffset, 0, Math.max(0, displayNodes.length - SCREEN_NUM));
    }

    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeAllListeners('keypress');
      rl.close();
    };

    process.stdin.on('keypress', (_str, key) => {
      if (key.name === 'escape') {
        cleanup();
        clearScreen();
        resolve({
          status: 'success',
          message: '[sas switch] 已取消版本切换'
        });
        return;
      }

      if (key.name === 'return') {
        const selectedNode = displayNodes[selectedIndex];
        cleanup();
        clearScreen();

        if (selectedNode.hash === iCurrentHash) {
          resolve({
            status: 'warning',
            message: '[sas switch] 已经是当前版本，无需切换'
          });
          return;
        }

        try {
          console.log(`标题: ${selectedNode.title}`);
          console.log(`Hash: ${selectedNode.hash}\n`);

          useGit.checkout({
            path: targetPath,
            hash: selectedNode.hash
          });

          resolve({
            status: 'success',
            message: `[sas switch] 标题: ${selectedNode.title} | Hash: ${selectedNode.hash} > 版本切换成功`
          });
        } catch (error: any) {
          resolve({
            status: 'error',
            message: '[sas switch] 版本切换失败',
            error: {
              message: '未知原因',
              stack: `${error}`
            }
          });
        }
        return;
      }

      if (key.name === 'up') {
        if (selectedIndex > 0) {
          selectedIndex--;
          updateScrollOffset();
          siblings = getSiblings(displayNodes[selectedIndex].hash, logTree);
          siblingIndex = siblings.findIndex((i) => i.hash === displayNodes[selectedIndex].hash);
          render();
        }
        return;
      }

      if (key.name === 'down') {
        if (selectedIndex < displayNodes.length - 1) {
          selectedIndex++;
          updateScrollOffset();
          siblings = getSiblings(displayNodes[selectedIndex].hash, logTree);
          siblingIndex = siblings.findIndex((i) => i.hash === displayNodes[selectedIndex].hash);
          render();
        }
        return;
      }

      if (key.name === 'left') {
        if (siblingIndex! > 0) {
          const newSiblingIndex = siblingIndex - 1;
          const newSibling = siblings[newSiblingIndex];

          currentHash = newSibling.hash;
          const currentPath = getLatestPath(logTree, currentHash);
          if (!currentPath) {
            console.error('切换同级其他版本发生意外, 程序退出');
            process.exit(1);
          }

          displayNodes = flattenSeqLogStructure(currentPath);
          selectedIndex = displayNodes.findIndex((i) => i.hash === currentHash);
          siblings = getSiblings(currentHash, logTree);
          siblingIndex = siblings.findIndex((i) => i.hash === currentHash);
          updateScrollOffset();

          render();
        }
        return;
      }

      if (key.name === 'right') {
        if (siblingIndex! < siblings.length - 1) {
          const newSiblingIndex = siblingIndex! + 1;
          const newSibling = siblings[newSiblingIndex];

          currentHash = newSibling.hash;
          const currentPath = getLatestPath(logTree, currentHash);
          if (!currentPath) {
            console.error('切换同级其他版本发生意外, 程序退出');
            process.exit(1);
          }

          displayNodes = flattenSeqLogStructure(currentPath);
          selectedIndex = displayNodes.findIndex((i) => i.hash === currentHash);
          siblings = getSiblings(currentHash, logTree);
          siblingIndex = siblings.findIndex((i) => i.hash === currentHash);
          updateScrollOffset();

          render();
        }
        return;
      }
    });

    // 初始渲染

    render();
  });
}
