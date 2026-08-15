import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Flex,
  HStack,
  ModalBody,
  ModalFooter,
  Switch,
  Slider,
  SliderTrack,
  SliderFilledTrack,
  SliderThumb,
  Divider
} from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { DatasetSearchModeEnum, RerankMethodEnum } from '@fastgpt/global/core/dataset/constants';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';

import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import { useUserStore } from '@/web/support/user/useUserStore';
import SelectAiModel from '@/components/Select/AIModelSelector';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import InputSlider from '@fastgpt/web/components/common/MySlider/InputSlider';
import LeftRadio from '@fastgpt/web/components/common/Radio/LeftRadio';
import { type AppDatasetSearchParamsType } from '@fastgpt/global/core/app/type';
import { getEmbeddingModelSelectList } from '@/web/core/app/utils';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import MySelect from '@fastgpt/web/components/common/MySelect';

enum SearchSettingTabEnum {
  searchMode = 'searchMode',
  limit = 'limit',
  queryExtension = 'queryExtension'
}

const DatasetParamsModal = ({
  searchMode = DatasetSearchModeEnum.embedding,
  limit,
  similarity,
  embeddingWeight,
  usingReRank,
  rerankModelId,
  rerankWeight,
  rerankMethod,
  datasetSearchUsingExtensionQuery,
  datasetSearchExtensionModelId,
  datasetSearchExtensionBg,
  collectionFilterMatch,
  embeddingModelId,
  maxTokens,
  hasDatabaseKnowledge = false,
  hasOtherKnowledge = true,
  generateSqlModelId = '',
  datasetVectorModelId,
  showAllEmbeddingModel = false,
  onClose,
  onSuccess
}: AppDatasetSearchParamsType & {
  maxTokens?: number; // limit max tokens
  datasetVectorModelId?: string;
  showAllEmbeddingModel?: boolean;
  onClose: () => void;
  onSuccess: (e: AppDatasetSearchParamsType) => void;
  hasDatabaseKnowledge?: boolean;
  hasOtherKnowledge?: boolean;
}) => {
  const { t } = useTranslation();
  const { reRankModelList, llmModelList, embeddingModelList, defaultModels } = useSystemStore();
  const [refresh, setRefresh] = useState(false);
  const [currentTabType, setCurrentTabType] = useState(SearchSettingTabEnum.searchMode);

  const queryExtensionModelList = useMemo(
    () =>
      llmModelList.map((item) => ({
        value: item.id,
        label: item.name
      })),
    [llmModelList]
  );
  const reRankModelSelectList = useMemo(
    () =>
      reRankModelList.map((item) => ({
        value: item.id,
        label: item.name
      })),
    [reRankModelList]
  );

  const embeddingModelSelectList = useMemo(
    () =>
      getEmbeddingModelSelectList(embeddingModelList, datasetVectorModelId, showAllEmbeddingModel),
    [embeddingModelList, datasetVectorModelId, showAllEmbeddingModel]
  );

  const { register, setValue, getValues, handleSubmit, watch } =
    useForm<AppDatasetSearchParamsType>({
      defaultValues: {
        searchMode,
        embeddingWeight: embeddingWeight || 0.5,
        usingReRank: !!usingReRank,
        rerankModelId: rerankModelId || defaultModels?.rerank?.id,
        rerankWeight: rerankWeight || 0.5,
        rerankMethod: rerankMethod || RerankMethodEnum.content,
        limit,
        similarity,
        datasetSearchUsingExtensionQuery,
        datasetSearchExtensionModelId: datasetSearchExtensionModelId || defaultModels.llm?.id,
        datasetSearchExtensionBg,
        generateSqlModelId: hasDatabaseKnowledge ? generateSqlModelId || defaultModels.llm?.id : '',
        collectionFilterMatch,
        embeddingModelId: embeddingModelId || ''
      }
    });

  const searchModeWatch = watch('searchMode');
  const embeddingWeightWatch = watch('embeddingWeight');
  const embeddingModelWatch = watch('embeddingModelId');
  const fullTextWeightWatch = useMemo(() => {
    const val = 1 - (embeddingWeightWatch || 0.5);
    return Number(val.toFixed(2));
  }, [embeddingWeightWatch]);

  const datasetSearchUsingCfrForm = watch('datasetSearchUsingExtensionQuery');
  const queryExtensionModel = watch('datasetSearchExtensionModelId');

  const usingReRankWatch = watch('usingReRank');
  const reRankModelWatch = watch('rerankModelId');
  const rerankMethodWatch = watch('rerankMethod');
  const rerankWeightWatch = watch('rerankWeight');
  const generateSqlModelWatch = watch('generateSqlModelId');

  const showSimilarity = useMemo(() => {
    if (similarity === undefined) return false;
    if (usingReRankWatch) return true;
    if (searchModeWatch === DatasetSearchModeEnum.embedding) return true;
    return false;
  }, [searchModeWatch, similarity, usingReRankWatch]);

  const showReRank = useMemo(() => {
    return usingReRank !== undefined && reRankModelList.length > 0;
  }, [reRankModelList.length, usingReRank]);

  useEffect(() => {
    if (datasetSearchUsingCfrForm) {
      !queryExtensionModel &&
        setValue(NodeInputKeyEnum.datasetSearchExtensionModelId, defaultModels.llm?.id);
    } else {
      setValue(NodeInputKeyEnum.datasetSearchExtensionModelId, '');
    }
  }, [
    queryExtensionModelList,
    datasetSearchUsingCfrForm,
    defaultModels.llm?.id,
    queryExtensionModel,
    setValue
  ]);

  useEffect(() => {
    // 变量引用场景展示全部：不做清空/联动，保留用户已选值
    if (showAllEmbeddingModel) return;
    if (!datasetVectorModelId) {
      setValue(NodeInputKeyEnum.datasetSearchEmbeddingModelId, '');
      return;
    }
    // 选项列表未加载完成时不做校验，避免异步数据导致已保存的微调模型被误清空
    if (embeddingModelSelectList.length === 0) return;

    const current = getValues(NodeInputKeyEnum.datasetSearchEmbeddingModelId);
    // 当前值为空，联动设置为知识库向量模型
    if (!current) {
      setValue(NodeInputKeyEnum.datasetSearchEmbeddingModelId, datasetVectorModelId);
      return;
    }
    // 当前值有值时，校验是否在有效选项中；若无效则回退为当前知识库向量模型
    const validIds = new Set(embeddingModelSelectList.map((m) => m.value));
    if (!validIds.has(current)) {
      setValue(NodeInputKeyEnum.datasetSearchEmbeddingModelId, datasetVectorModelId);
    }
  }, [datasetVectorModelId, embeddingModelSelectList, getValues, setValue, showAllEmbeddingModel]);

  // 保证只有 80 左右个刻度。
  const maxTokenStep = useMemo(() => {
    if (!maxTokens || maxTokens < 8000) return 80;
    return Math.ceil(maxTokens / 80 / 100) * 100;
  }, [maxTokens]);

  const showModelTitle = useMemo(
    () => hasDatabaseKnowledge && hasOtherKnowledge,
    [hasDatabaseKnowledge, hasOtherKnowledge]
  );

  // 包含数据库检索模型选择器，generateSqlModelWatch 需在依赖中以确保切换模型后 UI 响应更新
  const renderHeader = useMemo(
    () => (
      <>
        {showModelTitle && (
          <HStack
            fontSize={'md'}
            alignItems={'center'}
            fontWeight={'medium'}
            mb={4}
            data-testid="core-app-dataset-params-modal-hstack-1"
          >
            <Box
              w={'3px'}
              h={'14px'}
              borderRadius={'13px'}
              bg={'primary.600'}
              data-testid="core-app-dataset-params-modal-box-1"
            />
            <Box
              color="myGray.900"
              fontSize="16px"
              fontWeight="500"
              data-testid="core-app-dataset-params-modal-box-2"
            >
              {t('common:core.app.workflow.search_knowledge.database')}
            </Box>
          </HStack>
        )}
        {hasDatabaseKnowledge && (
          <Flex mb={2} alignItems={'center'} data-testid="core-app-dataset-params-modal-flex-1">
            <FormLabel data-testid="core-app-dataset-params-modal-form-label-1">
              {t('common:search_model')}
              <QuestionTip
                ml={0.5}
                label={
                  <>
                    {t('common:search_model_desc')}
                    <br />
                    {t('common:search_model_tip')}
                  </>
                }
                data-testid="core-app-dataset-params-modal-question-tip-1"
              />
            </FormLabel>
            <Box flex={['1 0 0', '0 0 380px']} data-testid="core-app-dataset-params-modal-box-3">
              <SelectAiModel
                value={generateSqlModelWatch}
                flex={1}
                width={'100%'}
                ml={2}
                list={queryExtensionModelList}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.generateSqlModelId, e);
                }}
                data-testid="core-app-dataset-params-modal-selectaimodel-select-1"
              />
            </Box>
          </Flex>
        )}
        {showModelTitle && (
          <>
            <Divider mt={6} mb={6} data-testid="core-app-dataset-params-modal-divider-1" />
            <HStack
              fontSize={'md'}
              alignItems={'center'}
              fontWeight={'medium'}
              mb={4}
              data-testid="core-app-dataset-params-modal-hstack-2"
            >
              <Box
                w={'3px'}
                h={'14px'}
                borderRadius={'13px'}
                bg={'primary.600'}
                data-testid="core-app-dataset-params-modal-box-4"
              />
              <Box
                color="myGray.900"
                fontSize="16px"
                fontWeight="500"
                data-testid="core-app-dataset-params-modal-box-5"
              >
                {t('common:other_knowledge_base')}
              </Box>
            </HStack>
          </>
        )}
      </>
    ),
    [
      queryExtensionModelList,
      showModelTitle,
      t,
      hasDatabaseKnowledge,
      generateSqlModelWatch,
      setValue
    ]
  );

  const embeddingModelFormItem = useMemo(
    () => (
      <HStack mb={3} data-testid="core-app-dataset-params-modal-hstack-3">
        <HStack
          spacing={1}
          flex={'0 0 100px'}
          color={'myGray.700'}
          data-testid="core-app-dataset-params-modal-hstack-4"
        >
          <Box fontSize={'sm'} data-testid="core-app-dataset-params-modal-box-6">
            {t('common:core.ai.model.Vector Model')}
          </Box>
          <QuestionTip
            label={t('app:smart_customer_service_embedding_model_tip')}
            data-testid="core-app-dataset-params-modal-question-tip-2"
          />
        </HStack>
        <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-7">
          <SelectAiModel
            bg={'myGray.50'}
            h={'36px'}
            value={embeddingModelWatch}
            list={embeddingModelSelectList}
            placeholder={
              !datasetVectorModelId && !showAllEmbeddingModel
                ? t('app:smart_customer_service_embedding_model_placeholder')
                : undefined
            }
            onChange={(val) => {
              setValue(NodeInputKeyEnum.datasetSearchEmbeddingModelId, val);
            }}
            data-testid="core-app-dataset-params-modal-selectaimodel-select-2"
          />
        </Box>
      </HStack>
    ),
    [
      datasetVectorModelId,
      embeddingModelWatch,
      embeddingModelSelectList,
      setValue,
      t,
      showAllEmbeddingModel
    ]
  );

  return (
    <MyModal
      isOpen={true}
      onClose={onClose}
      title={t('common:core.dataset.search.Dataset Search Params')}
      w={['90vw', '550px']}
      data-testid="core-app-dataset-params-modal-modal-1"
    >
      <ModalBody
        flex={'auto'}
        overflow={'auto'}
        px={[4, 10]}
        data-testid="core-app-dataset-params-modal-modal-body-1"
      >
        {renderHeader}
        {hasOtherKnowledge && (
          <>
            <LightRowTabs<SearchSettingTabEnum>
              width={'100%'}
              mb={3}
              list={[
                {
                  icon: 'common/setting',
                  label: t('common:core.dataset.search.search mode'),
                  value: SearchSettingTabEnum.searchMode
                },
                {
                  icon: 'core/dataset/searchfilter',
                  label: t('common:core.dataset.search.Filter'),
                  value: SearchSettingTabEnum.limit
                },
                {
                  label: t('common:core.module.template.Query extension'),
                  value: SearchSettingTabEnum.queryExtension,
                  icon: 'core/dataset/questionExtension'
                }
              ]}
              inlineStyles={{
                borderBottomColor: 'myGray.200',
                borderBottom: '1px solid'
              }}
              value={currentTabType}
              onChange={setCurrentTabType}
            />
            {currentTabType === SearchSettingTabEnum.searchMode && (
              <Box mt={3} data-testid="core-app-dataset-params-modal-box-8">
                <LeftRadio<`${DatasetSearchModeEnum}`>
                  py={2.5}
                  gridGap={4}
                  list={[
                    {
                      title: t('common:core.dataset.search.mode.embedding'),
                      desc: t('common:core.dataset.search.mode.embedding desc'),
                      value: DatasetSearchModeEnum.embedding,
                      children:
                        searchModeWatch === DatasetSearchModeEnum.embedding &&
                        embeddingModelFormItem
                    },
                    {
                      title: t('common:core.dataset.search.mode.fullTextRecall'),
                      desc: t('common:core.dataset.search.mode.fullTextRecall desc'),
                      value: DatasetSearchModeEnum.fullTextRecall
                    },
                    {
                      title: t('common:core.dataset.search.mode.mixedRecall'),
                      desc: t('common:core.dataset.search.mode.mixedRecall desc'),
                      value: DatasetSearchModeEnum.mixedRecall,
                      children: searchModeWatch === DatasetSearchModeEnum.mixedRecall && (
                        <Box mt={3} data-testid="core-app-dataset-params-modal-box-9">
                          {embeddingModelFormItem}
                          <HStack
                            justifyContent={'space-between'}
                            data-testid="core-app-dataset-params-modal-hstack-5"
                          >
                            <Flex
                              alignItems={'center'}
                              data-testid="core-app-dataset-params-modal-flex-2"
                            >
                              <Box
                                fontSize={'sm'}
                                color={'myGray.900'}
                                data-testid="core-app-dataset-params-modal-box-10"
                              >
                                {t('common:core.dataset.search.mode.embedding')}
                              </Box>
                              <Box
                                ml={1}
                                fontSize={'xs'}
                                color={'myGray.500'}
                                data-testid="core-app-dataset-params-modal-box-11"
                              >
                                {embeddingWeightWatch}
                              </Box>
                            </Flex>
                            <Flex
                              alignItems={'center'}
                              data-testid="core-app-dataset-params-modal-flex-3"
                            >
                              <Box
                                fontSize={'sm'}
                                color={'myGray.900'}
                                data-testid="core-app-dataset-params-modal-box-12"
                              >
                                {t('common:core.dataset.search.score.fullText')}
                              </Box>
                              <Box
                                ml={1}
                                fontSize={'xs'}
                                color={'myGray.500'}
                                data-testid="core-app-dataset-params-modal-box-13"
                              >
                                {fullTextWeightWatch}
                              </Box>
                            </Flex>
                          </HStack>
                          <Slider
                            defaultValue={embeddingWeightWatch}
                            min={0.1}
                            max={0.9}
                            step={0.01}
                            onChange={(e) => {
                              setValue('embeddingWeight', Number(e.toFixed(2)));
                            }}
                            data-testid="core-app-dataset-params-modal-slider-1"
                          >
                            <SliderTrack
                              bg={'#F9518E'}
                              data-testid="core-app-dataset-params-modal-slidertrack-el-1"
                            >
                              <SliderFilledTrack
                                bg={'#3370FF'}
                                data-testid="core-app-dataset-params-modal-sliderfilledtrack-el-1"
                              />
                            </SliderTrack>
                            <SliderThumb
                              boxShadow={'none'}
                              bg={'none'}
                              data-testid="core-app-dataset-params-modal-sliderthumb-el-1"
                            >
                              <MyIcon
                                transform={'translateY(10px)'}
                                name={'sliderTag'}
                                w={'1rem'}
                                data-testid="core-app-dataset-params-modal-icon-1"
                              />
                            </SliderThumb>
                          </Slider>
                        </Box>
                      )
                    }
                  ]}
                  value={searchModeWatch}
                  onChange={(e) => {
                    setValue('searchMode', e as DatasetSearchModeEnum);
                  }}
                />
                {/* Rerank */}
                <>
                  <HStack
                    mt={6}
                    justifyContent={'space-between'}
                    data-testid="core-app-dataset-params-modal-hstack-6"
                  >
                    <FormLabel data-testid="core-app-dataset-params-modal-form-label-2">
                      {t('common:core.dataset.search.ReRank')}
                      <QuestionTip
                        ml={0.5}
                        label={t('common:core.dataset.search.ReRank desc')}
                        data-testid="core-app-dataset-params-modal-question-tip-3"
                      />
                    </FormLabel>
                    {!showReRank ? (
                      <Box
                        color={'myGray.500'}
                        fontSize={'sm'}
                        data-testid="core-app-dataset-params-modal-box-14"
                      >
                        {t('common:core.ai.Not deploy rerank model')}
                      </Box>
                    ) : (
                      <Switch
                        {...register('usingReRank')}
                        data-testid="core-app-dataset-params-modal-switch-el-1"
                      />
                    )}
                  </HStack>
                  {usingReRankWatch && (
                    <>
                      {/* 新增的重排方式选择 */}
                      <HStack
                        mt={3}
                        justifyContent={'space-between'}
                        data-testid="core-app-dataset-params-modal-hstack-7"
                      >
                        <Box
                          fontSize={'sm'}
                          flex={'0 0 100px'}
                          color={'myGray.700'}
                          data-testid="core-app-dataset-params-modal-box-15"
                        >
                          {t('common:rerank_method')}
                        </Box>
                        <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-16">
                          <MySelect
                            bg={'myGray.50'}
                            h={'36px'}
                            value={rerankMethodWatch}
                            list={[
                              {
                                label: t('common:rerank_method.q2a'),
                                value: RerankMethodEnum.content,
                                description: t('common:rerank_method_q2a_desc')
                              },
                              {
                                label: t('common:rerank_method.q2q'),
                                value: RerankMethodEnum.question,
                                description: t('common:rerank_method_q2q_desc')
                              }
                            ]}
                            onChange={(val) => {
                              setValue('rerankMethod', val);
                            }}
                            data-testid="core-app-dataset-params-modal-select-1"
                          />
                        </Box>
                      </HStack>
                      <HStack
                        mt={3}
                        justifyContent={'space-between'}
                        data-testid="core-app-dataset-params-modal-hstack-8"
                      >
                        <Box
                          fontSize={'sm'}
                          flex={'0 0 100px'}
                          color={'myGray.700'}
                          data-testid="core-app-dataset-params-modal-box-17"
                        >
                          {t('common:rerank_weight')}
                        </Box>
                        <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-18">
                          <InputSlider
                            min={0.1}
                            max={1}
                            step={0.01}
                            value={rerankWeightWatch}
                            onChange={(val) => {
                              setValue(
                                NodeInputKeyEnum.datasetSearchRerankWeight,
                                Number(val.toFixed(2))
                              );
                            }}
                            data-testid="core-app-dataset-params-modal-inputslider-input-1"
                          />
                        </Box>
                      </HStack>
                      <HStack mt={3} data-testid="core-app-dataset-params-modal-hstack-9">
                        <Box
                          fontSize={'sm'}
                          flex={'0 0 100px'}
                          color={'myGray.700'}
                          data-testid="core-app-dataset-params-modal-box-19"
                        >
                          {t('common:model.type.reRank')}
                        </Box>
                        <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-20">
                          <SelectAiModel
                            bg={'myGray.50'}
                            h={'36px'}
                            value={reRankModelWatch}
                            list={reRankModelSelectList}
                            onChange={(val) => {
                              setValue(NodeInputKeyEnum.datasetSearchRerankModelId, val);
                            }}
                            data-testid="core-app-dataset-params-modal-selectaimodel-select-3"
                          />
                        </Box>
                      </HStack>
                    </>
                  )}
                </>
              </Box>
            )}
            {currentTabType === SearchSettingTabEnum.limit && (
              <Box pt={5} data-testid="core-app-dataset-params-modal-box-21">
                {limit !== undefined && (
                  <Box
                    display={['block', 'flex']}
                    data-testid="core-app-dataset-params-modal-box-22"
                  >
                    <Flex
                      flex={'0 0 120px'}
                      alignItems={'center'}
                      mb={[5, 0]}
                      data-testid="core-app-dataset-params-modal-flex-4"
                    >
                      <FormLabel data-testid="core-app-dataset-params-modal-form-label-3">
                        {t('common:max_quote_tokens')}
                      </FormLabel>
                      <QuestionTip
                        label={t('common:max_quote_tokens_tips')}
                        data-testid="core-app-dataset-params-modal-question-tip-4"
                      />
                    </Flex>
                    <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-23">
                      {maxTokens ? (
                        <InputSlider
                          min={100}
                          max={maxTokens}
                          step={maxTokenStep}
                          value={getValues(NodeInputKeyEnum.datasetMaxTokens) ?? 1000}
                          onChange={(val) => {
                            setValue(NodeInputKeyEnum.datasetMaxTokens, val);
                            setRefresh(!refresh);
                          }}
                          data-testid="core-app-dataset-params-modal-inputslider-input-2"
                        />
                      ) : (
                        <MyNumberInput
                          size={'sm'}
                          min={100}
                          max={1000000}
                          step={100}
                          register={register}
                          name={NodeInputKeyEnum.datasetMaxTokens}
                          data-testid="core-app-dataset-params-modal-num-input-1"
                        />
                      )}
                    </Box>
                  </Box>
                )}
                <Box
                  display={['block', 'flex']}
                  mt={[6, 10]}
                  mb={4}
                  data-testid="core-app-dataset-params-modal-box-24"
                >
                  <Flex
                    flex={'0 0 120px'}
                    alignItems={'center'}
                    mb={[5, 0]}
                    data-testid="core-app-dataset-params-modal-flex-5"
                  >
                    <FormLabel data-testid="core-app-dataset-params-modal-form-label-4">
                      {t('common:min_similarity')}
                    </FormLabel>
                    <QuestionTip
                      label={t('common:min_similarity_tip')}
                      data-testid="core-app-dataset-params-modal-question-tip-5"
                    />
                  </Flex>
                  <Box flex={'1 0 0'} data-testid="core-app-dataset-params-modal-box-25">
                    {showSimilarity ? (
                      <InputSlider
                        min={0}
                        max={1}
                        step={0.01}
                        value={getValues(NodeInputKeyEnum.datasetSimilarity) ?? 0.5}
                        onChange={(val) => {
                          setValue(NodeInputKeyEnum.datasetSimilarity, val);
                          setRefresh(!refresh);
                        }}
                        data-testid="core-app-dataset-params-modal-inputslider-input-3"
                      />
                    ) : (
                      <Box
                        color={'myGray.500'}
                        fontSize={'sm'}
                        data-testid="core-app-dataset-params-modal-box-26"
                      >
                        {t('common:core.dataset.search.No support similarity')}
                      </Box>
                    )}
                  </Box>
                </Box>
              </Box>
            )}
            {currentTabType === SearchSettingTabEnum.queryExtension && (
              <Box data-testid="core-app-dataset-params-modal-box-27">
                <Box
                  transform={'translateY(-5px)'}
                  fontSize={'xs'}
                  color={'myGray.500'}
                  data-testid="core-app-dataset-params-modal-box-28"
                >
                  {t('common:core.dataset.Query extension intro')}
                </Box>
                <Flex
                  mt={3}
                  alignItems={'center'}
                  data-testid="core-app-dataset-params-modal-flex-6"
                >
                  <FormLabel
                    flex={'1 0 0'}
                    data-testid="core-app-dataset-params-modal-form-label-5"
                  >
                    {t('common:core.dataset.search.Using query extension')}
                  </FormLabel>
                  <Switch
                    {...register('datasetSearchUsingExtensionQuery')}
                    data-testid="core-app-dataset-params-modal-switch-el-2"
                  />
                </Flex>
                {datasetSearchUsingCfrForm === true && (
                  <>
                    <Flex
                      mt={4}
                      alignItems={'center'}
                      data-testid="core-app-dataset-params-modal-flex-7"
                    >
                      <FormLabel
                        flex={['0 0 80px', '1 0 0']}
                        data-testid="core-app-dataset-params-modal-form-label-6"
                      >
                        {t('common:core.ai.Model')}
                      </FormLabel>
                      <Box
                        flex={['1 0 0', '0 0 300px']}
                        data-testid="core-app-dataset-params-modal-box-29"
                      >
                        <SelectAiModel
                          width={'100%'}
                          value={queryExtensionModel}
                          list={queryExtensionModelList}
                          onChange={(val: any) => {
                            setValue(NodeInputKeyEnum.datasetSearchExtensionModelId, val);
                          }}
                          data-testid="core-app-dataset-params-modal-selectaimodel-select-4"
                        />
                      </Box>
                    </Flex>
                    <Box mt={3} data-testid="core-app-dataset-params-modal-box-30">
                      <Flex
                        alignItems={'center'}
                        data-testid="core-app-dataset-params-modal-flex-8"
                      >
                        <FormLabel data-testid="core-app-dataset-params-modal-form-label-7">
                          {t('common:core.app.edit.Query extension background prompt')}
                        </FormLabel>
                        <QuestionTip
                          ml={1}
                          label={t('common:core.app.edit.Query extension background tip')}
                          data-testid="core-app-dataset-params-modal-question-tip-6"
                        ></QuestionTip>
                      </Flex>
                      <Box mt={1} data-testid="core-app-dataset-params-modal-box-31">
                        <MyTextarea
                          autoHeight
                          minH={150}
                          maxH={300}
                          placeholder={t('common:core.module.QueryExtension.placeholder')}
                          {...register('datasetSearchExtensionBg')}
                          data-testid="core-app-dataset-params-modal-mytextarea-el-1"
                        />
                      </Box>
                    </Box>
                  </>
                )}
              </Box>
            )}
          </>
        )}
      </ModalBody>
      <ModalFooter data-testid="core-app-dataset-params-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="core-app-dataset-params-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          onClick={() => {
            onClose();
            handleSubmit(onSuccess)();
          }}
          data-testid="core-app-dataset-params-modal-btn-1"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default DatasetParamsModal;
