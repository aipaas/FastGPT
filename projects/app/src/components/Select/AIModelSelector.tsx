import { useSystemStore } from '@/web/common/system/useSystemStore';
import { Box, Flex } from '@chakra-ui/react';
import type { ResponsiveValue } from '@chakra-ui/system';
import type { GetModelDetailResponse } from '@fastgpt/global/openapi/core/ai/model/api';
import { HUGGING_FACE_ICON } from '@fastgpt/global/common/system/constants';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MySelect, { type SelectProps } from '@fastgpt/web/components/common/MySelect';
import MultipleRowSelect from '@fastgpt/web/components/common/MySelect/MultipleRowSelect';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import TestModeBetaTag from '@/components/core/ai/TestModeBetaTag';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import React, { useCallback, useMemo, useState } from 'react';
import EllipsisTooltip from '@fastgpt/web/components/common/EllipsisTooltip';

type Props = SelectProps & {
  disableTip?: string;
  noOfLines?: ResponsiveValue<number>;
  cacheModel?: boolean;
  isMultipleRow?: boolean;
};

const isTestModeModel = (model?: GetModelDetailResponse) => {
  return !!model?.testMode;
};

const SelectorActiveTestModeTip = React.memo(function SelectorActiveTestModeTip() {
  return (
    <Box
      position={'absolute'}
      top={'50%'}
      right={'40px'}
      transform={'translateY(-50%)'}
      zIndex={3}
      data-testid="select-aimodel-selector-box-1"
    >
      <TestModeBetaTag data-testid="select-aimodel-selector-testmodebetatag-el-1" />
    </Box>
  );
});

const ModelOptionLabel = React.memo(function ModelOptionLabel({
  name,
  showTestModeTip,
  noOfLines
}: {
  name: string;
  showTestModeTip: boolean;
  noOfLines?: ResponsiveValue<number>;
}) {
  return (
    <Flex
      alignItems={'center'}
      flex={'1 1 0'}
      minW={0}
      overflow={'hidden'}
      data-testid="select-aimodel-selector-flex-1"
    >
      <EllipsisTooltip
        label={name}
        noOfLines={noOfLines ?? 1}
        flex={'1 1 0'}
        minW={0}
        overflow={'hidden'}
        data-testid="select-aimodel-selector-ellipsistooltip-el-1"
      />
      {showTestModeTip && (
        <Box
          ml={1}
          flexShrink={0}
          pointerEvents={'auto'}
          data-testid="select-aimodel-selector-box-2"
        >
          <TestModeBetaTag data-testid="select-aimodel-selector-testmodebetatag-el-2" />
        </Box>
      )}
    </Flex>
  );
});

