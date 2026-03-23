/**
 * @file 版本释放动作
 * 释放当前 upper_hash 域内的所有 commits，保留改动
 */

import { useGit } from '../../service';
import { validateSync } from '../validate_sync';
import type { CommandResult, SASLog, SeqTreeNode } from '../../interface';

/* 收集节点树中的所有 commit hash */
function collectAllCommitHashes(nodes: SeqTreeNode[]): string[] {
  const hashes: string[] = [];

  function traverse(node: SeqTreeNode) {
    hashes.push(node.hash);
    if (node.next && node.next.length > 0) {
      node.next.forEach((child) => traverse(child));
    }
  }

  nodes.forEach((node) => traverse(node));
  return hashes;
}

/* 查找包含指定 hash 的 upper_hash 域 */
function findUpperHashDomain(logs: SASLog[], targetHash: string): SASLog | null {
  for (const log of logs) {
    // 收集该域内所有的 commit hash
    const allHashes = collectAllCommitHashes(log.commits);

    // 检查目标 hash 是否在该域内
    if (allHashes.includes(targetHash)) {
      return log;
    }
  }
  return null;
}

/**
 * 释放当前 upper_hash 域内的所有 commits
 * @param targetPath - 目标路径
 */
export async function exceRelease(): Promise<CommandResult> {
  const { targetPath, success, message, rawLog } = validateSync();

  if (!success) {
    return {
      status: 'error',
      message: '[sas release] 版本释放失败',
      error: {
        message
      }
    };
  }

  // 获取当前 HEAD 的 hash
  const currentHash = useGit.getLatestCommit(targetPath);

  // 查找当前版本所在的 upper_hash 域
  const domain = findUpperHashDomain(rawLog, currentHash);

  if (!domain) {
    return {
      status: 'error',
      message: '[sas release] 版本释放失败',
      error: {
        message
      }
    };
  }

  const upperHash = domain.upper_hash;

  try {
    useGit.resetSoft({ path: targetPath, hash: upperHash });
    return {
      status: 'success',
      message: '[sas release] 版本已全部释放',
      error: {
        message
      }
    };
  } catch (error: any) {
    return {
      status: 'error',
      message: '[sas release] 版本释放失败',
      error: {
        message: '未知原因, 版本释放失败',
        stack: `${error}`
      }
    };
  }
}
