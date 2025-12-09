/**
 * 文本转换记录（单个转换项）
 * 记录一次同义词替换的详细信息
 */
export type TransformationRecordType = {
  // 在原始文本中的位置信息
  originalStartPos: number; // 原始文本中的起始位置（字符索引）
  originalEndPos: number; // 原始文本中的结束位置（字符索引）
  originalTerm: string; // 原始词汇（非标准词）

  // 在转换后文本中的位置信息
  transformedStartPos: number; // 转换后文本中的起始位置（字符索引）
  transformedEndPos: number; // 转换后文本中的结束位置（字符索引）
  standardizedTerm: string; // 标准化词

  // 关联信息
  synonymMappingId: string; // 关联的同义词映射记录ID（MongoSynonymMapping._id）
};

/**
 * 同义词转换结果
 */
export interface SynonymTransformResult {
  transformedText: string;
  transformations: TransformationRecordType[];
}

/**
 * 应用同义词转换，生成标准化文本和转换记录
 * 按词长度降序排列（优先匹配长词，避免部分匹配）
 *
 * @param originalText 原始文本
 * @param synonymDict 同义词字典 {标准词: [同义词数组]}
 * @param synonymMappingMap 同义词映射ID映射表 {originalTerm: synonymMappingId}
 * @returns 转换结果 {transformedText, transformations}
 *
 * @example
 * const originalText = "我爱信服，信服的产品很好用";
 * const synonymDict = { "深信服": ["信服", "sanfor"] };
 * const synonymMappingMap = { "信服": "mapping-id-1", "sanfor": "mapping-id-1" };
 * const result = applySynonymTransform(originalText, synonymDict, synonymMappingMap);
 * // result.transformedText => "我爱深信服，深信服的产品很好用"
 * // result.transformations 中包含完整的 synonymMappingId
 */
export function applySynonymTransform(
  originalText: string,
  synonymDict: Record<string, string[]>,
  synonymMappingMap: Record<string, string>
): SynonymTransformResult {
  const transformations: TransformationRecordType[] = [];
  let transformedText = originalText;
  let offset = 0; // 累计的位置偏移量

  // 构建反向映射：同义词 -> 标准词
  const reverseDict: Record<string, string> = {};
  for (const [standard, synonyms] of Object.entries(synonymDict)) {
    for (const synonym of synonyms) {
      reverseDict[synonym] = standard;
    }
  }

  // 按词长度降序排列（优先匹配长词，避免部分匹配）
  const sortedTerms = Object.keys(reverseDict).sort((a, b) => b.length - a.length);

  // 遍历原始文本，查找并替换同义词
  let searchPos = 0;
  while (searchPos < originalText.length) {
    let matched = false;

    // 尝试匹配所有同义词
    for (const synonym of sortedTerms) {
      if (originalText.substring(searchPos, searchPos + synonym.length) === synonym) {
        const standardTerm = reverseDict[synonym];
        const synonymMappingId = synonymMappingMap[synonym] || '';

        // 记录转换信息（包含完整的 synonymMappingId）
        transformations.push({
          originalStartPos: searchPos,
          originalEndPos: searchPos + synonym.length,
          originalTerm: synonym,
          transformedStartPos: searchPos + offset,
          transformedEndPos: searchPos + offset + standardTerm.length,
          standardizedTerm: standardTerm,
          synonymMappingId: synonymMappingId
        });

        // 执行替换
        const before = transformedText.substring(0, searchPos + offset);
        const after = transformedText.substring(searchPos + offset + synonym.length);
        transformedText = before + standardTerm + after;

        // 更新偏移量
        offset += standardTerm.length - synonym.length;

        // 移动搜索位置
        searchPos += synonym.length;
        matched = true;
        break;
      }
    }

    if (!matched) {
      searchPos++;
    }
  }

  return { transformedText, transformations };
}

/**
 * 构建同义词字典和映射表
 * 从同义词映射数据构建用于转换的字典和映射表
 *
 * @param synonymMappings 同义词映射数据数组
 * @returns {synonymDict, synonymMappingMap}
 *
 * @example
 * const synonymMappings = [
 *   {
 *     _id: "mapping-id-1",
 *     standardizedTerm: "深信服",
 *     synonymTerms: ["信服", "sanfor"]
 *   }
 * ];
 * const { synonymDict, synonymMappingMap } = buildSynonymDict(synonymMappings);
 * // synonymDict => { "深信服": ["信服", "sanfor"] }
 * // synonymMappingMap => { "信服": "mapping-id-1", "sanfor": "mapping-id-1" }
 */
export function buildSynonymDict(
  synonymMappings: Array<{
    _id: string;
    standardizedTerm: string;
    synonymTerms: string[];
  }>
): {
  synonymDict: Record<string, string[]>;
  synonymMappingMap: Record<string, string>;
} {
  const synonymDict: Record<string, string[]> = {};
  const synonymMappingMap: Record<string, string> = {};

  for (const mapping of synonymMappings) {
    const { _id, standardizedTerm, synonymTerms } = mapping;

    // 构建字典
    if (!synonymDict[standardizedTerm]) {
      synonymDict[standardizedTerm] = [];
    }
    synonymDict[standardizedTerm].push(...synonymTerms);

    // 构建映射表（同义词 -> mapping ID）
    for (const synonym of synonymTerms) {
      synonymMappingMap[synonym] = _id;
    }
  }

  return { synonymDict, synonymMappingMap };
}

/**
 * 验证转换的正确性
 * 通过正向转换后再逆向恢复，验证是否能完全恢复原始文本
 *
 * @param originalText 原始文本
 * @param synonymDict 同义词字典
 * @param synonymMappingMap 同义词映射表
 * @returns 是否转换正确
 */
export function validateTransformation(
  originalText: string,
  synonymDict: Record<string, string[]>,
  synonymMappingMap: Record<string, string>
): boolean {
  const { transformedText, transformations } = applySynonymTransform(
    originalText,
    synonymDict,
    synonymMappingMap
  );
  const restoredText = restoreOriginalText(transformedText, transformations);
  return restoredText === originalText;
}

/**
 * 根据转换记录恢复原始文本
 * 按transformedStartPos降序排列（从后向前恢复，避免位置偏移影响）
 *
 * @param transformedText 转换后的文本
 * @param transformations 转换记录数组
 * @returns 原始文本
 *
 * @example
 * const transformedText = "我爱深信服，深信服的产品很好用";
 * const transformations = [
 *   {
 *     originalStartPos: 2,
 *     originalEndPos: 4,
 *     originalTerm: "信服",
 *     transformedStartPos: 2,
 *     transformedEndPos: 5,
 *     standardizedTerm: "深信服",
 *     synonymMappingId: "mapping-id-1"
 *   },
 *   ...
 * ];
 * const restored = restoreOriginalText(transformedText, transformations);
 * // restored => "我爱信服，信服的产品很好用"
 */
function restoreOriginalText(
  transformedText: string,
  transformations: TransformationRecordType[]
): string {
  // 按transformedStartPos降序排列（从后向前恢复，避免位置偏移影响）
  const sortedTransforms = [...transformations].sort(
    (a, b) => b.transformedStartPos - a.transformedStartPos
  );

  let result = transformedText;

  // 从后向前依次恢复
  for (const transform of sortedTransforms) {
    const { transformedStartPos, transformedEndPos, originalTerm } = transform;

    // 替换：将标准词换回原始词
    const before = result.substring(0, transformedStartPos);
    const after = result.substring(transformedEndPos);
    result = before + originalTerm + after;
  }

  return result;
}
