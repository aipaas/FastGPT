# 知识库放开分块配置 · 三入口实现开发文档（开发计划 + TODO）

> 配套设计文档：`2026-08-11-add-file-chunk-config.md`
> 分支：`14864/ipd-1130840-add-file-chunk-config`

**Goal:** 三个入口（添加文件弹窗 / 文件行菜单分块设置 / 分块列表页分块设置）开放「智能分块 / 自定义」分块配置；入口 1 走新建集合接口（custom/fileId、custom/website，需后台扩展），入口 2/3 复用重训接口（reTrainingCollection，后台无需改动）。

**Architecture:** 抽一个受控共享组件 `ChunkSettingFields`（智能/自定义 + 分块方式及子参数 + 索引大小），三个入口复用；新增 `ChunkSettingModal`（回显当前配置 → 二次确认 → reTraining）供入口 2/3 共用；后台抽 `resolveCustomChunkConfig` 合并函数，`custom` 模式用前端值覆盖 importMode、否则完全走现有逻辑。

**Tech Stack:** NextJS + TypeScript + ChakraUI + react-hook-form（仅 CollectionChunkForm 保留，新组件用受控 value/onChange）；后端 NextAPI 路由 + MongoDB。

## Global Constraints

- 语言：代码注释中文；提交信息中文。
- **接口一致性**（CLAUDE.md）：入口 1 后台新增请求体字段必须可选，兜底默认值（paragraph/forbid/5/100/1000/''/getAutoIndexSize）与前端 `defaultChunkSettingValue` 一致；直接调 API 客户不传时行为不变。
- 前端新组件每个元素加 `data-testid`（项目约定，命名用连字符小写）。
- 提交会触发 i18n 检查与 `tsc --noEmit`，须通过。
- 不引入新依赖；复用 `@fastgpt/web` 组件（LeftRadio / RadioGroup / MySelect / MyNumberInput / MyTooltip / QuestionTip / useConfirm / useToast / useRequest）。
- 入口 2/3 的分块设置仅对 `file` / `link` 集合显示（排除 folder / images / apiDataset / structureDocument 数据集）。

---

### Task 1: 后端共享合并函数 `resolveCustomChunkConfig` + 单测

**Files:**
- Create: `packages/service/core/dataset/collection/resolveCustomChunkConfig.ts`
- Test: `test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts`

**Interfaces:**
- Produces:
  - `export type CustomChunkConfigBody = { chunkSettingMode?; chunkSplitMode?; paragraphChunkAIMode?; paragraphChunkDeep?; paragraphChunkMinSize?; chunkSize?; chunkSplitter?; indexSize? }`（枚举类型）
  - `export const resolveCustomChunkConfig: ({ body?, modeChunkConfig?, vectorModel? }) => CustomChunkConfigBody`（返回 8 个分块字段，直接展开进 createCollectionParams）

- [ ] **Step 1: 写测试**

`test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts`：

