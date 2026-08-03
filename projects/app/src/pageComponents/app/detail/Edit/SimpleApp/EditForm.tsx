import React, { useCallback, useEffect, useMemo, useRef, useTransition } from 'react';
import {
  Box,
  Flex,
  Grid,
  type BoxProps,
  useDisclosure,
  Button,
  HStack,
  Switch
} from '@chakra-ui/react';
import type { AppFormEditFormType } from '@fastgpt/global/core/app/formEdit/type';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';

import dynamic from 'next/dynamic';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import VariableEdit from '@/components/core/app/VariableEdit';
import PromptEditor from '@fastgpt/web/components/common/Textarea/PromptEditor';
import { formatEditorVariablePickerIcon } from '@fastgpt/global/core/workflow/utils';
import SearchParamsTip from '@/components/core/dataset/SearchParamsTip';
import SettingLLMModel from '@/components/core/ai/SettingLLMModel';
import { TTSTypeEnum } from '@/web/core/app/constants';
import { workflowSystemVariables } from '@/web/core/app/utils';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '@/pageComponents/app/detail/context';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import VariableTip from '@/components/common/Textarea/MyTextarea/VariableTip';
import { getWebLLMModel } from '@/web/common/system/utils';
import ToolSelect from '../FormComponent/ToolSelector/ToolSelect';
import OptimizerPopover from '@/components/common/PromptEditor/OptimizerPopover';
import { DatasetSearchModeEnum } from '@fastgpt/global/core/dataset/constants';
import { isDatabaseDataset } from '@/pageComponents/dataset/utils/index';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIconButton, { MyDeleteIconButton } from '@fastgpt/web/components/common/Icon/button';
import { SmallAddIcon } from '@chakra-ui/icons';
import { SANDBOX_ICON } from '@fastgpt/global/core/ai/sandbox/constants';
import SandboxTipTag from '../../components/SandboxTipTag';
import SandboxNotSupportTip from '../../components/SandboxNotSupportTip';
import { useUserStore } from '@/web/support/user/useUserStore';

const DatasetSelectModal = dynamic(() => import('@/components/core/app/sfDatasetSelectModal'));
const DatasetParamsModal = dynamic(() => import('@/components/core/app/DatasetParamsModal'));
const TTSSelect = dynamic(() => import('@/components/core/app/TTSSelect'));
const QGConfig = dynamic(() => import('@/components/core/app/QGConfig'));
const WhisperConfig = dynamic(() => import('@/components/core/app/WhisperConfig'));
const InputGuideConfig = dynamic(() => import('@/components/core/app/InputGuideConfig'));
const WelcomeTextConfig = dynamic(() => import('@/components/core/app/WelcomeTextConfig'));
const FileSelectConfig = dynamic(() => import('@/components/core/app/FileSelect'));

const BoxStyles: BoxProps = {
  px: [4, 6],
  py: '16px',
  borderBottomWidth: '1px',
  borderBottomColor: 'borderColor.low'
};
const LabelStyles: BoxProps = {
  w: ['60px', '100px'],
  whiteSpace: 'nowrap',
  flexShrink: 0,
  fontSize: 'sm',
  color: 'myGray.900'
};

