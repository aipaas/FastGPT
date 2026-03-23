import { z } from 'zod';
import { ServiceRegistry } from '../registry';
import * as gitAction from './action';

const gitService = ServiceRegistry.create('git').description('Git 版本控制服务');

const useGit = gitService
  .defineCapabilitiey({
    capabilityName: 'isInitialized',
    description: '检查指定路径是否已初始化 Git 仓库',
    params: z.string().describe('目标路径'),
    result: z.boolean().describe('是否初始化，布尔值'),
    action: (path) => gitAction.isGitInitialized(path)
  })
  .defineCapabilitiey({
    capabilityName: 'init',
    description: '在指定路径初始化 Git 仓库',
    params: z.string().describe('目标路径'),
    action: (path) => gitAction.initializeGitRepo(path)
  })
  .defineCapabilitiey({
    capabilityName: 'add',
    description: '暂存所有更改（git add .）',
    params: z.string().describe('Git 仓库路径'),
    action: (path) => gitAction.gitAdd(path)
  })
  .defineCapabilitiey({
    capabilityName: 'commit',
    description: '提交更改并返回新提交的 hash',
    params: z.object({
      path: z.string().describe('Git 仓库路径'),
      message: z.string().describe('提交消息')
    }),
    action: ({ path, message }) => gitAction.gitCommit(path, message)
  })
  .defineCapabilitiey({
    capabilityName: 'checkout',
    description: '切换到指定提交版本',
    params: z.object({
      path: z.string().describe('Git 仓库路径'),
      hash: z.string().describe('目标提交 hash')
    }),
    action: ({ path, hash }) => gitAction.gitCheckout(path, hash)
  })
  .defineCapabilitiey({
    capabilityName: 'resetSoft',
    description: '软重置到指定提交（保留工作区和暂存区的更改）',
    params: z.object({
      path: z.string().describe('Git 仓库路径'),
      hash: z.string().describe('目标提交 hash 或分支名')
    }),
    action: ({ path, hash }) => gitAction.gitResetSoft(path, hash)
  })
  .defineCapabilitiey({
    capabilityName: 'getAllCommits',
    description: '获取所有提交 hash（按时间从旧到新排序）',
    params: z.string().describe('Git 仓库路径'),
    result: z.array(z.string()).describe('全部的 commit 的哈希值数组'),
    action: (path) => gitAction.getAllCommitHash(path)
  })
  .defineCapabilitiey({
    capabilityName: 'getCommit',
    description: '获取指定 commit hash 的提交信息',
    params: z.object({
      path: z.string().describe('Git 仓库路径'),
      hash: z.string().describe('提交 hash')
    }),
    result: z.object({
      hash: z.string().describe('指定 commit hash'),
      message: z.string().describe('指定 commit 的提交信息')
    }),
    action: ({ path, hash }) => gitAction.getCommitInfo(path, hash)
  })
  .defineCapabilitiey({
    capabilityName: 'getLatestCommit',
    description: '获取最新提交的 hash',
    params: z.string().describe('Git 仓库路径'),
    result: z.string().describe('最新的 commit hash'),
    action: (path) => gitAction.getLatestCommitHash(path)
  })
  .exportCapabilitiey();

export default useGit;
