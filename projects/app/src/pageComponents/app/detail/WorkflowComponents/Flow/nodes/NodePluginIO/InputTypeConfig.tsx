import {
  Box,
  Button,
  Checkbox,
  Flex,
  FormControl,
  Grid,
  HStack,
  Input,
  Stack,
  Switch,
  Textarea,
  useDisclosure
} from '@chakra-ui/react';
import {
  VariableInputEnum,
  WorkflowIOValueTypeEnum
} from '@fastgpt/global/core/workflow/constants';
import {
  FlowNodeInputTypeEnum,
  FlowValueTypeMap
} from '@fastgpt/global/core/workflow/node/constant';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MultipleSelect, {
  useMultipleSelect
} from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import JsonEditor from '@fastgpt/web/components/common/Textarea/JsonEditor';
import React, { useCallback, useMemo, useState } from 'react';
import { useFieldArray, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Avatar from '@fastgpt/web/components/common/Avatar';
import DndDrag, { Draggable } from '@fastgpt/web/components/common/DndDrag';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import TimeInput from '@/components/core/app/formRender/TimeInput';

import MySlider from '@/components/Slider';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useUserStore } from '@/web/support/user/useUserStore';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import RadioGroup from '@fastgpt/web/components/common/Radio/RadioGroup';
import { SfDatasetSelectModal } from '@/components/core/app/sfDatasetSelectModal';
import type { EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.schema';
import AIModelSelector from '@/components/Select/AIModelSelector';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import type { SelectedDatasetType } from '@fastgpt/global/core/workflow/type/io';
import { FileTypeSelectorPanel } from '@fastgpt/web/components/core/app/FileTypeSelector';
import InputSlider from '@fastgpt/web/components/common/MySlider/InputSlider';
import { ReferSelector, useReference } from '../render/RenderInput/templates/Reference';

const InputTypeConfig = ({
  form,
  isEdit,
  onClose,
  type,
  inputType,
  defaultValueType,
  nodeId,
  onSubmitSuccess,
  onSubmitError
}: {
  // Common fields
  form: UseFormReturn<any, any>;
  isEdit: boolean;
  onClose: () => void;
  type: 'plugin' | 'formInput' | 'variable';
  inputType: FlowNodeInputTypeEnum | VariableInputEnum;

  // Plugin-specific fields
  defaultValueType?: WorkflowIOValueTypeEnum;

  // FormInput-specific fields
  nodeId?: string;

  // Update methods
  onSubmitSuccess: (data: any, action: 'confirm' | 'continue') => void;
  onSubmitError: (e: Object) => void;
}) => {
  const { t } = useTranslation();
  const defaultListValue = { label: t('common:None'), value: '' };
  const { feConfigs, llmModelList } = useSystemStore();
  const { teamPlanStatus } = useUserStore();

  const availableModels = useMemoEnhance(() => {
    return llmModelList.map((model) => ({
      value: model.id,
      label: model.name
    }));
  }, [llmModelList]);

  const typeLabels = useMemo(() => {
    return {
      name: {
        formInput: t('common:core.module.input_name'),
        plugin: t('common:core.module.Field Name'),
        variable: t('workflow:Variable_name')
      },
      description: {
        formInput: t('common:core.module.input_description'),
        plugin: t('workflow:field_description'),
        variable: t('workflow:variable_description')
      }
    };
  }, [t]);

  const { register, setValue, handleSubmit, control, watch, getValues } = form;
  const maxLength = watch('maxLength');
  const max = watch('max');
  const min = watch('min');
  const minLength = watch('minLength');
  const defaultValue = watch('defaultValue');
  const valueType = watch('valueType');

  const timeGranularity = watch('timeGranularity');
  const timeRangeStart = watch('timeRangeStart');
  const timeRangeEnd = watch('timeRangeEnd');
  const timeRangeStartDefault =
    inputType === VariableInputEnum.timeRangeSelect && Array.isArray(defaultValue)
      ? defaultValue?.[0]
      : undefined;
  const timeRangeEndDefault =
    inputType === VariableInputEnum.timeRangeSelect && Array.isArray(defaultValue)
      ? defaultValue?.[1]
      : undefined;

  const maxFiles = watch('maxFiles') ?? 5;
  // 文件数量限制：团队套餐 || 系统配置 || 默认值
  const maxSelectFiles = Math.min(
    teamPlanStatus?.standard?.maxUploadFileCount || feConfigs.uploadFileMaxAmount,
    50
  );
  const canSelectFile = watch('canSelectFile') ?? true;
  const canSelectImg = watch('canSelectImg');
  const canSelectVideo = watch('canSelectVideo');
  const canSelectAudio = watch('canSelectAudio');
  const canSelectCustomFileExtension = watch('canSelectCustomFileExtension');
  const customFileExtensionList = watch('customFileExtensionList');
  const canLocalUpload = watch('canLocalUpload') ?? true;
  const canUrlUpload = watch('canUrlUpload');

  const {
    isOpen: isOpenDatasetSelect,
    onOpen: onOpenDatasetSelect,
    onClose: onCloseDatasetSelect
  } = useDisclosure();
  const datasetOptions = watch('datasetOptions');

  const selectValueTypeList = watch('customInputConfig.selectValueTypeList');
  const { isSelectAll: isSelectAllValueType, setIsSelectAll: setIsSelectAllValueType } =
    useMultipleSelect(selectValueTypeList, false);

  const toolDescription = watch('toolDescription');
  const isToolInput = !!toolDescription;

  const listValue = watch('list') ?? [];
  const listInputType = watch('listInputType') as
    | FlowNodeInputTypeEnum.reference
    | FlowNodeInputTypeEnum.custom
    | undefined;
  const listReference = watch('listReference');

  // 是否是 formInput + select/multipleSelect 的引用模式
  const isFormInputSelectWithReference =
    type === 'formInput' &&
    (inputType === FlowNodeInputTypeEnum.select ||
      inputType === FlowNodeInputTypeEnum.multipleSelect) &&
    listInputType === FlowNodeInputTypeEnum.reference;

  const { referenceList } = useReference({
    nodeId: nodeId ?? '',
    valueType: WorkflowIOValueTypeEnum.arrayString
  });

  const {
    fields: selectEnums,
    append: appendEnums,
    remove: removeEnums
  } = useFieldArray({
    control,
    name: 'list'
  });

  const mergedSelectEnums = selectEnums.map((field, index) => ({
    ...field,
    ...listValue[index]
  }));

  const handleRemoveEnum = useCallback(
    (index: number) => {
      const removedValue = mergedSelectEnums[index]?.value;
      removeEnums(index);

      if (!removedValue) return;

      if (inputType === FlowNodeInputTypeEnum.multipleSelect) {
        const cur = getValues('defaultValue');
        if (Array.isArray(cur) && cur.includes(removedValue)) {
          setValue(
            'defaultValue',
            cur.filter((v: string) => v !== removedValue)
          );
        }
      } else if (inputType === FlowNodeInputTypeEnum.select) {
        if (getValues('defaultValue') === removedValue) {
          setValue('defaultValue', '');
        }
      }
    },
    [mergedSelectEnums, removeEnums, inputType, getValues, setValue]
  );

  const isLastEnumEmpty = !mergedSelectEnums[mergedSelectEnums.length - 1]?.label;

  const valueTypeSelectList = Object.values(FlowValueTypeMap)
    .filter((item) => !item.abandon)
    .map((item) => ({
      label: t(item.label as any),
      value: item.value
    }));

  const showValueTypeSelect =
    inputType === FlowNodeInputTypeEnum.reference ||
    inputType === FlowNodeInputTypeEnum.customVariable ||
    inputType === FlowNodeInputTypeEnum.hidden ||
    inputType === VariableInputEnum.custom ||
    inputType === VariableInputEnum.internal;

  const showRequired = useMemo(() => {
    const list = [
      FlowNodeInputTypeEnum.addInputParam,
      FlowNodeInputTypeEnum.customVariable,
      FlowNodeInputTypeEnum.hidden,
      FlowNodeInputTypeEnum.switch,
      VariableInputEnum.switch,
      VariableInputEnum.custom,
      VariableInputEnum.internal
    ];
    return !list.includes(inputType);
  }, [inputType]);

  const showMaxLenInput = useMemo(() => {
    const list = [FlowNodeInputTypeEnum.input];
    return list.includes(inputType as FlowNodeInputTypeEnum);
  }, [inputType]);

  const showMinMaxInput = useMemo(() => {
    const list = [FlowNodeInputTypeEnum.numberInput];
    return list.includes(inputType as FlowNodeInputTypeEnum);
  }, [inputType]);

  const showDefaultValue = useMemo(() => {
    const map = {
      [FlowNodeInputTypeEnum.input]: true,
      [FlowNodeInputTypeEnum.JSONEditor]: true,
      [FlowNodeInputTypeEnum.numberInput]: true,
      [FlowNodeInputTypeEnum.switch]: true,
      [FlowNodeInputTypeEnum.select]: true,
      [FlowNodeInputTypeEnum.multipleSelect]: true,
      [FlowNodeInputTypeEnum.selectLLMModel]: true,
      [FlowNodeInputTypeEnum.customVariable]: true,
      [FlowNodeInputTypeEnum.hidden]: true,
      [VariableInputEnum.custom]: true,
      [VariableInputEnum.internal]: true,
      [VariableInputEnum.timePointSelect]: true,
      [VariableInputEnum.timeRangeSelect]: true,
      [VariableInputEnum.llmSelect]: true,
      [VariableInputEnum.datasetSelect]: true
    };

    return map[inputType as keyof typeof map];
  }, [inputType]);

  const showIsToolInput = useMemo(() => {
    const list = [
      FlowNodeInputTypeEnum.reference,
      FlowNodeInputTypeEnum.JSONEditor,
      FlowNodeInputTypeEnum.input,
      FlowNodeInputTypeEnum.numberInput,
      FlowNodeInputTypeEnum.switch,
      FlowNodeInputTypeEnum.select,
      FlowNodeInputTypeEnum.multipleSelect
    ];
    return type === 'plugin' && list.includes(inputType as FlowNodeInputTypeEnum);
  }, [inputType, type]);

  const filterValidField = useCallback(
    (data: Record<string, any>) => {
      const commonData: Record<string, any> = {
        renderTypeList: data.renderTypeList,
        type: data.type,

        key: data.key,
        label: data.label,
        valueType: data.valueType,
        valueDesc: data.valueDesc,
        description: data.description,
        toolDescription: data.toolDescription,
        required: data.required,
        defaultValue: data.defaultValue
      };

      switch (inputType) {
        case FlowNodeInputTypeEnum.input:
        case FlowNodeInputTypeEnum.textarea:
          commonData.maxLength = data.maxLength;
          break;
        case FlowNodeInputTypeEnum.numberInput:
          commonData.max = data.max;
          commonData.min = data.min;
          break;
        case FlowNodeInputTypeEnum.select:
        case FlowNodeInputTypeEnum.multipleSelect: {
          const cleanList = (data.list ?? []).filter(
            (item: { label?: string; value?: string }) => !!item?.label
          );
          commonData.list = cleanList;
          if (type === 'formInput') {
            commonData.listInputType = data.listInputType;
            commonData.listReference = data.listReference;
          }
          const validValues = new Set(cleanList.map((item: { value: string }) => item.value));
          if (inputType === FlowNodeInputTypeEnum.multipleSelect) {
            commonData.defaultValue = Array.isArray(commonData.defaultValue)
              ? commonData.defaultValue.filter((v: string) => validValues.has(v))
              : commonData.defaultValue;
          } else if (commonData.defaultValue && !validValues.has(commonData.defaultValue)) {
            commonData.defaultValue = '';
          }
          break;
        }
        case FlowNodeInputTypeEnum.addInputParam:
          commonData.customInputConfig = data.customInputConfig;
          break;
        case FlowNodeInputTypeEnum.fileSelect:
          commonData.canLocalUpload = data.canLocalUpload ?? true;
          commonData.canUrlUpload = data.canUrlUpload;
          commonData.canSelectFile = data.canSelectFile ?? true;
          commonData.canSelectImg = data.canSelectImg;
          commonData.canSelectVideo = data.canSelectVideo;
          commonData.canSelectAudio = data.canSelectAudio;
          commonData.canSelectCustomFileExtension = data.canSelectCustomFileExtension;
          commonData.customFileExtensionList = data.customFileExtensionList;
          commonData.maxFiles = data.maxFiles ?? 5;
          break;
        case FlowNodeInputTypeEnum.timePointSelect:
        case FlowNodeInputTypeEnum.timeRangeSelect:
          commonData.timeGranularity = data.timeGranularity;
          commonData.timeRangeStart = data.timeRangeStart;
          commonData.timeRangeEnd = data.timeRangeEnd;
          break;
        case FlowNodeInputTypeEnum.password:
          commonData.minLength = data.minLength;
          break;
      }

      if (inputType === VariableInputEnum.datasetSelect) {
        commonData.datasetOptions = data.datasetOptions;
      }

      if (inputType === VariableInputEnum.file) {
        commonData.canSelectFile = data.canSelectFile;
        commonData.canSelectImg = data.canSelectImg;
        commonData.canSelectVideo = data.canSelectVideo;
        commonData.canSelectAudio = data.canSelectAudio;
        commonData.canSelectCustomFileExtension = data.canSelectCustomFileExtension;
        commonData.customFileExtensionList = data.customFileExtensionList;
        commonData.canLocalUpload = data.canLocalUpload;
        commonData.canUrlUpload = data.canUrlUpload;
        commonData.maxFiles = data.maxFiles;
      }

      if (commonData.timeRangeStart) {
        commonData.timeRangeStart = formatTime2YMDHMS(new Date(commonData.timeRangeStart));
      }
      if (commonData.timeRangeEnd) {
        commonData.timeRangeEnd = formatTime2YMDHMS(new Date(commonData.timeRangeEnd));
      }
      if (inputType === FlowNodeInputTypeEnum.timePointSelect && commonData.defaultValue) {
        commonData.defaultValue = formatTime2YMDHMS(new Date(commonData.defaultValue));
      } else if (
        inputType === FlowNodeInputTypeEnum.timeRangeSelect &&
        Array.isArray(commonData.defaultValue)
      ) {
        commonData.defaultValue = commonData.defaultValue.map((item) =>
          item ? formatTime2YMDHMS(new Date(item)) : ''
        );
      }

      return commonData;
    },
    [inputType, type]
  );

  return (
    <Stack
      flex={1}
      borderLeft={'1px solid #F0F1F6'}
      justifyContent={'space-between'}
      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-7"
    >
      <Flex
        flexDirection={'column'}
        p={8}
        gap={4}
        flex={'1 0 0'}
        overflow={'auto'}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-8"
      >
        <Flex
          alignItems={'center'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-9"
        >
          <FormLabel
            flex={'0 0 132px'}
            fontWeight={'medium'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-10"
          >
            {typeLabels.name[type] || typeLabels.name.formInput}
          </FormLabel>
          <Input
            bg={'myGray.50'}
            maxLength={30}
            placeholder="appointment/sql"
            {...register('label', {
              required: true
            })}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-11"
          />
        </Flex>
        <Flex
          alignItems={'flex-start'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-12"
        >
          <FormLabel
            flex={'0 0 132px'}
            fontWeight={'medium'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-13"
          >
            {typeLabels.description[type] || typeLabels.description.plugin}
          </FormLabel>
          <Textarea
            bg={'myGray.50'}
            placeholder={t('workflow:field_description_placeholder')}
            rows={3}
            minH={10}
            {...register('description', {
              required: showIsToolInput && isToolInput ? true : false
            })}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-14"
          />
        </Flex>

        {/* value type */}
        {type !== 'formInput' && (
          <Flex
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-15"
          >
            <FormLabel
              flex={'0 0 132px'}
              fontWeight={'medium'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-16"
            >
              {t('common:core.module.Data Type')}
            </FormLabel>
            {showValueTypeSelect ? (
              <Box
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-17"
              >
                <MySelect<WorkflowIOValueTypeEnum>
                  list={valueTypeSelectList.filter(
                    (item) => item.value !== WorkflowIOValueTypeEnum.arrayAny
                  )}
                  value={valueType}
                  onChange={(e) => {
                    setValue('valueType', e);
                  }}
                />
              </Box>
            ) : (
              <Box
                fontSize={'14px'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-18"
              >
                {defaultValueType ? t(FlowValueTypeMap[defaultValueType]?.label as any) : ''}
              </Box>
            )}
          </Flex>
        )}
        {showRequired && (
          <Flex
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-19"
          >
            <FormLabel
              flex={'0 0 132px'}
              fontWeight={'medium'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-20"
            >
              {t('workflow:field_required')}
            </FormLabel>
            <Switch
              {...register('required')}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-21"
            />
          </Flex>
        )}
        {/* reference */}
        {showIsToolInput && (
          <>
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-22"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-23"
              >
                {t('workflow:field_used_as_tool_input')}
              </FormLabel>
              <Switch
                isChecked={isToolInput}
                onChange={(e) => {
                  setValue('toolDescription', e.target.checked ? 'sign' : '');
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-24"
              />
            </Flex>
          </>
        )}

        {showMaxLenInput && (
          <Flex
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-25"
          >
            <FormLabel
              flex={'0 0 132px'}
              fontWeight={'medium'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-26"
            >
              {t('common:core.module.Max Length')}
            </FormLabel>
            <MyNumberInput
              placeholder={t('common:core.module.Max Length placeholder')}
              value={maxLength}
              max={50000}
              onChange={(e) => {
                // @ts-ignore
                setValue('maxLength', e ?? '');
              }}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-27"
            />
          </Flex>
        )}

        {showMinMaxInput && (
          <>
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-28"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-29"
              >
                {t('common:core.module.Max Value')}
              </FormLabel>
              <MyNumberInput
                value={max}
                onChange={(e) => {
                  // @ts-ignore
                  setValue('max', e ?? '');
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-30"
              />
            </Flex>
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-31"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-32"
              >
                {t('common:core.module.Min Value')}
              </FormLabel>
              <MyNumberInput
                value={min}
                onChange={(e) => {
                  // @ts-ignore
                  setValue('min', e ?? '');
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-33"
              />
            </Flex>
          </>
        )}

        {(inputType === VariableInputEnum.timePointSelect ||
          inputType === VariableInputEnum.timeRangeSelect) && (
          <>
            <Flex data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-34">
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-35"
              >
                {t('app:time_granularity')}
              </FormLabel>
              <RadioGroup
                list={[
                  { title: t('common:day'), value: 'day' },
                  { title: t('common:hour'), value: 'hour' },
                  { title: t('common:minute'), value: 'minute' },
                  { title: t('common:second'), value: 'second' }
                ]}
                value={timeGranularity || 'day'}
                onChange={(value) => setValue('timeGranularity', value)}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-36"
              />
            </Flex>
            <Flex
              alignItems={'flex-top'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-37"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-38"
              >
                {t('app:time_range_limit')}
              </FormLabel>
              <Flex
                flexDirection={'column'}
                gap={3}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-39"
              >
                <Box data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-40">
                  <Box
                    color={'myGray.500'}
                    fontSize="12px"
                    mb={1}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-41"
                  >
                    {t('app:time_range_start')}
                  </Box>
                  <TimeInput
                    value={timeRangeStart ? new Date(timeRangeStart) : undefined}
                    onDateTimeChange={(date) => {
                      setValue('timeRangeStart', date);
                    }}
                    popPosition="top"
                    timeGranularity={timeGranularity || 'day'}
                    maxDate={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-42"
                  />
                </Box>
                <Box data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-43">
                  <Box
                    color={'myGray.500'}
                    fontSize="12px"
                    mb={1}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-44"
                  >
                    {t('app:time_range_end')}
                  </Box>
                  <TimeInput
                    value={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
                    onDateTimeChange={(date) => {
                      setValue('timeRangeEnd', date);
                    }}
                    popPosition="top"
                    timeGranularity={timeGranularity || 'day'}
                    minDate={timeRangeStart ? new Date(timeRangeStart) : undefined}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-45"
                  />
                </Box>
              </Flex>
            </Flex>
          </>
        )}

        {showDefaultValue && (
          <Flex
            alignItems={'center'}
            minH={'40px'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-46"
          >
            <FormLabel
              flex={'0 0 132px'}
              fontWeight={'medium'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-47"
            >
              {t('common:core.module.Default Value')}
            </FormLabel>
            <Flex
              flex={1}
              h={10}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-48"
            >
              {(inputType === FlowNodeInputTypeEnum.numberInput ||
                ((inputType === VariableInputEnum.custom ||
                  inputType === VariableInputEnum.internal ||
                  inputType === FlowNodeInputTypeEnum.customVariable ||
                  inputType === FlowNodeInputTypeEnum.hidden) &&
                  valueType === WorkflowIOValueTypeEnum.number)) && (
                <MyNumberInput
                  value={defaultValue}
                  min={min ? min : undefined}
                  max={max ? max : undefined}
                  onChange={(e) => {
                    // @ts-ignore
                    setValue('defaultValue', e ?? '');
                  }}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-49"
                />
              )}
              {(inputType === FlowNodeInputTypeEnum.input ||
                ((inputType === VariableInputEnum.custom ||
                  inputType === VariableInputEnum.internal ||
                  inputType === FlowNodeInputTypeEnum.customVariable ||
                  inputType === FlowNodeInputTypeEnum.hidden) &&
                  valueType === WorkflowIOValueTypeEnum.string)) && (
                <MyTextarea
                  value={defaultValue}
                  onChange={(e) => setValue('defaultValue', e.target.value)}
                  bg={'myGray.50'}
                  autoHeight
                  title={t('common:core.module.Default Value')}
                  minH={40}
                  maxH={100}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-50"
                />
              )}
              {(inputType === FlowNodeInputTypeEnum.JSONEditor ||
                ((inputType === VariableInputEnum.custom ||
                  inputType === VariableInputEnum.internal ||
                  inputType === FlowNodeInputTypeEnum.customVariable ||
                  inputType === FlowNodeInputTypeEnum.hidden) &&
                  ![
                    WorkflowIOValueTypeEnum.number,
                    WorkflowIOValueTypeEnum.string,
                    WorkflowIOValueTypeEnum.boolean
                  ].includes(valueType))) && (
                <JsonEditor
                  bg={'myGray.50'}
                  resize
                  w={'full'}
                  onChange={(e) => {
                    setValue('defaultValue', e);
                  }}
                  value={defaultValue}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-51"
                />
              )}
              {(inputType === FlowNodeInputTypeEnum.switch ||
                ((inputType === VariableInputEnum.custom ||
                  inputType === VariableInputEnum.internal ||
                  inputType === FlowNodeInputTypeEnum.customVariable ||
                  inputType === FlowNodeInputTypeEnum.hidden) &&
                  valueType === WorkflowIOValueTypeEnum.boolean)) && (
                <Flex
                  h={10}
                  alignItems={'center'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-52"
                >
                  <Switch
                    {...register('defaultValue')}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-53"
                  />
                </Flex>
              )}
              {inputType === FlowNodeInputTypeEnum.select && !isFormInputSelectWithReference && (
                <MySelect<string>
                  list={[defaultListValue, ...listValue]
                    .filter((item) => item.label !== '')
                    .map((item) => ({
                      label: item.label,
                      value: item.value
                    }))}
                  value={
                    defaultValue && listValue.map((item: any) => item.value).includes(defaultValue)
                      ? defaultValue
                      : ''
                  }
                  onChange={(e) => {
                    setValue('defaultValue', e);
                  }}
                  w={'200px'}
                />
              )}
              {inputType === FlowNodeInputTypeEnum.multipleSelect &&
                !isFormInputSelectWithReference && (
                  <MultipleSelect<string>
                    w={'full'}
                    bg={'myGray.50'}
                    list={listValue
                      .filter((item: any) => item.label !== '')
                      .map((item: any) => ({
                        label: item.label,
                        value: item.value
                      }))}
                    placeholder={t('workflow:select_default_option')}
                    value={defaultValue || []}
                    onSelect={(val) => setValue('defaultValue', val)}
                    isSelectAll={
                      defaultValue &&
                      defaultValue.length ===
                        listValue.filter((item: any) => item.label !== '').length
                    }
                  />
                )}
              {(inputType === FlowNodeInputTypeEnum.select ||
                inputType === FlowNodeInputTypeEnum.multipleSelect) &&
                isFormInputSelectWithReference && (
                  <MySelect<string>
                    list={[defaultListValue]}
                    value={''}
                    onChange={() => {}}
                    w={'200px'}
                    isDisabled
                  />
                )}
              {inputType === VariableInputEnum.timePointSelect && (
                <TimeInput
                  value={defaultValue ? new Date(defaultValue) : undefined}
                  onDateTimeChange={(date) => {
                    setValue('defaultValue', date);
                  }}
                  popPosition="top"
                  timeGranularity={timeGranularity || 'day'}
                  minDate={timeRangeStart ? new Date(timeRangeStart) : undefined}
                  maxDate={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-54"
                />
              )}
              {inputType === VariableInputEnum.timeRangeSelect && (
                <Flex
                  flexDirection={'column'}
                  gap={3}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-55"
                >
                  <Box data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-56">
                    <Box
                      color={'myGray.500'}
                      fontSize="12px"
                      mb={1}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-57"
                    >
                      {t('app:time_range_start')}
                    </Box>
                    <TimeInput
                      value={timeRangeStartDefault}
                      onDateTimeChange={(date) => {
                        setValue('defaultValue', [date, timeRangeEndDefault]);
                      }}
                      popPosition="top"
                      timeGranularity={timeGranularity || 'day'}
                      minDate={timeRangeStart ? new Date(timeRangeStart) : undefined}
                      maxDate={
                        timeRangeEndDefault && timeRangeEnd
                          ? new Date(
                              Math.min(
                                new Date(timeRangeEndDefault).getTime(),
                                new Date(timeRangeEnd).getTime()
                              )
                            )
                          : timeRangeEndDefault
                            ? new Date(timeRangeEndDefault)
                            : timeRangeEnd
                              ? new Date(timeRangeEnd)
                              : undefined
                      }
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-58"
                    />
                  </Box>
                  <Box data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-59">
                    <Box
                      color={'myGray.500'}
                      fontSize="12px"
                      mb={1}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-60"
                    >
                      {t('app:time_range_end')}
                    </Box>
                    <TimeInput
                      value={timeRangeEndDefault}
                      onDateTimeChange={(date) => {
                        setValue('defaultValue', [timeRangeStartDefault, date]);
                      }}
                      popPosition="top"
                      timeGranularity={timeGranularity || 'day'}
                      minDate={
                        timeRangeStartDefault && timeRangeStart
                          ? new Date(
                              Math.max(
                                new Date(timeRangeStartDefault).getTime(),
                                new Date(timeRangeStart).getTime()
                              )
                            )
                          : timeRangeStartDefault
                            ? new Date(timeRangeStartDefault)
                            : timeRangeStart
                              ? new Date(timeRangeStart)
                              : undefined
                      }
                      maxDate={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-61"
                    />
                  </Box>
                </Flex>
              )}
              {(inputType === VariableInputEnum.llmSelect ||
                inputType === FlowNodeInputTypeEnum.selectLLMModel) && (
                <Box
                  flex={'1'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-62"
                >
                  <AIModelSelector
                    value={defaultValue}
                    list={availableModels}
                    onChange={(model) => {
                      setValue('defaultValue', model);
                    }}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-63"
                  />
                </Box>
              )}
              {inputType === VariableInputEnum.datasetSelect && (
                <MultipleSelect<string>
                  bg={'myGray.50'}
                  h={9}
                  w={'full'}
                  list={
                    datasetOptions?.map((item: SelectedDatasetType) => ({
                      label: item.name,
                      value: item.datasetId,
                      icon: item.avatar
                    })) || []
                  }
                  placeholder={t('workflow:select_default_option')}
                  value={
                    defaultValue
                      ? defaultValue.map((item: SelectedDatasetType) => item.datasetId)
                      : []
                  }
                  onSelect={(selectedIds) => {
                    const selectedDatasets = selectedIds
                      .map((id) =>
                        datasetOptions?.find((item: SelectedDatasetType) => item.datasetId === id)
                      )
                      .filter(Boolean);
                    setValue('defaultValue', selectedDatasets);
                  }}
                  isSelectAll={
                    defaultValue &&
                    defaultValue.length === datasetOptions?.length &&
                    datasetOptions?.length > 0
                  }
                />
              )}
            </Flex>
          </Flex>
        )}
        {inputType === FlowNodeInputTypeEnum.addInputParam && (
          <>
            <Box
              w={'full'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-64"
            >
              <HStack
                mb={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-65"
              >
                <FormLabel
                  fontWeight={'medium'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-66"
                >
                  {t('workflow:optional_value_type')}
                </FormLabel>
                <QuestionTip
                  label={t('workflow:optional_value_type_tip')}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-67"
                />
              </HStack>
              <MultipleSelect<WorkflowIOValueTypeEnum>
                list={valueTypeSelectList}
                bg={'myGray.50'}
                minH={'40px'}
                py={2}
                value={selectValueTypeList || []}
                onSelect={(e) => {
                  setValue('customInputConfig.selectValueTypeList', e);
                }}
                isSelectAll={isSelectAllValueType}
                setIsSelectAll={setIsSelectAllValueType}
              />
            </Box>
          </>
        )}

        {(inputType === FlowNodeInputTypeEnum.select ||
          inputType == FlowNodeInputTypeEnum.multipleSelect) && (
          <>
            {/* formInput 模式：显示"选项"label行 + 普通下拉切换 */}
            {type === 'formInput' && (
              <Flex
                alignItems={'center'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-68"
              >
                <FormLabel
                  flex={'0 0 132px'}
                  fontWeight={'medium'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-69"
                >
                  {t('workflow:list_options')}
                </FormLabel>
                <MySelect<FlowNodeInputTypeEnum.reference | FlowNodeInputTypeEnum.custom>
                  list={[
                    {
                      label: t('workflow:list_options_mode_reference'),
                      value: FlowNodeInputTypeEnum.reference
                    },
                    {
                      label: t('workflow:list_options_mode_manual'),
                      value: FlowNodeInputTypeEnum.custom
                    }
                  ]}
                  value={listInputType ?? FlowNodeInputTypeEnum.custom}
                  onChange={(newType) => {
                    setValue('listInputType', newType);
                    setValue('listReference', undefined);
                    setValue(
                      'defaultValue',
                      inputType === FlowNodeInputTypeEnum.multipleSelect ? [] : ''
                    );
                  }}
                />
              </Flex>
            )}

            {/* formInput 引用模式：显示"选项变量"label + 引用变量选择器 */}
            {isFormInputSelectWithReference && (
              <Flex
                alignItems={'center'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-70"
              >
                <FormLabel
                  flex={'0 0 132px'}
                  fontWeight={'medium'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-71"
                >
                  {t('workflow:list_options_variable')}
                </FormLabel>
                <Box
                  flex={1}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-72"
                >
                  <ReferSelector
                    isArray={true}
                    list={referenceList}
                    value={listReference as [string, string][]}
                    onSelect={(val) => setValue('listReference', val)}
                    listLayout="wrap"
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-73"
                  />
                </Box>
              </Flex>
            )}

            {/* 手动输入模式：plugin 始终显示，formInput 非引用模式时显示 */}
            {!isFormInputSelectWithReference && (
              <>
                <DndDrag<{ id: string; value: string }>
                  onDragEndCb={(list) => {
                    const newOrder = list.map((item) => item.id);
                    const newSelectEnums = newOrder
                      .map((id) => mergedSelectEnums.find((item) => item.id === id))
                      .filter(Boolean) as { id: string; value: string }[];
                    removeEnums();
                    newSelectEnums.forEach((item) =>
                      appendEnums({ label: item.value, value: item.value })
                    );

                    // 防止最后一个元素被focus
                    setTimeout(() => {
                      if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                      }
                    }, 0);
                  }}
                  dataList={mergedSelectEnums}
                  renderClone={(provided, snapshot, rubric) => {
                    return (
                      <Box
                        bg={'myGray.50'}
                        border={'1px solid'}
                        borderColor={'myGray.200'}
                        p={2}
                        borderRadius="md"
                        boxShadow="md"
                        {...provided.draggableProps}
                        {...provided.dragHandleProps}
                        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-74"
                      >
                        {mergedSelectEnums[rubric.source.index].value}
                      </Box>
                    );
                  }}
                >
                  {({ provided }) => (
                    <Box
                      {...provided.droppableProps}
                      ref={provided.innerRef}
                      display={'flex'}
                      flexDirection={'column'}
                      gap={4}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-75"
                    >
                      {mergedSelectEnums.map((item, i) => (
                        <Draggable
                          key={item.id}
                          draggableId={item.id}
                          index={i}
                          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-76"
                        >
                          {(provided, snapshot) => (
                            <Box
                              ref={provided.innerRef}
                              {...provided.draggableProps}
                              style={{
                                ...provided.draggableProps.style,
                                opacity: snapshot.isDragging ? 0.8 : 1
                              }}
                              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-77"
                            >
                              <Flex
                                alignItems={'center'}
                                position={'relative'}
                                transform={snapshot.isDragging ? `scale(0.5)` : ''}
                                transformOrigin={'top left'}
                                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-78"
                              >
                                <FormLabel
                                  flex={'0 0 132px'}
                                  fontWeight={'medium'}
                                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-79"
                                >
                                  {`${t('common:core.module.variable.variable options')} ${i + 1}`}
                                </FormLabel>
                                <FormControl data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-80">
                                  <Input
                                    fontSize={'12px'}
                                    bg={'myGray.50'}
                                    placeholder={`${t('common:core.module.variable.variable options')} ${i + 1}`}
                                    {...register(`list.${i}.label`, {
                                      required: true,
                                      onChange: (e: any) => {
                                        setValue(`list.${i}.value`, e.target.value);
                                      }
                                    })}
                                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-81"
                                  />
                                </FormControl>
                                <Flex data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-82">
                                  {selectEnums.length > 1 && (
                                    <MyIcon
                                      ml={3}
                                      name={'delete'}
                                      w={'16px'}
                                      cursor={'pointer'}
                                      p={2}
                                      borderRadius={'md'}
                                      _hover={{ bg: 'red.100' }}
                                      onClick={() => removeEnums(i)}
                                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-83"
                                    />
                                  )}
                                  <Box
                                    {...provided.dragHandleProps}
                                    ml={selectEnums.length > 1 ? 0 : 3}
                                    opacity={selectEnums.length > 1 ? 1 : 0.4}
                                    cursor={selectEnums.length > 1 ? 'pointer' : 'not-allowed'}
                                    pointerEvents={selectEnums.length > 1 ? 'auto' : 'none'}
                                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-84"
                                  >
                                    <MyIcon
                                      name={'drag'}
                                      cursor={selectEnums.length > 1 ? 'pointer' : 'not-allowed'}
                                      p={2}
                                      borderRadius={'md'}
                                      _hover={
                                        selectEnums.length > 1
                                          ? { color: 'primary.600' }
                                          : undefined
                                      }
                                      w={'16px'}
                                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-85"
                                    />
                                  </Box>
                                </Flex>
                              </Flex>
                            </Box>
                          )}
                        </Draggable>
                      ))}
                    </Box>
                  )}
                </DndDrag>
                <Button
                  variant={'whiteBase'}
                  leftIcon={
                    <MyIcon
                      name={'common/addLight'}
                      w={'16px'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-86"
                    />
                  }
                  onClick={() => appendEnums({ label: '', value: '' })}
                  fontWeight={'medium'}
                  fontSize={'12px'}
                  w={'24'}
                  py={2}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-87"
                >
                  {t('common:core.module.variable add option')}
                </Button>
              </>
            )}
          </>
        )}
        {(inputType === FlowNodeInputTypeEnum.fileSelect ||
          inputType === VariableInputEnum.file) && (
          <>
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-88"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-89"
              >
                {t('app:upload_method')}
              </FormLabel>
              <Grid
                gridTemplateColumns={'1fr 1fr'}
                gap={'12px'}
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-90"
              >
                <Checkbox
                  p={'3'}
                  h={'32px'}
                  alignItems={'center'}
                  border={'1px solid'}
                  borderColor={'myGray.200'}
                  borderRadius={'md'}
                  isChecked={canLocalUpload}
                  onChange={(e) => setValue('canLocalUpload', e.target.checked)}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-91"
                >
                  <Box
                    fontSize={'sm'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-92"
                  >
                    {t('app:local_upload')}
                  </Box>
                </Checkbox>
                <Checkbox
                  p={'3'}
                  h={'32px'}
                  alignItems={'center'}
                  border={'1px solid'}
                  borderColor={'myGray.200'}
                  borderRadius={'md'}
                  isChecked={canUrlUpload ?? false}
                  onChange={(e) => setValue('canUrlUpload', e.target.checked)}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-93"
                >
                  <Box
                    fontSize={'sm'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-94"
                  >
                    {t('app:url_upload')}
                  </Box>
                </Checkbox>
              </Grid>
            </Flex>
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-95"
            >
              <HStack
                flex={'0 0 132px'}
                gap={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-96"
              >
                <FormLabel
                  fontWeight={'medium'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-97"
                >
                  {t('app:upload_file_max_amount')}
                </FormLabel>
                <QuestionTip
                  label={t('app:upload_file_max_amount_tip')}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-98"
                />
              </HStack>

              <Box
                flex={'1 0 0'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-99"
              >
                <InputSlider
                  min={1}
                  max={maxSelectFiles}
                  step={1}
                  value={maxFiles}
                  onChange={(val) => {
                    setValue('maxFiles', val);
                  }}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-100"
                />
              </Box>
            </Flex>
            <Box
              alignItems={'flex-start'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-101"
            >
              <FormLabel
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-102"
              >
                {t('app:upload_file_extension_types')}
              </FormLabel>
              <Stack
                w="full"
                spacing={3}
                alignItems={'flex-start'}
                border="1px solid"
                borderColor="myGray.200"
                borderRadius="md"
                p={4}
                mt={2}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-103"
              >
                <FileTypeSelectorPanel
                  value={{
                    canSelectFile: canSelectFile,
                    canSelectImg: canSelectImg,
                    canSelectVideo: canSelectVideo,
                    canSelectAudio: canSelectAudio,
                    canSelectCustomFileExtension: canSelectCustomFileExtension,
                    customFileExtensionList: customFileExtensionList
                  }}
                  onChange={(newValue) => {
                    Object.entries(newValue).forEach(([key, val]) => {
                      setValue(key as any, val);
                    });
                  }}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-104"
                />
              </Stack>
            </Box>
          </>
        )}

        {inputType === VariableInputEnum.datasetSelect && (
          <>
            <Flex
              w={'full'}
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-105"
            >
              <FormLabel
                flex={'0 0 132px'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-106"
              >
                {t('app:dataset_select')}
              </FormLabel>
              <Button
                variant={'primaryOutline'}
                size={'md'}
                flex={1}
                onClick={onOpenDatasetSelect}
                leftIcon={
                  <MyIcon
                    name={'core/dataset/datasetLightSmall'}
                    w={4}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-107"
                  />
                }
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-108"
              >
                {t('chat:select')}
              </Button>
            </Flex>
            <Flex data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-109">
              <Box
                flex={'0 0 132px'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-110"
              />
              <Flex
                flex={1}
                gap={2}
                flexDirection={'column'}
                alignItems={'stretch'}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-111"
              >
                <Grid
                  gridTemplateColumns={'1fr 1fr'}
                  gap={'12px'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-112"
                >
                  {datasetOptions.map((item: SelectedDatasetType) => (
                    <Flex
                      key={item.datasetId}
                      alignItems={'center'}
                      gap={2}
                      p={2}
                      border={'1px solid'}
                      borderColor={'myGray.200'}
                      borderRadius={'md'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-113"
                    >
                      <Avatar
                        src={item.avatar}
                        w={6}
                        h={6}
                        borderRadius="sm"
                        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-114"
                      />
                      <Box
                        fontSize={'sm'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-115"
                      >
                        {item.name}
                      </Box>
                    </Flex>
                  ))}
                </Grid>
              </Flex>
            </Flex>
            {isOpenDatasetSelect && (
              <SfDatasetSelectModal
                defaultSelectedDatasets={datasetOptions.map((item: SelectedDatasetType) => ({
                  datasetId: item.datasetId,
                  name: item.name,
                  avatar: item.avatar
                }))}
                onChange={(selectedDatasets) => {
                  const newDatasetList = selectedDatasets.map((item: SelectedDatasetType) => ({
                    name: item.name,
                    datasetId: item.datasetId,
                    avatar: item.avatar
                  }));
                  setValue('datasetOptions', newDatasetList);
                }}
                onClose={onCloseDatasetSelect}
                data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-116"
              />
            )}
          </>
        )}

        {inputType === VariableInputEnum.password && (
          <Flex
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-117"
          >
            <FormLabel
              flex={'0 0 132px'}
              fontWeight={'medium'}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-118"
            >
              {t('common:core.module.Min Length')}
            </FormLabel>
            <MyNumberInput
              value={minLength}
              min={1}
              max={50}
              onChange={(e) => {
                setValue('minLength', e);
              }}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-119"
            />
          </Flex>
        )}
      </Flex>

      <Flex
        justify={'flex-end'}
        mt={4}
        gap={3}
        pb={6}
        pr={8}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-120"
      >
        <Button
          variant={'whiteBase'}
          fontWeight={'medium'}
          onClick={onClose}
          w={20}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-121"
        >
          {t('common:Close')}
        </Button>
        <Button
          variant={'primaryOutline'}
          fontWeight={'medium'}
          onClick={handleSubmit(
            (data) => onSubmitSuccess(filterValidField(data), 'confirm'),
            onSubmitError
          )}
          w={20}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-122"
        >
          {t('common:Confirm')}
        </Button>
        {!isEdit && (
          <Button
            fontWeight={'medium'}
            onClick={handleSubmit(
              (data) => onSubmitSuccess(filterValidField(data), 'continue'),
              onSubmitError
            )}
            w={20}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-123"
          >
            {t('common:Continue_Adding')}
          </Button>
        )}
      </Flex>
    </Stack>
  );
};

export default InputTypeConfig;
