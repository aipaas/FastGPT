import {
  Box,
  Flex,
  HStack,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Switch,
  ModalBody,
  Input,
  ModalFooter,
  Button,
  type ButtonProps,
  Grid,
  GridItem
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MultipleSelect from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import {
  ModelTypeEnum,
  getQwenEmbeddingRerankInstruction
} from '@fastgpt/global/core/ai/constants';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getSystemModelDefaultConfig, postSystemModel, putSystemModel } from '@/web/core/ai/config';
import type { GetModelDetailResponse } from '@fastgpt/global/openapi/core/ai/model/api';
import {
  useFieldArray,
  useForm,
  useWatch,
  type Control,
  type UseFormGetValues,
  type UseFormRegister,
  type UseFormSetValue
} from 'react-hook-form';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import JsonEditor from '@fastgpt/web/components/common/Textarea/JsonEditor';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { sanitizeModelPriceTiers } from '@fastgpt/global/core/ai/pricing';
import MyModal from '@fastgpt/web/components/v2/common/MyModal';
import type { ModelReference } from '@fastgpt/service/support/permission/model/reference';
import ModelReferenceModal from '@/components/core/ai/ModelTable/ModelReferenceModal';

export const AddModelButton = ({
  onCreate,
  ...props
}: { onCreate: (type: ModelTypeEnum) => void } & ButtonProps) => {
  const { t } = useTranslation();

  return (
    <MyMenu
      trigger="hover"
      size="sm"
      Button={
        <Button {...props} data-testid="account-model-add-model-box-button-el-1">
          {t('account:create_model')}
        </Button>
      }
      menuList={[
        {
          children: [
            {
              label: t('common:model.type.chat'),
              onClick: () => onCreate(ModelTypeEnum.llm)
            },
            {
              label: t('common:model.type.embedding'),
              onClick: () => onCreate(ModelTypeEnum.embedding)
            },
            {
              label: t('common:model.type.reRank'),
              onClick: () => onCreate(ModelTypeEnum.rerank)
            },
            {
              label: t('common:model.type.tts'),
              onClick: () => onCreate(ModelTypeEnum.tts)
            },
            {
              label: t('common:model.type.stt'),
              onClick: () => onCreate(ModelTypeEnum.stt)
            }
          ]
        }
      ]}
      data-testid="account-model-add-model-box-mymenu-menu-1"
    />
  );
};

const ControlHeight = '32px';

const InputStyles = {
  maxW: '100%',
  bg: 'white',
  w: '100%',
  h: ControlHeight,
  minH: ControlHeight,
  fontSize: 'sm'
};

const NumberInputStyles = {
  ...InputStyles,
  inputFieldProps: {
    bg: 'transparent',
    h: ControlHeight,
    minH: ControlHeight,
    px: 3,
    fontSize: 'sm'
  }
};

const MultilineInputStyles = {
  maxW: '100%',
  bg: 'white',
  w: '100%',
  rows: 3
};

const PriceInputStyles = {
  bg: 'transparent',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  h: '24px',
  minH: '24px',
  py: '4px',
  lineHeight: '16px'
};

const BorderlessPriceInputStyles = {
  variant: 'unstyled' as const,
  bg: 'transparent',
  border: 'none',
  boxShadow: 'none',
  _focus: {
    boxShadow: 'none'
  },
  _focusVisible: {
    boxShadow: 'none'
  }
};

const FixedPriceValueInputStyles = {
  boxSizing: 'border-box' as const,
  appearance: 'textfield' as const,
  sx: {
    '&::-webkit-outer-spin-button, &::-webkit-inner-spin-button': {
      appearance: 'none',
      margin: 0
    }
  }
};

const InvalidPriceInputStyles = {
  borderColor: 'red.500',
  _hover: {
    borderColor: 'red.500'
  },
  _focus: {
    borderColor: 'red.500',
    boxShadow: '0 0 0 1px var(--chakra-colors-red-500)'
  },
  _focusVisible: {
    borderColor: 'red.500',
    boxShadow: '0 0 0 1px var(--chakra-colors-red-500)'
  }
};

const emptyPriceTier = {
  minInputTokens: 0,
  maxInputTokens: undefined,
  inputPrice: undefined,
  outputPrice: undefined
};

export const getNewModelFormData = (
  defaultModel: GetModelDetailResponse | undefined,
  type: ModelTypeEnum
): GetModelDetailResponse =>
  ({
    ...defaultModel,
    id: '',
    model: '',
    name: '',
    charsPointsPrice: 0,
    inputPrice: undefined,
    outputPrice: undefined,
    priceTiers: undefined,

    isShared: true,
    isCustom: true,
    isActive: true,
    isDefault: false,
    isDefaultDatasetTextModel: false,
    isDefaultDatasetImageModel: false,
    isDefaultEvaluationModel: false,
    // @ts-ignore
    type
  }) as GetModelDetailResponse;

const getOptionalNumber = (value: unknown) => {
  if (value === '' || value === null || value === undefined) return undefined;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'string') {
    const trimmedValue = value.trim();
    if (!trimmedValue) return undefined;

    const parsedValue = Number(trimmedValue);
    return Number.isFinite(parsedValue) ? parsedValue : undefined;
  }

  return undefined;
};

const buildModelFieldsPayload = (data: GetModelDetailResponse) => {
  const { id, avatar, permission, sourceMember, tmbId, teamId, ...fields } = data as any;
  return fields;
};

