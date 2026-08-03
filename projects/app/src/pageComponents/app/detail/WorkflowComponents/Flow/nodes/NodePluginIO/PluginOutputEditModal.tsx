import { FlowValueTypeMap } from '@fastgpt/global/core/workflow/node/constant';
import {
  Box,
  Button,
  Flex,
  Input,
  ModalBody,
  ModalFooter,
  Stack,
  Textarea,
  Switch
} from '@chakra-ui/react';
import { WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import { FlowNodeInputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import {
  type CustomFieldConfigType,
  type FlowNodeInputItemType
} from '@fastgpt/global/core/workflow/type/io';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useToast } from '@fastgpt/web/hooks/useToast';
import React, { useCallback, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import { useMount } from 'ahooks';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

const PluginOutputEditModal = ({
  customOutputConfig,
  defaultOutput,
  keys,
  onClose,
  onSubmit
}: {
  customOutputConfig: CustomFieldConfigType;
  defaultOutput: FlowNodeInputItemType;
  keys: string[];
  onClose: () => void;
  onSubmit: (e: { data: FlowNodeInputItemType; isChangeKey: boolean }) => void;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const isEdit = !!defaultOutput.key;

  const { register, setValue, handleSubmit, watch } = useForm<FlowNodeInputItemType>({
    defaultValues: { ...defaultOutput, isToolOutput: defaultOutput.isToolOutput !== false }
  });
  const inputType = FlowNodeInputTypeEnum.reference;

  // value type select
  const showValueTypeSelect = useMemo(() => {
    if (
      !customOutputConfig.selectValueTypeList ||
      customOutputConfig.selectValueTypeList.length <= 1
    )
      return false;
    if (inputType === FlowNodeInputTypeEnum.reference) return true;

    return false;
  }, [customOutputConfig.selectValueTypeList, inputType]);
  const valueTypeSelectList = useMemo(() => {
    if (!customOutputConfig.selectValueTypeList) return [];

    const dataTypeSelectList = Object.values(FlowValueTypeMap).map((item) => ({
      label: t(item.label as any),
      value: item.value
    }));

    return dataTypeSelectList.filter((item) =>
      customOutputConfig.selectValueTypeList?.includes(item.value)
    );
  }, [customOutputConfig.selectValueTypeList, t]);

  const valueType = watch('valueType');

  useMount(() => {
    if (
      customOutputConfig.selectValueTypeList &&
      customOutputConfig.selectValueTypeList.length > 0 &&
      !valueType
    ) {
      setValue('valueType', customOutputConfig.selectValueTypeList[0]);
    }
  });

  const onSubmitSuccess = useCallback(
    (data: FlowNodeInputItemType) => {
      const isChangeKey = defaultOutput.key !== data.key;

      if (keys.includes(data.key)) {
        if (!isEdit || isChangeKey) {
          toast({
            status: 'warning',
            title: t('workflow:field_name_already_exists')
          });
          return;
        }
      }

      data.key = data?.key?.trim();
      data.label = data.key;
      data.required = true;

      onSubmit({
        data,
        isChangeKey
      });
      onClose();
    },
    [defaultOutput.key, isEdit, keys, onClose, onSubmit, toast, t]
  );
  const onSubmitError = useCallback(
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
      isOpen={true}
      iconSrc="core/workflow/template/pluginOutput"
      title={isEdit ? t('workflow:edit_output') : t('workflow:add_new_output')}
      overflow={'unset'}
      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-186"
    >
      <ModalBody
        w={'100%'}
        overflow={'auto'}
        display={'flex'}
        flexDirection={['column', 'row']}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-187"
      >
        <Stack
          w={'100%'}
          spacing={3}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-188"
        >
          {showValueTypeSelect && (
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-189"
            >
              <FormLabel
                flex={'0 0 70px'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-190"
              >
                {t('common:core.module.Data Type')}
              </FormLabel>
              <Box
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-191"
              >
                <MySelect<WorkflowIOValueTypeEnum>
                  w={'full'}
                  list={valueTypeSelectList.filter(
                    (item) => item.value !== WorkflowIOValueTypeEnum.arrayAny
                  )}
                  value={valueType}
                  onChange={(e) => {
                    setValue('valueType', e);
                  }}
                />
              </Box>
            </Flex>
          )}
          {/* key */}
          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-192"
          >
            <FormLabel
              flex={'0 0 70px'}
              required
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-193"
            >
              {t('common:core.module.Field Name')}
            </FormLabel>
            <Input
              bg={'myGray.50'}
              placeholder="appointment/sql"
              {...register('key', {
                required: true
              })}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-194"
            />
          </Flex>

          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-195"
          >
            <FormLabel
              flex={'0 0 70px'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-196"
            >
              {t('workflow:input_description')}
            </FormLabel>
            <Textarea
              bg={'myGray.50'}
              {...register('description', {})}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-197"
            />
          </Flex>
          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-198"
          >
            <FormLabel data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-199">
              {t('workflow:is_tool_output_label')}
            </FormLabel>
            <QuestionTip
              label={t('workflow:plugin_output_tool')}
              ml={1}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-200"
            />
            <Box
              flex={1}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-201"
            />
            <Switch
              {...register('isToolOutput')}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-202"
            />
          </Flex>
        </Stack>
      </ModalBody>
      <ModalFooter
        gap={3}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-203"
      >
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-204"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={handleSubmit(onSubmitSuccess, onSubmitError)}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-205"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default PluginOutputEditModal;

export const defaultOutput: FlowNodeInputItemType = {
  renderTypeList: [FlowNodeInputTypeEnum.reference],
  valueType: WorkflowIOValueTypeEnum.string,
  canEdit: true,
  key: '',
  label: '',
  isToolOutput: true
};
