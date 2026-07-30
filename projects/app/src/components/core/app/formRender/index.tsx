import React, { useMemo, useState } from 'react';
import { Box, Input, Switch, Flex, IconButton } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import type { InputRenderProps } from './type';
import { InputTypeEnum } from './constant';
import PromptEditor from '@fastgpt/web/components/common/Textarea/PromptEditor';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MultipleSelect from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import JSONEditor from '@fastgpt/web/components/common/Textarea/JsonEditor';
import AIModelSelector from '../../../Select/AIModelSelector';
import TimeInput from './TimeInput';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import { isSecretValue } from '@fastgpt/global/common/secret/utils';
import FileSelector from '../FileSelector/index';
import { formatTime2YMDHMS, formatToISOWithTimezone } from '@fastgpt/global/common/string/time';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import type { SelectedDatasetType } from '@fastgpt/global/core/workflow/type/io';
import { useSystemStore } from '@/web/common/system/useSystemStore';

const InputRender = (props: InputRenderProps) => {
  const {
    inputType,
    customRender,
    value,
    onChange,
    isDisabled,
    isInvalid,
    isSearchable,
    placeholder,
    bg = 'white',
    modelList
  } = props;

  const { t } = useSafeTranslation();
  const { llmModelList } = useSystemStore();

  // Password
  const [isPasswordEditing, setIsPasswordEditing] = useState(false);

  const multipleSelectList = useMemo(() => {
    if (inputType !== InputTypeEnum.multipleSelect) return [];
    return (
      props.list ?? props.enums?.map((item) => ({ label: item.value, value: item.value })) ?? []
    );
  }, [inputType, props.list, props.enums]);

  const isSelectAll = useMemo(() => {
    if (inputType !== InputTypeEnum.multipleSelect) return false;
    if (!Array.isArray(value) || multipleSelectList.length === 0) return false;
    const valueSet = new Set(value);
    return multipleSelectList.every((item) => valueSet.has(item.value));
  }, [inputType, value, multipleSelectList]);

  const commonProps = useMemoEnhance(
    () => ({
      value,
      onChange,
      isDisabled,
      isInvalid,
      placeholder: t(placeholder as any),
      bg
    }),
    [bg, isDisabled, isInvalid, onChange, placeholder, t, value]
  );

  if (customRender) {
    return <>{customRender(props)}</>;
  }

  if (inputType === InputTypeEnum.input) {
    return (
      <PromptEditor
        {...commonProps}
        variables={props.variables}
        variableLabels={props.variableLabels}
        title={props.title}
        maxLength={props.maxLength}
        minH={40}
        maxH={120}
        isRichText={props.isRichText}
        data-testid="core-app-form-render-index-prompteditor-editor-1"
      />
    );
  }

  if (inputType === InputTypeEnum.textarea) {
    return (
      <PromptEditor
        {...commonProps}
        isRichText={props.isRichText}
        variables={props.variables}
        variableLabels={props.variableLabels}
        title={props.title}
        maxLength={props.maxLength}
        minH={100}
        maxH={300}
        ExtensionPopover={props.ExtensionPopover}
        data-testid="core-app-form-render-index-prompteditor-editor-2"
      />
    );
  }

  if (inputType === InputTypeEnum.password) {
    const isPasswordConfigured = isSecretValue(value);
    const val = typeof value === 'object' && value !== null ? value.value : '';

    return !isPasswordConfigured || isPasswordEditing ? (
      <Input
        {...commonProps}
        onChange={(e) => {
          const val = e.target.value;
          onChange?.({
            value: val,
            secret: ''
          });
        }}
        value={val}
        type="password"
        autoFocus={isPasswordEditing}
        onBlur={() => setIsPasswordEditing(false)}
        autoComplete="new-password"
        data-form-type="other"
        data-lpignore="true"
        data-testid="core-app-form-render-index-input-1"
      />
    ) : (
      <Flex alignItems="center" gap={2} data-testid="core-app-form-render-index-flex-1">
        <Flex
          flex={1}
          borderRadius={'6px'}
          border={'0.5px solid'}
          borderColor={'primary.200'}
          bg={'primary.50'}
          h={9}
          px={3}
          alignItems={'center'}
          gap={1}
          opacity={isDisabled ? 0.6 : 1}
          data-testid="core-app-form-render-index-flex-2"
        >
          <MyIcon
            name="checkCircle"
            w={'16px'}
            color={'primary.600'}
            data-testid="core-app-form-render-index-check-circle-icon"
          />
          <Box
            fontSize={'sm'}
            fontWeight={'medium'}
            color={'primary.600'}
            data-testid="core-app-form-render-index-box-1"
          >
            {t('common:had_auth_value')}
          </Box>
        </Flex>
        {!isDisabled && (
          <IconButton
            aria-label="Edit password"
            icon={
              <MyIcon name="edit" w={'16px'} data-testid="core-app-form-render-index-edit-icon" />
            }
            size="sm"
            variant="ghost"
            color={'myGray.500'}
            _hover={{ color: 'primary.600' }}
            onClick={() => setIsPasswordEditing(true)}
            data-testid="core-app-form-render-index-edit-password-icon-btn"
          />
        )}
      </Flex>
    );
  }

  if (inputType === InputTypeEnum.numberInput) {
    return (
      <MyNumberInput
        {...commonProps}
        value={value ?? ''}
        min={props.min}
        max={props.max}
        bg={undefined}
        inputFieldProps={{ bg: bg }}
        data-testid="core-app-form-render-index-num-input-1"
      />
    );
  }

  if (inputType === InputTypeEnum.switch) {
    return (
      <Switch
        isChecked={value}
        onChange={(e) => onChange?.(e.target.checked)}
        isDisabled={isDisabled}
        data-testid="core-app-form-render-index-switch-1"
      />
    );
  }

  if (inputType === InputTypeEnum.select) {
    const list =
      props.list || props.enums?.map((item) => ({ label: item.value, value: item.value })) || [];
    return (
      <MySelect
        {...commonProps}
        list={list}
        h={10}
        searchInPanel={isSearchable}
        data-testid="core-app-form-render-index-select-1"
      />
    );
  }

  if (inputType === InputTypeEnum.multipleSelect) {
    return (
      <MultipleSelect<string>
        {...commonProps}
        h={10}
        list={multipleSelectList}
        value={value}
        onSelect={(e) => onChange?.(e)}
        isSelectAll={isSelectAll}
        itemWrap
        searchable={isSearchable}
      />
    );
  }

  if (inputType === InputTypeEnum.JSONEditor) {
    return (
      <JSONEditor
        {...commonProps}
        resize
        data-testid="core-app-form-render-index-jsoneditor-editor-1"
      />
    );
  }

  if (inputType === InputTypeEnum.selectLLMModel) {
    return (
      <AIModelSelector
        {...commonProps}
        cacheModel={false}
        list={(modelList || llmModelList).map((item) => ({
          value: item.id,
          label: item.name
        }))}
        data-testid="core-app-form-render-index-model-selector-1"
      />
    );
  }

  if (inputType === InputTypeEnum.fileSelect) {
    const files = Array.isArray(value) ? value : [];
    return (
      <FileSelector
        value={files}
        onChange={(e) => onChange?.(e)}
        isDisabled={isDisabled}
        isInvalid={isInvalid}
        maxFiles={props.maxFiles}
        canSelectFile={props.canSelectFile}
        canSelectImg={props.canSelectImg}
        canSelectVideo={props.canSelectVideo}
        canSelectAudio={props.canSelectAudio}
        canSelectCustomFileExtension={props.canSelectCustomFileExtension}
        customFileExtensionList={props.customFileExtensionList}
        canLocalUpload={props.canLocalUpload}
        canUrlUpload={props.canUrlUpload}
        data-testid="core-app-form-render-index-fileselector-select-1"
      />
    );
  }

  if (inputType === InputTypeEnum.selectDataset) {
    const list = props.datasetOptions?.map((item: SelectedDatasetType) => ({
      label: item.name,
      value: item.datasetId,
      icon: item.avatar,
      iconSize: '1.5rem'
    }));

    const selectedValues = Array.isArray(value)
      ? value.map((item: SelectedDatasetType) => item.datasetId)
      : [];

    return (
      <MultipleSelect<string>
        {...commonProps}
        h={10}
        list={list ?? []}
        value={selectedValues}
        onSelect={(selectedVals) => {
          onChange?.(
            selectedVals.map((val) => {
              const selectedItem = list?.find((item) => item.value === val);
              return {
                name: selectedItem?.label || '',
                datasetId: selectedItem?.value || '',
                icon: selectedItem?.icon || ''
              };
            })
          );
        }}
        isSelectAll={selectedValues.length === list?.length && list?.length > 0}
        itemWrap
      />
    );
  }

  if (inputType === InputTypeEnum.timePointSelect) {
    const { timeRangeStart, timeRangeEnd, defaultValue } = props;
    const val = value || defaultValue;
    return (
      <TimeInput
        value={val ? new Date(val) : undefined}
        onDateTimeChange={(date) => onChange?.(date ? formatToISOWithTimezone(date) : undefined)}
        timeGranularity={props.timeGranularity}
        minDate={timeRangeStart ? new Date(timeRangeStart) : undefined}
        maxDate={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
        isDisabled={isDisabled}
        data-testid="core-app-form-render-index-timeinput-input-1"
      />
    );
  }

  if (inputType === InputTypeEnum.timeRangeSelect) {
    const { timeRangeStart, timeRangeEnd } = props;
    const rangeArray = Array.isArray(value) ? value : [null, null];
    const [startDate, endDate] = rangeArray;
    return (
      <Box data-testid="core-app-form-render-index-box-2">
        <Box mb={2} data-testid="core-app-form-render-index-box-3">
          <Box
            fontSize="12px"
            color="myGray.500"
            mb={1}
            data-testid="core-app-form-render-index-box-4"
          >
            {t('app:time_range_start')}
          </Box>
          <TimeInput
            value={startDate ? new Date(formatTime2YMDHMS(startDate)) : undefined}
            onDateTimeChange={(date) => {
              const newArray = [...rangeArray];
              newArray[0] = date ? formatToISOWithTimezone(date) : undefined;
              onChange?.(newArray);
            }}
            timeGranularity={props.timeGranularity}
            maxDate={
              endDate ? new Date(endDate) : timeRangeEnd ? new Date(timeRangeEnd) : undefined
            }
            minDate={timeRangeStart ? new Date(timeRangeStart) : undefined}
            isDisabled={isDisabled}
            data-testid="core-app-form-render-index-timeinput-input-2"
          />
        </Box>
        <Box data-testid="core-app-form-render-index-box-5">
          <Box
            fontSize="12px"
            color="myGray.500"
            mb={1}
            data-testid="core-app-form-render-index-box-6"
          >
            {t('app:time_range_end')}
          </Box>
          <TimeInput
            value={endDate ? new Date(formatTime2YMDHMS(endDate)) : undefined}
            onDateTimeChange={(date) => {
              const newArray = [...rangeArray];
              newArray[1] = date ? formatToISOWithTimezone(date) : undefined;
              onChange?.(newArray);
            }}
            timeGranularity={props.timeGranularity}
            minDate={
              startDate
                ? new Date(startDate)
                : timeRangeStart
                  ? new Date(timeRangeStart)
                  : undefined
            }
            maxDate={timeRangeEnd ? new Date(timeRangeEnd) : undefined}
            isDisabled={isDisabled}
            data-testid="core-app-form-render-index-timeinput-input-3"
          />
        </Box>
      </Box>
    );
  }

  return null;
};

export default InputRender;