const defaultResponseFormatOptions = ['text', 'json_schema', 'json_object'];

const Section = ({
  title,
  children,
  showBorder = true
}: {
  title: string;
  children: React.ReactNode;
  showBorder?: boolean;
}) => (
  <Grid
    templateColumns={['1fr', '160px minmax(0, 1fr)']}
    rowGap={[3, 4]}
    columnGap={'32px'}
    py={6}
    borderBottom={showBorder ? '1px solid' : 'none'}
    borderColor={'myGray.200'}
    data-testid="account-model-add-model-box-grid-1"
  >
    <Box
      fontSize={'14px'}
      w={'160px'}
      fontWeight={'600'}
      color={'myGray.900'}
      lineHeight={1.2}
      data-testid="account-model-add-model-box-box-1"
    >
      {title}
    </Box>
    <Box data-testid="account-model-add-model-box-box-2">{children}</Box>
  </Grid>
);

const Field = ({
  label,
  tip,
  children,
  colSpan = 1,
  required
}: {
  label: string;
  tip?: string;
  children: React.ReactNode;
  colSpan?: number | number[];
  required?: boolean;
}) => (
  <GridItem colSpan={colSpan} data-testid="account-model-add-model-box-grid-item-1">
    <Flex alignItems={'center'} gap={1} mb={2} data-testid="account-model-add-model-box-flex-1">
      <Box
        fontSize={'12px'}
        fontWeight={'500'}
        color={'myGray.900'}
        data-testid="account-model-add-model-box-box-3"
      >
        {required && (
          <Box as={'span'} color={'red.500'} data-testid="account-model-add-model-box-box-4">
            *
          </Box>
        )}
        {label}
      </Box>
      {tip && <QuestionTip label={tip} data-testid="account-model-add-model-box-question-tip-1" />}
    </Flex>
    {children}
  </GridItem>
);

const SwitchField = ({
  label,
  tip,
  field,
  register
}: {
  label: string;
  tip?: string;
  field: string;
  register: UseFormRegister<GetModelDetailResponse>;
}) => (
  <GridItem data-testid="account-model-add-model-box-grid-item-2">
    <Flex alignItems={'center'} gap={1} mb={3} data-testid="account-model-add-model-box-flex-2">
      <Box
        fontSize={'12px'}
        fontWeight={'500'}
        color={'myGray.900'}
        data-testid="account-model-add-model-box-box-5"
      >
        {label}
      </Box>
      {tip && <QuestionTip label={tip} data-testid="account-model-add-model-box-question-tip-2" />}
    </Flex>
    <Switch
      size={'md'}
      {...register(field as any)}
      data-testid="account-model-add-model-box-switch-el-1"
    />
  </GridItem>
);

const ProviderField = React.memo(function ProviderField({
  control,
  setValue,
  providerList,
  t
}: {
  control: Control<GetModelDetailResponse>;
  setValue: UseFormSetValue<GetModelDetailResponse>;
  providerList: React.MutableRefObject<{ label: React.ReactNode; value: string }[]>;
  t: any;
}) {
  const provider = useWatch({
    control,
    name: 'provider'
  });

  return (
    <Field
      label={t('common:model.provider')}
      required
      data-testid="account-model-add-model-box-field-1"
    >
      <MySelect
        value={provider}
        onChange={(value) => setValue('provider', value)}
        list={providerList.current}
        {...InputStyles}
        data-testid="account-model-add-model-box-select-1"
      />
    </Field>
  );
});

const ResponseFormatField = React.memo(function ResponseFormatField({
  control,
  setValue,
  t
}: {
  control: Control<GetModelDetailResponse>;
  setValue: UseFormSetValue<GetModelDetailResponse>;
  t: any;
}) {
  const responseFormatList = useWatch({
    control,
    name: 'responseFormatList'
  });
  const responseFormatOptions = useMemo(() => {
    const valueSet = new Set([
      ...defaultResponseFormatOptions,
      ...(Array.isArray(responseFormatList) ? responseFormatList : [])
    ]);

    return Array.from(valueSet).map((item) => ({
      value: item,
      label: item
    }));
  }, [responseFormatList]);

  return (
    <Field
      label={t('account:model.response_format')}
      data-testid="account-model-add-model-box-field-2"
    >
      <MultipleSelect<string>
        list={responseFormatOptions}
        value={Array.isArray(responseFormatList) ? responseFormatList : []}
        onSelect={(value) => setValue('responseFormatList', value)}
        placeholder={t('account:model.response_format')}
        {...InputStyles}
        borderRadius={'md'}
        tagStyle={{
          bg: 'transparent',
          color: 'myGray.700',
          borderColor: 'myGray.200',
          borderWidth: '1px',
          borderRadius: '6px',
          px: 2,
          py: 1,
          fontSize: '10px'
        }}
      />
    </Field>
  );
});

