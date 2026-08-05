import React from 'react';
import type { FlowNodeOutputItemType } from '@fastgpt/global/core/workflow/type/io';
import Container from '../../../components/Container';
import RenderOutput from '.';
import { ConnectionSourceHandle } from '../Handle/ConnectionHandle';
import { Box } from '@chakra-ui/react';

const CatchError = ({
  nodeId,
  errorOutputs
}: {
  nodeId: string;
  errorOutputs: FlowNodeOutputItemType[];
}) => {
  return (
    <Box
      position={'relative'}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-outp"
    >
      <Container data-testid="app-detail-workflow-components-flow-nodes-render-render-239">
        <RenderOutput
          nodeId={nodeId}
          flowOutputList={errorOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-242"
        />
      </Container>
      <ConnectionSourceHandle
        nodeId={nodeId}
        sourceType="source_catch"
        data-testid="app-detail-workflow-components-flow-nodes-render-render-245"
      />
    </Box>
  );
};

export default React.memo(CatchError);
