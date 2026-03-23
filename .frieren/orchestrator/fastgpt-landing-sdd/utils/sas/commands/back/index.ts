/**
 * @file Back 命令: 回退版本
 */

import { z } from 'zod';
import { exceBack } from './execute';
import type { CommandRegistry } from '../registry';

export default (sas: CommandRegistry) => {
  sas.registerCommand({
    commandName: 'back',
    description: '通过数字步骤量化，回退到距离当前版本的前 N 个版本',
    params: z.object({
      steps: z.number().default(1).describe('需要回退的版本数，默认为 1')
    }),
    execute: exceBack
  });
};
