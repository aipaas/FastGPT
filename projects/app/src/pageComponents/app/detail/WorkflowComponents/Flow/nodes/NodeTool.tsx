import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import React from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from './render/NodeCard';
import IOTitle from '../components/IOTitle';
import Container from '../components/Container';
import { useTranslation } from 'next-i18next';
import RenderOutput from './render/RenderOutput';
import RenderInput from './render/RenderInput';
import { useContextSelector } from 'use-context-selector';
import RenderToolInput from './render/RenderToolInput';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { WorkflowUtilsContext } from '../../context/workflowUtilsContext';

const NodeTool = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();

  const { nodeId, inputs, outputs } = data;
  const splitToolInputs = useContextSelector(WorkflowUtilsContext, (v) => v.splitToolInputs);
  const { commonInputs, isTool } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );

  return (
    <NodeCard
      minW={'350px'}
      selected={selected}
      {...data}
      data-testid="app-detail-workflow-components-flow-nodes-node-tool-node-car"
    >
      {isTool && (
        <>
          <Container data-testid="app-detail-workflow-components-flow-nodes-node-tool-containe">
            <RenderToolInput
              nodeId={nodeId}
              inputs={inputs}
              data-testid="app-detail-workflow-components-flow-nodes-node-tool-renderto"
            />
          </Container>
        </>
      )}
      <>
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-tool-con-2">
          <IOTitle
            text={t('common:Input')}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-io-title"
          />
          <RenderInput
            nodeId={nodeId}
            flowInputList={commonInputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-render-i"
          />
        </Container>
      </>
      <>
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-tool-con-3">
          <IOTitle
            text={t('common:Output')}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-io--2"
          />
          <RenderOutput
            flowOutputList={outputs}
            nodeId={nodeId}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-render-o"
          />
        </Container>
      </>
    </NodeCard>
  );
};

export default React.memo(NodeTool);
