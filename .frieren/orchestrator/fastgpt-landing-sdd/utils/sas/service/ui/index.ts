import { z } from 'zod';
import { ServiceRegistry } from '../registry';
import * as uiAction from './action';

const uiService = ServiceRegistry.create('ui').description('用户交互服务');

const useUI = uiService
  .defineCapabilitiey({
    capabilityName: 'input',
    description: '获取用户输入',
    params: z.object({
      prompt: z.string().describe('提示信息'),
      defaultValue: z.string().describe('默认值（直接回车时使用）')
    }),
    result: z.string().describe('用户输入的值或默认值'),
    action: ({ prompt, defaultValue }) => uiAction.getUserInput(prompt, defaultValue)
  })
  .exportCapabilitiey();

export default useUI;
