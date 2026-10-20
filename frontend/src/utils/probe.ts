/** 探测状态展示工具（DataTable 与 RowDetailModal 共用） */

export function probeBadge(probe_status: string | undefined): { text: string; cls: string } {
  const s = probe_status
  if (s === 'online')
    return { text: '在线', cls: 'bg-green-100 text-green-700 border-green-300' }
  if (s === 'offline')
    return { text: '离线', cls: 'bg-red-100 text-red-700 border-red-300' }
  return { text: '未探测', cls: 'bg-muted text-muted-foreground border-border' }
}

/** 按 model_type 推导「不涉及」的列：
 * embedding 仅最大上下文有意义，rerank 仅最大 tokens 有意义，p2t 全部不涉及 */
export function naKeysOf(modelType: string | undefined | null): string[] {
  const caps = ['vision', 'function_call', 'audio', 'video', 'reasoning', 'reasoning_config']
  if (modelType === 'embedding')
    return [...caps, 'max_tokens']
  if (modelType === 'rerank')
    return [...caps, 'max_context']
  if (modelType === 'p2t')
    return [...caps, 'max_tokens', 'max_context']
  return []
}

export function capText(v: string | undefined | null): string {
  if (v === 'yes') return '是'
  if (v === 'no') return '否'
  if (v === 'na') return '不涉及'
  return '未知'
}
