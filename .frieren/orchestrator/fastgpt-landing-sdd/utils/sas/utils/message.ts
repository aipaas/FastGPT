import type { CommandResult } from '../interface';

export function handleCommandResult(result: CommandResult): void {
  // 根据状态输出不同格式的信息
  const statusSymbol = {
    success: '✓',
    error: '✗',
    warning: '⚠',
    info: 'ℹ'
  };

  const symbol = statusSymbol[result.status] || '•';

  // 输出主要消息
  console.log(`${symbol} ${result.message}`);

  // 输出错误信息
  if (result.error) {
    console.error(`  错误: ${result.error.message}`);
    // 开发模式下输出堆栈信息
    if (result.error.stack && process.env.NODE_ENV === 'development') {
      console.error(`  堆栈: ${result.error.stack}`);
    }
  }

  // 根据状态决定退出码
  const exitCode = {
    success: 0,
    error: 1,
    warning: 2,
    info: 0
  };

  process.exit(exitCode[result.status] || 1);
}
