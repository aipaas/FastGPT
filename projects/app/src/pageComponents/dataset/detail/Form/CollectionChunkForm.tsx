import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { type UseFormReturn } from 'react-hook-form';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Flex,
  Input,
  Button,
  ModalBody,
  ModalFooter,
  Textarea,
  useDisclosure,
  Checkbox,
  HStack,
  Grid
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import LeftRadio from '@fastgpt/web/components/common/Radio/LeftRadio';
import { ParagraphChunkAIModeEnum } from '@fastgpt/global/core/dataset/constants';
import { ChunkTriggerConfigTypeEnum } from '@fastgpt/global/core/dataset/constants';
import {
  DataChunkSplitModeEnum,
  DatasetCollectionDataProcessModeEnum,
  DatasetCollectionDataProcessModeMap
} from '@fastgpt/global/core/dataset/constants';
import { ChunkSettingModeEnum } from '@fastgpt/global/core/dataset/constants';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { Prompt_AgentQA } from '@fastgpt/global/core/ai/prompt/agent';
import { useContextSelector } from 'use-context-selector';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDatasetEnhanceDefaultPrompts } from '@/web/core/dataset/api';
import {
  chunkAutoChunkSize,
  getIndexSizeSelectList,
  getLLMDefaultChunkSize,
  getLLMMaxChunkSize,
  getMaxChunkSize,
  getMaxIndexSize,
  minChunkSize
} from '@fastgpt/global/core/dataset/training/utils';
import RadioGroup from '@fastgpt/web/components/common/Radio/RadioGroup';
import ConfigPromptModal from '@/pageComponents/dataset/detail/ConfigPromptModal';

