import * as path from 'path';
import { fileURLToPath } from 'url';
import { CommandRegistry } from './commands/registry.js';
import { autoRegisterCommands } from './utils/auto_register.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sas = new CommandRegistry({
  name: 'sas',
  version: '0.0.1',
  description: 'SDD 原子序列 (SDD Atomization Sequence), 基于 Git 的版本回溯工具.'
});

// 自动搜索并注册 commands/*/index.ts 下的命令
const commandsDir = path.join(__dirname, 'commands');

autoRegisterCommands(commandsDir, sas).then(() => {
  // 所有命令注册完成后, 解析命令行参数
  sas.parse();
});
