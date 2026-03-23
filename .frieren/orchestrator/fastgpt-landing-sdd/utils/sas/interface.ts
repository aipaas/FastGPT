/* CLI 命令执行状态 */
export type CommandStatus = 'success' | 'error' | 'warning' | 'info';

/* CLI 命令统一返回值类型 */
export interface CommandResult {
  /* 执行状态 */
  status: CommandStatus;
  /* 状态消息 */
  message: string;
  /* 错误信息 */
  error?: {
    /* 错误消息 */
    message: string;
    /* 栈信息 */
    stack?: string;
  };
}

/* 序列树节点结构 */
export interface SeqTreeNode {
  title: string;
  id: string;
  hash: string;
  child_len?: number;
  next?: SeqTreeNode[];
}

/* SAS 日志文件结构 */
export interface SASLog {
  /* 上边界哈希 */
  upper_hash: string;
  /* SAS 作用范围版本序列树 */
  commits: SeqTreeNode[];
  /* 单个 SAS 日志作用域记录 commits 分支数 */
  child_len?: number;
  /* 下边界哈希 */
  lowe_hash?: string;
}

// 带索引位置的树节点类型
export type SeqTreeNodeWithIndex = SeqTreeNode & { parent_index?: number };

// 带索引位置的 SAS 日志类型
export type SASLogWithIndex = Omit<SASLog, 'commits'> & {
  commits: SeqTreeNodeWithIndex[];
};
