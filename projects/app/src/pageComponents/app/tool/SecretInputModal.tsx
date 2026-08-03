import {
  Box,
  Button,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  useDisclosure
} from '@chakra-ui/react';
import { SystemToolSecretInputTypeEnum } from '@fastgpt/global/core/app/tool/systemTool/constants';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import LeftRadio from '@fastgpt/web/components/common/Radio/LeftRadio';
import { useTranslation } from 'next-i18next';
import React, { useMemo, useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import type { FlowNodeInputItemType, InputConfigType } from '@fastgpt/global/core/workflow/type/io';
import { useForm, Controller } from 'react-hook-form';
import type { StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import IconButton from '@/pageComponents/account/team/OrgManage/IconButton';
import MyModal from '@fastgpt/web/components/common/MyModal';
import InputRender from '@/components/core/app/formRender';
import { secretInputTypeToInputType } from '@/components/core/app/formRender/utils';
import { getAppToolTemplates } from '@/web/core/app/api/tool';
import type { NodeTemplateListItemType } from '@fastgpt/global/core/workflow/type/node';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { InputTypeEnum } from '@/components/core/app/formRender/constant';

export type ToolParamsFormType = {
  type: SystemToolSecretInputTypeEnum;
  value?: StoreSecretValueType;
};

const SecretInputModal = ({
  parentId,
  hasSystemSecret,
  secretCost = 0,
  isFolder,
  inputConfig,
  courseUrl,
  onClose,
  onSubmit
}: {
  parentId?: string;
  isFolder?: boolean;
  inputConfig: FlowNodeInputItemType;
  hasSystemSecret?: boolean;
  secretCost?: number;
  courseUrl?: string;
  onClose: () => void;
  onSubmit: (data: ToolParamsFormType) => void;
}) => {
  const { t } = useTranslation();
  const [editIndex, setEditIndex] = useState<number>();
  const { isOpen: isSystemCostOpen, onToggle: onToggleSystemCost } = useDisclosure({
    defaultIsOpen: false
  });
  const inputList = inputConfig?.inputList || [];

  const { register, watch, setValue, getValues, handleSubmit, control } =
    useForm<ToolParamsFormType>({
      defaultValues: (() => {
        const defaultValue = inputConfig.value;
        return (
          defaultValue || {
            type: hasSystemSecret
              ? SystemToolSecretInputTypeEnum.system
              : SystemToolSecretInputTypeEnum.manual,
            value:
              inputList?.reduce(
                (acc, item) => {
                  acc[item.key] = { secret: '', value: '' };
                  return acc;
                },
                {} as Record<string, InputConfigType['value']>
              ) || {}
          }
        );
      })()
    });
  const configType = watch('type');

  const { data: childTools = [] } = useRequest<NodeTemplateListItemType[], []>(
    async () => {
      if (!isFolder) return [];
      return getAppToolTemplates({ parentId });
    },
    {
      manual: false,
      refreshDeps: [isFolder, parentId]
    }
  );

  const hasCost = useMemo(() => {
    if (isFolder) {
      return childTools.some((item) => (item.systemKeyCost || 0) > 0);
    }
    return secretCost > 0;
  }, [isFolder, childTools, secretCost]);

  return (
    <MyModal
      isOpen
      iconSrc={'key'}
      iconColor={'primary.600'}
      title={t('workflow:tool_active_config')}
      onClose={onClose}
      w={'500px'}
      data-testid="app-tool-secret-input-modal-modal-1"
    >
      <ModalBody pt={6} data-testid="app-tool-secret-input-modal-modal-body-1">
        <FormLabel mb={1} fontSize={'md'} data-testid="app-tool-secret-input-modal-form-label-1">
          {t('common:secret_key')}
        </FormLabel>
        <Box data-testid="app-tool-secret-input-modal-box-1">
          <LeftRadio
            gap={2}
            defaultBg="white"
            activeBg="white"
            list={[
              ...(hasSystemSecret
                ? [
                    {
                      title: t('app:system_secret'),
                      desc: t('app:tool_active_system_config_desc'),
                      value: SystemToolSecretInputTypeEnum.system,
                      children:
                        configType === SystemToolSecretInputTypeEnum.system && hasCost ? (
                          <Box data-testid="app-tool-secret-input-modal-box-2">
                            {isFolder ? (
                              <>
                                <Flex
                                  alignItems={'center'}
                                  cursor={'pointer'}
                                  onClick={onToggleSystemCost}
                                  _hover={{ color: 'primary.600' }}
                                  data-testid="app-tool-secret-input-modal-flex-1"
                                >
                                  <MyIcon
                                    name={'common/info'}
                                    w={'1.1rem'}
                                    color={'primary.600'}
                                    data-testid="app-tool-secret-input-modal-icon-1"
                                  />
                                  <Box
                                    fontSize={'sm'}
                                    ml={2}
                                    data-testid="app-tool-secret-input-modal-box-3"
                                  >
                                    {t('app:tool_active_system_config_price_desc_folder')}
                                  </Box>
                                  <MyIcon
                                    name={
                                      isSystemCostOpen
                                        ? 'core/chat/chevronUp'
                                        : 'core/chat/chevronDown'
                                    }
                                    w={'1rem'}
                                    ml={'auto'}
                                    color={'myGray.500'}
                                    data-testid="app-tool-secret-input-modal-icon-2"
                                  />
                                </Flex>
                                {isSystemCostOpen && (
                                  <Box
                                    fontSize={'sm'}
                                    pl={6}
                                    mt={2}
                                    data-testid="app-tool-secret-input-modal-box-4"
                                  >
                                    {childTools.map((tool) => (
                                      <Box
                                        key={tool.id}
                                        fontSize={'sm'}
                                        mb={1}
                                        data-testid="app-tool-secret-input-modal-box-5"
                                      >
                                        {t(tool.name as any)}:{' '}
                                        {t('app:plugin_cost_per_times', {
                                          cost: tool.systemKeyCost || 0
                                        })}
                                      </Box>
                                    ))}
                                  </Box>
                                )}
                              </>
                            ) : (
                              <HStack data-testid="app-tool-secret-input-modal-hstack-1">
                                <MyIcon
                                  name={'common/info'}
                                  w={'1.1rem'}
                                  color={'primary.600'}
                                  data-testid="app-tool-secret-input-modal-icon-3"
                                />
                                <Box
                                  fontSize={'sm'}
                                  data-testid="app-tool-secret-input-modal-box-6"
                                >
                                  {t('app:tool_active_system_config_price_desc', {
                                    price: secretCost
                                  })}
                                </Box>
                              </HStack>
                            )}
                          </Box>
                        ) : null
                    }
                  ]
                : []),
              {
                title: courseUrl ? (
                  <HStack
                    spacing={2}
                    color={'myGray.900'}
                    fontWeight={'500'}
                    whiteSpace={'nowrap'}
                    fontSize={'sm'}
                    lineHeight={1}
                    data-testid="app-tool-secret-input-modal-hstack-2"
                  >
                    <Box data-testid="app-tool-secret-input-modal-box-7">
                      {t('app:manual_secret')}
                    </Box>
                    <HStack
                      spacing={1}
                      color={'primary.600'}
                      justifyContent={'flex-end'}
                      _hover={{
                        textDecoration: 'underline',
                        cursor: 'point'
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        window.open(courseUrl, '_blank');
                      }}
                      data-testid="app-tool-secret-input-modal-hstack-3"
                    >
                      <MyIcon
                        name={'book'}
                        w={'14px'}
                        data-testid="app-tool-secret-input-modal-icon-4"
                      />
                      <Box fontSize={'sm'} data-testid="app-tool-secret-input-modal-box-8">
                        {t('app:secret_get_course')}
                      </Box>
                    </HStack>
                  </HStack>
                ) : (
                  t('app:manual_secret')
                ),
                desc: t('app:tool_active_manual_config_desc'),
                value: SystemToolSecretInputTypeEnum.manual,
                children:
                  configType === SystemToolSecretInputTypeEnum.manual ? (
                    <>
                      {inputList.map((item, i) => {
                        const inputKey = `value.${item.key}.value` as any;
                        const value = getValues(`value.${item.key}`);
                        const showInput = !!value?.value || !value?.secret || editIndex === i;

                        return (
                          <Box
                            key={item.key}
                            mb={inputList.length - 1 === i ? 2 : 5}
                            data-testid="app-tool-secret-input-modal-box-9"
                          >
                            <Flex
                              alignItems={'center'}
                              mb={0.5}
                              data-testid="app-tool-secret-input-modal-flex-2"
                            >
                              <FormLabel
                                required={item.required}
                                color={'myGray.600'}
                                data-testid="app-tool-secret-input-modal-form-label-2"
                              >
                                {t(item.label as any)}
                              </FormLabel>
                              {item.description && (
                                <QuestionTip
                                  label={item.description}
                                  data-testid="app-tool-secret-input-modal-question-tip-1"
                                />
                              )}
                              <Box
                                flex={'1 0 0'}
                                data-testid="app-tool-secret-input-modal-box-10"
                              />
                            </Flex>
                            {item.inputType === 'secret' ? (
                              <Flex
                                alignItems={'center'}
                                data-testid="app-tool-secret-input-modal-flex-3"
                              >
                                {showInput ? (
                                  <Input
                                    bg={'myGray.50'}
                                    placeholder={item.description}
                                    {...register(inputKey, {
                                      required: item.required
                                    })}
                                    data-testid="app-tool-secret-input-modal-input-el-1"
                                  />
                                ) : (
                                  <>
                                    <Flex
                                      flex={1}
                                      borderRadius={'6px'}
                                      border={'0.5px solid'}
                                      borderColor={'primary.200'}
                                      bg={'primary.50'}
                                      h={8}
                                      px={3}
                                      alignItems={'center'}
                                      gap={1}
                                      mr={1}
                                      data-testid="app-tool-secret-input-modal-flex-4"
                                    >
                                      <MyIcon
                                        name="checkCircle"
                                        w={'16px'}
                                        color={'primary.600'}
                                        data-testid="app-tool-secret-input-modal-check-circle-icon"
                                      />
                                      <Box
                                        fontSize={'sm'}
                                        fontWeight={'medium'}
                                        color={'primary.600'}
                                        data-testid="app-tool-secret-input-modal-box-11"
                                      >
                                        {t('common:had_auth_value')}
                                      </Box>
                                    </Flex>
                                    <IconButton
                                      name="edit"
                                      onClick={() => setEditIndex(i)}
                                      data-testid="app-tool-secret-input-modal-icon-btn-1"
                                    />
                                  </>
                                )}
                              </Flex>
                            ) : (
                              <Controller
                                control={control}
                                name={inputKey}
                                rules={{
                                  required:
                                    item.required &&
                                    secretInputTypeToInputType(item.inputType) !==
                                      InputTypeEnum.switch
                                      ? true
                                      : false,
                                  validate:
                                    item.required &&
                                    secretInputTypeToInputType(item.inputType) ===
                                      InputTypeEnum.switch
                                      ? (value) => value !== undefined && value !== null
                                      : undefined
                                }}
                                render={({ field: { onChange, value }, fieldState: { error } }) => {
                                  return (
                                    <InputRender
                                      inputType={secretInputTypeToInputType(item.inputType)}
                                      value={value}
                                      onChange={onChange}
                                      placeholder={item.description}
                                      bg={'myGray.50'}
                                      list={item.list}
                                      isInvalid={!!error}
                                      data-testid="app-tool-secret-input-modal-inputrender-input-1"
                                    />
                                  );
                                }}
                              />
                            )}
                          </Box>
                        );
                      })}
                    </>
                  ) : null
              }
            ]}
            value={configType}
            onChange={(e) => setValue('type', e)}
          />
        </Box>
      </ModalBody>
      <ModalFooter data-testid="app-tool-secret-input-modal-modal-footer-1">
        <Button
          mr={4}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="app-tool-secret-input-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          variant={'primary'}
          onClick={handleSubmit(onSubmit)}
          data-testid="app-tool-secret-input-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default SecretInputModal;
