/**
 * @file Release 命令: 版本释放
 */

import { exceRelease } from './execute';
import type { CommandRegistry } from '../registry';

export default (sas: CommandRegistry) => {
  sas.registerCommand({
    commandName: 'release',
    description: '将当前所在的版本树的内所有被记录的版本保留改动的前提下全部撤销',
    execute: exceRelease
  });
};
