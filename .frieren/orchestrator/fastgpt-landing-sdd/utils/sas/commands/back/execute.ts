/**
 * @file 版本快捷回退动作
 */

import { useGit } from '../../service';
import { flattenSeqLogStructure, getLatestPath } from '../../utils/tree';
import { validateSync } from '../validate_sync';
import type { CommandResult } from '../../interface';

export async function exceBack(params: { steps: number }): Promise<CommandResult> {
  const { steps } = params;

  const { targetPath, success, message, rawLog } = validateSync();

  if (!success) {
    return {
      status: 'error',
      message: '[sas back] 版本回退失败',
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
      message: '[sas back] 当前版本不在版本树中，无法回退'
    };
  }

  // 展平路径节点
  const nodes = flattenSeqLogStructure(currentPath);

  // 找到当前版本在路径中的索引
  const currentIndex = nodes.findIndex((node) => node.hash === currentHash);
  if (currentIndex === -1) {
    return {
      status: 'warning',
      message: '[sas back] 未找到当前版本，无法回退'
    };
  }

  // 计算目标索引
  const targetIndex = currentIndex - steps;

  // 验证目标索引
  if (targetIndex < 0) {
    return {
      status: 'warning',
      message: `[sas back] 法回退 ${steps} 个版本，当前路径只有 ${currentIndex} 个历史版本`
    };
  }

  const targetNode = nodes[targetIndex];

  try {
    useGit.checkout({ path: targetPath, hash: targetNode.hash });
    return {
      status: 'success',
      message: `[sas back] 已回退 ${steps} 个版本，当前 hash 为 ${targetNode.hash}`
    };
  } catch (error: any) {
    return {
      status: 'error',
      message: '[sas back] 版本回退失败',
      error: {
        message: '未知原因',
        stack: `${error}`
      }
    };
  }
}
