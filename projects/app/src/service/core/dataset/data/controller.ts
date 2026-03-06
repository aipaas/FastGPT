import { MongoDatasetData } from '@fastgpt/service/core/dataset/data/schema';
import {
  type CreateDatasetDataProps,
  type PatchIndexesProps,
  type UpdateDatasetDataProps
} from '@fastgpt/global/core/dataset/controller';
import { insertDatasetDataVector } from '@fastgpt/service/common/vectorDB/controller';
import { jiebaSplit } from '@fastgpt/service/common/string/jieba/index';
import { deleteDatasetDataVector } from '@fastgpt/service/common/vectorDB/controller';
import { Types } from '@fastgpt/service/common/mongo';
import {
  type DatasetDataIndexItemType,
  type DatasetDataItemType
} from '@fastgpt/global/core/dataset/type';
import { getEmbeddingModel } from '@fastgpt/service/core/ai/model';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { type ClientSession } from '@fastgpt/service/common/mongo';
import { MongoDatasetDataText } from '@fastgpt/service/core/dataset/data/dataTextSchema';
import { DatasetDataIndexTypeEnum } from '@fastgpt/global/core/dataset/data/constants';
import { countPromptTokens } from '@fastgpt/service/common/string/tiktoken';
import { deleteDatasetImage } from '@fastgpt/service/core/dataset/image/controller';
import { text2Chunks } from '@fastgpt/service/worker/function';
import { getDatasetSynonymConfig } from '@fastgpt/service/core/dataset/indexTransform/controller';
import { applySynonymTransform } from '@fastgpt/service/core/dataset/indexTransform/utils';
import { addLog } from '@fastgpt/service/common/system/log';

const formatIndexes = async ({
  indexes = [],
  q,
  a = '',
  indexSize,
  maxIndexSize,
  indexPrefix,
  synonymDict = {},
  synonymMappingMap = {}
}: {
  indexes?: (Omit<DatasetDataIndexItemType, 'dataId'> & { dataId?: string })[];
  q: string;
  a?: string;
  indexSize: number;
  maxIndexSize: number;
  indexPrefix?: string;
  synonymDict?: Record<string, string[]>;
  synonymMappingMap?: Record<string, string>;
}): Promise<
  {
    type: `${DatasetDataIndexTypeEnum}`;
    text: string;
    dataId?: string;
    synId?: number;
    synonymTransformations?: any[]; // 添加转换信息字段
  }[]
