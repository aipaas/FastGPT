/**
 * @file Switch 命令: 切换版本
 */

import { execSwtich } from './execute';
import type { CommandRegistry } from '../registry';

export default (sas: CommandRegistry) => {
  sas.registerCommand({
    commandName: 'switch',
    description: '切换版本',
    execute: execSwtich
  });
};
