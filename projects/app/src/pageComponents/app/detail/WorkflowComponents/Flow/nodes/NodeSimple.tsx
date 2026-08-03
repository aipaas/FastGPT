import React, { useMemo } from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from './render/NodeCard';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import Container from '../components/Container';
import RenderInput from './render/RenderInput';
import RenderOutput from './render/RenderOutput';
import RenderToolInput from './render/RenderToolInput';
import { useTranslation } from 'next-i18next';
import IOTitle from '../components/IOTitle';
import { useContextSelector } from 'use-context-selector';
import CatchError from './render/RenderOutput/CatchError';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { WorkflowUtilsContext } from '../../context/workflowUtilsContext';

const NodeSimple = ({
  data,
  selected,
  minW = '524px',
  maxW
}: NodeProps<FlowNodeItemType> & { minW?: string | number; maxW?: string | number }) => {
  const { t } = useTranslation();
  const { nodeId, catchError, inputs, outputs } = data;
  const { splitToolInputs, splitOutput } = useContextSelector(WorkflowUtilsContext, (ctx) => ctx);
  const { isTool, commonInputs } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );
  const { successOutputs, errorOutputs } = useMemoEnhance(
    () => splitOutput(outputs),
    [splitOutput, outputs]
  );

  const Render = useMemo(() => {
    return (
      <NodeCard
        minW={minW}
        maxW={maxW}
        selected={selected}
        {...data}
        data-testid="app-detail-workflow-components-flow-nodes-node-simple-node-c"
      >
        {isTool && (
          <>
            <Container data-testid="app-detail-workflow-components-flow-nodes-node-simple-contai">
              <RenderToolInput
                nodeId={nodeId}
                inputs={inputs}
                data-testid="app-detail-workflow-components-flow-nodes-node-simple-render"
              />
            </Container>
          </>
        )}
        {commonInputs.length > 0 && (
          <>
            <Container data-testid="app-detail-workflow-components-flow-nodes-node-simple-c-2">
              <IOTitle
                text={t('common:Input')}
                nodeId={nodeId}
                inputs={inputs}
                data-testid="app-detail-workflow-components-flow-nodes-node-simple-io-tit"
              />
              <RenderInput
                nodeId={nodeId}
                flowInputList={commonInputs}
                data-testid="app-detail-workflow-components-flow-nodes-node-simple-r-2"
              />
            </Container>
          </>
        )}
        {successOutputs.length > 0 && (
          <>
            <Container data-testid="app-detail-workflow-components-flow-nodes-node-simple-c-3">
              <IOTitle
                text={t('common:Output')}
                nodeId={nodeId}
                catchError={catchError}
                data-testid="app-detail-workflow-components-flow-nodes-node-simple-i-2"
              />
              <RenderOutput
                nodeId={nodeId}
                flowOutputList={successOutputs}
                data-testid="app-detail-workflow-components-flow-nodes-node-simple-r-3"
              />
            </Container>
          </>
        )}
        {catchError && (
          <CatchError
            nodeId={nodeId}
            errorOutputs={errorOutputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-simple-catche"
          />
        )}
      </NodeCard>
    );
  }, [
    minW,
    maxW,
    selected,
    data,
    isTool,
    nodeId,
    inputs,
    commonInputs,
    t,
    successOutputs,
    errorOutputs,
    catchError
  ]);

  return Render;
};
export default React.memo(NodeSimple);
