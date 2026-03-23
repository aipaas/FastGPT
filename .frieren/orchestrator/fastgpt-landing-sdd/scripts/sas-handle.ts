#!/usr/bin/env node

import * as fs from 'fs';
import * as path from 'path';
import * as child_process from 'child_process';

const scriptDir = __dirname;

/**
 * 运行 TypeScript 文件
 */
function runScript(scriptName: string) {
  const scriptPath = path.join(scriptDir, scriptName);

  if (!fs.existsSync(scriptPath)) {
    console.error(`错误: 脚本文件不存在: ${scriptPath}`);
    process.exit(1);
  }

  const child = child_process.spawn('npx', ['tsx', scriptPath], {
    stdio: 'inherit',
    shell: true,
    cwd: scriptDir
  });

  child.on('error', (error) => {
    console.error('执行失败:', error);
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

/**
 * 运行 sas 命令
 */
function runSasCommand(command: string) {
  const sasCliPath = path.join(scriptDir, '../utils/sas/cli.ts');
  const rootDir = path.join(scriptDir, '../utils');

  const args = ['tsx', sasCliPath, command];

  // record 命令需要 commit message 参数
  if (command === 'record') {
    const commitMsg =
      process.argv[3] ||
      JSON.parse(process.env.HOOK_CONTEXT || '{}').taskName ||
      'placeholder-commit-message';
    args.push(`"${commitMsg}"`);
  }

  const child = child_process.spawn('npx', args, {
    stdio: 'inherit',
    shell: true,
    cwd: rootDir
  });

  child.on('error', (error) => {
    console.error('执行失败:', error);
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

function main() {
  const command = process.argv[2];
  switch (command) {
    case 'generate-task':
      runScript('generate_task/index.ts');
      break;
    case 'edit-deps':
      runScript('edit_deps.ts');
      break;
    case 'sas-record':
      runSasCommand('record');
      break;
    case 'sas-release':
      runSasCommand('release');
      break;
    default:
      break;
  }
}

main();
