import React, { useMemo, useState } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import {
  Box,
  type BoxProps,
  Button,
  Flex,
  HStack,
  ModalBody,
  ModalFooter,
  Switch,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Table,
  type FlexProps,
  Input
} from '@chakra-ui/react';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import type { SettingAIDataType } from '@fastgpt/global/core/app/type';
import { getDocPath } from '@/web/common/system/doc';
import AIModelSelector from '@/components/Select/AIModelSelector';
import { type LLMModelItemType } from '@fastgpt/global/core/ai/model.schema';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import PriceTiersLabel from '../PriceTiersLabel';
import { getWebLLMModel } from '@/web/common/system/utils';
import MyIcon from '@fastgpt/web/components/common/Icon';
import dynamic from 'next/dynamic';
import InputSlider from '@fastgpt/web/components/common/MySlider/InputSlider';
import MySelect from '@fastgpt/web/components/common/MySelect';
import JsonEditor from '@fastgpt/web/components/common/Textarea/JsonEditor';
import { getLLMSupportParams } from '@fastgpt/global/core/ai/llm/utils';

const ModelPriceModal = dynamic(() =>
  import('@/components/core/ai/ModelTable').then((mod) => mod.ModelPriceModal)
);

const FlexItemStyles: FlexProps = {
  mt: 4,
  alignItems: 'center',
  h: '35px'
};
const LabelStyles: BoxProps = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  fontSize: 'sm',
  color: 'myGray.900',
  width: '9rem',
  mr: 5
};

export type AIChatSettingsModalProps = {
  showMaxToken?: boolean;
  showTemperature?: boolean;
  showTopP?: boolean;
  showStopSign?: boolean;
  showResponseFormat?: boolean;
  showReasoning?: boolean;
};

