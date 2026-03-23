/**
 * @file 序列树工具函数
 */

import type { SASLog, SASLogWithIndex, SeqTreeNode, SeqTreeNodeWithIndex } from '../interface';

/**
 * 树节点 ID 生成器
 * @param seqLogNode - 序列树节点（可选）
 * @param dep - 深度层级，默认为 0
 * @param width - 宽度位置，默认为 0
 * @returns 生成的节点 ID，格式为 `SAS_Deq{dep}_{width}`
 */
export function generateSeqTreeNodeId(seqLogNode?: SeqTreeNode, dep = 0, width = 0) {
  const isStart = !seqLogNode;
  if (isStart) {
    return `SAS_Deq0_${width}`;
  }

  const next = seqLogNode.next;
  if (next?.[0]) {
    return generateSeqTreeNodeId(next[0], ++dep);
  }
  return `SAS_Deq${++dep}_${seqLogNode.child_len || width || 0}`;
}

/**
 * 查找最长匹配路径
 * @param commits - 序列树节点数组
 * @param expectedPath - 期望的提交哈希路径
 * @returns 包含匹配路径和最后一个哈希的对象
 */
function findLongestPath(commits: SeqTreeNode[], expectedPath: string[]) {
  let longestPath: SeqTreeNode[] = [];
  let lastHash = '';

  function dfs(nodes: SeqTreeNode[], pathIndex: number, currentPath: SeqTreeNode[]): void {
    if (pathIndex >= expectedPath.length) {
      return;
    }

    const targetHash = expectedPath[pathIndex];

    for (const node of nodes) {
      if (node.hash === targetHash) {
        const newPath = [...currentPath, node];

        // 如果找到更长的路径，更新结果
        if (newPath.length > longestPath.length) {
          longestPath = newPath;
          lastHash = node.hash;
        }

        // 继续向下搜索
        if (node.next && node.next.length > 0) {
          dfs(node.next, pathIndex + 1, newPath);
        }
      }

      // 即使当前节点不匹配，也继续搜索其子节点
      if (node.next && node.next.length > 0) {
        dfs(node.next, pathIndex, currentPath);
      }
    }
  }

  dfs(commits, 0, []);

  // 构建返回的路径结构
  if (longestPath.length === 0) {
    return { path: null, lastHash: '' };
  }

  // 从后向前构建路径结构
  let result: SeqTreeNode | null = null;
  for (let i = longestPath.length - 1; i >= 0; i--) {
    const node = longestPath[i];
    if (i === longestPath.length - 1) {
      // 最后一个节点，不需要 next
      const { next, ...nodeWithoutNext } = node;
      result = { ...nodeWithoutNext };
    } else {
      // 前面的节点需要包含 next
      result = {
        ...node,
        next: result ? [result] : undefined
      };
    }
  }

  return { path: result, lastHash };
}

/**
 * 沿着 next[0] 路径在最后一个节点添加新节点（返回新树，不修改原树）
 * @param seqTreeNode - 序列树节点
 * @param newNode - 要添加的新节点
 * @returns 添加新节点后的新树
 */
export function appendNodeToFirstPath(
  newNode: SeqTreeNode,
  seqTreeNode?: SeqTreeNode
): SeqTreeNode {
  if (!seqTreeNode) {
    return newNode;
  }

  // 如果有 next[0]，递归处理并返回新节点
  if (seqTreeNode.next?.[0]) {
    return {
      ...seqTreeNode,
      next: [appendNodeToFirstPath(newNode, seqTreeNode.next[0])]
    };
  }

  // 已经是最后一个节点，添加新节点到 next
  return {
    ...seqTreeNode,

    // 添加新节点, child_len + 1 完成广度记录
    child_len: (seqTreeNode.child_len || 0) + 1,
    next: [newNode]
  };
}

/**
 * 查找匹配的日志项
 * @param logs - 序列日志数组
 * @param commitPath - 提交哈希路径
 * @returns 匹配后的日志数组
 */
