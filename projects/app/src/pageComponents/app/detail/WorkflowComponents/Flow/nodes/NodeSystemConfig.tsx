import React, { type Dispatch, useCallback, useMemo } from 'react';
import { type NodeProps, useViewport } from 'reactflow';
import { Box } from '@chakra-ui/react';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';

import QGConfig from '@/components/core/app/QGConfig';
import TTSSelect from '@/components/core/app/TTSSelect';
import WhisperConfig from '@/components/core/app/WhisperConfig';
import InputGuideConfig from '@/components/core/app/InputGuideConfig';
import { getAppChatConfig } from '@fastgpt/global/core/workflow/utils';
import { TTSTypeEnum } from '@/web/core/app/constants';
import NodeCard from './render/NodeCard';
import ScheduledTriggerConfig from '@/components/core/app/ScheduledTriggerConfig';
import { useContextSelector } from 'use-context-selector';
import { WorkflowBufferDataContext } from '../../context/workflowInitContext';
import {
  type AppChatConfigType,
  type AppDetailType,
  type EntryPointItemType,
  type VariableItemType
} from '@fastgpt/global/core/app/type';
import VariableEdit from '@/components/core/app/VariableEdit';
import EntryPointEdit from '@/components/core/app/EntryPointEdit';
import { AppContext } from '@/pageComponents/app/detail/context';
import WelcomeTextConfig from '@/components/core/app/WelcomeTextConfig';
import FileSelect from '@/components/core/app/FileSelect';
import { userFilesInput } from '@fastgpt/global/core/workflow/template/system/workflowStart';
import Container from '../components/Container';
import AutoExecConfig from '@/components/core/app/AutoExecConfig';
import { WorkflowActionsContext } from '../../context/workflowActionsContext';

type ComponentProps = {
  chatConfig: AppChatConfigType;
  setAppDetail: Dispatch<React.SetStateAction<AppDetailType>>;
};

const NodeUserGuide = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const setAppDetail = useContextSelector(AppContext, (v) => v.setAppDetail);

  const chatConfig = useMemo<AppChatConfigType>(() => {
    return getAppChatConfig({
      chatConfig: appDetail.chatConfig,
      systemConfigNode: data,
      isPublicFetch: true
    });
  }, [data, appDetail.chatConfig]);

  const componentsProps = useMemo(
    () => ({
      chatConfig,
      setAppDetail
    }),
    [chatConfig, setAppDetail]
  );

  return (
    <>
      <NodeCard
        selected={selected}
        menuForbid={{
          debug: true,
          copy: true,
          delete: true
        }}
        {...data}
        data-testid="app-detail-workflow-components-flow-nodes-node-system-config"
      >
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-system-c-2">
          <WelcomeText
            {...componentsProps}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-3"
          />
          <Box
            mt={2}
            pt={2}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-4"
          >
            <ChatStartVariable
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-5"
            />
          </Box>
          {/* 系统配置区块：功能入口与全局变量分隔 */}
          <Box
            mt={2}
            pt={2}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-6"
          >
            <EntryPointConfig
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-7"
            />
          </Box>
          <Box
            mt={3}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-8"
          >
            <FileSelectConfig
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-9"
            />
          </Box>
          <Box
            mt={3}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-10"
          >
            <TTSGuide
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-11"
            />
          </Box>
          <Box
            mt={3}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-12"
          >
            <WhisperGuide
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-13"
            />
          </Box>
          <Box
            mt={3}
            pt={4}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-14"
          >
            <QuestionGuide
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-15"
            />
          </Box>
          <Box
            mt={4}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-16"
          >
            <ScheduledTrigger
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-17"
            />
          </Box>
          <Box
            mt={3}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-18"
          >
            <AutoExecute
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-19"
            />
          </Box>
          <Box
            mt={3}
            pt={3}
            borderTop={'base'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-system-c-20"
          >
            <QuestionInputGuide
              {...componentsProps}
              data-testid="app-detail-workflow-components-flow-nodes-node-system-c-21"
            />
          </Box>
        </Container>
      </NodeCard>
    </>
  );
};

export default React.memo(NodeUserGuide);

function WelcomeText({ chatConfig: { welcomeText }, setAppDetail }: ComponentProps) {
  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setAppDetail((state) => ({
        ...state,
        chatConfig: {
          ...state.chatConfig,
          welcomeText: e.target.value
        }
      }));
    },
    [setAppDetail]
  );

  return (
    <Box
      className="nodrag"
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-22"
    >
      <WelcomeTextConfig
        resize={'both'}
        value={welcomeText}
        onChange={handleChange}
        data-testid="app-detail-workflow-components-flow-nodes-node-system-c-23"
      />
    </Box>
  );
}

