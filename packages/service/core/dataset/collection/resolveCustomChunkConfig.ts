import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { chunkAutoChunkSize, getAutoIndexSize } from '@fastgpt/global/core/dataset/training/utils';
import type { EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.schema';

export type CustomChunkConfigBody = {
  chunkSettingMode?: ChunkSettingModeEnum;
  chunkSplitMode?: DataChunkSplitModeEnum;
  paragraphChunkAIMode?: ParagraphChunkAIModeEnum;
  paragraphChunkDeep?: number;
  paragraphChunkMinSize?: number;
  chunkSize?: number;
  chunkSplitter?: string;
  indexSize?: number;
};

/**
 * 合并「前端自定义分块配置」与「系统 importMode 默认配置」。
 * - chunkSettingMode === 'custom'：以前端传入值为准，缺省项用系统默认兜底。
 * - 其余情况（auto / 未传）：完全返回 importMode 配置，保持现有逻辑不变。
 * 返回的字段直接展开进 createCollectionParams。
 */
export const resolveCustomChunkConfig = ({
  body = {},
  modeChunkConfig = {},
  vectorModel
}: {
  body?: CustomChunkConfigBody;
  modeChunkConfig?: {
    chunkSettingMode?: string;
    chunkSplitMode?: string;
    paragraphChunkAIMode?: string;
    paragraphChunkDeep?: number;
    paragraphChunkMinSize?: number;
    chunkSize?: number;
    chunkSplitter?: string;
    indexSize?: number;
  };
  vectorModel?: { defaultToken?: number };
}): CustomChunkConfigBody => {
  const isCustom = body.chunkSettingMode === ChunkSettingModeEnum.custom;
  // 泛型 pick：number/string 字段类型可由 TS 自动推断，无需 as 断言；
  // 枚举字段因 modeChunkConfig 来自系统配置(string 字面量)，仅在调用处做一次 as 收窄。
  const pick = <T,>(customVal: T | undefined, modeVal: T | undefined, fallback: T): T => {
    const val = isCustom ? customVal : modeVal;
    return val === undefined || val === null ? fallback : val;
  };

  return {
    chunkSettingMode: isCustom
      ? ChunkSettingModeEnum.custom
      : (modeChunkConfig.chunkSettingMode as ChunkSettingModeEnum) || ChunkSettingModeEnum.auto,
    chunkSplitMode: pick(
      body.chunkSplitMode,
      modeChunkConfig.chunkSplitMode as DataChunkSplitModeEnum,
      DataChunkSplitModeEnum.paragraph
    ),
    paragraphChunkAIMode: pick(
      body.paragraphChunkAIMode,
      modeChunkConfig.paragraphChunkAIMode as ParagraphChunkAIModeEnum,
      ParagraphChunkAIModeEnum.forbid
    ),
    paragraphChunkDeep: pick(body.paragraphChunkDeep, modeChunkConfig.paragraphChunkDeep, 5),
    paragraphChunkMinSize: pick(
      body.paragraphChunkMinSize,
      modeChunkConfig.paragraphChunkMinSize,
      100
    ),
    chunkSize: pick(body.chunkSize, modeChunkConfig.chunkSize, chunkAutoChunkSize),
    chunkSplitter: pick(body.chunkSplitter, modeChunkConfig.chunkSplitter, ''),
    indexSize: pick(
      body.indexSize,
      modeChunkConfig.indexSize,
      getAutoIndexSize(vectorModel as EmbeddingModelItemType)
    )
  };
};
