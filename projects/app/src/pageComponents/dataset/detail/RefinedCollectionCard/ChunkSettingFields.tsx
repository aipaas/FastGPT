import React, { useEffect, useMemo, useState } from 'react';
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
import type {
  EmbeddingModelItemType,
  LLMModelItemType
} from '@fastgpt/global/core/ai/model.schema';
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
  onChange,
  agentModel: agentModelProp,
  vectorModel: vectorModelProp
}: {
  value: ChunkSettingFieldsValue;
  onChange: (v: ChunkSettingFieldsValue) => void;
  /** 可选：显式指定模型（用于无 DatasetPageContext 的场景，如新建知识库弹窗）；不传则从 context 读取 */
  agentModel?: LLMModelItemType;
  vectorModel?: EmbeddingModelItemType;
}) => {
  const { t } = useTranslation();
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);

  const agentModel = agentModelProp ?? datasetDetail.agentModel;
  const vectorModel = vectorModelProp ?? datasetDetail.vectorModel;

  const setValue = (patch: Partial<ChunkSettingFieldsValue>) => onChange({ ...value, ...patch });

  const chunkSettingMode = value.chunkSettingMode;
  const chunkSplitMode = value.chunkSplitMode;

  const { maxChunkSize, maxIndexSize } = useMemo(() => {
    // agentModel 未加载时（如新建知识库弹窗首次渲染）给安全兜底，避免 getMaxChunkSize(undefined) 崩溃
    const fallbackModel = { maxContext: 8000, maxResponse: 2000 } as LLMModelItemType;
    return {
      maxChunkSize: getMaxChunkSize(agentModel ?? fallbackModel),
      maxIndexSize: getMaxIndexSize(vectorModel)
    };
  }, [agentModel, vectorModel]);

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
    customSplitList.some((item) => item.value === value.chunkSplitter)
      ? value.chunkSplitter
      : 'Other'
  );

  // 外部（如 ChunkSettingModal 异步回显）更新 value.chunkSplitter 时，同步本地下拉选中值。
  // 注意：'' 同时代表「不设置」与「自定义(尚未输入)」，不能仅凭 chunkSplitter === '' 反推下拉态，
  // 否则点击「自定义」清空后会被回推成「不设置」。非空的未知值则应回显为「自定义」。
  useEffect(() => {
    const matched = customSplitList.some(
      (item) => item.value === value.chunkSplitter && item.value !== ''
    );
    if (matched) {
      setCustomListSelectValue(value.chunkSplitter);
    } else if (value.chunkSplitter) {
      // Any non-empty value not in the presets is a custom separator.
      setCustomListSelectValue('Other');
    }
    // customSplitList 由固定的选项列表构成，仅在 t 变化时更新，这里只需监听 chunkSplitter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.chunkSplitter]);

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
            children: chunkSettingMode === ChunkSettingModeEnum.custom && (
              <Box
                onClick={(e) => e.stopPropagation()}
                data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-2"
              >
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
                      <Box
                        mt={3}
                        fontSize={'sm'}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-4"
                      >
                        <Box
                          mb={1}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-5"
                        >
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
                      <Box
                        mt={2}
                        fontSize={'sm'}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-6"
                      >
                        <Box
                          mb={1}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-7"
                        >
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
                      <Box
                        mt={2}
                        fontSize={'sm'}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-8"
                      >
                        <Box
                          mb={1}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-9"
                        >
                          {t('dataset:max_chunk_size')}
                        </Box>
                        <Box
                          css={{
                            '& > span': {
                              display: 'block'
                            }
                          }}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-8-wrap"
                        >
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
                      </Box>
                    </>
                  )}

                  {chunkSplitMode === DataChunkSplitModeEnum.size && (
                    <Box
                      mt={3}
                      fontSize={'sm'}
                      data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-10"
                    >
                      <Box data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-11">
                        {t('dataset:chunk_size')}
                      </Box>
                      <Box
                        css={{
                          '& > span': {
                            display: 'block'
                          }
                        }}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-10-wrap"
                      >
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
                    </Box>
                  )}

                  {chunkSplitMode === DataChunkSplitModeEnum.char && (
                    <Box
                      mt={3}
                      fontSize={'sm'}
                      data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-12"
                    >
                      <Box
                        mb={1}
                        data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-13"
                      >
                        {t('dataset:custom_split_char')}
                      </Box>
                      <HStack data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-hstack-1">
                        <Box
                          flex={'1 0 0'}
                          data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-14"
                        >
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

                  <Box
                    fontSize={'sm'}
                    mt={2}
                    data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-box-15"
                  >
                    <Flex
                      alignItems={'center'}
                      data-testid="dataset-detail-refined-collection-card-chunk-setting-fields-flex-1"
                    >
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
