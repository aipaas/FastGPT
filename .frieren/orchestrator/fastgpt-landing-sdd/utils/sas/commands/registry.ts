/**
 * @file SAS CLI 命令注册
 */

import * as commander from 'commander';
import type { z } from 'zod';
import type { CommandResult } from '../interface';

/* 命令执行函数类型 - 根据 params 推导参数类型 */
type CommandExecute<P extends z.ZodType<any> = any> = (
  params: z.infer<P>
) => CommandResult | Promise<CommandResult>;

/* 命令配置类型 */
interface CommandConfig<P extends z.ZodType<any> = any> {
  commandName: string;
  aliases?: string[];
  description?: string;
  params?: P;
  execute?: CommandExecute<P>;
}

/* 命令注册器类 - 基于 commander */
export class CommandRegistry extends commander.Command {
  constructor(config: { name: string; version?: string; description?: string }) {
    super(config.name);

    if (config?.version) {
      this.version(config.version, '-v, --version', '显示版本号');
    }

    if (config?.description) {
      this.description(config.description);
    }

    // 添加默认的 help 选项
    this.helpOption('-h, --help', '显示帮助信息');
  }

  /**
   * 注册命令
   * @param config 命令配置
   */
  registerCommand<P extends z.ZodType<any> = any>(config: CommandConfig<P>): this {
    const { commandName, aliases = [], description, params, execute } = config;

    // 创建 commander 子命令
    const cmd = this.createCommand(commandName)
      .aliases(aliases)
      .description(description || '');

    // 如果有执行函数，设置 action
    if (execute) {
      // 如果有参数定义，添加位置参数
      if (params) {
        // 获取 params 的 Zod schema 定义
        const def = (params as any)._def;

        // Zod v4 中 type 是 "object"
        const schemaType = def?.type;
        const isZodObject = schemaType === 'object';

        if (!isZodObject) {
          throw new Error(
            `[SAS CommandRegistry] params 必须是 z.object() 类型，实际类型: ${schemaType}`
          );
        }

        // Zod v4 中 shape 直接在 _def 上
        const paramFields = def?.shape || {};

        // 为每个参数字段添加位置参数
        const fieldNames = Object.keys(paramFields);

        if (fieldNames.length > 0) {
          for (const fieldName of fieldNames) {
            const fieldSchema = paramFields[fieldName];
            const fieldDef = (fieldSchema as any)._def || (fieldSchema as any).def;

            const fieldDescription = fieldSchema.description || fieldName;

            // 检查字段是否为可选或带有默认值
            const schemaType = fieldDef?.type || fieldSchema?.constructor?.name;
            const isOptional =
              schemaType === 'default' ||
              schemaType === 'optional' ||
              schemaType === 'ZodDefault' ||
              schemaType === 'ZodOptional';

            // 添加位置参数（可选参数用方括号，必需参数用尖括号）
            const argName = isOptional ? `[${fieldName}]` : `<${fieldName}>`;
            cmd.argument(argName, fieldDescription);
          }
        }

        // 设置命令执行函数
        cmd.action(async (...args: any[]) => {
          try {
            // commander 的 action 回调参数顺序：
            // 对于有位置参数的命令：[arg1, arg2, ..., options, command]
            // 对于没有位置参数的命令：[options, command]
            let command: any;
            let positionalArgs: any[] = [];

            // 判断最后一个参数是否是 Command 实例
            const lastArg = args[args.length - 1];
            const secondLastArg = args[args.length - 2];

            if (lastArg && lastArg.constructor && lastArg.constructor.name === 'Command') {
              command = lastArg;
              // 提取位置参数（排除 options 和 command）
              if (secondLastArg && typeof secondLastArg === 'object') {
                positionalArgs = args.slice(0, -2);
              } else {
                positionalArgs = args.slice(0, -1);
              }
            }

            // 构建参数对象
            const parsedArgs: any = {};
            fieldNames.forEach((fieldName, index) => {
              const value = positionalArgs[index];
              const fieldSchema = paramFields[fieldName];
              const fieldDef = (fieldSchema as any)._def || (fieldSchema as any).def;

              // 获取实际的类型（处理 ZodDefault 包装的情况）
              let actualType = fieldDef?.type;
              let innerSchema = fieldSchema;

              // 如果是 ZodDefault，获取内部类型
              if (actualType === 'default' && fieldDef?.innerType) {
                innerSchema = fieldDef.innerType;
                const innerDef = (innerSchema as any)._def || (innerSchema as any).def;
                actualType = innerDef?.type;
              }

              // 如果字段是数字类型，进行类型转换
              if (actualType === 'number' && typeof value === 'string') {
                const numValue = parseFloat(value);
                if (!isNaN(numValue)) {
                  parsedArgs[fieldName] = numValue;
                } else {
                  parsedArgs[fieldName] = value;
                }
              } else {
                parsedArgs[fieldName] = value;
              }
            });

            // 使用 Zod 验证参数
            const validatedParams = params.parse(parsedArgs);

            // 执行命令
            const result = await execute(validatedParams);

            // 处理命令结果
            if (result.status === 'error') {
              console.error(result.message);
              if (result.error) {
                console.error(`错误: ${result.error.message}`);
                if (result.error.stack) {
                  console.error(result.error.stack);
                }
              }
              process.exit(1);
            } else if (result.status === 'warning') {
              console.warn(result.message);
            } else {
              console.log(result.message);
            }
          } catch (error: any) {
            console.error(`[sas] 命令执行失败: ${error.message}`);
            if (process.env.DEBUG) {
              console.error(error.stack);
            }
            process.exit(1);
          }
        });
      } else {
        // 没有参数定义的命令，直接执行
        cmd.action(async () => {
          try {
            const result = await execute(undefined as any);

            // 处理命令结果
            if (result.status === 'error') {
              console.error(result.message);
              if (result.error) {
                console.error(`错误: ${result.error.message}`);
                if (result.error.stack) {
                  console.error(result.error.stack);
                }
              }
              process.exit(1);
            } else if (result.status === 'warning') {
              console.warn(result.message);
            } else {
              console.log(result.message);
            }
          } catch (error: any) {
            console.error(`[sas] 命令执行失败: ${error.message}`);
            if (process.env.DEBUG) {
              console.error(error.stack);
            }
            process.exit(1);
          }
        });
      }
    }

    // 将子命令添加到当前命令
    this.addCommand(cmd);

    return this;
  }
}
