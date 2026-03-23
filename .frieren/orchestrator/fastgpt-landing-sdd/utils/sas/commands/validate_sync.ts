/**
 * @file 校验同步状态: 包含当前环境目录, Git 状态, 当前日志状态等
 */

import { useALog, useGit } from '../service';
import { resolveAndValidatePath } from '../utils/resolve';
import { matchSeqLogsWithCommit } from '../utils/tree';
import type { SASLog } from '../interface';

interface VerifyResult {
  success: boolean;
  message: string;
  targetPath: string;
  allHash: string[];
  rawLog: SASLog[];
  matchedLog: SASLog[];
}

export function validateSync(): VerifyResult {
  const path = resolveAndValidatePath(process.cwd());

  if (!useGit.isInitialized(path)) {
    useGit.init(path);
  }

  if (!useALog.exists(path)) {
    useALog.create({ path, data: [] });
  }

  let sasLog: SASLog[] = [];

  // 1. 读取日志文件
  try {
    sasLog = useALog.read(path);
  } catch (error) {
    return {
      success: false,
      message: `[sas vlidateSync] 读取日志文件失败: ${error}`,
      targetPath: path,
      allHash: [],
      rawLog: [],
      matchedLog: []
    };
  }

  // 2. 获取所有 commit hash
  const allHash = useGit.getAllCommits(path);

  // 3. 边界情况处理

  // 情况1: 日志树为空，且 git 没有提交 - 初始状态
  if (sasLog.length === 0 && allHash.length === 0) {
    return {
      success: true,
      message: '[sas vlidateSync] 初始状态，无版本记录',
      targetPath: path,
      allHash,
      rawLog: sasLog,
      matchedLog: []
    };
  }

  // 情况2: 日志树为空，但 git 有提交 - 需要形成边界标记
  if (sasLog.length === 0 && allHash.length > 0) {
    const latestHash = allHash.at(-1) || '';
    return {
      success: true,
      message: '[sas vlidateSync] 日志文件为空，但 Git 仓库已有提交记录，开始形成边界标记',
      targetPath: path,
      allHash,
      rawLog: sasLog,
      matchedLog: [
        {
          upper_hash: latestHash,
          commits: []
        }
      ]
    };
  }

  // 情况3: 匹配日志与提交记录
  const matchedLog = matchSeqLogsWithCommit(sasLog, allHash);

  if (!matchedLog.length) {
    const latestHash = allHash.at(-1) || '';
    return {
      success: true,
      message: '[sas vlidateSync] Git 仓库已有提交记录, 但日志文件匹配域为空, 将形成新的域边界',
      targetPath: path,
      allHash,
      rawLog: sasLog,
      matchedLog: [
        {
          upper_hash: latestHash,
          commits: []
        }
      ]
    };
  }

  return {
    success: true,
    message: '[sas vlidateSync] 序列校对成功',
    targetPath: path,
    allHash,
    rawLog: sasLog,
    matchedLog: matchedLog
  };
}
