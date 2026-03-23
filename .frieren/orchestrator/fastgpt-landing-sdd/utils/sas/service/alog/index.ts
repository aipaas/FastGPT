import { z } from 'zod';
import { ServiceRegistry } from '../registry';
import * as alogAction from './action';
import type { SASLog } from '../../interface';

const alogService = ServiceRegistry.create('alog').description('日志文件服务');

const useALog = alogService
  .defineCapabilitiey({
    capabilityName: 'exists',
    description: '判断日志文件是否存在',
    params: z.string().describe('日志文件路径'),
    result: z.boolean().describe('文件是否存在'),
    action: (path) => alogAction.existsLogFile(path)
  })
  .defineCapabilitiey({
    capabilityName: 'create',
    description: '创建日志文件',
    params: z.object({
      path: z.string().describe('日志文件路径'),
      data: z.array(z.custom<SASLog>()).describe('初始文件的数据')
    }),
    action: ({ path, data }) => alogAction.createLogFile(path, data)
  })
  .defineCapabilitiey({
    capabilityName: 'read',
    description: '读取日志文件',
    params: z.string().describe('日志文件路径'),
    result: z.array(z.custom<SASLog>()).describe('日志文件数据'),
    action: (path) => alogAction.readLogFile(path)
  })
  .defineCapabilitiey({
    capabilityName: 'write',
    description: '写入日志文件',
    params: z.object({
      path: z.string().describe('日志文件路径'),
      data: z.any().describe('要写入的数据')
    }),
    action: ({ path, data }) => alogAction.writeLogFile(path, data)
  })
  .defineCapabilitiey({
    capabilityName: 'clear',
    description: '清理日志文件（清空内容）',
    params: z.string().describe('日志文件路径'),
    action: (path) => alogAction.clearLogFile(path)
  })
  .defineCapabilitiey({
    capabilityName: 'delete',
    description: '删除日志文件',
    params: z.string().describe('日志文件路径'),
    action: (path) => alogAction.deleteLogFile(path)
  })
  .exportCapabilitiey();

export default useALog;
