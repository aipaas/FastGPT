import { FlowValueTypeMap } from '@fastgpt/global/core/workflow/node/constant';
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

const FieldModal = ({
  customInputConfig,
  defaultInput,
  keys,
  onClose,
  onSubmit
}: {
  customInputConfig: CustomFieldConfigType;
  defaultInput: FlowNodeInputItemType;
  keys: string[];
  onClose: () => void;
  onSubmit: (e: { data: FlowNodeInputItemType; isChangeKey: boolean }) => void;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const isEdit = !!defaultInput.key;

  const { register, setValue, handleSubmit, watch } = useForm<FlowNodeInputItemType>({
    defaultValues: defaultInput
  });
  const inputType = FlowNodeInputTypeEnum.reference;

  // value type select
  const showValueTypeSelect = useMemo(() => {
    if (!customInputConfig.selectValueTypeList || customInputConfig.selectValueTypeList.length <= 1)
      return false;
    if (inputType === FlowNodeInputTypeEnum.reference) return true;

    return false;
  }, [customInputConfig.selectValueTypeList, inputType]);
  const valueTypeSelectList = useMemo(() => {
    if (!customInputConfig.selectValueTypeList) return [];

    const dataTypeSelectList = Object.values(FlowValueTypeMap).map((item) => ({
      label: t(item.label as any),
      value: item.value
    }));

    return dataTypeSelectList.filter((item) =>
      customInputConfig.selectValueTypeList?.includes(item.value)
    );
  }, [customInputConfig.selectValueTypeList, t]);
  const valueType = watch('valueType');
  useMount(() => {
    if (
      customInputConfig.selectValueTypeList &&
      customInputConfig.selectValueTypeList.length > 0 &&
      !valueType
    ) {
      setValue('valueType', customInputConfig.selectValueTypeList[0]);
    }
  });

  const onSubmitSuccess = useCallback(
    (data: FlowNodeInputItemType) => {
      const isChangeKey = defaultInput.key !== data.key;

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

      data.key = data?.key?.trim();
      data.label = data.key;

      onSubmit({
        data,
        isChangeKey
      });
      onClose();
    },
    [defaultInput.key, isEdit, keys, onClose, onSubmit, toast, t]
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
      title={isEdit ? t('workflow:edit_input') : t('workflow:add_new_input')}
      overflow={'unset'}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-inpu"
    >
      <ModalBody
        w={'100%'}
        overflow={'auto'}
        display={'flex'}
        flexDirection={['column', 'row']}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-238"
      >
        <Stack
          w={'100%'}
          spacing={3}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-241"
        >
          {showValueTypeSelect && (
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-244"
            >
              <FormLabel
                flex={'0 0 70px'}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-247"
              >
                {t('common:core.module.Data Type')}
              </FormLabel>
              <Box
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-250"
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
            data-testid="app-detail-workflow-components-flow-nodes-render-render-253"
          >
            <FormLabel
              flex={'0 0 70px'}
              required
              data-testid="app-detail-workflow-components-flow-nodes-render-render-256"
            >
              {t('common:core.module.Field Name')}
            </FormLabel>
            <Input
              bg={'myGray.50'}
              placeholder="appointment/sql"
              {...register('key', {
                required: true
              })}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-259"
            />
          </Flex>
          {customInputConfig.showDescription && (
            <Flex
              mt={3}
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-262"
            >
              <FormLabel
                flex={'0 0 70px'}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-265"
              >
                {t('workflow:input_description')}
              </FormLabel>
              <Textarea
                bg={'myGray.50'}
                {...register('description', {})}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-268"
              />
            </Flex>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter
        gap={3}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-271"
      >
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-274"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={handleSubmit(onSubmitSuccess, onSubmitError)}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-277"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default FieldModal;

export const defaultInput: FlowNodeInputItemType = {
  renderTypeList: [FlowNodeInputTypeEnum.reference],
  valueType: WorkflowIOValueTypeEnum.string,
  canEdit: true,
  key: '',
  label: ''
};
