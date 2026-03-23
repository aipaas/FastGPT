import * as fs from 'fs';
import * as path from 'path';

/**
 * 将路径转换为绝对路径并校验是否存在
 * @returns 绝对路径
 * @throws 路径不存在或为空时抛出异常
 */
export function resolveAndValidatePath(inputPath: string): string {
  if (!inputPath) {
    throw new Error(`路径为空！`);
  }

  // 转换为绝对路径
  const absolutePath = path.resolve(inputPath);

  // 校验路径是否存在
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`路径不存在: ${inputPath}\n解析后的路径: ${absolutePath}`);
  }

  return absolutePath;
}
