// src/utils/query_type.ts
// E4: query 类型驱动结构化补搜
// 代码逻辑判断 query 类型（事实/对比/排查/研究），每类有必需维度，
// assess 判断已覆盖维度后，缺失维度作为第 2 轮精准补搜的目标。

export type QueryType = 'fact' | 'comparison' | 'troubleshooting' | 'research';

export interface QueryTypeInfo {
  type: QueryType;
  /** 该类型 query 的必需维度 */
  requiredDimensions: string[];
}

/**
 * 代码逻辑判断 query 类型（不调 LLM）
 * - comparison: 含"对比/比较/difference/versus/vs/相比/区别"
 * - troubleshooting: 含"错误/失败/故障/问题/报错/error/fix/troubleshoot/排查/解决"
 * - research: 含"什么是/原理/影响/进展/争议/定义/research/explain/overview"
 * - fact: 其他（具体事实查询）
 */
export function classifyQueryType(query: string): QueryType {
  const q = query.toLowerCase();

  // comparison
  if (
    /\b(vs|versus|difference|compare|comparison)\b/.test(q) ||
    /(对比|比较|区别|相比|差异|不同)/.test(q)
  ) {
    return 'comparison';
  }

  // troubleshooting
  if (
    /\b(error|fail|fix|troubleshoot|issue|bug|crash)\b/.test(q) ||
    /(错误|失败|故障|报错|问题|排查|解决|异常|无法)/.test(q)
  ) {
    return 'troubleshooting';
  }

  // research
  if (
    /\b(research|overview|explain|what is|impact|progress|controversy|definition)\b/.test(q) ||
    /(什么是|原理|影响|进展|争议|定义|概述|综述)/.test(q)
  ) {
    return 'research';
  }

  // fact (default)
  return 'fact';
}

/**
 * 每类 query 的必需维度
 * - fact: 实体/数值/路径（具体事实三要素）
 * - comparison: 对象/属性/数值（对比需要明确对象、对比属性、具体数值）
 * - troubleshooting: 错误现象/根因/解法（排查三要素）
 * - research: 定义/影响/争议/进展（研究四维度）
 */
export function getRequiredDimensions(type: QueryType): string[] {
  switch (type) {
    case 'fact':
      return ['entity', 'value', 'path'];
    case 'comparison':
      return ['objects', 'attributes', 'values'];
    case 'troubleshooting':
      return ['symptom', 'root_cause', 'solution'];
    case 'research':
      return ['definition', 'impact', 'controversy', 'progress'];
  }
}

/**
 * 判断 query 类型 + 必需维度（一站式）
 */
export function classifyAndGetDimensions(query: string): QueryTypeInfo {
  const type = classifyQueryType(query);
  return {
    type,
    requiredDimensions: getRequiredDimensions(type)
  };
}

/**
 * 计算缺失维度 = 必需维度 - 已覆盖维度
 * @param query 用户原始 query
 * @param coveredDimensions 已覆盖维度集合（来自 session.dimensionCoverage 或 coveredDims）
 * @returns 缺失维度列表
 */
export function getMissingDimensions(query: string, coveredDimensions: Set<string>): string[] {
  const { requiredDimensions } = classifyAndGetDimensions(query);
  return requiredDimensions.filter((dim) => !coveredDimensions.has(dim));
}
