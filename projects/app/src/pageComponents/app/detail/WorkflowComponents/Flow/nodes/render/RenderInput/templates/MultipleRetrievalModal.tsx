import React, { useEffect, useMemo } from 'react';
import { Box, Button, HStack, ModalBody, ModalFooter, Switch } from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import SelectAiModel from '@/components/Select/AIModelSelector';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useTranslation } from 'next-i18next';
import { getEmbeddingModelSelectList } from '@/web/core/app/utils';

type AgenticSearchParamsType = {
  agenticSearchLLMModelId: string;
  embeddingModelId: string;
  agenticSearchRerankModelId: string;
  agenticSearchReasoning: boolean;
};

type MultipleRetrievalModalProps = {
  defaultValues: AgenticSearchParamsType;
  hideAiModel?: boolean;
  datasetVectorModelId?: string;
  onClose: () => void;
  onSuccess: (data: AgenticSearchParamsType) => void;
};

const MultipleRetrievalModal = ({
  defaultValues,
  hideAiModel = false,
  datasetVectorModelId,
  onClose,
  onSuccess
}: MultipleRetrievalModalProps) => {
  const { t } = useTranslation();
  const { reRankModelList, llmModelList, embeddingModelList, defaultModels } = useSystemStore();

  const { setValue, handleSubmit, watch, getValues } = useForm<AgenticSearchParamsType>({
    defaultValues: {
      agenticSearchLLMModelId: defaultValues.agenticSearchLLMModelId || defaultModels.llm?.id || '',
      embeddingModelId: defaultValues.embeddingModelId || '',
      agenticSearchRerankModelId:
        defaultValues.agenticSearchRerankModelId || defaultModels.rerank?.id || '',
      agenticSearchReasoning: defaultValues.agenticSearchReasoning ?? true
    }
  });

  const agenticSearchLLMModelId = watch('agenticSearchLLMModelId');
  const embeddingModelId = watch('embeddingModelId');
  const agenticSearchRerankModelId = watch('agenticSearchRerankModelId');
  const agenticSearchReasoning = watch('agenticSearchReasoning');

  const embeddingModelSelectList = useMemo(
    () => getEmbeddingModelSelectList(embeddingModelList, datasetVectorModelId),
    [embeddingModelList, datasetVectorModelId]
  );

  useEffect(() => {
    if (!datasetVectorModelId) {
      setValue('embeddingModelId', '');
      return;
    }
    if (embeddingModelSelectList.length === 0) return;

    const current = getValues('embeddingModelId');
    // 当前值为空，联动设置为知识库向量模型
    if (!current) {
      setValue('embeddingModelId', datasetVectorModelId);
      return;
    }
    // 当前值有值时，校验是否在有效选项中；若无效则回退为当前知识库向量模型
    const validIds = new Set(embeddingModelSelectList.map((m) => m.value));
    if (!validIds.has(current)) {
      setValue('embeddingModelId', datasetVectorModelId);
    }
  }, [datasetVectorModelId, embeddingModelSelectList, getValues, setValue]);

  const onSubmit = handleSubmit((data) => {
    onSuccess(data);
    onClose();
  });

  return (
    <MyModal
      isOpen
      onClose={onClose}
      w={['90vw', '550px']}
      iconSrc="core/workflow/template/datasetSearch"
      title={t('app:retrieval_mode_multiple')}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-52"
    >
      <ModalBody data-testid="app-detail-workflow-components-flow-nodes-render-render-53">
        {!hideAiModel && (
          <HStack
            justifyContent={'space-between'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-54"
          >
            <FormLabel data-testid="app-detail-workflow-components-flow-nodes-render-render-55">
              {t('app:smart_customer_service_ai_model')}
              <QuestionTip
                ml={0.5}
                label={t('app:retrieval_multiple_ai_model_tip')}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-56"
              />
            </FormLabel>
            <Box
              flex={'0 0 340px'}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-57"
            >
              <SelectAiModel
                width="100%"
                value={agenticSearchLLMModelId}
                list={llmModelList.map((item) => ({
                  value: item.id,
                  label: item.name
                }))}
                onChange={(val: string) => setValue('agenticSearchLLMModelId', val)}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-58"
              />
            </Box>
          </HStack>
        )}

        <HStack
          mt={hideAiModel ? 0 : 4}
          justifyContent={'space-between'}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-59"
        >
          <FormLabel data-testid="app-detail-workflow-components-flow-nodes-render-render-60">
            {t('common:core.ai.model.Vector Model')}
            <QuestionTip
              ml={0.5}
              label={t('app:smart_customer_service_embedding_model_tip')}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-61"
            />
          </FormLabel>
          <Box
            flex={'0 0 340px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-62"
          >
            <SelectAiModel
              width="100%"
              value={embeddingModelId}
              list={embeddingModelSelectList}
              placeholder={
                !datasetVectorModelId
                  ? t('app:smart_customer_service_embedding_model_placeholder')
                  : undefined
              }
              onChange={(val: string) => setValue('embeddingModelId', val)}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-63"
            />
          </Box>
        </HStack>

        <HStack
          mt={4}
          justifyContent={'space-between'}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-64"
        >
          <FormLabel data-testid="app-detail-workflow-components-flow-nodes-render-render-65">
            {t('app:smart_customer_service_rerank_model')}
          </FormLabel>
          <Box
            flex={'0 0 340px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-66"
          >
            <SelectAiModel
              width="100%"
              value={agenticSearchRerankModelId}
              list={reRankModelList.map((item) => ({
                value: item.id,
                label: item.name
              }))}
              onChange={(val: string) => setValue('agenticSearchRerankModelId', val)}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-67"
            />
          </Box>
        </HStack>

        <HStack
          mt={4}
          justifyContent={'space-between'}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-68"
        >
          <FormLabel data-testid="app-detail-workflow-components-flow-nodes-render-render-69">
            {t('app:retrieval_output_thinking')}
            <QuestionTip
              ml={0.5}
              label={t('app:retrieval_output_thinking_tooltip')}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-70"
            />
          </FormLabel>
          <Switch
            isChecked={agenticSearchReasoning}
            onChange={(e) => setValue('agenticSearchReasoning', e.target.checked)}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-71"
          />
        </HStack>
      </ModalBody>

      <ModalFooter data-testid="app-detail-workflow-components-flow-nodes-render-render-72">
        <Button
          variant="whiteBase"
          mr={3}
          onClick={onClose}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-73"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          onClick={onSubmit}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-74"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default MultipleRetrievalModal;