const OneRowSelector = ({
  list,
  onChange,
  disableTip,
  noOfLines,
  placeholder,
  cacheModel = true,
  ...props
}: Props) => {
  const { t } = useTranslation(['common', 'account']);

  const {
    llmModelList,
    embeddingModelList,
    ttsModelList,
    sttModelList,
    reRankModelList,
    getModelProvider,
    getMyModelList
  } = useSystemStore();

  const { data: myModels, loading } = useRequest(
    async () => {
      const set = await getMyModelList();
      if (cacheModel) {
        set.add(props.value);
      }
      return set;
    },
    {
      manual: false
    }
  );

  const avatarSize = useMemo(() => {
    const size = {
      sm: '1rem',
      md: '1.2rem',
      lg: '1.4rem'
    };
    //@ts-ignore
    return props.size ? size[props.size] : size['md'];
  }, [props.size]);
  const allModels = useMemo(
    () => [
      ...llmModelList,
      ...embeddingModelList,
      ...ttsModelList,
      ...sttModelList,
      ...reRankModelList
    ],
    [llmModelList, embeddingModelList, ttsModelList, sttModelList, reRankModelList]
  );
  const selectedModelData = useMemo(
    () => allModels.find((model) => model.id === props.value),
    [allModels, props.value]
  );

  const avatarList = useMemo(() => {
    return list
      .map((item) => {
        const modelData = allModels.find((model) => model.id === item.value);
        if (!modelData) return;

        const avatar = getModelProvider(modelData.provider)?.avatar;
        if (!myModels?.has(modelData.id)) {
          return;
        }
        return {
          value: item.value,
          label: (
            <Flex
              alignItems={'center'}
              py={1}
              minW={0}
              data-testid="select-aimodel-selector-flex-2"
            >
              <Avatar
                borderRadius={'0'}
                mr={2}
                src={avatar || HUGGING_FACE_ICON}
                w={avatarSize}
                fallbackSrc={HUGGING_FACE_ICON}
                data-testid="select-aimodel-selector-avatar-1"
              />
              <ModelOptionLabel
                name={modelData.name}
                noOfLines={noOfLines}
                showTestModeTip={isTestModeModel(modelData)}
                data-testid="select-aimodel-selector-modeloptionlabel-label-1"
              />
            </Flex>
          )
        };
      })
      .filter(Boolean) as {
      value: any;
      label: React.JSX.Element;
    }[];
  }, [allModels, list, getModelProvider, avatarSize, noOfLines, myModels]);

  return (
    <Box
      position={'relative'}
      css={{
        span: {
          display: 'block'
        }
      }}
      data-testid="select-aimodel-selector-box-3"
    >
      <MyTooltip label={disableTip} data-testid="select-aimodel-selector-tooltip-1">
        <MySelect
          className="nowheel"
          isDisabled={!!disableTip}
          list={avatarList}
          valueLabel={
            selectedModelData ? (
              <Flex
                alignItems={'center'}
                py={1}
                minW={0}
                overflow={'hidden'}
                data-testid="select-aimodel-selector-flex-3"
              >
                <Avatar
                  borderRadius={'0'}
                  mr={2}
                  src={getModelProvider(selectedModelData.provider)?.avatar || HUGGING_FACE_ICON}
                  w={avatarSize}
                  fallbackSrc={HUGGING_FACE_ICON}
                  data-testid="select-aimodel-selector-avatar-2"
                />
                <ModelOptionLabel
                  name={selectedModelData.name}
                  noOfLines={noOfLines}
                  showTestModeTip={false}
                  data-testid="select-aimodel-selector-modeloptionlabel-label-2"
                />
              </Flex>
            ) : undefined
          }
          placeholder={
            loading
              ? t('common:model_loading')
              : placeholder ??
                (avatarList.length ? t('common:please_select_model') : t('common:not_model_config'))
          }
          h={'40px'}
          whiteSpace={'nowrap'}
          {...props}
          onChange={(e) => {
            return onChange?.(e);
          }}
        />
      </MyTooltip>
      {isTestModeModel(selectedModelData) && (
        <SelectorActiveTestModeTip data-testid="select-aimodel-selector-selectoractivetestmodetip-select-1" />
      )}
    </Box>
  );
};