> => {
  const formatText = (text: string) => {
    if (indexPrefix && !text.startsWith(indexPrefix)) {
      return `${indexPrefix}\n${text}`;
    }
    return text;
  };

  /* get dataset data default index */
  const getDefaultIndex = async ({
    q = '',
    a,
    indexSize
  }: {
    q?: string;
    a?: string;
    indexSize: number;
  }) => {
    // 先切分原始文本
    const qChunks = (
      await text2Chunks({
        text: q, // 使用原始文本切分
        chunkSize: indexSize,
        maxSize: maxIndexSize
      })
    ).chunks;
    const aChunks = a
      ? (await text2Chunks({ text: a, chunkSize: indexSize, maxSize: maxIndexSize })).chunks
      : [];

    // 对每个切分后的片段进行处理
    // 注意：这里暂不进行同义词转换，同义词转换将在添加 prefix 后统一进行
    const processChunk = (chunkText: string) => {
      return {
        text: chunkText, // 保持原始切分文本
        type: DatasetDataIndexTypeEnum.default
      };
    };

    return [...qChunks.map(processChunk), ...aChunks.map(processChunk)];
  };

  // If index not type, set it to custom
  indexes = indexes.map((item) => {
    const originalText = typeof item.text === 'string' ? item.text : String(item.text);
    return {
      text: originalText,
      type: item.type || DatasetDataIndexTypeEnum.custom,
      dataId: item.dataId,
      ...(item.synId !== undefined && { synId: item.synId })
    };
  });

  // Recompute default indexes, Merge ids of the same index, reduce the number of rebuilds
  const defaultIndexes = await getDefaultIndex({ q, a, indexSize });

  // 将默认索引和自定义索引合并，复用相同文本的 dataId
  //
  // 示例场景：
  // 1. 用户之前创建了自定义索引 "深信服公司介绍" (dataId: "abc123")
  // 2. 现在更新数据，默认索引也生成了 "深信服公司介绍"
  // 3. 为了避免重复向量化，复用旧的 dataId "abc123"
  // 4. 但类型标记为 default（因为现在是默认索引生成的）
  //
  // 注意：此时 defaultIndexes 中还没有 synonymTransformations，
  // 因为同义词转换会在后续添加 prefix 后统一进行
  const concatDefaultIndexes = defaultIndexes.map((item) => {
    const oldIndex = indexes!.find((index) => index.text === item.text);
    if (oldIndex) {
      return {
        type: DatasetDataIndexTypeEnum.default,
        text: item.text,
        dataId: oldIndex.dataId
      };
    } else {
      return item;
    }
  });

  // 其他索引不能与默认索引相同，且不能自己有重复
  indexes = indexes.filter(
    (item, index, self) =>
      item.type !== DatasetDataIndexTypeEnum.default &&
      !concatDefaultIndexes.find((t) => t.text === item.text) &&
      index === self.findIndex((t) => t.text === item.text)
  );
  indexes.push(...concatDefaultIndexes);

  // 检查并处理自定义索引的切分（暂不进行同义词转换）
  const chekcIndexes = (
    await Promise.all(
      indexes.map(async (item) => {
        if (item.type === DatasetDataIndexTypeEnum.default) {
          return item;
        }

        // If oversize tokens, split it first
        const tokens = await countPromptTokens(item.text);
        if (tokens > maxIndexSize) {
          const splitText = (
            await text2Chunks({
              text: item.text, // 使用原始文本进行切分
              chunkSize: indexSize,
              maxSize: maxIndexSize
            })
          ).chunks;

          // 返回切分后的片段，暂不进行同义词转换
          return splitText.map((chunkText) => ({
            text: chunkText,
            type: item.type,
            ...(item.synId !== undefined && { synId: item.synId })
          }));
        }

        // 不需要切分的文本，直接返回
        return {
          text: item.text,
          type: item.type,
          dataId: item.dataId,
          ...(item.synId !== undefined && { synId: item.synId })
        };
      })
    )
  )
    .flat()
    .filter((item) => !!item.text.trim());

  // 【关键步骤1】先添加 indexPrefix（标准化文本）
  // 【关键步骤2】然后对标准化后的文本进行同义词转换
  //
  // 正确的处理顺序：
  // 1. 切分文本（已完成）
  // 2. 添加 prefix（标准化） ← 当前步骤
  // 3. 同义词转换（作用于标准化后的文本）
  //
  // 示例流程：
  //   原始文本: "我爱深信服"
  //   添加前缀: "问题：\n我爱深信服"
  //   同义词转换: "问题：\n我爱Sangfor" (transformations记录的位置是基于带前缀的文本)
  //
  const prefixedIndexes = indexPrefix
    ? chekcIndexes.map((index) => {
        // custom 类型不添加 prefix
        if (index.type === DatasetDataIndexTypeEnum.custom) return index;

        return {
          ...index,
          text: formatText(index.text) // 添加 prefix
        };
      })
    : chekcIndexes;

  // 【关键步骤2】对标准化后的文本（已添加 prefix）进行同义词转换
  //
  // 示例：
  //   输入: "问题：\n我爱深信服"
  //   输出: "问题：\n我爱Sangfor"
  //   transformations: [{originalText: "深信服", transformedText: "Sangfor", transformedStartPos: 7, transformedEndPos: 13, ...}]
  //
  const transformedIndexes =
    synonymDict && Object.keys(synonymDict).length > 0
      ? prefixedIndexes.map((index) => {
          const transformResult = applySynonymTransform(index.text, synonymDict, synonymMappingMap);

          const result: any = {
            ...index,
            text: transformResult.transformedText
          };

          // 只有在有转换记录时才添加 synonymTransformations
          if (transformResult.transformations.length > 0) {
            result.synonymTransformations = transformResult.transformations;
          }

          return result;
        })
      : prefixedIndexes;

  // 【关键步骤3】标准化后去重
  //
  // 重要：必须在同义词转换后进行去重，因为转换可能导致不同的原始文本变成相同的标准化文本
  //
  // 示例场景：
  //   原始索引1: "我爱深信服" → 标准化后: "问题：\n我爱Sangfor"
  //   原始索引2: "我爱Sangfor" → 标准化后: "问题：\n我爱Sangfor"  ← 重复！
  //
  // 去重策略（优先级从高到低）：
  //   1. 优先保留 default 类型 + 有 dataId 的（从自定义索引继承的 dataId）
  //   2. 其次保留 custom 类型 + 有 dataId 的（原有的自定义索引）
  //   3. 再次保留 default 类型 + 无 dataId 的（新生成的默认索引）
  //   4. 最后保留 custom 类型 + 无 dataId 的（新的自定义索引）
  //
  // 示例：
  //   [
  //     {text: "问题：\nSangfor", type: "custom", dataId: undefined},  // 优先级 4
  //     {text: "问题：\nSangfor", type: "default", dataId: "old123"},  // 优先级 1 ← 保留这个
  //     {text: "问题：\nSangfor", type: "custom", dataId: "old456"},   // 优先级 2
  //   ]
  //
  const finalIndexes = transformedIndexes.filter((item, index, self) => {
    // 找到所有具有相同 text 的索引
    const sameTextIndexes = self
      .map((x, i) => ({ index: i, item: x }))
      .filter((x) => x.item.text === item.text);

    // 如果只有一个，直接保留
    if (sameTextIndexes.length === 1) return true;

    // 如果有多个相同的 text，按优先级选择
    // 优先级：default+dataId > custom+dataId > default+noDataId > custom+noDataId
    const getPriority = (idx: (typeof sameTextIndexes)[0]) => {
      const isDefault = idx.item.type === DatasetDataIndexTypeEnum.default;
      const hasDataId = !!idx.item.dataId;

      if (isDefault && hasDataId) return 1;
      if (!isDefault && hasDataId) return 2;
      if (isDefault && !hasDataId) return 3;
      return 4;
    };

    // 找到优先级最高的（数字最小的）
    let highestPriorityIndex = sameTextIndexes[0];
    let highestPriority = getPriority(highestPriorityIndex);

    for (const idx of sameTextIndexes) {
      const priority = getPriority(idx);
      if (priority < highestPriority) {
        highestPriority = priority;
        highestPriorityIndex = idx;
      }
    }

    return index === highestPriorityIndex.index;
  });

  return finalIndexes;
};
/* insert data.
 * 1. create data id
 * 2. insert pg
 * 3. create mongo data
 */