const AIChatSettingsModal = ({
  onClose,
  onSuccess,
  defaultData,
  llmModels = [],
  showMaxToken = true,
  showTemperature = true,
  showTopP = true,
  showStopSign = true,
  showResponseFormat = true,
  showReasoning = true
}: AIChatSettingsModalProps & {
  onClose: () => void;
  onSuccess: (e: SettingAIDataType) => void;
  defaultData: SettingAIDataType;
  llmModels: LLMModelItemType[];
}) => {
  const { t } = useTranslation();
  const [refresh, setRefresh] = useState(false);
  const { feConfigs } = useSystemStore();

  const { handleSubmit, getValues, setValue, watch, register } = useForm({
    defaultValues: defaultData
  });
  const modelId = watch(NodeInputKeyEnum.aiModelId);
  const reasoning = watch(NodeInputKeyEnum.aiChatReasoning);
  const showResponseAnswerText = watch(NodeInputKeyEnum.aiChatIsResponseText) !== undefined;
  const showVisionSwitch = watch(NodeInputKeyEnum.aiChatVision) !== undefined;
  const showMaxHistoriesSlider = watch('maxHistories') !== undefined;

  const maxToken = watch('maxToken');
  const temperature = watch('temperature');
  const useVision = watch('aiChatVision');

  const data = useMemo(() => {
    const modelData = getWebLLMModel(modelId);
    const support = getLLMSupportParams(modelData);

    return {
      selectedModel: modelData,
      supportParams: support
    };
  }, [modelId]);
  const selectedModel = data.selectedModel;
  const supportParams = data.supportParams;

  const topP = watch(NodeInputKeyEnum.aiChatTopP);
  const stopSign = watch(NodeInputKeyEnum.aiChatStopSign);
  const responseFormat = watch(NodeInputKeyEnum.aiChatResponseFormat);
  const jsonSchema = watch(NodeInputKeyEnum.aiChatJsonSchema);

  const tokenLimit = useMemo(() => {
    return selectedModel?.maxResponse || 4096;
  }, [selectedModel?.maxResponse]);

  const onChangeModel = (e: string) => {
    setValue(NodeInputKeyEnum.aiModelId, e);

    // update max tokens
    const modelData = getWebLLMModel(e);
    if (modelData) {
      setValue('maxToken', modelData.maxResponse / 2);
      // auto-disable reasoning when switching to a model that doesn't support it
      if (!modelData.reasoning) {
        setValue(NodeInputKeyEnum.aiChatReasoning, false);
      } else {
        setValue(NodeInputKeyEnum.aiChatReasoning, true);
      }
    }

    setRefresh(!refresh);
  };

  return (
    <MyModal
      isOpen
      iconSrc="/imgs/workflow/AI.png"
      onClose={onClose}
      title={
        <HStack data-testid="core-ai-aisetting-modal-index-hstack-1">
          <Box data-testid="core-ai-aisetting-modal-index-box-1">{t('app:ai_settings')}</Box>
          {feConfigs?.docUrl && (
            <MyIcon
              name="book"
              color={'primary.600'}
              w={'1rem'}
              cursor={'pointer'}
              onClick={() => {
                window.open(getDocPath('/docs/introduction/guide/course/ai_settings/'), '_blank');
              }}
              data-testid="core-ai-aisetting-modal-index-book-icon"
            />
          )}
        </HStack>
      }
      w={'500px'}
    >
      <ModalBody
        overflowY={'auto'}
        overflowX={'hidden'}
        data-testid="core-ai-aisetting-modal-index-modal-body-1"
      >
        <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-1">
          <Box {...LabelStyles} w={'5rem'} data-testid="core-ai-aisetting-modal-index-box-2">
            {t('common:core.ai.Model')}
          </Box>
          <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-3">
            <AIModelSelector
              width={'100%'}
              value={modelId}
              list={llmModels.map((item) => ({
                value: item.id,
                label: item.name
              }))}
              onChange={onChangeModel}
              data-testid="core-ai-aisetting-modal-index-model-selector-1"
            />
          </Box>
        </Flex>

        <TableContainer
          my={4}
          bg={'primary.50'}
          borderRadius={'lg'}
          borderWidth={'1px'}
          borderColor={'primary.1'}
          data-testid="core-ai-aisetting-modal-index-table-container-1"
        >
          <Table
            fontSize={'xs'}
            overflow={'overlay'}
            data-testid="core-ai-aisetting-modal-index-table-1"
          >
            <Thead data-testid="core-ai-aisetting-modal-index-thead-1">
              <Tr
                bg={'transparent !important'}
                color={'myGray.600'}
                data-testid="core-ai-aisetting-modal-index-tr-1"
              >
                <Th fontSize={'mini'} pb={2} data-testid="core-ai-aisetting-modal-index-th-1">
                  <HStack spacing={1} data-testid="core-ai-aisetting-modal-index-hstack-2">
                    <Box data-testid="core-ai-aisetting-modal-index-box-4">
                      {' '}
                      {t('app:ai_point_price')}
                    </Box>
                    <ModelPriceModal data-testid="core-ai-aisetting-modal-index-modelpricemodal-modal-1">
                      {({ onOpen }) => (
                        <QuestionTip
                          label={t('app:look_ai_point_price')}
                          pointerEvents={'auto'}
                          onClick={onOpen}
                          data-testid="core-ai-aisetting-modal-index-question-tip-1"
                        />
                      )}
                    </ModelPriceModal>
                  </HStack>
                </Th>
                <Th fontSize={'mini'} pb={2} data-testid="core-ai-aisetting-modal-index-th-2">
                  {t('common:core.ai.Max context')}
                </Th>
                <Th fontSize={'mini'} pb={2} data-testid="core-ai-aisetting-modal-index-th-3">
                  <HStack spacing={1} data-testid="core-ai-aisetting-modal-index-hstack-3">
                    <Box data-testid="core-ai-aisetting-modal-index-box-5">
                      {t('common:core.ai.Support tool')}
                    </Box>
                    <QuestionTip
                      label={t('common:core.module.template.AI support tool tip')}
                      data-testid="core-ai-aisetting-modal-index-question-tip-2"
                    />
                  </HStack>
                </Th>
              </Tr>
            </Thead>
            <Tbody data-testid="core-ai-aisetting-modal-index-tbody-1">
              <Tr color={'myGray.900'} data-testid="core-ai-aisetting-modal-index-tr-2">
                <Td pt={0} pb={2} data-testid="core-ai-aisetting-modal-index-td-1">
                  {!!selectedModel && (
                    <PriceTiersLabel
                      config={selectedModel}
                      unitLabel={t('common:support.wallet.subscription.point') + ' / 1K Tokens'}
                      data-testid="core-ai-aisetting-modal-index-pricetierslabel-label-1"
                    />
                  )}
                </Td>

                <Td pt={0} pb={2} data-testid="core-ai-aisetting-modal-index-td-2">
                  {Math.round((selectedModel?.maxContext || 4096) / 1000)}K
                </Td>
                <Td pt={0} pb={2} data-testid="core-ai-aisetting-modal-index-td-3">
                  {selectedModel?.toolChoice || selectedModel?.functionCall
                    ? t('common:support')
                    : t('common:not_support')}
                </Td>
              </Tr>
            </Tbody>
          </Table>
        </TableContainer>

        {showMaxHistoriesSlider && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-2">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-6">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-3">
                <Box data-testid="core-ai-aisetting-modal-index-box-7">
                  {t('app:max_histories_number')}
                </Box>
                <QuestionTip
                  label={t('app:max_histories_number_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-3"
                />
              </Flex>
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-8">
              <InputSlider
                min={0}
                max={30}
                step={1}
                value={getValues('maxHistories') ?? 6}
                onChange={(e) => {
                  setValue('maxHistories', e);
                  setRefresh(!refresh);
                }}
                data-testid="core-ai-aisetting-modal-index-inputslider-input-1"
              />
            </Box>
          </Flex>
        )}
        {showMaxToken && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-4">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-9">
              <Box data-testid="core-ai-aisetting-modal-index-box-10">{t('app:max_tokens')}</Box>
              <Switch
                isChecked={maxToken !== undefined}
                size={'sm'}
                onChange={(e) => {
                  setValue('maxToken', e.target.checked ? tokenLimit / 2 : undefined);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-1"
              />
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-11">
              <InputSlider
                min={0}
                max={tokenLimit}
                step={200}
                isDisabled={maxToken === undefined}
                value={maxToken}
                onChange={(val) => {
                  setValue(NodeInputKeyEnum.aiChatMaxToken, val);
                  setRefresh(!refresh);
                }}
                data-testid="core-ai-aisetting-modal-index-inputslider-input-2"
              />
            </Box>
          </Flex>
        )}
        {supportParams.temperature && showTemperature && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-5">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-12">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-6">
                {t('app:temperature')}
                <QuestionTip
                  label={t('app:temperature_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-4"
                />
              </Flex>
              <Switch
                isChecked={temperature !== undefined}
                size={'sm'}
                onChange={(e) => {
                  setValue('temperature', e.target.checked ? 0 : undefined);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-2"
              />
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-13">
              <InputSlider
                min={0}
                max={10}
                step={1}
                value={temperature}
                isDisabled={temperature === undefined}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatTemperature, e);
                  setRefresh(!refresh);
                }}
                data-testid="core-ai-aisetting-modal-index-inputslider-input-3"
              />
            </Box>
          </Flex>
        )}
        {supportParams.topP && showTopP && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-7">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-14">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-8">
                <Box mr={0.5} data-testid="core-ai-aisetting-modal-index-box-15">
                  Top_p
                </Box>
                <QuestionTip
                  label={t('app:show_top_p_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-5"
                />
              </Flex>
              <Switch
                isChecked={topP !== undefined}
                size={'sm'}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatTopP, e.target.checked ? 1 : undefined);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-3"
              />
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-16">
              <InputSlider
                min={0}
                max={1}
                step={0.1}
                value={topP}
                isDisabled={topP === undefined}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatTopP, e);
                  setRefresh(!refresh);
                }}
                data-testid="core-ai-aisetting-modal-index-inputslider-input-4"
              />
            </Box>
          </Flex>
        )}
        {showStopSign && supportParams.stop && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-9">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-17">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-10">
                <Box mr={0.5} data-testid="core-ai-aisetting-modal-index-box-18">
                  {t('app:stop_sign')}
                </Box>
              </Flex>
              <Switch
                isChecked={stopSign !== undefined}
                size={'sm'}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatStopSign, e.target.checked ? '' : undefined);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-4"
              />
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-19">
              <Input
                isDisabled={stopSign === undefined}
                size={'sm'}
                {...register(NodeInputKeyEnum.aiChatStopSign)}
                placeholder={t('app:stop_sign_placeholder')}
                bg={'myGray.25'}
                data-testid="core-ai-aisetting-modal-index-input-el-1"
              />
            </Box>
          </Flex>
        )}
        {showResponseFormat && supportParams.responseFormat && (
          <Flex {...FlexItemStyles} data-testid="core-ai-aisetting-modal-index-flex-11">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-20">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-12">
                {t('app:response_format')}
              </Flex>
              <Switch
                isChecked={responseFormat !== undefined}
                size={'sm'}
                onChange={(e) => {
                  setValue(
                    NodeInputKeyEnum.aiChatResponseFormat,
                    e.target.checked ? selectedModel?.responseFormatList?.[0] : undefined
                  );
                }}
                data-testid="core-ai-aisetting-modal-index-switch-5"
              />
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-21">
              <MySelect<string>
                isDisabled={responseFormat === undefined}
                size={'sm'}
                bg={'myGray.25'}
                list={
                  selectedModel?.responseFormatList?.map((item) => ({
                    value: item,
                    label: item
                  })) ?? []
                }
                value={responseFormat}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatResponseFormat, e);
                }}
              />
            </Box>
          </Flex>
        )}
        {/* Json schema */}
        {showResponseFormat && responseFormat === 'json_schema' && (
          <Flex {...FlexItemStyles} h="auto" data-testid="core-ai-aisetting-modal-index-flex-13">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-22">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-14">
                <Box data-testid="core-ai-aisetting-modal-index-box-23">JSON Schema</Box>
                <QuestionTip
                  label={t('app:json_schema_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-6"
                />
              </Flex>
            </Box>
            <Box flex={'1 0 0'} data-testid="core-ai-aisetting-modal-index-box-24">
              <JsonEditor
                value={jsonSchema || ''}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatJsonSchema, e);
                }}
                bg={'myGray.25'}
                data-testid="core-ai-aisetting-modal-index-jsoneditor-editor-1"
              />
            </Box>
          </Flex>
        )}
        {supportParams.reasoning && showReasoning && (
          <Flex {...FlexItemStyles} h={'25px'} data-testid="core-ai-aisetting-modal-index-flex-15">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-25">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-16">
                {t('app:hide_ai_thinking')}
              </Flex>
              <Switch
                isChecked={reasoning === false}
                size={'sm'}
                onChange={(e) => {
                  setValue(NodeInputKeyEnum.aiChatReasoning, !e.target.checked);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-6"
              />
            </Box>
          </Flex>
        )}
        {showVisionSwitch && (
          <Flex {...FlexItemStyles} h={'25px'} data-testid="core-ai-aisetting-modal-index-flex-17">
            <Box
              {...LabelStyles}
              w={supportParams.vision ? '9rem' : 'auto'}
              data-testid="core-ai-aisetting-modal-index-box-26"
            >
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-18">
                {t('app:llm_use_vision')}
                <QuestionTip
                  ml={1}
                  label={t('app:llm_use_vision_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-7"
                ></QuestionTip>
              </Flex>
              {supportParams.vision ? (
                <Switch
                  isChecked={useVision}
                  size={'sm'}
                  onChange={(e) => {
                    const value = e.target.checked;
                    setValue(NodeInputKeyEnum.aiChatVision, value);
                  }}
                  data-testid="core-ai-aisetting-modal-index-switch-7"
                />
              ) : (
                <Box
                  ml={3}
                  fontSize={'sm'}
                  color={'myGray.500'}
                  data-testid="core-ai-aisetting-modal-index-box-27"
                >
                  {t('app:llm_not_support_vision')}
                </Box>
              )}
            </Box>
          </Flex>
        )}
        {showResponseAnswerText && (
          <Flex {...FlexItemStyles} h={'25px'} data-testid="core-ai-aisetting-modal-index-flex-19">
            <Box {...LabelStyles} data-testid="core-ai-aisetting-modal-index-box-28">
              <Flex alignItems={'center'} data-testid="core-ai-aisetting-modal-index-flex-20">
                {t('app:stream_response')}
                <QuestionTip
                  ml={1}
                  label={t('app:stream_response_tip')}
                  data-testid="core-ai-aisetting-modal-index-question-tip-8"
                ></QuestionTip>
              </Flex>
              <Switch
                isChecked={getValues(NodeInputKeyEnum.aiChatIsResponseText)}
                size={'sm'}
                onChange={(e) => {
                  const value = e.target.checked;
                  setValue(NodeInputKeyEnum.aiChatIsResponseText, value);
                  setRefresh((state) => !state);
                }}
                data-testid="core-ai-aisetting-modal-index-switch-8"
              />
            </Box>
          </Flex>
        )}
      </ModalBody>
      <ModalFooter data-testid="core-ai-aisetting-modal-index-modal-footer-1">
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="core-ai-aisetting-modal-index-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          ml={4}
          onClick={handleSubmit(onSuccess)}
          data-testid="core-ai-aisetting-modal-index-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default AIChatSettingsModal;
