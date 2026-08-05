import React, { useCallback, useRef } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import type { EditFieldModalProps } from './type';
import { useTranslation } from 'next-i18next';
import {
  Box,
  Button,
  Flex,
  Input,
  ModalBody,
  ModalFooter,
  Switch,
  Textarea
} from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { type FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
import { useContextSelector } from 'use-context-selector';
import { toolValueTypeList } from '@fastgpt/global/core/workflow/constants';
import { WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import { FlowNodeInputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { WorkflowActionsContext } from '../../../../context/workflowActionsContext';

const EditFieldModal = ({
  defaultValue = defaultEditFormData,
  nodeId,
  onClose
}: EditFieldModalProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const { register, setValue, handleSubmit, watch } = useForm<FlowNodeInputItemType>({
    defaultValues: defaultValue
  });
  const valueType = watch('valueType');

  const { runAsync: onclickSubmit } = useRequest(async (e: FlowNodeInputItemType) => {
    e.key = e.key.trim();

    const inputConfig: FlowNodeInputItemType = {
      ...e,
      description: e.toolDescription,
      label: e.key
    };
    if (defaultValue.key) {
      // edit
      onChangeNode({
        nodeId,
        type: 'replaceInput',
        key: defaultValue.key,
        value: inputConfig
      });
    } else {
      // create
      onChangeNode({
        nodeId,
        type: 'addInput',
        index: 1,
        value: {
          ...e,
          label: e.key
        }
      });
    }
    onClose();
  });

  const onclickSubmitError = useCallback(
    (e: Object) => {
      for (const item of Object.values(e)) {
        if (item.message) {
          toast({
            status: 'warning',
            title: item.message
          });
          break;
        }
      }
    },
    [toast]
  );

  return (
    <MyModal
      isOpen
      iconSrc="modal/edit"
      title={t('workflow:tool_field')}
      onClose={onClose}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-tool"
    >
      <ModalBody data-testid="app-detail-workflow-components-flow-nodes-render-render-240">
        <Flex
          alignItems={'center'}
          mb={5}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-243"
        >
          <Box
            flex={'0 0 80px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-246"
          >
            {t('common:Required_input')}
          </Box>
          <Switch
            {...register('required')}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-249"
          />
        </Flex>
        <Flex
          alignItems={'center'}
          mb={5}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-252"
        >
          <Box
            flex={'0 0 80px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-255"
          >
            {t('common:core.module.Data Type')}
          </Box>
          <Box
            flex={'1 0 0'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-258"
          >
            <MySelect
              list={toolValueTypeList}
              value={valueType}
              onChange={(e: any) => {
                setValue('valueType', e);
              }}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-261"
            />
          </Box>
        </Flex>
        <Flex
          alignItems={'center'}
          mb={5}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-264"
        >
          <Box
            flex={'0 0 80px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-267"
          >
            {t('common:core.module.Field Name')}
          </Box>
          <Input
            bg={'myGray.50'}
            {...register('key', {
              required: true,
              pattern: {
                value: /^[a-zA-Z]+[0-9]*$/,
                message: t('common:info.felid_message')
              }
            })}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-270"
          />
        </Flex>
        <Box mb={5} data-testid="app-detail-workflow-components-flow-nodes-render-render-273">
          <Box
            flex={'0 0 80px'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-276"
          >
            {t('common:core.module.Field Description')}
          </Box>
          <Textarea
            bg={'myGray.50'}
            rows={5}
            {...register('toolDescription', {
              required: true
            })}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-279"
          />
        </Box>
      </ModalBody>
      <ModalFooter data-testid="app-detail-workflow-components-flow-nodes-render-render-282">
        <Button
          variant={'whiteBase'}
          mr={2}
          onClick={onClose}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-285"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={handleSubmit((data) => onclickSubmit(data), onclickSubmitError)}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-288"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default React.memo(EditFieldModal);

export const defaultEditFormData: FlowNodeInputItemType = {
  valueType: WorkflowIOValueTypeEnum.string,
  renderTypeList: [FlowNodeInputTypeEnum.reference],
  key: '',
  label: '',
  toolDescription: '',
  required: true,
  canEdit: true,
  customInputConfig: {
    selectValueTypeList: Object.values(toolValueTypeList).map((item) => item.value),
    showDescription: true
  }
};