```ts
import { describe, it, expect } from 'vitest';
import { resolveCustomChunkConfig } from '@fastgpt/service/core/dataset/collection/resolveCustomChunkConfig';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';

describe('resolveCustomChunkConfig', () => {
  it('custom 模式：使用前端传入值，缺省项兜底', () => {
    const result = resolveCustomChunkConfig({
      body: {
        chunkSettingMode: ChunkSettingModeEnum.custom,
        chunkSplitMode: DataChunkSplitModeEnum.size,
        chunkSize: 800,
        indexSize: 256
      },
      modeChunkConfig: { chunkSize: 1000, indexSize: 1024 },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.custom);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.size);
    expect(result.chunkSize).toBe(800);
    expect(result.indexSize).toBe(256);
    expect(result.paragraphChunkAIMode).toBe(ParagraphChunkAIModeEnum.forbid);
    expect(result.paragraphChunkDeep).toBe(5);
    expect(result.paragraphChunkMinSize).toBe(100);
    expect(result.chunkSplitter).toBe('');
  });

  it('custom 模式缺省 indexSize：用向量模型默认 defaultToken', () => {
    const result = resolveCustomChunkConfig({
      body: { chunkSettingMode: ChunkSettingModeEnum.custom },
      vectorModel: { defaultToken: 768 }
    });
    expect(result.indexSize).toBe(768);
  });

  it('auto 模式：回退到 importMode 配置', () => {
    const result = resolveCustomChunkConfig({
      body: { chunkSettingMode: ChunkSettingModeEnum.auto },
      modeChunkConfig: {
        chunkSize: 500,
        chunkSplitMode: DataChunkSplitModeEnum.char,
        chunkSplitter: '\\n'
      },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSize).toBe(500);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.char);
    expect(result.chunkSplitter).toBe('\\n');
  });

  it('未传 chunkSettingMode：等同 auto，走 importMode', () => {
    const result = resolveCustomChunkConfig({
      modeChunkConfig: { chunkSize: 500 },
      vectorModel: { defaultToken: 512 }
    });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSize).toBe(500);
  });

  it('空配置：全部使用默认值', () => {
    const result = resolveCustomChunkConfig({ vectorModel: { defaultToken: 512 } });
    expect(result.chunkSettingMode).toBe(ChunkSettingModeEnum.auto);
    expect(result.chunkSplitMode).toBe(DataChunkSplitModeEnum.paragraph);
    expect(result.paragraphChunkAIMode).toBe(ParagraphChunkAIModeEnum.forbid);
    expect(result.paragraphChunkDeep).toBe(5);
    expect(result.paragraphChunkMinSize).toBe(100);
    expect(result.chunkSize).toBe(1000);
    expect(result.chunkSplitter).toBe('');
    expect(result.indexSize).toBe(512);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm test test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

`packages/service/core/dataset/collection/resolveCustomChunkConfig.ts`：

```ts
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { chunkAutoChunkSize, getAutoIndexSize } from '@fastgpt/global/core/dataset/training/utils';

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
  const pick = (customVal: unknown, modeVal: unknown, fallback: unknown) => {
    const val = isCustom ? customVal : modeVal;
    return val === undefined || val === null ? fallback : val;
  };

  return {
    chunkSettingMode: isCustom
      ? ChunkSettingModeEnum.custom
      : (modeChunkConfig.chunkSettingMode as ChunkSettingModeEnum) || ChunkSettingModeEnum.auto,
    chunkSplitMode: pick(
      body.chunkSplitMode,
      modeChunkConfig.chunkSplitMode,
      DataChunkSplitModeEnum.paragraph
    ) as DataChunkSplitModeEnum,
    paragraphChunkAIMode: pick(
      body.paragraphChunkAIMode,
      modeChunkConfig.paragraphChunkAIMode,
      ParagraphChunkAIModeEnum.forbid
    ) as ParagraphChunkAIModeEnum,
    paragraphChunkDeep: pick(body.paragraphChunkDeep, modeChunkConfig.paragraphChunkDeep, 5) as number,
    paragraphChunkMinSize: pick(
      body.paragraphChunkMinSize,
      modeChunkConfig.paragraphChunkMinSize,
      100
    ) as number,
    chunkSize: pick(body.chunkSize, modeChunkConfig.chunkSize, chunkAutoChunkSize) as number,
    chunkSplitter: pick(body.chunkSplitter, modeChunkConfig.chunkSplitter, '') as string,
    indexSize: pick(body.indexSize, modeChunkConfig.indexSize, getAutoIndexSize(vectorModel)) as number
  };
};
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm test test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts`
Expected: PASS（5 个用例）。

- [ ] **Step 5: 提交**

```bash
cd /data/home/zsg/fastgpt-pro/FastGPT
git add packages/service/core/dataset/collection/resolveCustomChunkConfig.ts test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts
git commit -m "feat: 新增 resolveCustomChunkConfig 合并函数与单测"
```

---

### Task 2: 后端扩展 `custom/fileId.ts` + `custom/website.ts`

**Files:**
- Modify: `projects/app/src/pages/api/core/dataset/collection/create/custom/fileId.ts`
- Modify: `projects/app/src/pages/api/core/dataset/collection/create/custom/website.ts`

**Interfaces:**
- Consumes: `resolveCustomChunkConfig`、`CustomChunkConfigBody`（Task 1）；`getEmbeddingModelById` from `@fastgpt/service/core/ai/model`
- Produces: `CustomFileIdImportBody` / `CustomWebsiteImportBody` 各扩展 8 个可选分块字段（api.ts 已从这两处 import 类型，前端类型自动同步，无需改 api.ts）

- [ ] **Step 1: 扩展 fileId.ts**

`custom/fileId.ts`：
1) 增加导入：
```ts
import { getEmbeddingModelById } from '@fastgpt/service/core/ai/model';
import {
  resolveCustomChunkConfig,
  type CustomChunkConfigBody
} from '@fastgpt/service/core/dataset/collection/resolveCustomChunkConfig';
```
2) `CustomFileIdImportBody` 类型追加（`fileMd5?: string;` 之后）：
```ts
  // 自定义分块配置（可选，入口 1 选择「自定义」时传入）
  chunkSettingMode?: ChunkSettingModeEnum;
  chunkSplitMode?: DataChunkSplitModeEnum;
  paragraphChunkAIMode?: ParagraphChunkAIModeEnum;
  paragraphChunkDeep?: number;
  paragraphChunkMinSize?: number;
  chunkSize?: number;
  chunkSplitter?: string;
  indexSize?: number;
```
（`ChunkSettingModeEnum / DataChunkSplitModeEnum / ParagraphChunkAIModeEnum` 已在文件顶部导入。）
3) 替换 `createCollectionParams` 中从 `chunkSettingMode:` 到 `indexSize:` 的 8 行为：
```ts
      ...resolveCustomChunkConfig({
        body: req.body as CustomChunkConfigBody,
        modeChunkConfig: (importMode.chunkConfig ?? {}) as CustomChunkConfigBody,
        vectorModel: getEmbeddingModelById(dataset.vectorModelId)
      }),