const EditForm = ({
  appForm,
  setAppForm
}: {
  appForm: AppFormEditFormType;
  setAppForm: React.Dispatch<React.SetStateAction<AppFormEditFormType>>;
}) => {
  const router = useRouter();
  const { t } = useTranslation();
  const { defaultModels, feConfigs } = useSystemStore();
  const showSandbox = feConfigs.show_agent_sandbox;
  const { teamPlanStatus } = useUserStore();
  const enableSandbox = !teamPlanStatus?.standard || !!teamPlanStatus?.standard?.enableSandbox;
  const { appDetail } = useContextSelector(AppContext, (v) => v);
  const selectDatasets = useMemo(() => appForm?.dataset?.datasets, [appForm]);
  const datasetVectorModelId = useMemo(() => selectDatasets[0]?.vectorModel?.id, [selectDatasets]);
  const [, startTst] = useTransition();

  // 知识库向量模型切换时，联动重置 embeddingModelId
  const prevDatasetVectorModelRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prev = prevDatasetVectorModelRef.current;
    prevDatasetVectorModelRef.current = datasetVectorModelId;
    if (prev === undefined || prev === datasetVectorModelId) return;
    setAppForm((state) => ({
      ...state,
      dataset: { ...state.dataset, embeddingModelId: datasetVectorModelId || '' }
    }));
  }, [datasetVectorModelId, setAppForm]);

  const knowledgeTypeConfig = useMemo(() => {
    return {
      hasDatabaseKnowledge: selectDatasets.some(
        (item) => item.datasetType && isDatabaseDataset(item.datasetType)
      ),
      // 若没选择知识库，保留之前的展示逻辑
      hasOtherKnowledge:
        selectDatasets.some((item) => item.datasetType && !isDatabaseDataset(item.datasetType)) ||
        selectDatasets.length === 0
    };
  }, [selectDatasets]);

  useEffect(() => {
    setAppForm((prevForm) => {
      return {
        ...prevForm,
        dataset: {
          ...prevForm.dataset,
          searchMode:
            knowledgeTypeConfig.hasDatabaseKnowledge && !knowledgeTypeConfig.hasOtherKnowledge
              ? DatasetSearchModeEnum.database
              : prevForm.dataset.searchMode === DatasetSearchModeEnum.database
                ? DatasetSearchModeEnum.embedding
                : prevForm.dataset.searchMode,
          generateSqlModelId: prevForm.dataset?.generateSqlModelId || defaultModels.llm?.id
        }
      };
    });
  }, [knowledgeTypeConfig, defaultModels.llm?.id]);

  const {
    isOpen: isOpenDatasetSelect,
    onOpen: onOpenDatasetSelect,
    onClose: onCloseDatasetSelect
  } = useDisclosure();
  const {
    isOpen: isOpenDatasetParams,
    onOpen: onOpenDatasetParams,
    onClose: onCloseDatasetParams
  } = useDisclosure();

  const formatVariables = useMemo(
    () =>
      formatEditorVariablePickerIcon([
        ...workflowSystemVariables.filter(
          (variable) =>
            !['appId', 'chatId', 'responseChatItemId', 'histories'].includes(variable.key)
        ),
        ...(appForm.chatConfig.variables || [])
      ]).map((item) => ({
        ...item,
        label: t(item.label as any),
        parent: {
          id: 'VARIABLE_NODE_ID',
          label: t('common:core.module.Variable'),
          avatar: 'core/workflow/template/variable'
        }
      })),
    [appForm.chatConfig.variables, t]
  );

  const selectedModel = getWebLLMModel(appForm.aiSettings.modelId);
  const tokenLimit = useMemo(() => {
    return selectedModel?.quoteMaxToken || 3000;
  }, [selectedModel?.quoteMaxToken]);

  // Force close image select when model not support vision
  useEffect(() => {
    if (!selectedModel?.vision) {
      setAppForm((state) => ({
        ...state,
        chatConfig: {
          ...state.chatConfig,
          ...(state.chatConfig.fileSelectConfig
            ? {
                fileSelectConfig: {
                  ...state.chatConfig.fileSelectConfig,
                  canSelectImg: false
                }
              }
            : {})
        }
      }));
    }
  }, [selectedModel, setAppForm]);

  useEffect(() => {
    if (
      appForm.dataset.datasetSearchUsingExtensionQuery &&
      !appForm.dataset.datasetSearchExtensionModelId
    ) {
      setAppForm((state) => ({
        ...state,
        dataset: {
          ...state.dataset,
          datasetSearchExtensionModelId: defaultModels.llm?.id
        }
      }));
    }
  }, [
    appForm.dataset.datasetSearchUsingExtensionQuery,
    appForm.dataset.datasetSearchExtensionModelId,
    defaultModels.llm?.id,
    setAppForm
  ]);

  const OptimizerPopverComponent = useCallback(
    ({ iconButtonStyle }: { iconButtonStyle: Record<string, any> }) => {
      return (
        <OptimizerPopover
          iconButtonStyle={iconButtonStyle}
          defaultPrompt={appForm.aiSettings.systemPrompt}
          onChangeText={(e) => {
            setAppForm((state) => ({
              ...state,
              aiSettings: {
                ...state.aiSettings,
                systemPrompt: e
              }
            }));
          }}
          data-testid="app-detail-edit-simple-app-edit-form-optimizerpopover-popove"
        />
      );
    },
    [appForm.aiSettings.systemPrompt, setAppForm]
  );

  return (
    <>
      <Box data-testid="app-detail-edit-simple-app-edit-form-box-1">
        {/* ai */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-2">
          <Flex alignItems={'center'} data-testid="app-detail-edit-simple-app-edit-form-flex-1">
            <MyIcon
              name={'core/app/simpleMode/ai'}
              w={'20px'}
              data-testid="app-detail-edit-simple-app-edit-form-icon-1"
            />
            <FormLabel
              ml={2}
              flex={1}
              data-testid="app-detail-edit-simple-app-edit-form-form-label-1"
            >
              {t('app:ai_settings')}
            </FormLabel>
          </Flex>
          <Flex
            alignItems={'center'}
            mt={5}
            data-testid="app-detail-edit-simple-app-edit-form-flex-2"
          >
            <Box {...LabelStyles} data-testid="app-detail-edit-simple-app-edit-form-box-3">
              {t('common:core.ai.Model')}
            </Box>
            <Box flex={'1 0 0'} data-testid="app-detail-edit-simple-app-edit-form-box-4">
              <SettingLLMModel
                bg="myGray.50"
                defaultData={{
                  modelId: appForm.aiSettings.modelId,
                  temperature: appForm.aiSettings.temperature,
                  maxToken: appForm.aiSettings.maxToken,
                  maxHistories: appForm.aiSettings.maxHistories,
                  aiChatReasoning: appForm.aiSettings.aiChatReasoning ?? true,
                  aiChatTopP: appForm.aiSettings.aiChatTopP,
                  aiChatStopSign: appForm.aiSettings.aiChatStopSign,
                  aiChatResponseFormat: appForm.aiSettings.aiChatResponseFormat,
                  aiChatJsonSchema: appForm.aiSettings.aiChatJsonSchema
                }}
                onChange={({ maxHistories = 6, ...data }) => {
                  setAppForm((state) => ({
                    ...state,
                    aiSettings: {
                      ...state.aiSettings,
                      ...data,
                      maxHistories
                    }
                  }));
                }}
                data-testid="app-detail-edit-simple-app-edit-form-settingllmmodel-el-1"
              />
            </Box>
          </Flex>

          <Box mt={4} data-testid="app-detail-edit-simple-app-edit-form-box-5">
            <HStack
              {...LabelStyles}
              w={'100%'}
              data-testid="app-detail-edit-simple-app-edit-form-hstack-1"
            >
              <Box data-testid="app-detail-edit-simple-app-edit-form-box-6">
                {t('common:core.ai.Prompt')}
              </Box>
              <QuestionTip
                label={t('common:core.app.tip.systemPromptTip')}
                data-testid="app-detail-edit-simple-app-edit-form-question-tip-1"
              />

              <Box flex={1} data-testid="app-detail-edit-simple-app-edit-form-box-7" />
              <VariableTip
                color={'myGray.500'}
                data-testid="app-detail-edit-simple-app-edit-form-variabletip-el-1"
              />
            </HStack>
            <Box mt={1} data-testid="app-detail-edit-simple-app-edit-form-box-8">
              <PromptEditor
                minH={150}
                value={appForm.aiSettings.systemPrompt}
                bg={'myGray.50'}
                onChange={(text) => {
                  startTst(() => {
                    setAppForm((state) => ({
                      ...state,
                      aiSettings: {
                        ...state.aiSettings,
                        systemPrompt: text
                      }
                    }));
                  });
                }}
                variableLabels={formatVariables}
                variables={formatVariables}
                placeholder={t('common:core.app.tip.systemPromptTip')}
                title={t('common:core.ai.Prompt')}
                ExtensionPopover={[OptimizerPopverComponent]}
                isRichText={true}
                data-testid="app-detail-edit-simple-app-edit-form-prompteditor-editor-1"
              />
            </Box>
          </Box>
        </Box>

        {/* Use Computer */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-9">
          <Flex alignItems={'center'} data-testid="app-detail-edit-simple-app-edit-form-flex-3">
            <Flex
              alignItems={'center'}
              flex={1}
              data-testid="app-detail-edit-simple-app-edit-form-flex-4"
            >
              <MyIcon
                name={SANDBOX_ICON}
                w={'20px'}
                data-testid="app-detail-edit-simple-app-edit-form-icon-2"
              />
              <FormLabel ml={2} data-testid="app-detail-edit-simple-app-edit-form-form-label-2">
                {t('app:use_agent_sandbox')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('app:use_computer_desc')}
                data-testid="app-detail-edit-simple-app-edit-form-question-tip-2"
              />
            </Flex>
            {showSandbox ? (
              enableSandbox ? (
                <>
                  <Box mr={2} data-testid="app-detail-edit-simple-app-edit-form-box-10">
                    <SandboxTipTag data-testid="app-detail-edit-simple-app-edit-form-sandboxtiptag-box-1" />
                  </Box>
                  <Switch
                    isChecked={appForm.aiSettings.useAgentSandbox ?? false}
                    onChange={(e) => {
                      setAppForm((state) => ({
                        ...state,
                        aiSettings: {
                          ...state.aiSettings,
                          useAgentSandbox: e.target.checked
                        }
                      }));
                    }}
                    data-testid="app-detail-edit-simple-app-edit-form-switch-1"
                  />
                </>
              ) : (
                <SandboxNotSupportTip
                  type="freeDisable"
                  data-testid="app-detail-edit-simple-app-edit-form-sandboxnotsupporttip-bo"
                />
              )
            ) : (
              <SandboxNotSupportTip
                type="systemDisable"
                data-testid="app-detail-edit-simple-app-edit-form-sandboxnotsupportt-2"
              />
            )}
          </Flex>
        </Box>

        {/* tool choice */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-11">
          <ToolSelect
            selectedModel={selectedModel}
            selectedTools={appForm.selectedTools}
            fileSelectConfig={appForm.chatConfig.fileSelectConfig}
            onAddTool={(e) => {
              setAppForm((state) => ({
                ...state,
                selectedTools: [e, ...(state.selectedTools || [])]
              }));
            }}
            onUpdateTool={(e) => {
              setAppForm((state) => ({
                ...state,
                selectedTools:
                  state.selectedTools?.map((item) => (item.id === e.id ? e : item)) || []
              }));
            }}
            onRemoveTool={(id) => {
              setAppForm((state) => ({
                ...state,
                selectedTools: state.selectedTools?.filter((item) => item.pluginId !== id) || []
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-toolselect-select-1"
          />
        </Box>

        {/* dataset */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-12">
          <Flex alignItems={'center'} data-testid="app-detail-edit-simple-app-edit-form-flex-5">
            <Flex
              alignItems={'center'}
              flex={1}
              data-testid="app-detail-edit-simple-app-edit-form-flex-6"
            >
              <MyIcon
                name={'core/app/simpleMode/dataset'}
                w={'20px'}
                data-testid="app-detail-edit-simple-app-edit-form-icon-3"
              />
              <FormLabel ml={2} data-testid="app-detail-edit-simple-app-edit-form-form-label-3">
                {t('app:dataset')}
              </FormLabel>
            </Flex>
            <Button
              variant={'transparentBase'}
              leftIcon={
                <MyIcon
                  name={'edit'}
                  w={'14px'}
                  data-testid="app-detail-edit-simple-app-edit-form-icon-4"
                />
              }
              iconSpacing={1}
              size={'sm'}
              fontSize={'sm'}
              onClick={onOpenDatasetParams}
              data-testid="app-detail-edit-simple-app-edit-form-open-dataset-params-btn"
            >
              {t('common:Params')}
            </Button>
            <Button
              mr={'-5px'}
              variant={'transparentBase'}
              leftIcon={
                <SmallAddIcon data-testid="app-detail-edit-simple-app-edit-form-smalladdicon-icon-1" />
              }
              iconSpacing={1}
              size={'sm'}
              fontSize={'sm'}
              onClick={onOpenDatasetSelect}
              data-testid="app-detail-edit-simple-app-edit-form-open-dataset-select-btn"
            >
              {t('common:Choose')}
            </Button>
          </Flex>
          {appForm.dataset.datasets?.length > 0 && (
            <Box my={3} data-testid="app-detail-edit-simple-app-edit-form-box-13">
              <SearchParamsTip
                searchMode={appForm.dataset.searchMode}
                similarity={appForm.dataset.similarity}
                limit={appForm.dataset.limit}
                usingReRank={appForm.dataset.usingReRank}
                usingExtensionQuery={appForm.dataset.datasetSearchUsingExtensionQuery}
                queryExtensionModel={appForm.dataset.datasetSearchExtensionModelId}
                generateSqlModelId={appForm.dataset.generateSqlModelId}
                {...knowledgeTypeConfig}
                data-testid="app-detail-edit-simple-app-edit-form-searchparamstip-el-1"
              />
            </Box>
          )}
          <Grid
            gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
            gridGap={[2, 4]}
            data-testid="app-detail-edit-simple-app-edit-form-grid-1"
          >
            {selectDatasets.map((item) => (
              <Flex
                key={item.datasetId}
                overflow={'hidden'}
                alignItems={'center'}
                p={2}
                bg={'white'}
                boxShadow={'0 4px 8px -2px rgba(16,24,40,.1),0 2px 4px -2px rgba(16,24,40,.06)'}
                borderRadius={'md'}
                border={'base'}
                _hover={{
                  '& .controler': {
                    display: 'flex'
                  }
                }}
                data-testid="app-detail-edit-simple-app-edit-form-flex-7"
              >
                <Avatar
                  src={item.avatar}
                  w={'1.5rem'}
                  borderRadius={'sm'}
                  data-testid="app-detail-edit-simple-app-edit-form-avatar-1"
                />
                <Box
                  ml={2}
                  flex={'1 0 0'}
                  w={0}
                  className={'textEllipsis'}
                  fontSize={'sm'}
                  color={'myGray.900'}
                  data-testid="app-detail-edit-simple-app-edit-form-box-14"
                >
                  {item.name}
                </Box>

                {/* Icon */}
                <Box
                  className="controler"
                  display={['flex', 'none']}
                  alignItems={'center'}
                  data-testid="app-detail-edit-simple-app-edit-form-box-15"
                >
                  <MyIconButton
                    icon={'common/viewLight'}
                    onClick={() =>
                      router.push({
                        pathname: '/dataset/detail',
                        query: {
                          datasetId: item.datasetId
                        }
                      })
                    }
                    data-testid="app-detail-edit-simple-app-edit-form-icon-btn-1"
                  />
                  <MyDeleteIconButton
                    onClick={() => {
                      setAppForm((state) => ({
                        ...state,
                        dataset: {
                          ...state.dataset,
                          datasets:
                            state.dataset.datasets?.filter(
                              (pre) => pre.datasetId !== item.datasetId
                            ) || []
                        }
                      }));
                    }}
                    data-testid="app-detail-edit-simple-app-edit-form-mydeleteiconbutton-btn-"
                  />
                </Box>
              </Flex>
            ))}
          </Grid>
        </Box>

        {/* File select */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-16">
          <FileSelectConfig
            forbidVision={!selectedModel?.vision}
            value={appForm.chatConfig.fileSelectConfig}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  fileSelectConfig: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-fileselectconfig-select"
          />
        </Box>

        {/* variable */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-17">
          <VariableEdit
            variables={appForm.chatConfig.variables}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  variables: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-variableedit-el-1"
          />
        </Box>

        {/* welcome */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-18">
          <WelcomeTextConfig
            value={appForm.chatConfig.welcomeText}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  welcomeText: e.target.value
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-welcometextconfig-el-1"
          />
        </Box>

        {/* tts */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-19">
          <TTSSelect
            value={appForm.chatConfig.ttsConfig}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  ttsConfig: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-ttsselect-select-1"
          />
        </Box>

        {/* whisper */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-20">
          <WhisperConfig
            isOpenAudio={appForm.chatConfig.ttsConfig?.type !== TTSTypeEnum.none}
            value={appForm.chatConfig.whisperConfig}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  whisperConfig: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-whisperconfig-el-1"
          />
        </Box>

        {/* question guide */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-21">
          <QGConfig
            value={appForm.chatConfig.questionGuide}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  questionGuide: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-qgconfig-el-1"
          />
        </Box>

        {/* question tips */}
        <Box {...BoxStyles} data-testid="app-detail-edit-simple-app-edit-form-box-22">
          <InputGuideConfig
            appId={appDetail._id}
            value={appForm.chatConfig.chatInputGuide}
            onChange={(e) => {
              setAppForm((state) => ({
                ...state,
                chatConfig: {
                  ...state.chatConfig,
                  chatInputGuide: e
                }
              }));
            }}
            data-testid="app-detail-edit-simple-app-edit-form-inputguideconfig-input-"
          />
        </Box>
      </Box>

      {isOpenDatasetSelect && (
        <DatasetSelectModal
          defaultSelectedDatasets={selectDatasets.map((item) => ({
            datasetId: item.datasetId,
            name: item.name,
            avatar: item.avatar,
            datasetType: item.datasetType,
            vectorModel: item.vectorModel
          }))}
          onClose={onCloseDatasetSelect}
          onChange={(e) => {
            setAppForm((state) => ({
              ...state,
              dataset: {
                ...state.dataset,
                datasets: e
              }
            }));
          }}
          data-testid="app-detail-edit-simple-app-edit-form-datasetselectmodal-moda"
        />
      )}
      {isOpenDatasetParams && (
        <DatasetParamsModal
          {...appForm.dataset}
          maxTokens={tokenLimit}
          datasetVectorModelId={datasetVectorModelId}
          onClose={onCloseDatasetParams}
          generateSqlModelId={appForm.dataset.generateSqlModelId}
          {...knowledgeTypeConfig}
          onSuccess={(e) => {
            setAppForm((state) => ({
              ...state,
              dataset: {
                ...state.dataset,
                ...e
              }
            }));
          }}
          data-testid="app-detail-edit-simple-app-edit-form-datasetparamsmodal-moda"
        />
      )}
    </>
  );
};

export default React.memo(EditForm);