export function matchSeqLogsWithCommit(logs: SASLog[], commitPath: string[]): SASLog[] {
  const results: SASLog[] = [];

  for (const logItem of logs) {
    const upperIndex = commitPath.indexOf(logItem.upper_hash);
    if (upperIndex === -1) {
      continue;
    }

    const expectedPath = commitPath.slice(upperIndex + 1);
    const { path: matchedPath, lastHash } = findLongestPath(logItem.commits, expectedPath);

    if (!matchedPath) {
      results.push({
        ...logItem,
        commits: [],
        lowe_hash: expectedPath.at(-1)
      });
      continue;
    }

    const lowe_hash = expectedPath[expectedPath.indexOf(lastHash) + 1];

    results.push({
      ...logItem,
      commits: [matchedPath],
      ...(lowe_hash ? { lowe_hash } : {})
    });
  }

  return results;
}

/**
 * 合并更新后的日志到原始日志树
 * @param logs - 原始日志数组
 * @param updatedLogs - 更新后的日志数组
 * @returns 合并后的日志数组
 */
export function mergeLogs(logs: SASLog[], updatedLogs: SASLog[]): SASLog[] {
  // 递归构建 hash 映射表
  function buildHashMap(nodes: SeqTreeNode[]): Map<string, SeqTreeNode> {
    const map = new Map<string, SeqTreeNode>();
    function traverse(nodes: SeqTreeNode[]) {
      for (const node of nodes) {
        map.set(node.hash, node);
        if (node.next?.length) {
          traverse(node.next);
        }
      }
    }
    traverse(nodes);
    return map;
  }

  // 递归合并节点的 next 数组
  function mergeNode(targetNode: SeqTreeNode, sourceNode: SeqTreeNode): void {
    if (sourceNode.next?.length) {
      if (!targetNode.next) {
        targetNode.next = [];
      }

      for (const sourceChild of sourceNode.next) {
        const existingChild = targetNode.next.find((n) => n.hash === sourceChild.hash);
        if (existingChild) {
          mergeNode(existingChild, sourceChild);
          continue;
        }
        targetNode.next.push(sourceChild);
      }

      // 更新 child_len
      targetNode.child_len = targetNode.next.length;
    }
  }

  // 处理所有 updatedLogs
  for (const updatedLog of updatedLogs) {
    const matchingLog = logs.find((log) => log.upper_hash === updatedLog.upper_hash);
    if (!matchingLog) {
      logs.push(updatedLog);
      continue;
    }

    const hashMap = buildHashMap(matchingLog.commits);

    for (const updatedCommit of updatedLog.commits) {
      const targetNode = hashMap.get(updatedCommit.hash);

      if (targetNode) {
        mergeNode(targetNode, updatedCommit);
        continue;
      }

      const exists = matchingLog.commits.some((c) => c.hash === updatedCommit.hash);
      if (!exists) {
        matchingLog.commits.push(updatedCommit);
        hashMap.set(updatedCommit.hash, updatedCommit);
      }
    }
  }

  return logs.map((log) => ({ ...log, child_len: log.commits.length }));
}

/**
 * 获取包含目标哈希的最新路径
 * @param seqLogs - 序列日志数组
 * @param targetHash - 目标提交哈希
 * @returns 包含索引信息的序列日志，未找到时返回 null
 */