const MultipleRowSelector = ({
  list,
  onChange,
  disableTip,
  placeholder,
  noOfLines,
  ...props
}: Props) => {
  const { t, i18n } = useTranslation(['common', 'account']);
  const {
    llmModelList,
    embeddingModelList,
    ttsModelList,
    sttModelList,
    reRankModelList,
    getModelProvider,
    getModelProviders,
    getMyModelList
  } = useSystemStore();

  const { data: myModels, loading } = useRequest(getMyModelList, {
    manual: false
  });

  const modelList = useMemo(() => {
    const allModels = [
      ...llmModelList,
      ...embeddingModelList,
      ...ttsModelList,
      ...sttModelList,
      ...reRankModelList
    ];

    return list
      .map((item) => allModels.find((model) => model.id === item.value))
      .filter((item) => !!item && !!myModels?.has(item.id));
  }, [
    llmModelList,
    embeddingModelList,
    ttsModelList,
    sttModelList,
    reRankModelList,
    list,
    myModels
  ]);

  const [value, setValue] = useState<string[]>([]);

  const avatarSize = useMemo(() => {
    const size = {
      sm: '1rem',
      md: '1.2rem',
      lg: '1.4rem'
    };
    //@ts-ignore
    return props.size ? size[props.size] : size['md'];
  }, [props.size]);
  const selectedModelData = useMemo(
    () => modelList.find((model) => model?.id === props.value),
    [modelList, props.value]
  );

  const selectorList = useMemo(() => {
    const renderList = getModelProviders(i18n.language).map<{
      label: React.JSX.Element;
      value: string;
      children: { label: string | React.ReactNode; value: string }[];
    }>((provider) => ({
      label: (
        <Flex alignItems={'center'} py={1} data-testid="select-aimodel-selector-flex-4">
          <Avatar
            borderRadius={'0'}
            mr={2}
            src={provider?.avatar || HUGGING_FACE_ICON}
            fallbackSrc={HUGGING_FACE_ICON}
            w={avatarSize}
            data-testid="select-aimodel-selector-avatar-3"
          />
          <Box data-testid="select-aimodel-selector-box-4">{provider.name}</Box>
        </Flex>
      ),
      value: provider.id,
      children: []
    }));

    for (const item of list) {
      const modelData = modelList.find((model) => model?.id === item.value);
      if (!modelData) continue;
      const provider =
        renderList.find((item) => item.value === (modelData?.provider || 'Other')) ??
        renderList[renderList.length - 1];

      provider?.children.push({
        label: (
          <ModelOptionLabel
            name={modelData.name}
            showTestModeTip={isTestModeModel(modelData)}
            data-testid="select-aimodel-selector-modeloptionlabel-label-3"
          />
        ),
        value: modelData.id
      });
    }

    return renderList.filter((item) => item.children.length > 0);
  }, [getModelProviders, i18n.language, avatarSize, list, modelList]);

  const onSelect = useCallback(
    (e: string[]) => {
      return onChange?.(e[1]);
    },
    [onChange]
  );

  const SelectedLabel = useMemo(() => {
    if (loading) return <>{t('common:model_loading')}</>;
    if (!props.value)
      return (
        <>
          {placeholder ??
            (selectorList.length ? t('common:please_select_model') : t('common:not_model_config'))}
        </>
      );
    const modelData = modelList.find((model) => model?.id === props.value);

    if (!modelData)
      return (
        <>
          {placeholder ??
            (selectorList.length ? t('common:please_select_model') : t('common:not_model_config'))}
        </>
      );

    setValue([modelData.provider, props.value]);

    const avatar = getModelProvider(modelData.provider)?.avatar;

    return (
      <Flex
        alignItems={'center'}
        py={1}
        minW={0}
        overflow={'hidden'}
        data-testid="select-aimodel-selector-flex-5"
      >
        <Avatar
          borderRadius={'0'}
          mr={2}
          src={avatar}
          fallbackSrc={HUGGING_FACE_ICON}
          w={avatarSize}
          data-testid="select-aimodel-selector-avatar-4"
        />
        <ModelOptionLabel
          name={modelData.name}
          noOfLines={noOfLines}
          showTestModeTip={false}
          data-testid="select-aimodel-selector-modeloptionlabel-label-4"
        />
      </Flex>
    );
  }, [loading, props.value, t, modelList, getModelProvider, avatarSize, noOfLines]);

  return (
    <Box
      position={'relative'}
      css={{
        span: {
          display: 'block'
        }
      }}
      data-testid="select-aimodel-selector-box-5"
    >
      <MyTooltip label={disableTip} data-testid="select-aimodel-selector-tooltip-2">
        <MultipleRowSelect
          label={SelectedLabel}
          list={selectorList}
          onSelect={onSelect}
          value={value}
          placeholder={placeholder}
          rowMinWidth="160px"
          ButtonProps={{
            isDisabled: !!disableTip,
            h: '40px',
            whiteSpace: 'nowrap',
            ...props
          }}
          data-testid="select-aimodel-selector-multiplerowselect-select-1"
        />
      </MyTooltip>
      {isTestModeModel(selectedModelData) && (
        <SelectorActiveTestModeTip data-testid="select-aimodel-selector-selectoractivetestmodetip-select-2" />
      )}
    </Box>
  );
};

const AIModelSelector = (props: Props) => {
  return props?.isMultipleRow ? (
    <MultipleRowSelector
      {...props}
      data-testid="select-aimodel-selector-multiplerowselector-select-1"
    />
  ) : (
    <OneRowSelector {...props} data-testid="select-aimodel-selector-onerowselector-select-1" />
  );
};
export default AIModelSelector;
