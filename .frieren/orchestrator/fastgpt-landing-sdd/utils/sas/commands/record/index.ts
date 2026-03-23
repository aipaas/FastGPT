/**
 * @file Record 命令: 记录版本
 */

import { z } from 'zod';
import { execRecord } from './execute';
import type { CommandRegistry } from '../registry';

export default (sas: CommandRegistry) => {
  sas.registerCommand({
    commandName: 'record',
    description: '记录一个版本信息',
    params: z.object({
      commitMsg: z.string().describe('本次记录的标题提交信息')
    }),
    execute: execRecord
  });
};
