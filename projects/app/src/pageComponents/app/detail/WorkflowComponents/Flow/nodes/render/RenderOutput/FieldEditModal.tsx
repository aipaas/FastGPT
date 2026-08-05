import {
  FlowNodeOutputTypeEnum,
  FlowValueTypeMap
} from '@fastgpt/global/core/workflow/node/constant';
import {
  Box,
  Button,
  Flex,
  Input,
  ModalBody,
  ModalFooter,
  Stack,
  Textarea
} from '@chakra-ui/react';
import { WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import {
  type CustomFieldConfigType,
  type FlowNodeOutputItemType
} from '@fastgpt/global/core/workflow/type/io';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useToast } from '@fastgpt/web/hooks/useToast';
import React, { useCallback, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { getNanoid } from '@fastgpt/global/common/string/tools';

const FieldModal = ({
  customFieldConfig,
  defaultValue,
  keys,
  onClose,
  onSubmit
}: {
  customFieldConfig: CustomFieldConfigType;
  defaultValue: FlowNodeOutputItemType;
  keys: string[];
  onClose: () => void;
  onSubmit: (e: { data: FlowNodeOutputItemType; isChangeKey: boolean }) => void;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const isEdit = !!defaultValue.key;

  const { register, setValue, handleSubmit, watch } = useForm<FlowNodeOutputItemType>({
    defaultValues: defaultValue
  });

  const valueType = watch('valueType');
  // value type select
  const showValueTypeSelect = useMemo(() => {
    if (!customFieldConfig.selectValueTypeList || customFieldConfig.selectValueTypeList.length <= 1)
      return false;

    return true;
  }, [customFieldConfig.selectValueTypeList]);
  const valueTypeSelectList = useMemo(() => {
    if (!customFieldConfig.selectValueTypeList) return [];

    const dataTypeSelectList = Object.values(FlowValueTypeMap)
      .slice(0, -1)
      .map((item) => ({
        label: t(item.label as any),
        value: item.value
      }));

    return dataTypeSelectList.filter((item) =>
      customFieldConfig.selectValueTypeList?.includes(item.value)
    );
  }, [customFieldConfig.selectValueTypeList, t]);

  const onSubmitSuccess = useCallback(
    (data: FlowNodeOutputItemType) => {
      const isChangeKey = defaultValue.key !== data.key;

      if (keys.includes(data.key)) {
        // 只要编辑状态，且未改变key，就不提示
        if (!isEdit || isChangeKey) {
          toast({
            status: 'warning',
            title: t('workflow:field_name_already_exists')
          });
          return;
        }
      }

      data.id = data.id || getNanoid();
      data.key = data?.key?.trim();
      data.label = data.key;

      onSubmit({
        data,
        isChangeKey
      });
      onClose();
    },
    [defaultValue.key, isEdit, keys, onClose, onSubmit, toast, t]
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
      iconSrc="/imgs/workflow/extract.png"
      title={isEdit ? t('workflow:edit_output') : t('workflow:add_new_output')}
      overflow={'unset'}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-305"
    >
      <ModalBody
        w={'100%'}
        overflow={'auto'}
        display={'flex'}
        flexDirection={['column', 'row']}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-307"
      >
        <Stack
          w={'100%'}
          spacing={3}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-309"
        >
          {showValueTypeSelect && (
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-311"
            >
              <FormLabel
                flex={'0 0 70px'}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-313"
              >
                {t('common:core.module.Data Type')}
              </FormLabel>
              <Box
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-315"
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
            data-testid="app-detail-workflow-components-flow-nodes-render-render-317"
          >
            <FormLabel
              flex={'0 0 70px'}
              required
              data-testid="app-detail-workflow-components-flow-nodes-render-render-319"
            >
              {t('workflow:Variable_name')}
            </FormLabel>
            <Input
              bg={'myGray.50'}
              placeholder="appointment/sql"
              {...register('key', {
                required: true
              })}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-321"
            />
          </Flex>
          {customFieldConfig.showDescription && (
            <Flex
              mt={3}
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-323"
            >
              <FormLabel
                flex={'0 0 70px'}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-325"
              >
                {t('workflow:input_description')}
              </FormLabel>
              <Textarea
                bg={'myGray.50'}
                {...register('description', {})}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-327"
              />
            </Flex>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter
        gap={3}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-329"
      >
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-331"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={handleSubmit(onSubmitSuccess, onSubmitError)}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-333"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default FieldModal;

export const defaultOutput: FlowNodeOutputItemType = {
  id: '',
  valueType: WorkflowIOValueTypeEnum.string,
  type: FlowNodeOutputTypeEnum.dynamic,
  key: '',
  label: ''
};
