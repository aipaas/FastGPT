import React, { useMemo } from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from '../render/NodeCard';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import Container from '../../components/Container';
import RenderInput from '../render/RenderInput';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { useTranslation } from 'next-i18next';
import { type FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
import { useContextSelector } from 'use-context-selector';
import IOTitle from '../../components/IOTitle';
import RenderToolInput from '../render/RenderToolInput';
import RenderOutput from '../render/RenderOutput';
import CodeEditor from '@fastgpt/web/components/common/Textarea/CodeEditor';
import { Box, Button, Flex } from '@chakra-ui/react';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import {
  JS_TEMPLATE,
  PY_TEMPLATE,
  SandboxCodeTypeEnum,
  SANDBOX_CODE_TEMPLATE
} from '@fastgpt/global/core/workflow/template/system/sandbox/constants';
import MySelect from '@fastgpt/web/components/common/MySelect';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import CatchError from '../render/RenderOutput/CatchError';
import MyIcon from '@fastgpt/web/components/common/Icon';
import NodeCopilot from './Copilot';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { WorkflowUtilsContext } from '../../../context/workflowUtilsContext';
import { WorkflowActionsContext } from '../../../context/workflowActionsContext';
import { WorkflowUIContext } from '../../../context/workflowUIContext';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getSandboxPackages } from './api';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

const NodeCode = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();
  const { nodeId, inputs, outputs, catchError } = data;
  const { splitToolInputs, splitOutput } = useContextSelector(WorkflowUtilsContext, (ctx) => ctx);
  const { successOutputs, errorOutputs } = useMemoEnhance(
    () => splitOutput(outputs),
    [splitOutput, outputs]
  );

  const codeType = inputs.find(
    (item) => item.key === NodeInputKeyEnum.codeType
  ) as FlowNodeInputItemType;

  const onChangeNode = useContextSelector(WorkflowActionsContext, (ctx) => ctx.onChangeNode);
  const presentationMode = useContextSelector(WorkflowUIContext, (ctx) => ctx.presentationMode);

  const { ConfirmModal: SwitchLangConfirm, openConfirm: openSwitchLangConfirm } = useConfirm({
    content: t('workflow:code.Switch language confirm')
  });

  const { data: packages } = useRequest(getSandboxPackages, {
    manual: false,
    errorToast: ''
  });

  const packageText = useMemo(() => {
    const packagesList =
      codeType.value === SandboxCodeTypeEnum.js
        ? packages?.js.join(', ')
        : packages?.python.join(', ');
    return t('workflow:code_allow_packages_func', {
      modules: packagesList,
      globals: packages?.builtinGlobals.join(', ')
    });
  }, [packages, codeType.value]);

  const CustomComponent = useMemo(() => {
    return {
      [NodeInputKeyEnum.code]: (item: FlowNodeInputItemType) => {
        return (
          <Box mt={-4} data-testid="app-detail-workflow-components-flow-nodes-node-code-index-bo">
            <Flex
              mb={2}
              alignItems={'center'}
              className="nodrag"
              data-testid="app-detail-workflow-components-flow-nodes-node-code-index-fl"
            >
              <MySelect<SandboxCodeTypeEnum>
                fontSize="xs"
                size="sm"
                list={[
                  { label: 'JavaScript', value: SandboxCodeTypeEnum.js },
                  { label: 'Python 3', value: SandboxCodeTypeEnum.py }
                ]}
                value={codeType?.value}
                onChange={(newLang) => {
                  openSwitchLangConfirm({
                    onConfirm: () => {
                      onChangeNode({
                        nodeId,
                        type: 'updateInput',
                        key: NodeInputKeyEnum.codeType,
                        value: { ...codeType, value: newLang }
                      });

                      onChangeNode({
                        nodeId,
                        type: 'updateInput',
                        key: item.key,
                        value: {
                          ...item,
                          value: SANDBOX_CODE_TEMPLATE[newLang]
                        }
                      });
                    }
                  })();
                }}
              />

              {!!packages && (
                <MyTooltip
                  label={packageText}
                  data-testid="app-detail-workflow-components-flow-nodes-node-code-index-to"
                >
                  <Box
                    ml={2}
                    fontSize={'sm'}
                    color={'primary.500'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-2"
                  >
                    {t('workflow:code_allow_packages')}
                  </Box>
                </MyTooltip>
              )}

              <PopoverConfirm
                Trigger={
                  <Box
                    cursor={'pointer'}
                    color={'primary.500'}
                    fontSize={'xs'}
                    ml="auto"
                    mr={2}
                    data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-3"
                  >
                    {t('workflow:code.Reset template')}
                  </Box>
                }
                showCancel
                content={t('workflow:code.Reset template confirm')}
                placement={'top-end'}
                onConfirm={() =>
                  onChangeNode({
                    nodeId,
                    type: 'updateInput',
                    key: item.key,
                    value: {
                      ...item,
                      value: codeType.value === 'js' ? JS_TEMPLATE : PY_TEMPLATE
                    }
                  })
                }
              />
            </Flex>
            {presentationMode ? (
              <Box
                h={'200px'}
                data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-4"
              />
            ) : (
              <CodeEditor
                bg={'white'}
                borderRadius={'sm'}
                value={item.value}
                onChange={(e) => {
                  onChangeNode({
                    nodeId,
                    type: 'updateInput',
                    key: item.key,
                    value: { ...item, value: e }
                  });
                }}
                language={codeType.value}
                data-testid="app-detail-workflow-components-flow-nodes-node-code-index-co"
              />
            )}
          </Box>
        );
      }
    };
  }, [packageText, codeType, nodeId, t, presentationMode, onChangeNode]);

  const { isTool, commonInputs } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );

  const rtDoms = useMemo(() => {
    return [
      <NodeCopilot
        key="copilot"
        nodeId={nodeId}
        inputs={inputs}
        outputs={outputs}
        trigger={
          <Button
            variant={'grayGhost'}
            leftIcon={
              <MyIcon
                name={'codeCopilot'}
                w={'16px'}
                h={'16px'}
                mr={-1}
                data-testid="app-detail-workflow-components-flow-nodes-node-code-index-ic"
              />
            }
            size={'xs'}
            px={1}
          >
            {t('app:core.workflow.Copilot')}
          </Button>
        }
      />
    ];
  }, [t, nodeId, inputs, outputs]);

  return (
    <NodeCard
      minW={'400px'}
      selected={selected}
      rtDoms={rtDoms}
      {...data}
      data-testid="app-detail-workflow-components-flow-nodes-node-code-index-no"
    >
      {isTool && (
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-5">
          <RenderToolInput
            nodeId={nodeId}
            inputs={inputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-code-index-re"
          />
        </Container>
      )}
      <Container data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-8">
        <IOTitle
          text={t('common:Input')}
          mb={-1}
          data-testid="app-detail-workflow-components-flow-nodes-node-code-index-io"
        />
        <RenderInput
          nodeId={nodeId}
          flowInputList={commonInputs}
          CustomComponent={CustomComponent}
          data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-6"
        />
      </Container>
      <Container data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-10">
        <IOTitle
          text={t('common:Output')}
          nodeId={nodeId}
          catchError={catchError}
          data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-7"
        />
        <RenderOutput
          nodeId={nodeId}
          flowOutputList={successOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-code-ind-9"
        />
      </Container>
      {catchError && (
        <CatchError
          nodeId={nodeId}
          errorOutputs={errorOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-code-index-ca"
        />
      )}
      <SwitchLangConfirm data-testid="app-detail-workflow-components-flow-nodes-node-code-index-sw" />
    </NodeCard>
  );
};
export default React.memo(NodeCode);
