/**
 * @file 版本记录动作
 */

import { useALog, useGit, useUI } from '../../service';
import { appendNodeToFirstPath, generateSeqTreeNodeId, mergeLogs } from '../../utils/tree';
import type { CommandResult, SASLog, SeqTreeNode } from '../../interface';
import { validateSync } from '../validate_sync';

export async function execRecord(params: { commitMsg: string }): Promise<CommandResult> {
  const { commitMsg } = params;

  const { targetPath, success, message, allHash, rawLog, matchedLog } = validateSync();

  if (!success) {
    return {
      status: 'error',
      message: '[sas record] 版本记录失败',
      error: {
        message
      }
    };
  }

  try {
    // 执行 git add 和 git commit
    useGit.add(targetPath);

    let commitMessage = commitMsg;
    if (!commitMessage) {
      commitMessage = await useUI.input({
        prompt: '请输入本次 commit 信息',
        defaultValue: ''
      });
    }

    // 使用用户输入的信息（或自动生成的 msg）作为 commit message
    const commitHash = useGit.commit({ path: targetPath, message: commitMessage });

    // 创建更新后的 logs 副本，不修改原始入参
    const updatedLogs: SASLog[] = [];

    // 在处理本次提交前, 需进行日志补齐, 将下边界 (lowe_hash) 及之后版本写入日志
    for (const seqLog of matchedLog) {
      // 为何直接取 0 ? 因为 hash 唯一性的缘故, 在校对后的 seqLog.commits 长度只能为 1
      let seqLogNode = seqLog.commits[0];

      const loweHash = seqLog.lowe_hash;
      if (loweHash) {
        const unRecordHashs = allHash.slice(allHash.lastIndexOf(loweHash));

        // 是否存在未被识别的 Hash, 如果有, 则需先一个个处理了
        for (const unRecorHash of unRecordHashs) {
          const unRecordNodeId = generateSeqTreeNodeId(seqLogNode);
          const unRecordNodeCommitInfo = useGit.getCommit({
            path: targetPath,
            hash: unRecorHash
          });

          const unRecordNode: SeqTreeNode = {
            id: unRecordNodeId,
            title: unRecordNodeCommitInfo.message,
            hash: unRecorHash
          };

          seqLogNode = appendNodeToFirstPath(unRecordNode, seqLogNode);
        }
      }

      if (!seqLogNode) {
        const newNodeId = generateSeqTreeNodeId(void 0, 0, seqLog.child_len);
        const newNode: SeqTreeNode = {
          id: newNodeId,
          title: commitMessage,
          hash: commitHash
        };

        // 如果没有节点，直接保留原 log
        updatedLogs.push({ ...seqLog, commits: [newNode] });
        continue;
      }

      const newNodeId = generateSeqTreeNodeId(seqLogNode);
      const newNode: SeqTreeNode = {
        id: newNodeId,
        title: commitMessage,
        hash: commitHash
      };

      seqLogNode = appendNodeToFirstPath(newNode, seqLogNode);

      // 将更新后的节点添加到 updatedLogs
      updatedLogs.push({
        ...seqLog,
        commits: [seqLogNode]
      });
    }

    const newLogs = mergeLogs(rawLog, updatedLogs);
    useALog.write({ path: targetPath, data: newLogs });

    return {
      status: 'success',
      message: '[sas record] 版本记录成功'
    };
  } catch (error) {
    return {
      status: 'error',
      message: '[sas record] 版本记录失败',
      error: {
        message: '未知原因, 版本无法提交',
        stack: `${error}`
      }
    };
  }
}