export function getLatestPath(seqLogs: SASLog[], targetHash: string): SASLogWithIndex | null {
  let foundPath: (SeqTreeNode & { parent_index?: number })[] | null = null;
  let foundLog: SASLog | null = null;

  for (const seqLog of seqLogs) {
    const path: (SeqTreeNode & { parent_index?: number })[] = [];

    const search = (nodes: SeqTreeNode[]): boolean => {
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        path.push({ ...node, parent_index: i });

        if (node.hash === targetHash) {
          return true;
        }

        if (node.next && node.next.length > 0) {
          if (search(node.next)) {
            return true;
          }
        }

        path.pop();
      }
      return false;
    };

    if (search(seqLog.commits)) {
      foundPath = path;
      foundLog = seqLog;
      break;
    }
  }

  if (!foundLog || !foundPath) {
    return null;
  }

  const newLog = JSON.parse(JSON.stringify(foundLog)) as SASLogWithIndex;

  let currentNodes = newLog.commits;

  for (let i = 0; i < foundPath.length; i++) {
    const targetNodeInPath = foundPath[i];

    const index = currentNodes.findIndex((n) => n.hash === targetNodeInPath.hash);

    if (index !== -1) {
      const nodeToKeep = currentNodes[index];
      // 设置根节点的 parent_index（根节点没有父节点，设为 -1）
      nodeToKeep.parent_index = targetNodeInPath.parent_index;
      currentNodes.splice(0, currentNodes.length, nodeToKeep);

      currentNodes = nodeToKeep.next || [];
    }
  }

  let cursor: SeqTreeNodeWithIndex | null = newLog.commits[0];

  for (let i = 1; i < foundPath.length; i++) {
    const expectedHash = foundPath[i].hash;
    if (cursor && cursor.next) {
      const found = cursor.next.find((n) => n.hash === expectedHash) as
        | SeqTreeNodeWithIndex
        | undefined;
      if (found) {
        // 设置子节点的 parent_index
        found.parent_index = foundPath[i].parent_index;
      }
      cursor = found || null;
    }
  }

  const applyLatestRule = (node: SeqTreeNodeWithIndex) => {
    if (node.next && node.next.length > 0) {
      const lastChild = node.next[node.next.length - 1] as SeqTreeNodeWithIndex;

      applyLatestRule(lastChild);

      node.next = [lastChild];
    }
  };

  if (cursor) {
    applyLatestRule(cursor);
  }

  return newLog;
}

/**
 * 将序列日志树结构扁平化为数组
 * @param seqLog - 序列日志（SASLog 或 SASLogWithIndex）
 * @returns 扁平化后的提交节点数组
 */
export function flattenSeqLogStructure<T extends SASLog | SASLogWithIndex>(
  seqLog: T
): T['commits'] {
  const result: T['commits'] = [];

  function traverse(node: T['commits'][number]) {
    if (!node) {
      return;
    }

    // 提取当前节点的信息（不包含 next）
    const { next, ...nodeInfo } = node;
    result.push(nodeInfo);

    // 递归处理 next 数组中的每个节点
    if (node.next && Array.isArray(node.next)) {
      node.next.forEach((child: any) => traverse(child));
    }
  }

  // 从根节点的 commits 开始遍历
  if (seqLog.commits && Array.isArray(seqLog.commits)) {
    seqLog.commits.forEach((commit: any) => traverse(commit));
  }

  return result;
}

/**
 * 获取目标节点的兄弟节点
 * @param targetHash - 目标提交哈希
 * @param seqLogs - 序列日志数组
 * @returns 兄弟节点数组，未找到时返回空数组
 */
export function getSiblings(targetHash: string, seqLogs: SASLog[]) {
  // 递归查找目标节点并返回其兄弟节点
  function findSiblings(nodes: SeqTreeNode[]): SeqTreeNode[] | null {
    if (!nodes) {
      return null;
    }
    // 检查当前层级的每个节点
    for (const node of nodes) {
      // 检查当前节点是否是目标
      if (node.hash === targetHash) {
        // 如果是目标节点，返回当前层级的所有节点（兄弟节点）
        return nodes;
      }

      // 如果有子节点，递归查找
      if (node.next && node.next.length > 0) {
        const result = findSiblings(node.next);
        if (result) return result;
      }
    }

    return null;
  }

  // 遍历每个根节点
  for (const seqLog of seqLogs) {
    if (seqLog.commits && seqLog.commits.length > 0) {
      const result = findSiblings(seqLog.commits);
      if (result) {
        return result;
      }
    }
  }

  return []; // 未找到返回空数组
}