const PromptTextarea = ({
  defaultValue = '',
  onChange,
  onClose
}: {
  defaultValue?: string;
  onChange: (e: string) => void;
  onClose: () => void;
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { t } = useTranslation();

  return (
    <MyModal
      isOpen
      title={t('common:core.dataset.import.Custom prompt')}
      iconSrc="modal/edit"
      w={'600px'}
      onClose={onClose}
      data-testid="dataset-detail-form-collection-chunk-form-modal-1"
    >
      <ModalBody
        whiteSpace={'pre-wrap'}
        fontSize={'sm'}
        px={[3, 6]}
        pt={[3, 6]}
        data-testid="dataset-detail-form-collection-chunk-form-modal-body-1"
      >
        <Textarea
          ref={ref}
          rows={8}
          fontSize={'sm'}
          defaultValue={defaultValue}
          data-testid="dataset-detail-form-collection-chunk-form-textarea-el-1"
        />
        <Box data-testid="dataset-detail-form-collection-chunk-form-box-1">
          {Prompt_AgentQA.fixedText}
        </Box>
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-form-collection-chunk-form-modal-footer-1">
        <Button
          onClick={() => {
            const val = ref.current?.value || Prompt_AgentQA.description;
            onChange(val);
            onClose();
          }}
          data-testid="dataset-detail-form-collection-chunk-form-btn-1"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export type CollectionChunkFormType = {
  trainingType: DatasetCollectionDataProcessModeEnum;

  // Chunk trigger
  chunkTriggerType: ChunkTriggerConfigTypeEnum;
  chunkTriggerMinSize: number; // maxSize from agent model, not store

  // Data enhance
  dataEnhanceCollectionName: boolean; // Auto add collection name to data

  // Index enhance
  imageIndex: boolean;
  autoIndexes: boolean;
  hypeIndexes: boolean;
  indexPrefixTitle: boolean;
  autoIndexesPrompt?: string;
  hypeIndexPrompt?: string;
  imageIndexPrompt?: string;

  // Chunk setting
  chunkSettingMode: ChunkSettingModeEnum; // 系统参数/自定义参数
  chunkSplitMode: DataChunkSplitModeEnum;
  // Paragraph split
  paragraphChunkAIMode: ParagraphChunkAIModeEnum;
  paragraphChunkDeep: number; // Paragraph deep
  paragraphChunkMinSize: number; // Paragraph min size, if too small, it will merge
  // Size split
  chunkSize: number;
  // Char split
  chunkSplitter: string;
  indexSize: number;

  qaPrompt?: string;
};

const CollectionChunkForm = ({ form }: { form: UseFormReturn<CollectionChunkFormType> }) => {
  const { t, i18n } = useTranslation();
  const { feConfigs } = useSystemStore();

  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);

  const vectorModel = datasetDetail.vectorModel;
  const agentModel = datasetDetail.agentModel;

  const { setValue, register, watch, getValues } = form;

  const trainingType = watch('trainingType');
  const chunkTriggerType = watch('chunkTriggerType');
  const chunkSettingMode = watch('chunkSettingMode');
  const chunkSplitMode = watch('chunkSplitMode');
  const autoIndexes = watch('autoIndexes');
  const hypeIndexes = watch('hypeIndexes');
  const indexSize = watch('indexSize');
  const imageIndex = watch('imageIndex');
  const indexPrefixTitle = watch('indexPrefixTitle');
  const paragraphChunkAIMode = watch('paragraphChunkAIMode');

  const trainingModeList = useMemo(() => {
    const list = {
      [DatasetCollectionDataProcessModeEnum.chunk]:
        DatasetCollectionDataProcessModeMap[DatasetCollectionDataProcessModeEnum.chunk],
      [DatasetCollectionDataProcessModeEnum.qa]:
        DatasetCollectionDataProcessModeMap[DatasetCollectionDataProcessModeEnum.qa]
    };

    return Object.entries(list).map(([key, value]) => ({
      title: t(value.label as any),
      value: key as DatasetCollectionDataProcessModeEnum,
      tooltip: t(value.tooltip as any)
    }));
  }, [t]);

  // Chunk trigger
  const chunkTriggerSelectList = [
    { label: t('dataset:chunk_trigger_min_size'), value: ChunkTriggerConfigTypeEnum.minSize },
    { label: t('dataset:chunk_trigger_max_size'), value: ChunkTriggerConfigTypeEnum.maxSize },
    { label: t('dataset:chunk_trigger_force_chunk'), value: ChunkTriggerConfigTypeEnum.forceChunk }
  ];

  // Form max or min value
  const {
    maxChunkSize,
    minChunkSize: minChunkSizeValue,
    maxIndexSize
  } = useMemo(() => {
    if (trainingType === DatasetCollectionDataProcessModeEnum.qa) {
      return {
        maxChunkSize: getLLMMaxChunkSize(agentModel),
        minChunkSize: 1000,
        maxIndexSize: 1000
      };
    } else if (autoIndexes) {
      return {
        maxChunkSize: getMaxChunkSize(agentModel),
        minChunkSize: minChunkSize,
        maxIndexSize: getMaxIndexSize(vectorModel)
      };
    } else {
      return {
        maxChunkSize: getMaxChunkSize(agentModel),
        minChunkSize: minChunkSize,
        maxIndexSize: getMaxIndexSize(vectorModel)
      };
    }
  }, [trainingType, autoIndexes, agentModel, vectorModel]);

  // Custom split list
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
    customSplitList.some((item) => item.value === getValues('chunkSplitter'))
      ? getValues('chunkSplitter')
      : 'Other'
  );

  // Index size
  const indexSizeSeletorList = useMemo(() => getIndexSizeSelectList(maxIndexSize), [maxIndexSize]);

  // QA
  const qaPrompt = watch('qaPrompt');
  const {
    isOpen: isOpenCustomPrompt,
    onOpen: onOpenCustomPrompt,
    onClose: onCloseCustomPrompt
  } = useDisclosure();

  const showQAPromptInput = trainingType === DatasetCollectionDataProcessModeEnum.qa;

  // Config prompt modal
  const {
    isOpen: isOpenConfigPrompt,
    onOpen: onOpenConfigPrompt,
    onClose: onCloseConfigPrompt
  } = useDisclosure();
  const [currentPromptType, setCurrentPromptType] = useState<string>('');

  const handleOpenConfigPrompt = (type: string) => {
    setCurrentPromptType(type);
    onOpenConfigPrompt();
  };

  const handleSavePrompt = (content: string) => {
    if (currentPromptType === 'autoIndexes') {
      setValue('autoIndexesPrompt', content);
    } else if (currentPromptType === 'hypeIndexes') {
      setValue('hypeIndexPrompt', content);
    } else if (currentPromptType === 'imageIndex') {
      setValue('imageIndexPrompt', content);
    }
  };

  // 获取默认提示词
  const { runAsync: fetchDefaultPrompts } = useRequest(
    async () => {
      const prompts = await getDatasetEnhanceDefaultPrompts();
      // 只在值为空或未定义时才设置默认值
      if (!getValues('autoIndexesPrompt')) {
        setValue('autoIndexesPrompt', prompts.autoIndexesPrompt);
      }
      if (!getValues('hypeIndexPrompt')) {
        setValue('hypeIndexPrompt', prompts.hypeIndexPrompt);
      }
      if (!getValues('imageIndexPrompt')) {
        setValue('imageIndexPrompt', prompts.imageIndexPrompt);
      }
    },
    {
      manual: true
    }
  );

  // Adapt 4.9.0- auto training
  useEffect(() => {
    if (trainingType === DatasetCollectionDataProcessModeEnum.auto) {
      setValue('autoIndexes', true);
      setValue('trainingType', DatasetCollectionDataProcessModeEnum.chunk);
    }
  }, [trainingType, setValue]);

  // 在组件挂载时获取默认提示词
  useEffect(() => {
    // 检查是否需要获取默认提示词
    const needsDefaultPrompts =
      !getValues('autoIndexesPrompt') ||
      !getValues('hypeIndexPrompt') ||
      !getValues('imageIndexPrompt');

    if (needsDefaultPrompts) {
      fetchDefaultPrompts();
    }
  }, []);

  return (
    <>
      <Box data-testid="dataset-detail-form-collection-chunk-form-box-2">
        <Box
          fontSize={'sm'}
          mb={2}
          color={'myGray.600'}
          data-testid="dataset-detail-form-collection-chunk-form-box-3"
        >
          {t('dataset:training_mode')}
        </Box>
        <LeftRadio<DatasetCollectionDataProcessModeEnum>
          list={trainingModeList}
          px={3}
          py={2.5}
          value={trainingType}
          onChange={(e) => {
            setValue('trainingType', e);
            if (e === DatasetCollectionDataProcessModeEnum.qa) {
              setValue('chunkSize', getLLMDefaultChunkSize(agentModel));
            } else {
              setValue('chunkSize', chunkAutoChunkSize);
            }
          }}
          defaultBg="white"
          activeBg="white"
          gridTemplateColumns={'repeat(2, 1fr)'}
        />
      </Box>

      {trainingType === DatasetCollectionDataProcessModeEnum.chunk && (
        <Box mt={6} data-testid="dataset-detail-form-collection-chunk-form-box-4">
          <HStack
            fontSize={'sm'}
            mb={2}
            color={'myGray.600'}
            spacing={1}
            data-testid="dataset-detail-form-collection-chunk-form-hstack-1"
          >
            <Box data-testid="dataset-detail-form-collection-chunk-form-box-5">
              {t('dataset:chunk_trigger')}
            </Box>
            <QuestionTip
              label={t('dataset:chunk_trigger_tips')}
              data-testid="dataset-detail-form-collection-chunk-form-question-tip-1"
            />
          </HStack>
          <HStack data-testid="dataset-detail-form-collection-chunk-form-hstack-2">
            <Box
              flex={'1 0 0'}
              h={'34px'}
              data-testid="dataset-detail-form-collection-chunk-form-box-6"
            >
              <MySelect
                borderRadius={'md'}
                list={chunkTriggerSelectList}
                value={chunkTriggerType}
                onChange={(e) => {
                  setValue('chunkTriggerType', e);
                }}
                data-testid="dataset-detail-form-collection-chunk-form-select-1"
              />
            </Box>
            {chunkTriggerType === ChunkTriggerConfigTypeEnum.minSize && (
              <Box flex={'1 0 0'} data-testid="dataset-detail-form-collection-chunk-form-box-7">
                <MyNumberInput
                  h={'34px'}
                  inputFieldProps={{ bg: 'white' }}
                  min={100}
                  max={100000}
                  register={register}
                  name={'chunkTriggerMinSize'}
                  step={100}
                  data-testid="dataset-detail-form-collection-chunk-form-num-input-1"
                />
              </Box>
            )}
          </HStack>
        </Box>
      )}

      <Box mt={6} data-testid="dataset-detail-form-collection-chunk-form-box-8">
        <Box
          fontSize={'sm'}
          mb={2}
          color={'myGray.600'}
          data-testid="dataset-detail-form-collection-chunk-form-box-9"
        >
          {t('dataset:enhanced_indexes')}
        </Box>
        <Grid
          gridTemplateColumns={i18n.language === 'en' ? '1fr' : '1fr 1fr'}
          rowGap={[1, 4]}
          columnGap={[3, 7]}
          data-testid="dataset-detail-form-collection-chunk-form-grid-1"
        >
          <HStack
            flex={'1'}
            spacing={1}
            data-testid="dataset-detail-form-collection-chunk-form-hstack-3"
          >
            <Checkbox
              isChecked={indexPrefixTitle}
              {...register('indexPrefixTitle')}
              data-testid="dataset-detail-form-collection-chunk-form-checkbox-el-1"
            >
              <FormLabel data-testid="dataset-detail-form-collection-chunk-form-form-label-1">
                {t('dataset:index_prefix_title')}
              </FormLabel>
            </Checkbox>
            <QuestionTip
              label={t('dataset:index_prefix_title_tips')}
              data-testid="dataset-detail-form-collection-chunk-form-question-tip-2"
            />
          </HStack>
          {trainingType === DatasetCollectionDataProcessModeEnum.chunk &&
            feConfigs?.show_dataset_enhance !== false && (
              <>
                <HStack
                  flex={'1'}
                  spacing={1}
                  data-testid="dataset-detail-form-collection-chunk-form-hstack-4"
                >
                  <MyTooltip
                    label={!feConfigs?.isPlus ? t('common:commercial_function_tip') : ''}
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-1"
                  >
                    <Checkbox
                      isDisabled={!feConfigs?.isPlus}
                      isChecked={autoIndexes}
                      {...register('autoIndexes')}
                      data-testid="dataset-detail-form-collection-chunk-form-checkbox-el-2"
                    >
                      <FormLabel data-testid="dataset-detail-form-collection-chunk-form-form-label-2">
                        {t('dataset:auto_indexes')}
                      </FormLabel>
                    </Checkbox>
                  </MyTooltip>
                  <QuestionTip
                    label={t('dataset:auto_indexes_tips')}
                    data-testid="dataset-detail-form-collection-chunk-form-question-tip-3"
                  />
                  <MyTooltip
                    label={t('dataset:config_prompt')}
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-2"
                  >
                    <MyIcon
                      name={'common/settingLight'}
                      w={'16px'}
                      cursor={feConfigs?.isPlus ? 'pointer' : 'not-allowed'}
                      color={feConfigs?.isPlus ? 'myGray.500' : 'myGray.300'}
                      _hover={{ color: feConfigs?.isPlus ? 'primary.500' : 'myGray.300' }}
                      onClick={() => feConfigs?.isPlus && handleOpenConfigPrompt('autoIndexes')}
                      data-testid="dataset-detail-form-collection-chunk-form-icon-1"
                    />
                  </MyTooltip>
                </HStack>
                <HStack
                  flex={'1'}
                  spacing={1}
                  data-testid="dataset-detail-form-collection-chunk-form-hstack-5"
                >
                  <MyTooltip
                    label={!feConfigs?.isPlus ? t('common:commercial_function_tip') : ''}
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-3"
                  >
                    <Checkbox
                      isDisabled={!feConfigs?.isPlus}
                      isChecked={hypeIndexes}
                      {...register('hypeIndexes')}
                      data-testid="dataset-detail-form-collection-chunk-form-checkbox-el-3"
                    >
                      <FormLabel data-testid="dataset-detail-form-collection-chunk-form-form-label-3">
                        {t('dataset:hype_enhanced_index')}
                      </FormLabel>
                    </Checkbox>
                  </MyTooltip>
                  <QuestionTip
                    label={t('dataset:hype_enhanced_index_tips')}
                    data-testid="dataset-detail-form-collection-chunk-form-question-tip-4"
                  />
                  <MyTooltip
                    label={t('dataset:config_prompt')}
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-4"
                  >
                    <MyIcon
                      name={'common/settingLight'}
                      w={'16px'}
                      cursor={feConfigs?.isPlus ? 'pointer' : 'not-allowed'}
                      color={feConfigs?.isPlus ? 'myGray.500' : 'myGray.300'}
                      _hover={{ color: feConfigs?.isPlus ? 'primary.500' : 'myGray.300' }}
                      onClick={() => feConfigs?.isPlus && handleOpenConfigPrompt('hypeIndexes')}
                      data-testid="dataset-detail-form-collection-chunk-form-icon-2"
                    />
                  </MyTooltip>
                </HStack>
                <HStack
                  flex={'1'}
                  spacing={1}
                  data-testid="dataset-detail-form-collection-chunk-form-hstack-6"
                >
                  <MyTooltip
                    label={
                      !feConfigs?.isPlus
                        ? t('common:commercial_function_tip')
                        : !datasetDetail?.vlmModel
                          ? t('common:error_vlm_not_config')
                          : ''
                    }
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-5"
                  >
                    <Checkbox
                      isDisabled={!feConfigs?.isPlus || !datasetDetail?.vlmModel}
                      isChecked={imageIndex}
                      {...register('imageIndex')}
                      data-testid="dataset-detail-form-collection-chunk-form-checkbox-el-4"
                    >
                      <FormLabel data-testid="dataset-detail-form-collection-chunk-form-form-label-4">
                        {t('dataset:image_auto_parse')}
                      </FormLabel>
                    </Checkbox>
                  </MyTooltip>
                  <QuestionTip
                    label={t('dataset:image_auto_parse_tips')}
                    data-testid="dataset-detail-form-collection-chunk-form-question-tip-5"
                  />
                  <MyTooltip
                    label={t('dataset:config_prompt')}
                    data-testid="dataset-detail-form-collection-chunk-form-tooltip-6"
                  >
                    <MyIcon
                      name={'common/settingLight'}
                      w={'16px'}
                      cursor={
                        feConfigs?.isPlus && datasetDetail?.vlmModel ? 'pointer' : 'not-allowed'
                      }
                      color={
                        feConfigs?.isPlus && datasetDetail?.vlmModel ? 'myGray.500' : 'myGray.300'
                      }
                      _hover={{
                        color:
                          feConfigs?.isPlus && datasetDetail?.vlmModel
                            ? 'primary.500'
                            : 'myGray.300'
                      }}
                      onClick={() =>
                        feConfigs?.isPlus &&
                        datasetDetail?.vlmModel &&
                        handleOpenConfigPrompt('imageIndex')
                      }
                      data-testid="dataset-detail-form-collection-chunk-form-icon-3"
                    />
                  </MyTooltip>
                </HStack>
              </>
            )}
        </Grid>
      </Box>
      <Box mt={6} data-testid="dataset-detail-form-collection-chunk-form-box-10">
        <Box
          fontSize={'sm'}
          mb={2}
          color={'myGray.600'}
          data-testid="dataset-detail-form-collection-chunk-form-box-11"
        >
          {t('dataset:chunk_process_params')}
        </Box>
        <LeftRadio<ChunkSettingModeEnum>
          list={[
            {
              title: t('dataset:default_params'),
              desc: t('dataset:default_params_desc'),
              value: ChunkSettingModeEnum.auto
            },
            {
              title: t('dataset:custom_data_process_params'),
              desc: t('dataset:custom_data_process_params_desc'),
              value: ChunkSettingModeEnum.custom,
              children: chunkSettingMode === ChunkSettingModeEnum.custom && (
                <Box data-testid="dataset-detail-form-collection-chunk-form-box-12">
                  <Box data-testid="dataset-detail-form-collection-chunk-form-box-13">
                    <RadioGroup<DataChunkSplitModeEnum>
                      list={[
                        {
                          title: t('dataset:paragraph_split'),
                          value: DataChunkSplitModeEnum.paragraph,
                          tooltip: t('dataset:paragraph_split_tip')
                        },
                        {
                          title: t('dataset:split_chunk_size'),
                          value: DataChunkSplitModeEnum.size
                        },
                        {
                          title: t('dataset:split_chunk_char'),
                          value: DataChunkSplitModeEnum.char,
                          tooltip: t('dataset:custom_split_sign_tip')
                        }
                      ]}
                      value={chunkSplitMode}
                      onChange={(e) => {
                        setValue('chunkSplitMode', e);
                      }}
                      fontSize={'md'}
                    />

                    {chunkSplitMode === DataChunkSplitModeEnum.paragraph && (
                      <>
                        <Box
                          mt={3}
                          fontSize={'sm'}
                          data-testid="dataset-detail-form-collection-chunk-form-box-14"
                        >
                          <Box
                            mb={1}
                            data-testid="dataset-detail-form-collection-chunk-form-box-15"
                          >
                            {t('dataset:llm_paragraph_mode')}
                          </Box>
                          <MySelect<ParagraphChunkAIModeEnum>
                            size={'sm'}
                            bg={'myGray.50'}
                            value={paragraphChunkAIMode}
                            onChange={(e) => {
                              setValue('paragraphChunkAIMode', e);
                            }}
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
                          />
                        </Box>
                        <Box
                          mt={2}
                          fontSize={'sm'}
                          data-testid="dataset-detail-form-collection-chunk-form-box-16"
                        >
                          <Box
                            mb={1}
                            data-testid="dataset-detail-form-collection-chunk-form-box-17"
                          >
                            {t('dataset:paragraph_max_deep')}
                          </Box>
                          <MyNumberInput
                            size={'sm'}
                            bg={'myGray.50'}
                            register={register}
                            name={'paragraphChunkDeep'}
                            min={1}
                            max={8}
                            step={1}
                            h={'32px'}
                            data-testid="dataset-detail-form-collection-chunk-form-num-input-2"
                          />
                        </Box>
                        <Box
                          mt={2}
                          fontSize={'sm'}
                          data-testid="dataset-detail-form-collection-chunk-form-box-18"
                        >
                          <Box
                            mb={1}
                            data-testid="dataset-detail-form-collection-chunk-form-box-19"
                          >
                            {t('dataset:max_chunk_size')}
                          </Box>
                          <Box
                            css={{
                              '& > span': {
                                display: 'block'
                              }
                            }}
                            data-testid="dataset-detail-form-collection-chunk-form-box-20"
                          >
                            <MyTooltip
                              label={t('common:core.dataset.import.Chunk Range', {
                                min: minChunkSizeValue,
                                max: maxChunkSize
                              })}
                              data-testid="dataset-detail-form-collection-chunk-form-tooltip-7"
                            >
                              <MyNumberInput
                                register={register}
                                name={'chunkSize'}
                                min={minChunkSizeValue}
                                max={maxChunkSize}
                                size={'sm'}
                                step={100}
                                data-testid="dataset-detail-form-collection-chunk-form-num-input-3"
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
                        data-testid="dataset-detail-form-collection-chunk-form-box-21"
                      >
                        <Box data-testid="dataset-detail-form-collection-chunk-form-box-22">
                          {t('dataset:chunk_size')}
                        </Box>
                        <Box
                          css={{
                            '& > span': {
                              display: 'block'
                            }
                          }}
                          data-testid="dataset-detail-form-collection-chunk-form-box-23"
                        >
                          <MyTooltip
                            label={t('common:core.dataset.import.Chunk Range', {
                              min: minChunkSizeValue,
                              max: maxChunkSize
                            })}
                            data-testid="dataset-detail-form-collection-chunk-form-tooltip-8"
                          >
                            <MyNumberInput
                              register={register}
                              name={'chunkSize'}
                              min={minChunkSizeValue}
                              max={maxChunkSize}
                              size={'sm'}
                              step={100}
                              data-testid="dataset-detail-form-collection-chunk-form-num-input-4"
                            />
                          </MyTooltip>
                        </Box>
                      </Box>
                    )}

                    {chunkSplitMode === DataChunkSplitModeEnum.char && (
                      <Box
                        mt={3}
                        fontSize={'sm'}
                        data-testid="dataset-detail-form-collection-chunk-form-box-24"
                      >
                        <Box mb={1} data-testid="dataset-detail-form-collection-chunk-form-box-25">
                          {t('dataset:custom_split_char')}
                        </Box>
                        <HStack data-testid="dataset-detail-form-collection-chunk-form-hstack-7">
                          <Box
                            flex={'1 0 0'}
                            data-testid="dataset-detail-form-collection-chunk-form-box-26"
                          >
                            <MySelect<string>
                              list={customSplitList}
                              size={'sm'}
                              bg={'myGray.50'}
                              value={customListSelectValue}
                              h={'32px'}
                              onChange={(val) => {
                                if (val === 'Other') {
                                  setValue('chunkSplitter', '');
                                } else {
                                  setValue('chunkSplitter', val);
                                }
                                setCustomListSelectValue(val);
                              }}
                            />
                          </Box>
                          {customListSelectValue === 'Other' && (
                            <Input
                              flex={'1 0 0'}
                              h={'32px'}
                              size={'sm'}
                              bg={'myGray.50'}
                              placeholder="\n;======;==SPLIT=="
                              {...register('chunkSplitter')}
                              data-testid="dataset-detail-form-collection-chunk-form-input-el-1"
                            />
                          )}
                        </HStack>
                      </Box>
                    )}
                  </Box>

                  {trainingType === DatasetCollectionDataProcessModeEnum.chunk && (
                    <Box
                      fontSize={'sm'}
                      mt={2}
                      data-testid="dataset-detail-form-collection-chunk-form-box-27"
                    >
                      <Flex
                        alignItems={'center'}
                        data-testid="dataset-detail-form-collection-chunk-form-flex-1"
                      >
                        <Box data-testid="dataset-detail-form-collection-chunk-form-box-28">
                          {t('dataset:index_size')}
                        </Box>
                        <QuestionTip
                          label={t('dataset:index_size_tips')}
                          data-testid="dataset-detail-form-collection-chunk-form-question-tip-6"
                        />
                      </Flex>
                      <Box data-testid="dataset-detail-form-collection-chunk-form-box-29">
                        <MySelect<number>
                          bg={'myGray.50'}
                          list={indexSizeSeletorList}
                          value={indexSize}
                          onChange={(val) => {
                            setValue('indexSize', val);
                          }}
                        />
                      </Box>
                    </Box>
                  )}

                  {showQAPromptInput && (
                    <Box mt={2} data-testid="dataset-detail-form-collection-chunk-form-box-30">
                      <Box data-testid="dataset-detail-form-collection-chunk-form-box-31">
                        {t('common:core.dataset.collection.QA Prompt')}
                      </Box>
                      <Box
                        position={'relative'}
                        py={2}
                        px={3}
                        bg={'myGray.50'}
                        fontSize={'xs'}
                        whiteSpace={'pre-wrap'}
                        border={'1px'}
                        borderColor={'borderColor.base'}
                        borderRadius={'md'}
                        maxH={'140px'}
                        overflow={'auto'}
                        _hover={{
                          '& .mask': {
                            display: 'block'
                          }
                        }}
                        data-testid="dataset-detail-form-collection-chunk-form-box-32"
                      >
                        {qaPrompt}

                        <Box
                          display={'none'}
                          className="mask"
                          position={'absolute'}
                          top={0}
                          right={0}
                          bottom={0}
                          left={0}
                          background={
                            'linear-gradient(182deg, rgba(255, 255, 255, 0.00) 1.76%, #FFF 84.07%)'
                          }
                          data-testid="dataset-detail-form-collection-chunk-form-box-33"
                        >
                          <Button
                            size="xs"
                            variant={'whiteBase'}
                            leftIcon={
                              <MyIcon
                                name={'edit'}
                                w={'13px'}
                                data-testid="dataset-detail-form-collection-chunk-form-icon-4"
                              />
                            }
                            color={'black'}
                            position={'absolute'}
                            right={2}
                            bottom={2}
                            onClick={onOpenCustomPrompt}
                            data-testid="dataset-detail-form-collection-chunk-form-open-custom-prompt"
                          >
                            {t('common:core.dataset.import.Custom prompt')}
                          </Button>
                        </Box>
                      </Box>
                    </Box>
                  )}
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
          onChange={(e) => {
            setValue('chunkSettingMode', e);
          }}
        />
      </Box>
      {isOpenCustomPrompt && (
        <PromptTextarea
          defaultValue={qaPrompt}
          onChange={(e) => {
            setValue('qaPrompt', e);
          }}
          onClose={onCloseCustomPrompt}
          data-testid="dataset-detail-form-collection-chunk-form-prompttextarea-el-"
        />
      )}

      {/* Config Prompt Modal */}
      {isOpenConfigPrompt && (
        <ConfigPromptModal
          isOpen={isOpenConfigPrompt}
          onClose={onCloseConfigPrompt}
          defaultValue={
            currentPromptType === 'autoIndexes'
              ? getValues('autoIndexesPrompt')
              : currentPromptType === 'hypeIndexes'
                ? getValues('hypeIndexPrompt')
                : currentPromptType === 'imageIndex'
                  ? getValues('imageIndexPrompt')
                  : ''
          }
          onConfirm={handleSavePrompt}
          data-testid="dataset-detail-form-collection-chunk-form-configpromptmodal-"
        />
      )}
    </>
  );
};

export default CollectionChunkForm;