```
保留其上方 `trainingType:` 与 `chunkTriggerType/chunkTriggerMinSize:` 不变，其下方 Enhance/Prompt 配置不变。

- [ ] **Step 2: 扩展 website.ts**

`custom/website.ts`：
1) 增加导入 `getEmbeddingModelById`、`resolveCustomChunkConfig`/`CustomChunkConfigBody`。
2) `CustomWebsiteImportBody` 追加同样的 8 个可选分块字段。
3) 替换 `createCollectionParams` 中从 `chunkSettingMode:` 到 `indexSize:` 的 4 行为：
```ts
      ...resolveCustomChunkConfig({
        body: req.body as CustomChunkConfigBody,
        modeChunkConfig: (importMode.chunkConfig ?? {}) as CustomChunkConfigBody,
        vectorModel: getEmbeddingModelById(dataset.vectorModelId)
      }),
```
（该路由原本缺 paragraphChunkAIMode/paragraphChunkDeep/paragraphChunkMinSize/chunkSplitter，helper 会补默认值，属既有缺口的顺带修正。）

- [ ] **Step 3: 类型检查**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS（无新增类型错误）。

- [ ] **Step 4: 提交**

```bash
git add projects/app/src/pages/api/core/dataset/collection/create/custom/fileId.ts projects/app/src/pages/api/core/dataset/collection/create/custom/website.ts
git commit -m "feat: custom/fileId 与 custom/website 支持自定义分块参数"
```

---

### Task 3: i18n 新增键

**Files:**
- Modify: `packages/web/i18n/zh-CN/dataset.json`
- Modify: `packages/web/i18n/en/dataset.json`
- Modify: `packages/web/i18n/zh-Hant/dataset.json`

- [ ] **Step 1: zh-CN 新增**

在 `packages/web/i18n/zh-CN/dataset.json` 的 JSON 对象内新增（任意位置，键唯一）：
```json
  "chunk_setting_mode": "分块方式",
  "smart_chunk": "智能分块",
  "smart_chunk_desc": "根据文档结构、标题层级、段落语义、表格形态、图片说明、模型窗口等因素综合处理，保障语义、结构、上下文尽量完整",
  "chunk_setting": "分块设置",
  "chunk_setting_reconfirm": "将重新处理该文件分块，已有分块数据会被替换，是否继续？"
```

- [ ] **Step 2: en 新增**
```json
  "chunk_setting_mode": "Chunk method",
  "smart_chunk": "Smart chunking",
  "smart_chunk_desc": "Comprehensive processing based on document structure, heading levels, paragraph semantics, table forms, image captions, model window and other factors, preserving semantics, structure and context as completely as possible",
  "chunk_setting": "Chunk Settings",
  "chunk_setting_reconfirm": "Reprocessing the chunks of this file will replace existing chunk data. Continue?"
```

- [ ] **Step 3: zh-Hant 新增**
```json
  "chunk_setting_mode": "分塊方式",
  "smart_chunk": "智慧分塊",
  "smart_chunk_desc": "根據文檔結構、標題層級、段落語義、表格形態、圖片說明、模型視窗等因素綜合處理，保障語義、結構、上下文盡量完整",
  "chunk_setting": "分塊設定",
  "chunk_setting_reconfirm": "將重新處理該文件分塊，已有分塊資料將被替換，是否繼續？"
```

- [ ] **Step 4: 提交**

```bash
git add packages/web/i18n/zh-CN/dataset.json packages/web/i18n/en/dataset.json packages/web/i18n/zh-Hant/dataset.json
git commit -m "i18n: 新增分块方式/分块设置相关文案"
```
（提交钩子会自动跑 i18n 检查，须通过。）

---

### Task 4: 前端共享组件 `ChunkSettingFields.tsx`

**Files:**
- Create: `projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingFields.tsx`

**Interfaces:**
- Produces:
  - `export type ChunkSettingFieldsValue = { chunkSettingMode: ChunkSettingModeEnum; chunkSplitMode: DataChunkSplitModeEnum; paragraphChunkAIMode: ParagraphChunkAIModeEnum; paragraphChunkDeep: number; paragraphChunkMinSize: number; chunkSize: number; chunkSplitter: string; indexSize: number }`
  - `export const ChunkSettingFields: ({ value, onChange }: { value; onChange: (v) => void }) => JSX.Element`

- [ ] **Step 1: 实现组件**

完整代码如下（复刻 CollectionChunkForm custom 区块，改用受控 value/onChange，含索引大小）：

```tsx
import React, { useMemo, useState } from 'react';
import { Box, Flex, HStack, Input } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useContextSelector } from 'use-context-selector';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import {
  getIndexSizeSelectList,
  getMaxChunkSize,
  getMaxIndexSize,
  minChunkSize
} from '@fastgpt/global/core/dataset/training/utils';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import LeftRadio from '@fastgpt/web/components/common/Radio/LeftRadio';
import RadioGroup from '@fastgpt/web/components/common/Radio/RadioGroup';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

export type ChunkSettingFieldsValue = {
  chunkSettingMode: ChunkSettingModeEnum;
  chunkSplitMode: DataChunkSplitModeEnum;
  paragraphChunkAIMode: ParagraphChunkAIModeEnum;
  paragraphChunkDeep: number;
  paragraphChunkMinSize: number;
  chunkSize: number;
  chunkSplitter: string;
  indexSize: number;
};