const PriceTiersTable = React.memo(function PriceTiersTable({
  control,
  register,
  getValues,
  setValue,
  t
}: {
  control: Control<GetModelDetailResponse>;
  register: UseFormRegister<GetModelDetailResponse>;
  getValues: UseFormGetValues<GetModelDetailResponse>;
  setValue: UseFormSetValue<GetModelDetailResponse>;
  t: any;
}) {
  const [invalidMaxInputMap, setInvalidMaxInputMap] = useState<Record<number, boolean>>({});
  const {
    fields: priceTierFields,
    append: appendPriceTier,
    remove: removePriceTier
  } = useFieldArray({
    control,
    name: 'priceTiers' as never
  });

  const watchedPriceTiers = useWatch({
    control,
    name: 'priceTiers'
  });

  const ensureNextEmptyPriceTier = useCallback(
    (index: number, value?: number, inputEl?: HTMLInputElement | null, lowerBound?: number) => {
      if (typeof value !== 'number' || Number.isNaN(value)) return;
      if (typeof lowerBound === 'number' && value <= lowerBound) return;

      const tiers = getValues('priceTiers') || [];
      const isLastTier = index === tiers.length - 1;

      if (!isLastTier) return;

      appendPriceTier(emptyPriceTier as any);

      if (inputEl) {
        const selectionStart = inputEl.selectionStart;
        const selectionEnd = inputEl.selectionEnd;

        requestAnimationFrame(() => {
          inputEl.focus();
          if (selectionStart !== null && selectionEnd !== null) {
            inputEl.setSelectionRange(selectionStart, selectionEnd);
          }
        });
      }
    },
    [appendPriceTier, getValues]
  );

  const clearPriceTier = useCallback(
    (index: number) => {
      const total = priceTierFields.length;

      if (total === 1) {
        setValue(`priceTiers.${index}.maxInputTokens` as any, undefined as any);
        setValue(`priceTiers.${index}.inputPrice` as any, undefined as any);
        setValue(`priceTiers.${index}.outputPrice` as any, undefined as any);
        return;
      }

      removePriceTier(index);
    },
    [priceTierFields.length, removePriceTier, setValue]
  );

  return (
    <Box data-testid="account-model-add-model-box-box-6">
      <Box
        bg={'white'}
        border={'1px solid'}
        borderColor={'myGray.200'}
        borderRadius={'10px'}
        overflow={'hidden'}
        boxShadow={'none'}
        filter={'none'}
        sx={{
          '&, & *': {
            fontSize: '12px',
            boxShadow: 'none !important',
            filter: 'none !important'
          }
        }}
        data-testid="account-model-add-model-box-box-7"
      >
        <Table
          size={'sm'}
          boxShadow={'none'}
          sx={{
            th: {
              borderBottom: 'none',
              verticalAlign: 'middle'
            },
            td: {
              borderBottom: 'none',
              verticalAlign: 'middle'
            }
          }}
          data-testid="account-model-add-model-box-table-1"
        >
          <Thead bg={'#FBFBFC'} h={'32px'} data-testid="account-model-add-model-box-thead-1">
            <Tr data-testid="account-model-add-model-box-tr-1">
              <Th
                textTransform={'none'}
                px={3}
                py={'4px'}
                h={'32px'}
                fontSize={'12px'}
                borderRight={'1px solid'}
                borderColor={'myGray.200'}
                data-testid="account-model-add-model-box-th-1"
              >
                {t('common:model.price_tier_range')}
              </Th>
              <Th
                px={3}
                py={'4px'}
                h={'32px'}
                w={'100px'}
                fontSize={'12px'}
                borderRight={'1px solid'}
                borderColor={'myGray.200'}
                data-testid="account-model-add-model-box-th-2"
              >
                {t('common:model.input_price')}
              </Th>
              <Th
                px={3}
                py={'4px'}
                h={'32px'}
                w={'100px'}
                fontSize={'12px'}
                borderRight={'1px solid'}
                borderColor={'myGray.200'}
                data-testid="account-model-add-model-box-th-3"
              >
                {t('common:model.output_price')}
              </Th>
              <Th
                px={3}
                py={'4px'}
                h={'32px'}
                w={'50px'}
                maxW={'50px'}
                textAlign={'center'}
                fontSize={'12px'}
                data-testid="account-model-add-model-box-th-4"
              >
                {t('account:model.action')}
              </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="account-model-add-model-box-tbody-1">
            {priceTierFields.map((field, index) => {
              const currentTier = watchedPriceTiers?.[index];
              const previousTier = watchedPriceTiers?.[index - 1];
              const previousTierMax =
                index === 0
                  ? 0
                  : typeof previousTier?.maxInputTokens === 'number' &&
                      Number.isFinite(previousTier.maxInputTokens)
                    ? previousTier.maxInputTokens
                    : 0;
              const lowerBound = index === 0 ? 0 : previousTierMax;
              const minAllowedMax = lowerBound;
              const lowerBoundLabel = String(lowerBound);
              const isLastTier = index === priceTierFields.length - 1;
              const isInvalidMaxInput =
                invalidMaxInputMap[index] ??
                (typeof currentTier?.maxInputTokens === 'number' &&
                  currentTier.maxInputTokens <= lowerBound);
              const isEmptyAction =
                !currentTier?.maxInputTokens &&
                !currentTier?.inputPrice &&
                !currentTier?.outputPrice;
              const maxInputTokensRegister = register(`priceTiers.${index}.maxInputTokens`, {
                min: minAllowedMax,
                setValueAs: getOptionalNumber
              });
              const inputPriceRegister = register(`priceTiers.${index}.inputPrice`, {
                setValueAs: getOptionalNumber
              });
              const outputPriceRegister = register(`priceTiers.${index}.outputPrice`, {
                setValueAs: getOptionalNumber
              });

              return (
                <Tr key={field.id} data-testid="account-model-add-model-box-tr-2">
                  <Td
                    px={3}
                    py={'2.5px'}
                    borderTop={'1px solid'}
                    borderRight={'1px solid'}
                    borderColor={'myGray.200'}
                    data-testid="account-model-add-model-box-td-1"
                  >
                    <Flex
                      gap={1}
                      alignItems={'center'}
                      color={'myGray.700'}
                      fontSize={'12px'}
                      whiteSpace={'nowrap'}
                      data-testid="account-model-add-model-box-flex-3"
                    >
                      <Input
                        type={'number'}
                        step={'any'}
                        min={minAllowedMax}
                        fontSize={'12px'}
                        value={lowerBoundLabel}
                        disabled
                        _disabled={{
                          bg: 'myGray.50',
                          color: 'myGray.500',
                          cursor: 'not-allowed'
                        }}
                        {...PriceInputStyles}
                        data-testid="account-model-add-model-box-input-el-1"
                      />
                      <Box data-testid="account-model-add-model-box-box-8">
                        {' < '}
                        {t('common:Input')}
                        {' <= '}
                      </Box>
                      <Input
                        type={'number'}
                        step={'any'}
                        min={minAllowedMax}
                        placeholder={isLastTier ? t('account_model:price_tier_open_ended') : ''}
                        fontSize={'12px'}
                        {...maxInputTokensRegister}
                        {...PriceInputStyles}
                        onChange={(e) => {
                          maxInputTokensRegister.onChange(e);
                          const nextValue = getOptionalNumber(e.target.value);
                          setInvalidMaxInputMap((state) => ({
                            ...state,
                            [index]: typeof nextValue === 'number' ? nextValue <= lowerBound : false
                          }));
                        }}
                        onBlur={(e) => {
                          maxInputTokensRegister.onBlur(e);
                          const nextValue = getOptionalNumber(e.target.value);
                          setInvalidMaxInputMap((state) => ({
                            ...state,
                            [index]: typeof nextValue === 'number' ? nextValue <= lowerBound : false
                          }));
                          ensureNextEmptyPriceTier(index, nextValue, e.currentTarget, lowerBound);
                        }}
                        isInvalid={isInvalidMaxInput}
                        {...(isInvalidMaxInput ? InvalidPriceInputStyles : {})}
                        data-testid="account-model-add-model-box-input-1"
                      />
                    </Flex>
                  </Td>

                  <Td
                    px={0}
                    py={'2.5px'}
                    borderTop={'1px solid'}
                    borderRight={'1px solid'}
                    borderColor={'myGray.200'}
                    data-testid="account-model-add-model-box-td-2"
                  >
                    <Flex
                      justifyContent={'center'}
                      alignItems={'center'}
                      gap={1}
                      px={3}
                      data-testid="account-model-add-model-box-flex-4"
                    >
                      <Input
                        type={'number'}
                        step={0.01}
                        fontSize={'12px'}
                        {...inputPriceRegister}
                        {...PriceInputStyles}
                        {...BorderlessPriceInputStyles}
                        {...FixedPriceValueInputStyles}
                        data-testid="account-model-add-model-box-input-el-2"
                      />
                      <Box
                        flexShrink={0}
                        color={'myGray.500'}
                        data-testid="account-model-add-model-box-box-9"
                      >
                        {t('common:support.wallet.subscription.point')}
                      </Box>
                    </Flex>
                  </Td>

                  <Td
                    px={0}
                    py={'2.5px'}
                    borderTop={'1px solid'}
                    borderRight={'1px solid'}
                    borderColor={'myGray.200'}
                    data-testid="account-model-add-model-box-td-3"
                  >
                    <Flex
                      justifyContent={'center'}
                      alignItems={'center'}
                      gap={1}
                      px={3}
                      data-testid="account-model-add-model-box-flex-5"
                    >
                      <Input
                        type={'number'}
                        step={0.01}
                        fontSize={'12px'}
                        {...outputPriceRegister}
                        {...PriceInputStyles}
                        {...BorderlessPriceInputStyles}
                        {...FixedPriceValueInputStyles}
                        data-testid="account-model-add-model-box-input-el-3"
                      />
                      <Box
                        flexShrink={0}
                        color={'myGray.500'}
                        data-testid="account-model-add-model-box-box-10"
                      >
                        {t('common:support.wallet.subscription.point')}
                      </Box>
                    </Flex>
                  </Td>
                  <Td
                    w={'50px'}
                    maxW={'50px'}
                    px={0}
                    py={'2.5px'}
                    borderTop={'1px solid'}
                    borderColor={'myGray.200'}
                    data-testid="account-model-add-model-box-td-4"
                  >
                    <Button
                      variant={'ghost'}
                      size={'sm'}
                      color={isEmptyAction ? 'myGray.400' : 'primary.600'}
                      fontWeight={'600'}
                      fontSize={'12px'}
                      onClick={() => clearPriceTier(index)}
                      isDisabled={priceTierFields.length === 1 && isEmptyAction}
                      _hover={{ bg: 'transparent' }}
                      data-testid="account-model-add-model-box-btn-1"
                    >
                      {t('account_model:clear')}
                    </Button>
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      </Box>
    </Box>
  );
});

const DefaultConfigField = React.memo(function DefaultConfigField({
  control,
  setValue,
  label,
  tip
}: {
  control: Control<GetModelDetailResponse>;
  setValue: UseFormSetValue<GetModelDetailResponse>;
  label: string;
  tip: string;
}) {
  const defaultConfig = useWatch({
    control,
    name: 'defaultConfig'
  });

  return (
    <Field
      label={label}
      tip={tip}
      colSpan={[1, 2]}
      data-testid="account-model-add-model-box-field-3"
    >
      <JsonEditor
        value={JSON.stringify(defaultConfig, null, 2)}
        resize
        onChange={(e) => {
          if (!e) {
            setValue('defaultConfig', {});
            return;
          }
          try {
            setValue('defaultConfig', JSON.parse(e.trim()));
          } catch (error) {
            console.error(error);
          }
        }}
        {...MultilineInputStyles}
        pr={2.5}
        data-testid="account-model-add-model-box-jsoneditor-editor-1"
      />
    </Field>
  );
});

const VoicesField = React.memo(function VoicesField({
  control,
  setValue,
  t
}: {
  control: Control<GetModelDetailResponse>;
  setValue: UseFormSetValue<GetModelDetailResponse>;
  t: any;
}) {
  const voices = useWatch({
    control,
    name: 'voices'
  });

  return (
    <Field
      label={t('account:model.voices')}
      tip={t('account:model.voices_tip')}
      colSpan={[1, 2]}
      data-testid="account-model-add-model-box-field-4"
    >
      <JsonEditor
        value={JSON.stringify(voices, null, 2)}
        onChange={(e) => {
          try {
            setValue('voices', JSON.parse(e));
          } catch (error) {
            console.error(error);
          }
        }}
        {...MultilineInputStyles}
        data-testid="account-model-add-model-box-jsoneditor-editor-2"
      />
    </Field>
  );
});

export const ModelEditModal = ({
  modelData,
  onSuccess,
  onClose,
  isNormalUser = false
}: {
  modelData: GetModelDetailResponse;
  onSuccess: () => void;
  onClose: () => void;
  isNormalUser?: boolean;
}) => {
  const { t, i18n } = useTranslation();
  const { feConfigs, getModelProviders } = useSystemStore();
  const { toast } = useToast();

  const [referenceDialog, setReferenceDialog] = useState<{
    isOpen: boolean;
    references: ModelReference[];
  }>({ isOpen: false, references: [] });

  const { control, register, getValues, setValue, handleSubmit, reset } =
    useForm<GetModelDetailResponse>({
      defaultValues: {
        ...modelData,
        defaultConfig: (modelData as any).defaultConfig ?? {},
        priceTiers: (() => {
          if (modelData.type !== ModelTypeEnum.llm) return undefined;
          const tiers = modelData.priceTiers || [];
          if (tiers.length === 0) return [emptyPriceTier];

          const last = tiers[tiers.length - 1];
          if (!last.maxInputTokens) return tiers;

          return [
            ...tiers,
            {
              ...emptyPriceTier,
              minInputTokens: last.maxInputTokens
            }
          ];
        })()
      } as any
    });

  const isCustom = !!modelData.isCustom;
  const isLLMModel = modelData?.type === ModelTypeEnum.llm;
  const isEmbeddingModel = modelData?.type === ModelTypeEnum.embedding;
  const isTTSModel = modelData?.type === ModelTypeEnum.tts;
  const isSTTModel = modelData?.type === ModelTypeEnum.stt;
  const isRerankModel = modelData?.type === ModelTypeEnum.rerank;

  const providerList = useRef<{ label: React.ReactNode; value: string }[]>(
    getModelProviders(i18n.language).map((item) => ({
      label: (
        <HStack data-testid="account-model-add-model-box-hstack-1">
          <Avatar src={item.avatar} w={'1rem'} data-testid="account-model-add-model-box-avatar-1" />
          <Box data-testid="account-model-add-model-box-box-11">{item.name}</Box>
        </HStack>
      ),
      value: item.id
    }))
  );

  const priceUnit = useMemo(() => {
    if (isLLMModel || isEmbeddingModel || isRerankModel) return '/ 1k Tokens';
    if (isTTSModel) return `/ 1k ${t('common:unit.character')}`;
    if (isSTTModel) return `/ 60 ${t('common:unit.seconds')}`;
    return '';
  }, [isLLMModel, isEmbeddingModel, isTTSModel, t, isSTTModel, isRerankModel]);

  const { runAsync: updateModel, loading: updatingModel } = useRequest(
    async (data: GetModelDetailResponse) => {
      if (data.type === ModelTypeEnum.llm) {
        const priceTiers = sanitizeModelPriceTiers(data.priceTiers);

        let currentLowerExclusiveBound = 0;

        for (let index = 0; index < priceTiers.length; index++) {
          const tier = priceTiers[index];
          const hasPrice =
            typeof tier.inputPrice === 'number' || typeof tier.outputPrice === 'number';

          if (!hasPrice) {
            return Promise.reject(t('account:model.price_tier_price_required'));
          }

          if (index < priceTiers.length - 1 && typeof tier.maxInputTokens !== 'number') {
            return Promise.reject(t('account:model.price_tier_max_required'));
          }

          if (
            typeof tier.maxInputTokens === 'number' &&
            tier.maxInputTokens <= currentLowerExclusiveBound
          ) {
            return Promise.reject(t('account:model.price_tier_range_invalid'));
          }

          if (typeof tier.maxInputTokens === 'number') {
            currentLowerExclusiveBound = tier.maxInputTokens;
          }
        }

        data.priceTiers = priceTiers as any;
      }

      for (const key in data) {
        // @ts-ignore
        const val = data[key];
        if (val === null || val === undefined || Number.isNaN(val)) {
          // @ts-ignore
          delete data[key];
        }
      }

      const modelFields = buildModelFieldsPayload(data);

      const qwenInstruction = getQwenEmbeddingRerankInstruction(data.type, data.model);
      if (qwenInstruction) {
        modelFields.instruction = qwenInstruction;
      } else if ((isEmbeddingModel || isRerankModel) && modelData.instruction) {
        modelFields.instruction = '';
      }

      return (
        modelData.id
          ? putSystemModel({ id: modelData.id, ...modelFields })
          : postSystemModel({ ...modelFields })
      ).then(onSuccess);
    },
    {
      onSuccess: () => {
        onClose();
      },
      errorToast: '',
      successToast: t('common:Success'),
      onError: (err: any) => {
        const refs = err?.data?.references;
        if (err?.code === 409 && refs?.length > 0) {
          setReferenceDialog({ isOpen: true, references: refs });
          return;
        }
        if (err?.code === 409 && err?.message) {
          toast({
            title: t(err.message as any),
            status: 'error'
          });
          return;
        }
      }
    }
  );

  const [formRenderKey, setFormRenderKey] = useState(0);
  const { runAsync: loadDefaultConfig, loading: loadingDefaultConfig } = useRequest(
    getSystemModelDefaultConfig,
    {
      onSuccess(res) {
        reset({
          ...getValues(),
          ...res,
          id: modelData.id || '',
          maxTemperature: (res as any).maxTemperature
        } as GetModelDetailResponse);
        setTimeout(() => {
          setFormRenderKey((prev) => prev + 1);
        }, 0);
      }
    }
  );

  const CustomApi = useMemo(
    () => (
      <>
        <GridItem colSpan={[1, 2]} data-testid="account-model-add-model-box-grid-item-3">
          <Flex
            alignItems={'center'}
            gap={1}
            mb={2}
            data-testid="account-model-add-model-box-flex-6"
          >
            <FormLabel
              required={isNormalUser}
              fontSize={'12px'}
              fontWeight={'500'}
              color={'myGray.900'}
              data-testid="account-model-add-model-box-form-label-1"
            >
              {t('account:model.request_url')}
            </FormLabel>
            <QuestionTip
              label={t('account:model.request_url_tip')}
              data-testid="account-model-add-model-box-question-tip-3"
            />
          </Flex>
          <Input
            {...register('requestUrl', { required: isNormalUser })}
            {...InputStyles}
            data-testid="account-model-add-model-box-input-el-4"
          />
        </GridItem>
        <GridItem colSpan={[1, 2]} data-testid="account-model-add-model-box-grid-item-4">
          <Flex
            alignItems={'center'}
            gap={1}
            mb={2}
            data-testid="account-model-add-model-box-flex-7"
          >
            <FormLabel
              required={isNormalUser}
              fontSize={'12px'}
              fontWeight={'500'}
              color={'myGray.900'}
              data-testid="account-model-add-model-box-form-label-2"
            >
              {t('account:model.request_auth')}
            </FormLabel>
            <QuestionTip
              label={t('account:model.request_auth_tip')}
              data-testid="account-model-add-model-box-question-tip-4"
            />
          </Flex>
          <Input
            {...register('requestAuth', { required: isNormalUser })}
            {...InputStyles}
            type={'password'}
            data-testid="account-model-add-model-box-input-el-5"
          />
        </GridItem>
      </>
    ),
    [isNormalUser, register, t]
  );

  const isShared = useWatch({ control, name: 'isShared' });

  return (
    <>
      <MyModal
        title={t('account:model.edit_model')}
        isOpen
        onClose={onClose}
        maxW={['80vw', '70vw']}
        w="800px"
        h={'100%'}
        px={0}
        py={8}
        headerPx={'32px'}
        data-testid="account-model-add-model-box-modal-1"
      >
        <ModalBody
          key={formRenderKey}
          px={'32px'}
          py={0}
          data-testid="account-model-add-model-box-modal-body-1"
        >
          <Section
            title={t('account:model.basic_config_section')}
            data-testid="account-model-add-model-box-section-el-1"
          >
            <Grid
              templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
              gap={4}
              data-testid="account-model-add-model-box-grid-2"
            >
              <Field
                label={t('account:model.model_id')}
                tip={t('account:model.model_id_tip')}
                required
                data-testid="account-model-add-model-box-field-5"
              >
                <Input
                  {...register('model', { required: true })}
                  {...InputStyles}
                  isReadOnly={!isCustom}
                  data-testid="account-model-add-model-box-input-el-6"
                />
              </Field>
              <Field
                label={t('account:model.alias')}
                tip={t('account:model.alias_tip')}
                required
                data-testid="account-model-add-model-box-field-6"
              >
                <Input
                  {...register('name', { required: true })}
                  {...InputStyles}
                  data-testid="account-model-add-model-box-input-el-7"
                />
              </Field>
              <GridItem colSpan={[1, 2]} data-testid="account-model-add-model-box-grid-item-5">
                <ProviderField
                  control={control}
                  setValue={setValue}
                  providerList={providerList}
                  t={t}
                  data-testid="account-model-add-model-box-providerfield-provider-1"
                />
              </GridItem>
              {CustomApi}
            </Grid>
          </Section>

          {isLLMModel && (
            <Section
              title={t('account:model.params_config_section')}
              data-testid="account-model-add-model-box-section-el-2"
            >
              <Grid
                templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
                gap={'16px'}
                data-testid="account-model-add-model-box-grid-3"
              >
                <Field
                  label={t('common:core.ai.Max context')}
                  required
                  data-testid="account-model-add-model-box-field-7"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="maxContext"
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-max-context-num-input"
                  />
                </Field>

                <Field
                  label={t('common:core.chat.response.module maxToken')}
                  tip={t('account_model:maxToken_tip')}
                  required
                  data-testid="account-model-add-model-box-field-8"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="maxResponse"
                    min={2000}
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-max-response-num-input"
                  />
                </Field>

                <Field
                  label={t('account:model.max_quote')}
                  required
                  data-testid="account-model-add-model-box-field-9"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="quoteMaxToken"
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-quote-max-token-num-input"
                  />
                </Field>

                <Field
                  label={t('account:model.max_temperature')}
                  tip={t('account_model:max_temperature_tip')}
                  data-testid="account-model-add-model-box-field-10"
                >
                  <MyNumberInput
                    register={register}
                    name="maxTemperature"
                    min={0}
                    step={0.1}
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-max-temperature-num-input"
                  />
                </Field>

                <SwitchField
                  label={t('account:model.show_top_p')}
                  field={'showTopP'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-1"
                />

                <SwitchField
                  label={t('account:model.show_stop_sign')}
                  field={'showStopSign'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-2"
                />

                <ResponseFormatField
                  control={control}
                  setValue={setValue}
                  t={t}
                  data-testid="account-model-add-model-box-responseformatfield-form-1"
                />
              </Grid>
            </Section>
          )}

          {isEmbeddingModel && (
            <Section
              title={t('account:model.params_config_section')}
              data-testid="account-model-add-model-box-section-el-3"
            >
              <Grid
                templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
                gap={4}
                data-testid="account-model-add-model-box-grid-4"
              >
                <SwitchField
                  label={t('account:model.normalization')}
                  tip={t('account:model.normalization_tip')}
                  field={'normalization'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-3"
                />
                <Field
                  label={t('account_model:batch_size')}
                  required
                  data-testid="account-model-add-model-box-field-11"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="batchSize"
                    min={1}
                    step={1}
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-batch-size-num-input"
                  />
                </Field>
                <Field
                  label={t('account:model.default_token')}
                  tip={t('account:model.default_token_tip')}
                  required
                  data-testid="account-model-add-model-box-field-12"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="defaultToken"
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-default-token-num-input"
                  />
                </Field>
                <Field
                  label={t('common:core.ai.Max context')}
                  required
                  data-testid="account-model-add-model-box-field-13"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="maxToken"
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-max-token-num-input"
                  />
                </Field>
                <SwitchField
                  label={t('account:model.support_train')}
                  tip={t('account:model.support_train_tip')}
                  field={'supportTrain'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-4"
                />
              </Grid>
            </Section>
          )}

          {isRerankModel && (
            <Section
              title={t('account:model.params_config_section')}
              data-testid="account-model-add-model-box-section-el-4"
            >
              <Grid
                templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
                gap={4}
                data-testid="account-model-add-model-box-grid-5"
              >
                <Field
                  label={t('account_model:rerank_max_token')}
                  tip={t('account_model:rerank_max_token_tip')}
                  required
                  data-testid="account-model-add-model-box-field-14"
                >
                  <MyNumberInput
                    register={register}
                    isRequired
                    name="maxToken"
                    min={1000}
                    {...NumberInputStyles}
                    data-testid="account-model-add-model-box-max-token-num-input-1"
                  />
                </Field>
                <SwitchField
                  label={t('account:model.support_train')}
                  tip={t('account:model.support_train_tip')}
                  field={'supportTrain'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-5"
                />
              </Grid>
            </Section>
          )}

          {isLLMModel && (
            <Section
              title={t('account:model.feature_config_section')}
              data-testid="account-model-add-model-box-section-el-5"
            >
              <Grid
                templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
                gap={4}
                data-testid="account-model-add-model-box-grid-6"
              >
                <SwitchField
                  label={t('account:model.tool_choice')}
                  tip={t('account:model.tool_choice_tip')}
                  field={'toolChoice'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-6"
                />
                <SwitchField
                  label={t('account:model.vision')}
                  tip={t('account:model.vision_tip')}
                  field={'vision'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-7"
                />
                <SwitchField
                  label={t('account:model.reasoning')}
                  tip={t('account:model.reasoning_tip')}
                  field={'reasoning'}
                  register={register}
                  data-testid="account-model-add-model-box-switchfield-el-8"
                />
                {feConfigs?.isPlus && (
                  <SwitchField
                    label={t('account:model.censor')}
                    tip={t('account:model.censor_tip')}
                    field={'censor'}
                    register={register}
                    data-testid="account-model-add-model-box-switchfield-el-9"
                  />
                )}
              </Grid>
            </Section>
          )}

          {priceUnit && feConfigs?.isPlus && (
            <Section
              title={t('account:model.price_config_section')}
              data-testid="account-model-add-model-box-section-el-6"
            >
              {isLLMModel ? (
                <PriceTiersTable
                  control={control}
                  register={register}
                  getValues={getValues}
                  setValue={setValue}
                  t={t}
                  data-testid="account-model-add-model-box-pricetierstable-tab-1"
                />
              ) : (
                <Grid
                  templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
                  gap={4}
                  data-testid="account-model-add-model-box-grid-7"
                >
                  <Field
                    label={`${t('account:model.charsPointsPrice')}`}
                    tip={t('account:model.charsPointsPrice_tip')}
                    data-testid="account-model-add-model-box-field-15"
                  >
                    <Flex
                      alignItems={'center'}
                      gap={2}
                      data-testid="account-model-add-model-box-flex-8"
                    >
                      <MyNumberInput
                        register={register}
                        name="charsPointsPrice"
                        step={0.01}
                        {...NumberInputStyles}
                        data-testid="account-model-add-model-box-chars-points-price-num-input"
                      />
                      <Box
                        flexShrink={0}
                        fontSize={'12px'}
                        color={'myGray.900'}
                        data-testid="account-model-add-model-box-box-12"
                      >
                        / 1k Tokens
                      </Box>
                    </Flex>
                  </Field>
                </Grid>
              )}
            </Section>
          )}

          <Section
            title={t('common:Other')}
            showBorder={false}
            data-testid="account-model-add-model-box-section-el-7"
          >
            <Grid
              templateColumns={['1fr', 'repeat(2, minmax(0, 1fr))']}
              gap={4}
              data-testid="account-model-add-model-box-grid-8"
            >
              {isLLMModel && (
                <Field
                  label={t('account:model.default_system_chat_prompt')}
                  tip={t('account:model.default_system_chat_prompt_tip')}
                  colSpan={[1, 2]}
                  data-testid="account-model-add-model-box-field-16"
                >
                  <MyTextarea
                    {...register('defaultSystemChatPrompt')}
                    {...MultilineInputStyles}
                    minH={'110px'}
                    data-testid="account-model-add-model-box-mytextarea-el-1"
                  />
                </Field>
              )}
              {(isLLMModel || isEmbeddingModel) && (
                <DefaultConfigField
                  control={control}
                  setValue={setValue}
                  label={
                    isLLMModel
                      ? t('account:model.default_config')
                      : t('account:model.defaultConfig')
                  }
                  tip={
                    isLLMModel
                      ? t('account:model.default_config_tip')
                      : t('account:model.defaultConfig_tip')
                  }
                  data-testid="account-model-add-model-box-defaultconfigfield-el-1"
                />
              )}
              {isTTSModel && (
                <VoicesField
                  control={control}
                  setValue={setValue}
                  t={t}
                  data-testid="account-model-add-model-box-voicesfield-el-1"
                />
              )}
              <SwitchField
                label={t('account:model.test_mode')}
                tip={t('account:model.test_mode_tip')}
                field={'testMode'}
                register={register}
                data-testid="account-model-add-model-box-switchfield-el-10"
              />
            </Grid>
          </Section>
        </ModalBody>
        <ModalFooter
          display={'flex'}
          w="full"
          px={'32px'}
          py={0}
          mt={4}
          alignItems={'center'}
          data-testid="account-model-add-model-box-modal-footer-1"
        >
          <Flex
            alignItems={'center'}
            gap={2}
            mr={'auto'}
            data-testid="account-model-add-model-box-flex-9"
          >
            <Flex
              alignItems={'center'}
              bg={'myGray.100'}
              borderRadius={'full'}
              p={'2px'}
              data-testid="account-model-add-model-box-flex-10"
            >
              {[
                { value: true, label: t('account:model.permission_public') },
                { value: false, label: t('account:model.permission_private') }
              ].map((item) => (
                <Box
                  key={String(item.value)}
                  px={3}
                  py={'4px'}
                  borderRadius={'full'}
                  cursor={'pointer'}
                  fontSize={'sm'}
                  fontWeight={'500'}
                  bg={isShared === item.value ? 'white' : 'transparent'}
                  boxShadow={isShared === item.value ? 'sm' : 'none'}
                  color={isShared === item.value ? 'primary.700' : 'myGray.500'}
                  transition={'all 0.15s'}
                  onClick={() => setValue('isShared', item.value)}
                  data-testid="account-model-add-model-box-box-13"
                >
                  {item.label}
                </Box>
              ))}
            </Flex>
            <QuestionTip
              label={t('account:model.permission_tip')}
              data-testid="account-model-add-model-box-question-tip-5"
            />
          </Flex>

          {!modelData.isCustom && (
            <Button
              isLoading={loadingDefaultConfig}
              variant={'whiteBase'}
              mr={4}
              size={'md'}
              onClick={() => loadDefaultConfig(modelData.id)}
              data-testid="account-model-add-model-box-btn-2"
            >
              {t('account:reset_default')}
            </Button>
          )}

          <Box data-testid="account-model-add-model-box-box-14">
            <Button
              variant={'whiteBase'}
              mr={3}
              size={'md'}
              onClick={onClose}
              data-testid="account-model-add-model-box-close-btn"
            >
              {t('common:Cancel')}
            </Button>
            <Button
              size={'md'}
              isLoading={updatingModel}
              onClick={handleSubmit(updateModel)}
              data-testid="account-model-add-model-box-submit-btn"
            >
              {t('common:Confirm')}
            </Button>
          </Box>
        </ModalFooter>
      </MyModal>

      <ModelReferenceModal
        isOpen={referenceDialog.isOpen}
        references={referenceDialog.references}
        onClose={() => setReferenceDialog({ isOpen: false, references: [] })}
        data-testid="account-model-add-model-box-modelreferencemodal-modal-1"
      />
    </>
  );
};

export default function Dom() {
  return <></>;
}