function ChatStartVariable({ chatConfig: { variables = [] }, setAppDetail }: ComponentProps) {
  const updateVariables = useCallback(
    (value: VariableItemType[]) => {
      setAppDetail((state) => ({
        ...state,
        chatConfig: {
          ...state.chatConfig,
          variables: value
        }
      }));
    },
    [setAppDetail]
  );
  const { zoom } = useViewport();

  return (
    <VariableEdit
      variables={variables}
      onChange={(e) => updateVariables(e)}
      zoom={zoom}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-24"
    />
  );
}

function EntryPointConfig({ chatConfig, setAppDetail }: ComponentProps) {
  const entryPoints = chatConfig.entryPoints ?? [];
  const { zoom } = useViewport();

  const updateEntryPoints = useCallback(
    (list: EntryPointItemType[]) => {
      setAppDetail((state) => ({
        ...state,
        chatConfig: {
          ...state.chatConfig,
          entryPoints: list
        }
      }));
    },
    [setAppDetail]
  );

  return (
    <EntryPointEdit
      entryPoints={entryPoints}
      onChange={updateEntryPoints}
      zoom={zoom}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-25"
    />
  );
}

function AutoExecute({ chatConfig: { autoExecute }, setAppDetail }: ComponentProps) {
  return (
    <AutoExecConfig
      value={autoExecute}
      onChange={(e) =>
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            autoExecute: e
          }
        }))
      }
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-26"
    />
  );
}

function QuestionGuide({ chatConfig: { questionGuide }, setAppDetail }: ComponentProps) {
  return (
    <QGConfig
      value={questionGuide}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            questionGuide: e
          }
        }));
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-27"
    />
  );
}

function TTSGuide({ chatConfig: { ttsConfig }, setAppDetail }: ComponentProps) {
  return (
    <TTSSelect
      value={ttsConfig}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            ttsConfig: e
          }
        }));
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-28"
    />
  );
}

function WhisperGuide({ chatConfig: { whisperConfig, ttsConfig }, setAppDetail }: ComponentProps) {
  return (
    <WhisperConfig
      isOpenAudio={ttsConfig?.type !== TTSTypeEnum.none}
      value={whisperConfig}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            whisperConfig: e
          }
        }));
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-29"
    />
  );
}

function ScheduledTrigger({
  chatConfig: { scheduledTriggerConfig },
  setAppDetail
}: ComponentProps) {
  return (
    <ScheduledTriggerConfig
      value={scheduledTriggerConfig}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            scheduledTriggerConfig: e
          }
        }));
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-30"
    />
  );
}

function QuestionInputGuide({ chatConfig: { chatInputGuide }, setAppDetail }: ComponentProps) {
  const appId = useContextSelector(AppContext, (v) => v.appDetail._id);
  return appId ? (
    <InputGuideConfig
      appId={appId}
      value={chatInputGuide}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            chatInputGuide: e
          }
        }));
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-31"
    />
  ) : null;
}

function FileSelectConfig({ chatConfig: { fileSelectConfig }, setAppDetail }: ComponentProps) {
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);
  const workflowStartNode = useContextSelector(
    WorkflowBufferDataContext,
    (v) => v.workflowStartNode
  );

  if (!workflowStartNode) return null;

  return (
    <FileSelect
      value={fileSelectConfig}
      onChange={(e) => {
        setAppDetail((state) => ({
          ...state,
          chatConfig: {
            ...state.chatConfig,
            fileSelectConfig: e
          }
        }));

        // Dynamic add or delete userFilesInput
        const canUploadFiles =
          e.canSelectFile ||
          e.canSelectImg ||
          e.canSelectVideo ||
          e.canSelectAudio ||
          e.canSelectCustomFileExtension;
        const repeatKey = workflowStartNode.outputs.find((item) => item.key === userFilesInput.key);
        if (canUploadFiles) {
          !repeatKey &&
            onChangeNode({
              nodeId: workflowStartNode.nodeId,
              type: 'addOutput',
              value: userFilesInput
            });
        } else {
          repeatKey &&
            onChangeNode({
              nodeId: workflowStartNode.nodeId,
              type: 'delOutput',
              key: userFilesInput.key
            });
        }
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-system-c-32"
    />
  );
}