const ChunkSettingFields = ({
  value,
  onChange
}: {
  value: ChunkSettingFieldsValue;
  onChange: (v: ChunkSettingFieldsValue) => void;
}) => {
  const { t } = useTranslation();
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);

  const setValue = (patch: Partial<ChunkSettingFieldsValue>) => onChange({ ...value, ...patch });

  const chunkSettingMode = value.chunkSettingMode;
  const chunkSplitMode = value.chunkSplitMode;

  const { maxChunkSize, maxIndexSize } = useMemo(
    () => ({
      maxChunkSize: getMaxChunkSize(datasetDetail.agentModel),
      maxIndexSize: getMaxIndexSize(datasetDetail.vectorModel)
    }),
    [datasetDetail.agentModel, datasetDetail.vectorModel]
  );

  const indexSizeSelectList = useMemo(() => getIndexSizeSelectList(maxIndexSize), [maxIndexSize]);

  const customSplitList = [
    { label: t('dataset:split_sign_null'), value: '' },
    { label: t('dataset:split_sign_break'), value: '\\n' },
    { label: t('dataset:split_sign_break2'), value: '\\n\\n' },
    { label: t('dataset:split_sign_period'), value: '.|。' },
    { label: t('dataset:split_sign_exclamatiob'), value: '!|！' },
    { label: t('dataset:split_sign_question'), value: '?|？' },
    { label: t('dataset:split_sign_semicolon'), value: ';|；' },
    { label: '=====', value: '=====' },
    { label: t('dataset:split_sign_custom'), value: 'Other' }
  ];
  const [customListSelectValue, setCustomListSelectValue] = useState(
    customSplitList.some((item) => item.value === value.chunkSplitter) ? value.chunkSplitter : 'Other'
  );

  return (
    <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-1">
      <LeftRadio<ChunkSettingModeEnum>
        list={[
          {
            title: t('dataset:smart_chunk'),
            desc: t('dataset:smart_chunk_desc'),
            value: ChunkSettingModeEnum.auto
          },
          {
            title: t('dataset:custom_data_process_params'),
            desc: t('dataset:custom_data_process_params_desc'),
            value: ChunkSettingModeEnum.custom,
            children:
              chunkSettingMode === ChunkSettingModeEnum.custom && (
                <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-2">
                  <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-3">
                    <RadioGroup<DataChunkSplitModeEnum>
                      list={[
                        {
                          title: t('dataset:paragraph_split'),
                          value: DataChunkSplitModeEnum.paragraph,
                          tooltip: t('dataset:paragraph_split_tip')
                        },
                        { title: t('dataset:split_chunk_size'), value: DataChunkSplitModeEnum.size },
                        {
                          title: t('dataset:split_chunk_char'),
                          value: DataChunkSplitModeEnum.char,
                          tooltip: t('dataset:custom_split_sign_tip')
                        }
                      ]}
                      value={chunkSplitMode}
                      onChange={(e) => setValue({ chunkSplitMode: e })}
                      fontSize={'md'}
                      data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-radiogroup"
                    />

                    {chunkSplitMode === DataChunkSplitModeEnum.paragraph && (
                      <>
                        <Box mt={3} fontSize={'sm'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-4">
                          <Box mb={1} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-5">
                            {t('dataset:llm_paragraph_mode')}
                          </Box>
                          <MySelect<ParagraphChunkAIModeEnum>
                            size={'sm'}
                            bg={'myGray.50'}
                            value={value.paragraphChunkAIMode}
                            onChange={(e) => setValue({ paragraphChunkAIMode: e })}
                            list={[
                              {
                                label: t('dataset:llm_paragraph_mode_auto'),
                                value: ParagraphChunkAIModeEnum.auto,
                                description: t('dataset:llm_paragraph_mode_auto_desc')
                              },
                              {
                                label: t('dataset:llm_paragraph_mode_forbid'),
                                value: ParagraphChunkAIModeEnum.forbid,
                                description: t('dataset:llm_paragraph_mode_forbid_desc')
                              },
                              {
                                label: t('dataset:llm_paragraph_mode_force'),
                                value: ParagraphChunkAIModeEnum.force,
                                description: t('dataset:llm_paragraph_mode_force_desc')
                              }
                            ]}
                            data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-select-1"
                          />
                        </Box>
                        <Box mt={2} fontSize={'sm'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-6">
                          <Box mb={1} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-7">
                            {t('dataset:paragraph_max_deep')}
                          </Box>
                          <MyNumberInput
                            size={'sm'}
                            bg={'myGray.50'}
                            value={value.paragraphChunkDeep}
                            onChange={(e) => setValue({ paragraphChunkDeep: e ?? 5 })}
                            min={1}
                            max={8}
                            step={1}
                            h={'32px'}
                            data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-numinput-1"
                          />
                        </Box>
                        <Box mt={2} fontSize={'sm'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-8">
                          <Box mb={1} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-9">
                            {t('dataset:max_chunk_size')}
                          </Box>
                          <MyTooltip
                            label={t('common:core.dataset.import.Chunk Range', {
                              min: minChunkSize,
                              max: maxChunkSize
                            })}
                            data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-tooltip-1"
                          >
                            <MyNumberInput
                              value={value.chunkSize}
                              onChange={(e) => setValue({ chunkSize: e ?? 1000 })}
                              min={minChunkSize}
                              max={maxChunkSize}
                              size={'sm'}
                              step={100}
                              data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-numinput-2"
                            />
                          </MyTooltip>
                        </Box>
                      </>
                    )}

                    {chunkSplitMode === DataChunkSplitModeEnum.size && (
                      <Box mt={3} fontSize={'sm'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-10">
                        <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-11">
                          {t('dataset:chunk_size')}
                        </Box>
                        <MyTooltip
                          label={t('common:core.dataset.import.Chunk Range', {
                            min: minChunkSize,
                            max: maxChunkSize
                          })}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-tooltip-2"
                        >
                          <MyNumberInput
                            value={value.chunkSize}
                            onChange={(e) => setValue({ chunkSize: e ?? 1000 })}
                            min={minChunkSize}
                            max={maxChunkSize}
                            size={'sm'}
                            step={100}
                            data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-numinput-3"
                          />
                        </MyTooltip>
                      </Box>
                    )}

                    {chunkSplitMode === DataChunkSplitModeEnum.char && (
                      <Box mt={3} fontSize={'sm'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-12">
                        <Box mb={1} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-13">
                          {t('dataset:custom_split_char')}
                        </Box>
                        <HStack data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-hstack-1">
                          <Box flex={'1 0 0'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-14">
                            <MySelect<string>
                              list={customSplitList}
                              size={'sm'}
                              bg={'myGray.50'}
                              value={customListSelectValue}
                              h={'32px'}
                              onChange={(val) => {
                                if (val === 'Other') {
                                  setValue({ chunkSplitter: '' });
                                } else {
                                  setValue({ chunkSplitter: val });
                                }
                                setCustomListSelectValue(val);
                              }}
                              data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-select-2"
                            />
                          </Box>
                          {customListSelectValue === 'Other' && (
                            <Input
                              flex={'1 0 0'}
                              h={'32px'}
                              size={'sm'}
                              bg={'myGray.50'}
                              placeholder="\n;======;==SPLIT=="
                              value={value.chunkSplitter}
                              onChange={(e) => setValue({ chunkSplitter: e.target.value })}
                              data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-input-1"
                            />
                          )}
                        </HStack>
                      </Box>
                    )}

                    <Box fontSize={'sm'} mt={2} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-15">
                      <Flex alignItems={'center'} data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-flex-1">
                        <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-16">
                          {t('dataset:index_size')}
                        </Box>
                        <QuestionTip
                          label={t('dataset:index_size_tips')}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-questi"
                        />
                      </Flex>
                      <MySelect<number>
                        bg={'myGray.50'}
                        list={indexSizeSelectList}
                        value={value.indexSize}
                        onChange={(e) => setValue({ indexSize: e })}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-select-3"
                      />
                    </Box>
                  </Box>
                </Box>
              )
          }
        ]}
        gridGap={3}
        px={3}
        py={3}
        defaultBg="white"
        activeBg="white"
        value={chunkSettingMode}
        w={'100%'}
        onChange={(e) => setValue({ chunkSettingMode: e })}
        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-leftradio"
      />
    </Box>
  );
};

export default ChunkSettingFields;
export { ChunkSettingFields };
```

> 注意：`getMaxChunkSize(datasetDetail.agentModel)` 在 datasetDetail 未加载时 agentModel 为 undefined，`getMaxChunkSize(undefined)` 返回 2000，安全。若需命名导出，组件用 `export const ChunkSettingFields` 而非默认导出。

- [ ] **Step 2: 类型检查**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS。

- [ ] **Step 3: 提交**

```bash
git add projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingFields.tsx
git commit -m "feat: 新增 ChunkSettingFields 共享分块配置组件"
```

---

### Task 5: 前端分块设置弹窗 `ChunkSettingModal.tsx`

**Files:**
- Create: `projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingModal.tsx`

**Interfaces:**
- Consumes: `ChunkSettingFields` / `ChunkSettingFieldsValue`（Task 4）；`getDatasetCollectionById` from `@/web/core/dataset/api/collection`；`postReTrainingDatasetFileCollection` from `@/web/core/dataset/api`；`useConfirm`
- Produces: `ChunkSettingModal({ isOpen, onClose, datasetId, collectionId, onSuccess })`

- [ ] **Step 1: 实现组件**

```tsx
import React, { useCallback, useEffect, useState } from 'react';
import { Button, ModalBody, ModalFooter } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { getDatasetCollectionById } from '@/web/core/dataset/api/collection';
import { postReTrainingDatasetFileCollection } from '@/web/core/dataset/api';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { chunkAutoChunkSize, getAutoIndexSize } from '@fastgpt/global/core/dataset/training/utils';
import ChunkSettingFields, { type ChunkSettingFieldsValue } from './ChunkSettingFields';

export const defaultChunkSettingValue: ChunkSettingFieldsValue = {
  chunkSettingMode: ChunkSettingModeEnum.auto,
  chunkSplitMode: DataChunkSplitModeEnum.paragraph,
  paragraphChunkAIMode: ParagraphChunkAIModeEnum.forbid,
  paragraphChunkDeep: 5,
  paragraphChunkMinSize: 100,
  chunkSize: chunkAutoChunkSize,
  chunkSplitter: '',
  indexSize: getAutoIndexSize()
};

export type ChunkSettingModalProps = {
  isOpen: boolean;
  onClose: () => void;
  datasetId: string;
  collectionId: string;
  onSuccess: () => void;
};

const ChunkSettingModal = ({
  isOpen,
  onClose,
  datasetId,
  collectionId,
  onSuccess
}: ChunkSettingModalProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [value, setValue] = useState<ChunkSettingFieldsValue>(defaultChunkSettingValue);
  const [loading, setLoading] = useState(false);

  const { openConfirm, ConfirmModal } = useConfirm({
    type: 'common',
    content: t('dataset:chunk_setting_reconfirm')
  });

  // 打开时拉取集合详情回显当前分块配置
  useEffect(() => {
    if (!isOpen || !collectionId) return;
    (async () => {
      try {
        const collection = await getDatasetCollectionById(collectionId);
        setValue({
          chunkSettingMode:
            collection.chunkSettingMode || defaultChunkSettingValue.chunkSettingMode,
          chunkSplitMode:
            collection.chunkSplitMode || defaultChunkSettingValue.chunkSplitMode,
          paragraphChunkAIMode:
            collection.paragraphChunkAIMode || defaultChunkSettingValue.paragraphChunkAIMode,
          paragraphChunkDeep:
            collection.paragraphChunkDeep || defaultChunkSettingValue.paragraphChunkDeep,
          paragraphChunkMinSize:
            collection.paragraphChunkMinSize || defaultChunkSettingValue.paragraphChunkMinSize,
          chunkSize: collection.chunkSize || defaultChunkSettingValue.chunkSize,
          chunkSplitter: collection.chunkSplitter || defaultChunkSettingValue.chunkSplitter,
          indexSize: collection.indexSize || defaultChunkSettingValue.indexSize
        });
      } catch (error) {
        toast({ title: getErrText(error), status: 'error' });
      }
    })();
  }, [isOpen, collectionId, toast]);

  const handleConfirm = useCallback(() => {
    openConfirm(async () => {
      setLoading(true);
      try {
        await postReTrainingDatasetFileCollection({
          datasetId,
          collectionId,
          ...value
        });
        toast({ title: t('common:Success'), status: 'success' });
        onSuccess();
        onClose();
      } catch (error) {
        toast({ title: getErrText(error), status: 'error' });
      } finally {
        setLoading(false);
      }
    })();
  }, [openConfirm, datasetId, collectionId, value, toast, t, onSuccess, onClose]);

  return (
    <>
      <MyModal
        isOpen={isOpen}
        onClose={onClose}
        title={t('dataset:chunk_setting')}
        w={'720px'}
        maxW={'720px'}
        data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-modal"
      >
        <ModalBody pt={4} px={8} pb={2} data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-body">
          <ChunkSettingFields value={value} onChange={setValue} />
        </ModalBody>
        <ModalFooter data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-footer">
          <Button variant={'whiteBase'} mr={3} onClick={onClose} data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-cancel">
            {t('common:Cancel')}
          </Button>
          <Button isLoading={loading} onClick={handleConfirm} data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-confirm">
            {t('common:Confirm')}
          </Button>
        </ModalFooter>
      </MyModal>
      <ConfirmModal data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-confirmmodal" />
    </>
  );
};

export default ChunkSettingModal;
```

> `t('common:Success')` 若不存在用 `t('common:success')`，提交前按实际键修正。

- [ ] **Step 2: 类型检查**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS。

- [ ] **Step 3: 提交**

```bash
git add projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingModal.tsx
git commit -m "feat: 新增 ChunkSettingModal 分块设置弹窗(回显+二次确认+重训)"
```

---

### Task 6: 入口 1 · AddFileModal 接入

**Files:**
- Modify: `projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/AddFileModal.tsx`

**Interfaces:**
- Consumes: `ChunkSettingFields` / `ChunkSettingFieldsValue`（Task 4）；`DatasetPageContext`；`postCreateCustomFileIdCollection` / `postCreateCustomWebsiteCollection`（类型已随 Task 2 扩展）

- [ ] **Step 1: 增加导入与 state**

顶部导入区追加：
```ts
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { chunkAutoChunkSize, getAutoIndexSize } from '@fastgpt/global/core/dataset/training/utils';
import ChunkSettingFields, { type ChunkSettingFieldsValue } from './ChunkSettingFields';
```
组件体内（`const { t } = useTranslation();` 之后）：
```ts
const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);
const [chunkSettingValue, setChunkSettingValue] = useState<ChunkSettingFieldsValue>({
  chunkSettingMode: ChunkSettingModeEnum.auto,
  chunkSplitMode: DataChunkSplitModeEnum.paragraph,
  paragraphChunkAIMode: ParagraphChunkAIModeEnum.forbid,
  paragraphChunkDeep: 5,
  paragraphChunkMinSize: 100,
  chunkSize: chunkAutoChunkSize,
  chunkSplitter: '',
  indexSize: getAutoIndexSize(datasetDetail?.vectorModel)
});
```

- [ ] **Step 2: 渲染（file/web 模式最下方）**

在 JSX 的 `{addMode === 'web' && (<WebFields .../>)}` 之后追加：
```tsx
{(addMode === 'file' || addMode === 'web') && (
  <Box mt={4} data-testid="dataset-detail-refined-collection-card-add-file-modal-chunk-setting">
    <Flex alignItems="flex-start" data-testid="dataset-detail-refined-collection-card-add-file-modal-chunk-setting-flex">
      <FormLabel flex="0 0 95px" h="32px" data-testid="dataset-detail-refined-collection-card-add-file-modal-chunk-setting-label">
        {t('dataset:chunk_setting_mode')}
      </FormLabel>
      <Box flex={1} data-testid="dataset-detail-refined-collection-card-add-file-modal-chunk-setting-box">
        <ChunkSettingFields value={chunkSettingValue} onChange={setChunkSettingValue} />
      </Box>
    </Flex>
  </Box>
)}
```
（`Box / Flex / FormLabel` 已在文件导入。）

- [ ] **Step 3: 五个提交路径传参**

在各 `postCreateCustomFileIdCollection({...})` / `postCreateCustomWebsiteCollection({...})` 调用里展开 `...chunkSettingValue`，并把 `chunkSettingValue` 加入对应 `useCallback` 的依赖数组：
- `handleConfirm`：file 分支的 `postCreateCustomFileIdCollection` 与 web 分支的 `postCreateCustomWebsiteCollection` 各加 `...chunkSettingValue`；依赖数组加 `chunkSettingValue`。
- `handleMd5Confirm`：file 分支 `postCreateCustomFileIdCollection` 加 `...chunkSettingValue`；依赖数组加 `chunkSettingValue`。
- `handleSkipDuplicates`、`handleContinueUpload`、`handleReplaceFiles`：file 分支各加 `...chunkSettingValue`；依赖数组加 `chunkSettingValue`。

例（handleConfirm 的 file 分支）：
```ts
postCreateCustomFileIdCollection({
  datasetId,
  parentId,
  fileId: file.dbFileId!,
  name: file.sourceName,
  overwriteDuplicate: false,
  enableEnhance: true,
  tags,
  fileMd5: md5Map.get(file.sourceName),
  ...chunkSettingValue
})
```
web 分支：
```ts
postCreateCustomWebsiteCollection({
  datasetId,
  parentId,
  urls,
  autoSync: webAutoSync,
  tags,
  ...chunkSettingValue
})
```
其余四个提交路径的 file 分支照此追加。

- [ ] **Step 4: 类型检查 + 提交**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS。

```bash
git add projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/AddFileModal.tsx
git commit -m "feat: 添加文件弹窗增加分块方式选择(file/web)"
```

---

### Task 7: 入口 2 · RefinedCollectionCard 文件行菜单「分块设置」

**Files:**
- Modify: `projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/index.tsx`

**Interfaces:**
- Consumes: `ChunkSettingModal`（Task 5）；`DatasetCollectionsListItemType`
- Produces: 文件/link 行菜单出现「分块设置」项，点击打开 `ChunkSettingModal`

- [ ] **Step 1: 导入与 state**

导入区追加：
```ts
import ChunkSettingModal from './ChunkSettingModal';
```
组件内新增 state（与 `setSetTagsCollectionId` 等 state 并列）：
```ts
const [chunkSettingCollection, setChunkSettingCollection] = useState<DatasetCollectionsListItemType>();
```
（`DatasetCollectionsListItemType` 如未导入，在类型导入处追加。）

- [ ] **Step 2: 菜单项**

在 `menuList` 的 `sourceItem` 定义之后新增：
```ts
const chunkSettingItem = {
  label: (
    <Flex
      alignItems={'center'}
      opacity={collection.permission.hasWritePer ? 1 : 0.4}
      data-testid="dataset-detail-refined-collection-card-index-flex-chunk-setting"
    >
      <MyIcon
        name={'common/settingLight'}
        w={'0.9rem'}
        mr={2}
        data-testid="dataset-detail-refined-collection-card-index-icon-chunk-setting"
      />
      {t('dataset:chunk_setting')}
    </Flex>
  ),
  onClick: collection.permission.hasWritePer
    ? () => setChunkSettingCollection(collection)
    : undefined,
  menuItemStyles: collection.permission.hasWritePer ? undefined : { cursor: 'not-allowed' }
};
```
在 `isLink` 分支的第二个分组 `{ children: [sourceItem, moveItem, renameItem, deleteItem] }` 中、`sourceItem` 后插入 `chunkSettingItem`；
在普通文件分支的 `{ children: [sourceItem, ...(isStructureDocument ? [] : [moveItem, renameItem]), deleteItem] }` 中、`sourceItem` 后插入 `chunkSettingItem`。

- [ ] **Step 3: 挂载弹窗**

在组件 return 的末尾（`DuplicateConfirmModal` 等弹窗之后）追加：
```tsx
{chunkSettingCollection && (
  <ChunkSettingModal
    isOpen={!!chunkSettingCollection}
    onClose={() => setChunkSettingCollection(undefined)}
    datasetId={datasetId}
    collectionId={chunkSettingCollection._id}
    onSuccess={refreshList}
    data-testid="dataset-detail-refined-collection-card-index-chunk-setting-modal"
  />
)}
```
其中 `datasetId` 用组件内已有的 `datasetDetail._id`；`refreshList` 用组件内列表的刷新函数（查组件现有 refetch/refresh 命名，未导出则用现有的列表重载函数）。

- [ ] **Step 4: 类型检查 + 提交**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS。

```bash
git add projects/app/src/pageComponents/dataset/detail/RefinedCollectionCard/index.tsx
git commit -m "feat: 文件列表行菜单增加分块设置"
```

---

### Task 8: 入口 3 · RefinedDataCard 头部「分块设置」

**Files:**
- Modify: `projects/app/src/pageComponents/dataset/detail/RefinedDataCard/index.tsx`

**Interfaces:**
- Consumes: `ChunkSettingModal`（Task 5）

- [ ] **Step 1: 导入与 state**

导入区追加：
```ts
import ChunkSettingModal from '../RefinedCollectionCard/ChunkSettingModal';
```
组件内新增 state：
```ts
const [showChunkSetting, setShowChunkSetting] = useState(false);
```

- [ ] **Step 2: 头部按钮**

在「新增分块」`Button`（`onClick={() => setIsAddingData(true)}`）**之前**插入：
```tsx
{canWrite && (
  <Button
    ml={2}
    variant={'whiteBase'}
    size={'md'}
    onClick={() => setShowChunkSetting(true)}
    data-testid="dataset-detail-refined-data-card-index-btn-chunk-setting"
  >
    {t('dataset:chunk_setting')}
  </Button>
)}
```

- [ ] **Step 3: 挂载弹窗**

在组件 return 末尾（现有弹窗之后）追加：
```tsx
{collection && (
  <ChunkSettingModal
    isOpen={showChunkSetting}
    onClose={() => setShowChunkSetting(false)}
    datasetId={datasetId}
    collectionId={collection._id}
    onSuccess={() => {
      // 重训会生成新 collectionId，回到文件列表刷新
      router.replace({ query: { datasetId } });
    }}
    data-testid="dataset-detail-refined-data-card-index-chunk-setting-modal"
  />
)}
```
（`datasetId` 组件内已有；`router` 已导入。）

- [ ] **Step 4: 类型检查 + 提交**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck`
Expected: PASS。

```bash
git add projects/app/src/pageComponents/dataset/detail/RefinedDataCard/index.tsx
git commit -m "feat: 分块列表页右上角增加分块设置"
```

---

### Task 9: 全量校验与自测

- [ ] **Step 1: 运行相关单测**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm test test/cases/service/core/dataset/collection/resolveCustomChunkConfig.test.ts`
Expected: PASS。

- [ ] **Step 2: 类型检查 + lint**

Run: `cd /data/home/zsg/fastgpt-pro/FastGPT && pnpm typecheck && pnpm lint`
Expected: 均通过（lint 会自动修复可修复项，检查无遗留 error）。

- [ ] **Step 3: 手工验证（dev 环境）**

`cd projects/app && pnpm dev` 后逐项验证：
- 入口 1：添加文件（file）最下方「分块方式」，默认智能分块；切自定义 → 三种分块方式 + 子参数 + 索引大小；确认上传后集合分块符合预期。web 模式同样出现。
- 入口 2：文件列表行三点菜单出现「分块设置」（file/link 行），folder/images 不出现；点击打开弹窗回显当前配置；改配置 → 确认 → 二次确认 → 重训成功、列表刷新出新集合。
- 入口 3：分块列表页头部出现「分块设置」；行为同入口 2；确认后回到文件列表。
- 回归：不选自定义（默认智能分块）时上传行为与改动前一致；现有导入重训流程（Import 页）不受影响。

- [ ] **Step 4: 最终提交（若自测有修复）**

```bash
git add -A
git commit -m "fix: 自测修复"
```
若无需修复则跳过。

---

## 自检记录

- **Spec coverage**：三入口（Task 6/7/8）+ 共享组件（4）+ 弹窗（5）+ 后台入口 1（1/2）+ 入口 2/3 复用 reTraining（无后台改动，Task 5 调用）+ i18n（3）均覆盖。
- **Placeholder scan**：所有代码块均为完整实现；仅 `t('common:Success')` 一处标注「按实际键修正」，执行时确认。
- **Type consistency**：`ChunkSettingFieldsValue`（Task 4）与 `defaultChunkSettingValue`（Task 5）字段一致；`resolveCustomChunkConfig` 返回字段名与 custom/fileId 现有 createCollectionParams 键名一致（chunkSettingMode/chunkSplitMode/paragraphChunkAIMode/paragraphChunkDeep/paragraphChunkMinSize/chunkSize/chunkSplitter/indexSize）。
