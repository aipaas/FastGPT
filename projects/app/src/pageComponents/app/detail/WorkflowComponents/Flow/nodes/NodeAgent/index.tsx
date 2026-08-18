import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Flex, Grid, HStack, useDisclosure } from '@chakra-ui/react';
import { type NodeProps } from 'reactflow';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import type { FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
import { useTranslation } from 'next-i18next';
import { useContextSelector } from 'use-context-selector';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { FlowNodeInputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import dynamic from 'next/dynamic';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import NodeInputSelect from '@fastgpt/web/components/core/workflow/NodeInputSelect';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';

import NodeCard from '../render/NodeCard';
import Container from '../../components/Container';
import RenderInput from '../render/RenderInput';
import RenderOutput from '../render/RenderOutput';
import RenderToolInput from '../render/RenderToolInput';
import IOTitle from '../../components/IOTitle';
import InputLabel from '../render/RenderInput/Label';
import CatchError from '../render/RenderOutput/CatchError';

import { WorkflowActionsContext } from '../../../context/workflowActionsContext';
import { WorkflowUtilsContext } from '../../../context/workflowUtilsContext';
import { WorkflowBufferDataContext } from '../../../context/workflowInitContext';
import { AppContext } from '@/pageComponents/app/detail/context';

import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getEditorVariables } from '../../../utils';
import { getWebLLMModel } from '@/web/common/system/utils';

import { useAgentSkillManager } from './useAgentSkillManager';
import OptimizerPopover from '@/components/common/PromptEditor/OptimizerPopover';

import type { SelectedAgentSkillItemType } from '@fastgpt/global/core/app/formEdit/type';
import { formatToolError } from '@fastgpt/global/core/app/utils';
import { DatasetSearchModeEnum } from '@fastgpt/global/core/dataset/constants';
import type { AppDatasetSearchParamsType } from '@fastgpt/global/core/app/type';
import { isDatabaseDataset } from '@/pageComponents/dataset/utils/index';

const PromptEditor = dynamic(() => import('@fastgpt/web/components/common/Textarea/PromptEditor'));
const SkillSelectModal = dynamic(
  () => import('@/pageComponents/app/detail/Edit/FormComponent/ToolSelector/SkillSelectModal')
);
const ToolSelectModal = dynamic(
  () => import('@/pageComponents/app/detail/Edit/FormComponent/ToolSelector/ToolSelectModal')
);
const ReferenceRender = dynamic(() => import('../render/RenderInput/templates/Reference'));
const DatasetParamsModal = dynamic(() => import('@/components/core/app/DatasetParamsModal'));
const DatasetSelectModal = dynamic(() => import('@/components/core/app/sfDatasetSelectModal'));

/* ======== Helper: get current renderType of an input ======== */
const getRenderType = (input: FlowNodeInputItemType) =>
  input.renderTypeList?.[input.selectedTypeIndex || 0] || FlowNodeInputTypeEnum.custom;

/* ======== Helper: custom label row with optional type tag ======== */
const CustomInputLabel = React.memo(function CustomInputLabel({
  nodeId,
  input,
  refLabel,
  refTooltip
}: {
  nodeId: string;
  input: FlowNodeInputItemType;
  refLabel?: string;
  refTooltip?: string;
}) {
  const { t } = useTranslation();
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const renderType = getRenderType(input);

  const onChangeRenderType = useCallback(
    (e: string) => {
      const index = input.renderTypeList.findIndex((item) => item === e) || 0;
      onChangeNode({
        nodeId,
        type: 'updateInput',
        key: input.key,
        value: { ...input, selectedTypeIndex: index, value: undefined }
      });
    },
    [input, nodeId, onChangeNode]
  );

  return (
    <Flex
      className="nodrag"
      cursor={'default'}
      alignItems={'center'}
      data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-f"
    >
      <Flex
        alignItems={'center'}
        fontWeight={'medium'}
        data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-2"
      >
        <FormLabel
          color={'myGray.600'}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-3"
        >
          {t(input.label as any)}
        </FormLabel>
      </Flex>

      {/* In reference mode show a readable type tag instead of "Array<object>" */}
      {renderType === FlowNodeInputTypeEnum.reference && refLabel && (
        <MyTooltip
          label={refTooltip}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-t"
        >
          <Box
            bg={'myGray.100'}
            color={'myGray.500'}
            border={'1px solid'}
            borderColor={'myGray.200'}
            borderRadius={'sm'}
            ml={2}
            px={1}
            h={6}
            display={'flex'}
            alignItems={'center'}
            fontSize={'11px'}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-b"
          >
            {refLabel}
          </Box>
        </MyTooltip>
      )}

      {/* Mode switch */}
      {input.renderTypeList && input.renderTypeList.length > 1 && (
        <Box ml={2} data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-19">
          <NodeInputSelect
            renderTypeList={input.renderTypeList}
            renderTypeIndex={input.selectedTypeIndex}
            onChange={onChangeRenderType}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-n"
          />
        </Box>
      )}
    </Flex>
  );
});

// AI 设置弹窗读取的模型参数（节点正文中均为 hidden，需随 modelId 一起传给
// SettingLLMModel，弹窗才能读取到流输出、温度、maxToken 等配置，与 AI 对话节点一致）
const AiSettingKeys = new Set<string>([
  NodeInputKeyEnum.aiChatTemperature,
  NodeInputKeyEnum.aiChatMaxToken,
  NodeInputKeyEnum.aiChatIsResponseText,
  NodeInputKeyEnum.aiChatVision,
  NodeInputKeyEnum.aiChatReasoning,
  NodeInputKeyEnum.aiChatTopP,
  NodeInputKeyEnum.aiChatStopSign,
  NodeInputKeyEnum.aiChatResponseFormat,
  NodeInputKeyEnum.aiChatJsonSchema
]);

// TODO: 待优化，不一定需要重写，用模板渲染也可以
const NodeAgent = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { nodeId, catchError, inputs, outputs } = data;
  const { t } = useTranslation();

  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);
  const { splitToolInputs, splitOutput } = useContextSelector(WorkflowUtilsContext, (ctx) => ctx);
  const { getNodeById, edges, systemConfigNode, llmMaxQuoteContext } = useContextSelector(
    WorkflowBufferDataContext,
    (v) => v
  );
  const { appDetail } = useContextSelector(AppContext, (v) => v);
  const { feConfigs, defaultModels } = useSystemStore();

  // Split tool/common inputs and outputs
  const { isTool, commonInputs } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );
  const { successOutputs, errorOutputs } = useMemoEnhance(
    () => splitOutput(outputs),
    [splitOutput, outputs]
  );

  // Skill manager (for PromptEditor @ integration)
  // 注：useAgentSkillManager 调用在下方 dataset select useDisclosure 声明之后（依赖 onOpenDatasetSelect）

  // Editor variables for PromptEditor
  const editorVariables = useMemoEnhance(
    () =>
      getEditorVariables({
        nodeId,
        systemConfigNode,
        getNodeById,
        edges,
        appDetail,
        t
      }),
    [nodeId, systemConfigNode, getNodeById, edges, appDetail, t]
  );
  const externalVariables = useMemo(
    () =>
      feConfigs?.externalProviderWorkflowVariables?.map((item) => ({
        key: item.key,
        label: item.name
      })) || [],
    [feConfigs?.externalProviderWorkflowVariables]
  );
  const allVariables = useMemo(
    () => [...(editorVariables || []), ...(externalVariables || [])],
    [editorVariables, externalVariables]
  );

  // ---- Dataset params state (for Agent node inline settings button) ----
  const [datasetParamsData, setDatasetParamsData] = useState<AppDatasetSearchParamsType>({
    searchMode: DatasetSearchModeEnum.embedding,
    embeddingWeight: 0.5,
    limit: 3000,
    similarity: 0.5,
    usingReRank: true,
    rerankModelId: defaultModels.rerank?.id,
    rerankWeight: 0.6,
    datasetSearchUsingExtensionQuery: false,
    datasetSearchExtensionModelId: defaultModels.llm?.id,
    datasetSearchExtensionBg: ''
  });
  const {
    isOpen: isOpenDatasetParams,
    onOpen: onOpenDatasetParams,
    onClose: onCloseDatasetParams
  } = useDisclosure();
  const {
    isOpen: isOpenDatasetSelect,
    onOpen: onOpenDatasetSelect,
    onClose: onCloseDatasetSelect
  } = useDisclosure();

  // 按系统配置节点（appDetail.chatConfig 由系统配置节点写入）的文件上传配置判定（A 判定）
  const canUploadFile = useMemo(() => {
    const fileSelectConfig = appDetail.chatConfig?.fileSelectConfig;
    return !!(
      fileSelectConfig?.canSelectFile ||
      fileSelectConfig?.canSelectImg ||
      fileSelectConfig?.canSelectVideo ||
      fileSelectConfig?.canSelectAudio ||
      fileSelectConfig?.canSelectCustomFileExtension
    );
  }, [appDetail.chatConfig]);

  // Skill manager (for PromptEditor @ integration)
  const {
    selectedTools,
    skillOption,
    selectedSkills,
    onClickSkill,
    onRemoveSkill,
    onUpdateOrAddTool,
    onDeleteTool,
    SkillModal
  } = useAgentSkillManager({
    nodeId,
    inputs,
    canUploadFile,
    onOpenDatasetSelect
  });

  useEffect(() => {
    inputs.forEach((input) => {
      if ((datasetParamsData as any)[input.key] !== undefined) {
        setDatasetParamsData((state) => ({
          ...state,
          [input.key]: input.value ?? (state as any)[input.key]
        }));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputs]);

  // ---- Prompt ----
  const promptInput = useMemo(
    () => inputs.find((i) => i.key === NodeInputKeyEnum.aiSystemPrompt),
    [inputs]
  );
  const skillsInput = useMemo(
    () => inputs.find((i) => i.key === NodeInputKeyEnum.skills),
    [inputs]
  );
  const toolsInput = useMemo(
    () => inputs.find((i) => i.key === NodeInputKeyEnum.selectedTools),
    [inputs]
  );

  // Split commonInputs into groups
  const manualKeys = useMemo(
    () =>
      new Set([
        NodeInputKeyEnum.aiModelId,
        NodeInputKeyEnum.aiSystemPrompt,
        NodeInputKeyEnum.skills,
        NodeInputKeyEnum.selectedTools
      ]),
    []
  );
  const modelInputs = useMemo(
    () =>
      commonInputs.filter((i) => i.key === NodeInputKeyEnum.aiModelId || AiSettingKeys.has(i.key)),
    [commonInputs]
  );
  // Inputs rendered before skills/tools (fileLink, userChatInput)
  const chatInputKeys = useMemo(
    () => new Set([NodeInputKeyEnum.fileUrlList, NodeInputKeyEnum.userChatInput]),
    []
  );
  const chatInputs = useMemo(
    () => commonInputs.filter((i) => chatInputKeys.has(i.key as NodeInputKeyEnum)),
    [commonInputs, chatInputKeys]
  );
  // Inputs rendered after skills/tools (dataset, etc.)
  const datasetInputs = useMemo(
    () =>
      commonInputs.filter(
        (i) =>
          !manualKeys.has(i.key as NodeInputKeyEnum) &&
          !chatInputKeys.has(i.key as NodeInputKeyEnum)
      ),
    [commonInputs, manualKeys, chatInputKeys]
  );
  // Separate datasetSelectList from other dataset inputs
  const datasetSelectInput = useMemo(
    () => datasetInputs.find((i) => i.key === NodeInputKeyEnum.datasetSelectList),
    [datasetInputs]
  );
  const selectedDatasets = useMemo(
    () => (Array.isArray(datasetSelectInput?.value) ? datasetSelectInput!.value : []),
    [datasetSelectInput]
  );
  const datasetVectorModelId = useMemo(
    () => selectedDatasets[0]?.vectorModel?.id as string | undefined,
    [selectedDatasets]
  );
  const datasetKnowledgeTypeConfig = useMemo(
    () => ({
      hasDatabaseKnowledge: selectedDatasets.some(
        (item) => item.datasetType && isDatabaseDataset(item.datasetType)
      ),
      hasOtherKnowledge:
        selectedDatasets.some((item) => item.datasetType && !isDatabaseDataset(item.datasetType)) ||
        selectedDatasets.length === 0
    }),
    [selectedDatasets]
  );
  const datasetOtherInputs = useMemo(
    () =>
      datasetInputs.filter(
        (i) =>
          i.key !== NodeInputKeyEnum.datasetSelectList &&
          i.key !== NodeInputKeyEnum.datasetParams &&
          i.key !== NodeInputKeyEnum.datasetSimilarity
      ),
    [datasetInputs]
  );

  // ---- Dataset select render type (for mode switch) ----
  const datasetSelectRenderType = useMemo(
    () => datasetSelectInput?.renderTypeList?.[datasetSelectInput?.selectedTypeIndex || 0],
    [datasetSelectInput]
  );
  const onChangeDatasetSelectRenderType = useCallback(
    (e: string) => {
      if (!datasetSelectInput) return;
      const index = datasetSelectInput.renderTypeList.findIndex((item) => item === e) || 0;
      onChangeNode({
        nodeId,
        type: 'updateInput',
        key: datasetSelectInput.key,
        value: { ...datasetSelectInput, selectedTypeIndex: index, value: undefined }
      });
    },
    [datasetSelectInput, nodeId, onChangeNode]
  );

  // ---- Prompt ----
  const onPromptChange = useCallback(
    (text: string) => {
      if (!promptInput) return;
      onChangeNode({
        nodeId,
        key: NodeInputKeyEnum.aiSystemPrompt,
        type: 'updateInput',
        value: { ...promptInput, value: text }
      });
    },
    [promptInput, nodeId, onChangeNode]
  );
  const promptRenderType = useMemo(() => {
    if (!promptInput) return FlowNodeInputTypeEnum.textarea;
    return getRenderType(promptInput);
  }, [promptInput]);
  const PromptSkillTip = useMemo(
    () =>
      promptRenderType === FlowNodeInputTypeEnum.textarea ? (
        <HStack
          fontSize={'11px'}
          spacing={1}
          color={'myGray.500'}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-h"
        >
          <MyIcon
            name={'common/info'}
            w={'0.8rem'}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-i"
          />
          <Box data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-30">
            {t('workflow:agent.prompt_skill_tip')}
          </Box>
        </HStack>
      ) : undefined,
    [promptRenderType, t]
  );
  const OptimizerPopoverComponent = useCallback(
    ({ iconButtonStyle }: { iconButtonStyle: Record<string, any> }) => (
      <OptimizerPopover
        iconButtonStyle={iconButtonStyle}
        defaultPrompt={promptInput?.value}
        onChangeText={onPromptChange}
        data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-o"
      />
    ),
    [promptInput?.value, onPromptChange]
  );

  // ---- Skills ----
  const selectedAgentSkills: SelectedAgentSkillItemType[] = useMemo(
    () => (Array.isArray(skillsInput?.value) ? skillsInput!.value : []),
    [skillsInput]
  );
  const skillsRenderType = useMemo(
    () => (skillsInput ? getRenderType(skillsInput) : FlowNodeInputTypeEnum.selectSkill),
    [skillsInput]
  );
  const {
    isOpen: isOpenSkillSelect,
    onOpen: onOpenSkillSelect,
    onClose: onCloseSkillSelect
  } = useDisclosure();

  // ---- Tools ----
  const toolsRenderType = useMemo(
    () => (toolsInput ? getRenderType(toolsInput) : FlowNodeInputTypeEnum.selectTool),
    [toolsInput]
  );
  const {
    isOpen: isOpenToolSelect,
    onOpen: onOpenToolSelect,
    onClose: onCloseToolSelect
  } = useDisclosure();

  // ---- Model ----
  const currentModel = useMemo(() => {
    const modelValue = inputs.find((i) => i.key === NodeInputKeyEnum.aiModelId)?.value;
    return getWebLLMModel(modelValue);
  }, [inputs]);

  return (
    <NodeCard
      minW={'524px'}
      selected={selected}
      {...data}
      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-20"
    >
      {isTool && (
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-c">
          <RenderToolInput
            nodeId={nodeId}
            inputs={inputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-r"
          />
        </Container>
      )}

      <Container data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-4">
        <IOTitle
          text={t('common:Input')}
          nodeId={nodeId}
          inputs={inputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-5"
        />

        {/* 1. Model settings */}
        {modelInputs.length > 0 && (
          <RenderInput
            nodeId={nodeId}
            flowInputList={modelInputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-6"
          />
        )}

        {/* 2. System prompt */}
        {promptInput && (
          <Box
            position={'relative'}
            mb={5}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-21"
          >
            <InputLabel
              nodeId={nodeId}
              input={promptInput}
              RightComponent={PromptSkillTip}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-31"
            />
            <Box
              mt={2}
              className={'nodrag'}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-22"
            >
              {promptRenderType === FlowNodeInputTypeEnum.textarea ? (
                <PromptEditor
                  minH={160}
                  bg={'myGray.50'}
                  title={t('common:core.ai.Prompt')}
                  isRichText={true}
                  showOpenModal={true}
                  value={promptInput.value || ''}
                  onChange={onPromptChange}
                  variables={allVariables}
                  variableLabels={editorVariables}
                  skillOption={skillOption}
                  selectedSkills={selectedSkills}
                  onClickSkill={onClickSkill}
                  onRemoveSkill={onRemoveSkill}
                  ExtensionPopover={[OptimizerPopoverComponent]}
                  placeholder={promptInput.placeholder ? t(promptInput.placeholder as any) : ''}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-p"
                />
              ) : (
                <ReferenceRender
                  inputs={inputs}
                  item={promptInput}
                  nodeId={nodeId}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-32"
                />
              )}
            </Box>
          </Box>
        )}

        {/* 3. Chat inputs (fileLink, userChatInput) */}
        {chatInputs.length > 0 && (
          <RenderInput
            nodeId={nodeId}
            flowInputList={chatInputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-40"
          />
        )}

        {/* 4. Skills section (manual select / reference dual mode) */}
        {skillsInput && (
          <Box mb={5} data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-23">
            <CustomInputLabel
              nodeId={nodeId}
              input={skillsInput}
              refLabel={t('workflow:agent.select_skill')}
              refTooltip={`{
  skillId: string;
}[]`}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-33"
            />
            <Box
              mt={2}
              className={'nodrag'}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-7"
            >
              {skillsRenderType === FlowNodeInputTypeEnum.selectSkill ? (
                <>
                  <Grid
                    gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
                    gridGap={4}
                    minW={'350px'}
                    w={'100%'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-g"
                  >
                    <Button
                      h={10}
                      bg="white"
                      color="#156AD9"
                      border="1px solid #91BBF2"
                      _hover={{ bg: 'myGray.50' }}
                      leftIcon={
                        <MyIcon
                          name={'core/chat/sendLight'}
                          w={'14px'}
                          transform="rotate(-135deg)"
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-41"
                        />
                      }
                      onClick={onOpenSkillSelect}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-24"
                    >
                      {t('common:Choose')}
                    </Button>
                    {selectedAgentSkills.map((item) => (
                      <MyTooltip
                        key={item.skillId}
                        label={item.description}
                        data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-8"
                      >
                        <Flex
                          alignItems={'center'}
                          h={10}
                          boxShadow={'sm'}
                          bg={'white'}
                          border={'base'}
                          px={2}
                          borderRadius={'md'}
                          _hover={{
                            borderColor: 'primary.300',
                            '& .delete-btn': { display: 'flex' }
                          }}
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-42"
                        >
                          {item.avatar ? (
                            <Avatar
                              src={item.avatar}
                              w={'18px'}
                              borderRadius={'xs'}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-a"
                            />
                          ) : (
                            <MyIcon
                              name={'core/skill/default'}
                              w={'18px'}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-47"
                            />
                          )}
                          <Box
                            ml={1.5}
                            flex={'1 0 0'}
                            w={0}
                            className="textEllipsis"
                            fontWeight={'bold'}
                            fontSize={['sm', 'sm']}
                            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-25"
                          >
                            {item.name}
                          </Box>
                          <Box
                            className="delete-btn"
                            display={'none'}
                            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-9"
                          >
                            <MyIconButton
                              icon="delete"
                              hoverBg="red.50"
                              hoverColor="red.600"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!skillsInput) return;
                                onChangeNode({
                                  nodeId,
                                  key: NodeInputKeyEnum.skills,
                                  type: 'updateInput',
                                  value: {
                                    ...skillsInput,
                                    value: selectedAgentSkills.filter(
                                      (s) => s.skillId !== item.skillId
                                    )
                                  }
                                });
                              }}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-d"
                            />
                          </Box>
                        </Flex>
                      </MyTooltip>
                    ))}
                  </Grid>
                  {isOpenSkillSelect && (
                    <SkillSelectModal
                      selectedSkills={selectedAgentSkills}
                      onAddSkill={(skill: SelectedAgentSkillItemType) => {
                        if (!skillsInput) return;
                        onChangeNode({
                          nodeId,
                          key: NodeInputKeyEnum.skills,
                          type: 'updateInput',
                          value: {
                            ...skillsInput,
                            value: [skill, ...selectedAgentSkills]
                          }
                        });
                      }}
                      onRemoveSkill={(skillId: string) => {
                        if (!skillsInput) return;
                        onChangeNode({
                          nodeId,
                          key: NodeInputKeyEnum.skills,
                          type: 'updateInput',
                          value: {
                            ...skillsInput,
                            value: selectedAgentSkills.filter((s) => s.skillId !== skillId)
                          }
                        });
                      }}
                      onClose={onCloseSkillSelect}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-index-s"
                    />
                  )}
                </>
              ) : (
                <ReferenceRender
                  inputs={inputs}
                  item={skillsInput}
                  nodeId={nodeId}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-48"
                />
              )}
            </Box>
          </Box>
        )}

        {/* 5. Tools section (manual select / reference dual mode) */}
        {toolsInput && (
          <Box mb={5} data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-10">
            <CustomInputLabel
              nodeId={nodeId}
              input={toolsInput}
              refLabel={t('workflow:agent.select_tool')}
              refTooltip={`{
  toolId: string;
}[]`}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-43"
            />
            <Box
              mt={2}
              className={'nodrag'}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-11"
            >
              {toolsRenderType === FlowNodeInputTypeEnum.selectTool ? (
                <>
                  <Grid
                    gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
                    gridGap={4}
                    minW={'350px'}
                    w={'100%'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-26"
                  >
                    <Button
                      h={10}
                      bg="white"
                      color="#156AD9"
                      border="1px solid #91BBF2"
                      _hover={{ bg: 'myGray.50' }}
                      leftIcon={
                        <MyIcon
                          name={'core/chat/sendLight'}
                          w={'14px'}
                          transform="rotate(-135deg)"
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-52"
                        />
                      }
                      onClick={onOpenToolSelect}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-34"
                    >
                      {t('common:Choose')}
                    </Button>
                    {selectedTools.map((item) => {
                      const toolError = formatToolError(item.pluginData?.error);

                      return (
                        <MyTooltip
                          key={item.id}
                          label={item.intro}
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-35"
                        >
                          <Flex
                            alignItems={'center'}
                            h={10}
                            boxShadow={'sm'}
                            bg={'white'}
                            border={'base'}
                            borderColor={toolError ? 'red.600' : ''}
                            px={2}
                            borderRadius={'md'}
                            _hover={{
                              borderColor: toolError ? 'red.600' : 'primary.300',
                              '& .delete-btn': { display: 'flex' }
                            }}
                            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-49"
                          >
                            <Avatar
                              src={item.avatar}
                              w={'18px'}
                              borderRadius={'xs'}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-27"
                            />
                            <Box
                              ml={1.5}
                              flex={'1 0 0'}
                              w={0}
                              className="textEllipsis"
                              fontWeight={'bold'}
                              fontSize={['sm', 'sm']}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-12"
                            >
                              {item.name}
                            </Box>
                            {toolError && (
                              <MyTag
                                colorSchema="red"
                                type="fill"
                                mr={1.5}
                                data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-55"
                              >
                                <MyIcon
                                  name={'common/error'}
                                  w={'14px'}
                                  mr={1}
                                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-56"
                                />
                                <Box
                                  color={'red.600'}
                                  maxW={'120px'}
                                  className="textEllipsis"
                                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-57"
                                >
                                  {t(toolError as any)}
                                </Box>
                              </MyTag>
                            )}
                            <Box
                              className="delete-btn"
                              display={'none'}
                              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-13"
                            >
                              <MyIconButton
                                icon="delete"
                                hoverBg="red.50"
                                hoverColor="red.600"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteTool(item.pluginId ?? item.id);
                                }}
                                data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-28"
                              />
                            </Box>
                          </Flex>
                        </MyTooltip>
                      );
                    })}
                  </Grid>
                  {isOpenToolSelect && (
                    <ToolSelectModal
                      selectedTools={selectedTools}
                      selectedModel={currentModel}
                      fileSelectConfig={{}}
                      onAddTool={(tool) => onUpdateOrAddTool({ ...tool, id: tool.pluginId! })}
                      onRemoveTool={(tool) => onDeleteTool(tool.id)}
                      onClose={onCloseToolSelect}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-44"
                    />
                  )}
                </>
              ) : (
                <ReferenceRender
                  inputs={inputs}
                  item={toolsInput}
                  nodeId={nodeId}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-53"
                />
              )}
            </Box>
          </Box>
        )}

        {/* 6. Dataset inputs (datasetSelectList, datasetParams, etc.) */}
        {datasetSelectInput && (
          <Box mb={5} data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-14">
            <Flex
              className="nodrag"
              cursor={'default'}
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-54"
            >
              <FormLabel
                color={'myGray.600'}
                data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-56"
              >
                {t('common:core.dataset.Dataset')}
              </FormLabel>
              {datasetSelectInput.renderTypeList &&
                datasetSelectInput.renderTypeList.length > 1 && (
                  <Box
                    ml={2}
                    data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-15"
                  >
                    <NodeInputSelect
                      renderTypeList={datasetSelectInput.renderTypeList}
                      renderTypeIndex={datasetSelectInput.selectedTypeIndex}
                      onChange={onChangeDatasetSelectRenderType}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-36"
                    />
                  </Box>
                )}
              <MyTooltip
                label={t('workflow:params_setting')}
                data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-50"
              >
                <Box
                  ml={2}
                  display={'inline-flex'}
                  alignItems={'center'}
                  cursor={'pointer'}
                  color={'myGray.500'}
                  _hover={{ color: 'primary.600' }}
                  onClick={onOpenDatasetParams}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-16"
                >
                  <MyIcon
                    name={'common/settingLight'}
                    w={'16px'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-57"
                  />
                </Box>
              </MyTooltip>
            </Flex>
            <Box
              mt={2}
              className={'nodrag'}
              data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-17"
            >
              {datasetSelectRenderType === FlowNodeInputTypeEnum.selectDataset ? (
                <>
                  <Grid
                    gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
                    gridGap={4}
                    minW={'350px'}
                    w={'100%'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-37"
                  >
                    <Button
                      h={10}
                      bg="white"
                      color="#156AD9"
                      border="1px solid #91BBF2"
                      _hover={{ bg: 'myGray.50' }}
                      leftIcon={
                        <MyIcon
                          name={'core/chat/sendLight'}
                          w={'14px'}
                          transform="rotate(-135deg)"
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-59"
                        />
                      }
                      onClick={onOpenDatasetSelect}
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-45"
                    >
                      {t('common:Choose')}
                    </Button>
                    {selectedDatasets.map((dataset) => (
                      <Flex
                        key={dataset.datasetId}
                        alignItems={'center'}
                        h={10}
                        boxShadow={'sm'}
                        bg={'white'}
                        border={'base'}
                        px={2}
                        borderRadius={'md'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-60"
                      >
                        <Avatar
                          src={dataset.avatar}
                          w={'18px'}
                          borderRadius={'xs'}
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-38"
                        />
                        <Box
                          ml={1.5}
                          flex={'1 0 0'}
                          w={0}
                          className="textEllipsis"
                          fontWeight={'bold'}
                          fontSize={['sm', 'sm']}
                          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-18"
                        >
                          {dataset.name}
                        </Box>
                      </Flex>
                    ))}
                  </Grid>
                  {isOpenDatasetSelect && (
                    <DatasetSelectModal
                      defaultSelectedDatasets={selectedDatasets.map((d) => ({
                        datasetId: d.datasetId,
                        name: d.name,
                        avatar: d.avatar,
                        vectorModel: d.vectorModel
                      }))}
                      onChange={(e) => {
                        if (!datasetSelectInput) return;
                        onChangeNode({
                          nodeId,
                          key: NodeInputKeyEnum.datasetSelectList,
                          type: 'updateInput',
                          value: { ...datasetSelectInput, value: e }
                        });
                      }}
                      onClose={onCloseDatasetSelect}
                      allowEmpty
                      data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-39"
                    />
                  )}
                </>
              ) : (
                <ReferenceRender
                  inputs={inputs}
                  item={datasetSelectInput}
                  nodeId={nodeId}
                  data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-58"
                />
              )}
            </Box>
          </Box>
        )}
        {datasetOtherInputs.length > 0 && (
          <RenderInput
            nodeId={nodeId}
            flowInputList={datasetOtherInputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-61"
          />
        )}
      </Container>

      {successOutputs.length > 0 && (
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-51">
          <IOTitle
            text={t('common:Output')}
            nodeId={nodeId}
            catchError={catchError}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-62"
          />
          <RenderOutput
            nodeId={nodeId}
            flowOutputList={successOutputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-63"
          />
        </Container>
      )}
      {catchError && (
        <CatchError
          nodeId={nodeId}
          errorOutputs={errorOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-55"
        />
      )}

      <SkillModal data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-29" />

      {isOpenDatasetParams && (
        <DatasetParamsModal
          {...datasetParamsData}
          {...datasetKnowledgeTypeConfig}
          datasetVectorModelId={datasetVectorModelId}
          maxTokens={llmMaxQuoteContext}
          onClose={onCloseDatasetParams}
          onSuccess={(e) => {
            setDatasetParamsData(e);
            for (const key in e) {
              const item = inputs.find((input) => input.key === key);
              if (!item) continue;
              onChangeNode({
                nodeId,
                type: 'updateInput',
                key,
                value: { ...item, value: (e as any)[key] }
              });
            }
          }}
          data-testid="app-detail-workflow-components-flow-nodes-node-agent-in-46"
        />
      )}
    </NodeCard>
  );
};

export default React.memo(NodeAgent);
