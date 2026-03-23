/**
 * @file 自动注册工具
 */

import * as fs from 'fs';
import * as url from 'url';
import * as path from 'path';
import type { CommandRegistry } from '../commands/registry.js';

/**
 * 命令初始化函数类型
 */
type CommandInitializer = (registry: CommandRegistry) => void;

/**
 * 检查模块是否是有效的命令初始化器
 */
function isValidInitializer(module: any): module is CommandInitializer {
  return typeof module === 'function';
}

/**
 * 自动扫描并注册命令
 * @param commandsDir 命令目录路径
 * @param registry 命令注册器实例
 */
export async function autoRegisterCommands(
  commandsDir: string,
  registry: CommandRegistry
): Promise<void> {
  try {
    // 读取命令目录下的所有条目
    const entries = fs.readdirSync(commandsDir, { withFileTypes: true });

    for (const entry of entries) {
      // 跳过非目录文件和隐藏文件
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }

      const commandPath = path.join(commandsDir, entry.name);

      // 优先查找 .ts 文件，如果不存在则查找 .js 文件
      const tsPath = path.join(commandPath, 'index.ts');
      const jsPath = path.join(commandPath, 'index.js');

      let indexPath: string;
      try {
        fs.statSync(tsPath);
        indexPath = tsPath;
      } catch {
        try {
          fs.statSync(jsPath);
          indexPath = jsPath;
        } catch {
          // 两个文件都不存在，跳过
          continue;
        }
      }

      try {
        // 动态导入命令模块
        const absolutePath = path.resolve(indexPath);
        const moduleUrl = url.pathToFileURL(absolutePath).href;
        const module = await import(moduleUrl);

        // 检查默认导出是否是有效的初始化函数
        if (module.default && isValidInitializer(module.default)) {
          module.default(registry);
        }
      } catch (error) {
        console.error(`[SAS AutoRegister] 命令 "${entry.name}" 注册失败:`, error);
      }
    }
  } catch (error) {
    console.error('[SAS AutoRegister] 扫描命令目录失败:', error);
  }
}
