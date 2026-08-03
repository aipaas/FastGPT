import { Button, Box, Flex, ModalBody, ModalFooter } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import React, { useMemo, useState } from 'react';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { putUpdateDefaultModels } from '@/web/core/ai/config';
import AIModelSelector from '@/components/Select/AIModelSelector';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyModal from '@fastgpt/web/components/common/MyModal';

const labelStyles = {
  fontSize: 'sm',
  color: 'myGray.900',
  mb: 0.5
};

const DefaultModelModal = ({
  onSuccess,
  onClose
}: {
  onSuccess: () => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const {
    defaultModels,
    llmModelList,
    embeddingModelList,
    ttsModelList,
    sttModelList,
    reRankModelList,
    getVlmModelList,
    feConfigs
  } = useSystemStore();
  const vlmModelList = useMemo(() => getVlmModelList(), [getVlmModelList]);

  const [defaultData, setDefaultData] = useState(defaultModels);

  const { runAsync, loading } = useRequest(putUpdateDefaultModels, {
    onSuccess: () => {
      onSuccess();
      onClose();
    },
    successToast: t('common:update_success')
  });

  return (
    <MyModal
      isOpen
      onClose={onClose}
      title={t('account:default_model_config')}
      iconSrc="modal/edit"
      data-testid="core-ai-model-table-default-model-modal-modal-1"
    >
      <ModalBody data-testid="core-ai-model-table-default-model-modal-modal-body-1">
        <Box data-testid="core-ai-model-table-default-model-modal-box-1">
          <Box {...labelStyles} data-testid="core-ai-model-table-default-model-modal-box-2">
            {t('common:model.type.chat')}
          </Box>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-3">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.llm?.id}
              list={llmModelList
                .filter((item) => item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  llm: llmModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-1"
            />
          </Box>
        </Box>
        <Box mt={4} data-testid="core-ai-model-table-default-model-modal-box-4">
          <Box {...labelStyles} data-testid="core-ai-model-table-default-model-modal-box-5">
            {t('common:model.type.embedding')}
          </Box>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-6">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.embedding?.id}
              list={embeddingModelList
                .filter((item) => !item.isTuned && item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  embedding: embeddingModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-2"
            />
          </Box>
        </Box>
        <Box mt={4} data-testid="core-ai-model-table-default-model-modal-box-7">
          <Box {...labelStyles} data-testid="core-ai-model-table-default-model-modal-box-8">
            {t('common:model.type.tts')}
          </Box>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-9">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.tts?.id}
              list={ttsModelList
                .filter((item) => item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  tts: ttsModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-3"
            />
          </Box>
        </Box>
        <Box mt={4} data-testid="core-ai-model-table-default-model-modal-box-10">
          <Box {...labelStyles} data-testid="core-ai-model-table-default-model-modal-box-11">
            {t('common:model.type.stt')}
          </Box>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-12">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.stt?.id}
              list={sttModelList
                .filter((item) => item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  stt: sttModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-4"
            />
          </Box>
        </Box>
        <Box mt={4} data-testid="core-ai-model-table-default-model-modal-box-13">
          <Box {...labelStyles} data-testid="core-ai-model-table-default-model-modal-box-14">
            {t('common:model.type.reRank')}
          </Box>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-15">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.rerank?.id}
              list={reRankModelList
                .filter((item) => !item.isTuned && item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  rerank: reRankModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-5"
            />
          </Box>
        </Box>
        <MyDivider data-testid="core-ai-model-table-default-model-modal-divider-1" />
        <Box data-testid="core-ai-model-table-default-model-modal-box-16">
          <Flex
            {...labelStyles}
            alignItems={'center'}
            data-testid="core-ai-model-table-default-model-modal-flex-1"
          >
            <Box mr={0.5} data-testid="core-ai-model-table-default-model-modal-box-17">
              {t('common:core.ai.model.Dataset Agent Model')}
            </Box>
            <QuestionTip
              label={t('common:dataset_text_model_tip')}
              data-testid="core-ai-model-table-default-model-modal-question-tip-1"
            />
          </Flex>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-18">
            <AIModelSelector
              bg="myGray.50"
              value={defaultData.datasetTextLLM?.id}
              list={llmModelList
                .filter((item) => item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  datasetTextLLM: llmModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-6"
            />
          </Box>
        </Box>
        <Box data-testid="core-ai-model-table-default-model-modal-box-19">
          <Flex
            mt={4}
            {...labelStyles}
            alignItems={'center'}
            data-testid="core-ai-model-table-default-model-modal-flex-2"
          >
            <Box mr={0.5} data-testid="core-ai-model-table-default-model-modal-box-20">
              {t('account_model:vlm_model')}
            </Box>
            <QuestionTip
              label={t('account_model:vlm_model_tip')}
              data-testid="core-ai-model-table-default-model-modal-question-tip-2"
            />
          </Flex>
          <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-21">
            <AIModelSelector
              bg="myGray.50"
              clearable
              value={defaultData.datasetImageLLM?.id}
              list={vlmModelList
                .filter((item) => item.isShared)
                .map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
              onChange={(e) => {
                setDefaultData((state) => ({
                  ...state,
                  datasetImageLLM: vlmModelList.find((item) => item.id === e)
                }));
              }}
              data-testid="core-ai-model-table-default-model-modal-model-selector-7"
            />
          </Box>
        </Box>
        {feConfigs?.show_evaluation && (
          <Box mt={4} data-testid="core-ai-model-table-default-model-modal-box-22">
            <Flex
              {...labelStyles}
              alignItems={'center'}
              data-testid="core-ai-model-table-default-model-modal-flex-3"
            >
              <Box mr={0.5} data-testid="core-ai-model-table-default-model-modal-box-23">
                {t('account_model:evaluation_model')}
              </Box>
              <QuestionTip
                label={t('account_model:evaluation_model_tip')}
                data-testid="core-ai-model-table-default-model-modal-question-tip-3"
              />
            </Flex>
            <Box flex={1} data-testid="core-ai-model-table-default-model-modal-box-24">
              <AIModelSelector
                bg="myGray.50"
                value={defaultData.evaluation?.id}
                list={llmModelList
                  .filter((item) => item.useInEvaluation && item.isShared)
                  .map((item) => ({
                    value: item.id,
                    label: item.name
                  }))}
                onChange={(e) => {
                  setDefaultData((state) => ({
                    ...state,
                    evaluation: llmModelList.find((item) => item.id === e)
                  }));
                }}
                data-testid="core-ai-model-table-default-model-modal-model-selector-8"
              />
            </Box>
          </Box>
        )}
      </ModalBody>
      <ModalFooter data-testid="core-ai-model-table-default-model-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={4}
          onClick={onClose}
          data-testid="core-ai-model-table-default-model-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          onClick={() =>
            runAsync({
              llmId: defaultData.llm?.id,
              embeddingId: defaultData.embedding?.id,
              ttsId: defaultData.tts?.id,
              sttId: defaultData.stt?.id,
              rerankId: defaultData.rerank?.id,
              datasetTextLLMId: defaultData.datasetTextLLM?.id,
              datasetImageLLMId: defaultData.datasetImageLLM?.id,
              evaluationId: defaultData.evaluation?.id
            })
          }
          data-testid="core-ai-model-table-default-model-modal-btn-1"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default DefaultModelModal;
