import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { useTranslation } from 'next-i18next';
import { type NodeProps } from 'reactflow';
import NodeCard from '../render/NodeCard';
import { useContextSelector } from 'use-context-selector';
import { WorkflowBufferDataContext } from '../../../context/workflowInitContext';
import {
  NodeInputKeyEnum,
  NodeOutputKeyEnum,
  WorkflowIOValueTypeEnum
} from '@fastgpt/global/core/workflow/constants';
import { Box, Flex, Table, TableContainer, Tbody, Td, Th, Thead, Tr } from '@chakra-ui/react';
import React, { useEffect, useMemo } from 'react';
import {
  FlowNodeOutputTypeEnum,
  FlowValueTypeMap
} from '@fastgpt/global/core/workflow/node/constant';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { WorkflowActionsContext } from '../../../context/workflowActionsContext';

const typeMap = {
  [WorkflowIOValueTypeEnum.arrayString]: WorkflowIOValueTypeEnum.string,
  [WorkflowIOValueTypeEnum.arrayNumber]: WorkflowIOValueTypeEnum.number,
  [WorkflowIOValueTypeEnum.arrayBoolean]: WorkflowIOValueTypeEnum.boolean,
  [WorkflowIOValueTypeEnum.arrayObject]: WorkflowIOValueTypeEnum.object,
  [WorkflowIOValueTypeEnum.arrayAny]: WorkflowIOValueTypeEnum.any
};

const NodeLoopStart = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();
  const { nodeId, outputs } = data;
  const { getNodeById } = useContextSelector(WorkflowBufferDataContext, (v) => v);
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const loopStartNode = getNodeById(nodeId);

  // According to the variable referenced by parentInput, find the output of the corresponding node and take its output valueType
  const loopItemInputType = useMemo(() => {
    const parentNode = getNodeById(loopStartNode?.parentNodeId);
    const parentArrayInput = parentNode?.inputs.find(
      (input) => input.key === NodeInputKeyEnum.nestedInputArray
    );
    return typeMap[parentArrayInput?.valueType as keyof typeof typeMap];
  }, [getNodeById, loopStartNode?.parentNodeId]);

  // Auth update loopStartInput output
  useEffect(() => {
    const loopArrayOutput = loopStartNode?.outputs.find(
      (output) => output.key === NodeOutputKeyEnum.nestedStartInput
    );

    // if loopItemInputType is undefined, delete loopStartInput output
    if (!loopItemInputType && loopArrayOutput) {
      onChangeNode({
        nodeId,
        type: 'delOutput',
        key: NodeOutputKeyEnum.nestedStartInput
      });
    }
    // if loopItemInputType is not undefined, and has no loopArrayOutput, add loopStartInput output
    if (loopItemInputType && !loopArrayOutput) {
      onChangeNode({
        nodeId,
        type: 'addOutput',
        value: {
          id: NodeOutputKeyEnum.nestedStartInput,
          key: NodeOutputKeyEnum.nestedStartInput,
          label: t('workflow:Array_element'),
          type: FlowNodeOutputTypeEnum.static,
          valueType: loopItemInputType
        }
      });
    }
    // if loopItemInputType is not undefined, and has loopArrayOutput, update loopStartInput output
    if (loopItemInputType && loopArrayOutput) {
      onChangeNode({
        nodeId,
        type: 'updateOutput',
        key: NodeOutputKeyEnum.nestedStartInput,
        value: {
          ...loopArrayOutput,
          valueType: loopItemInputType
        }
      });
    }
  }, [loopStartNode?.outputs, nodeId, onChangeNode, loopItemInputType, t]);

  const Render = useMemo(() => {
    return (
      <NodeCard
        selected={selected}
        {...data}
        menuForbid={{
          copy: true,
          delete: true,
          debug: true
        }}
        data-testid="app-detail-workflow-components-flow-nodes-loop-node-loop-sta"
      >
        <Box
          px={4}
          pt={2}
          w={'420px'}
          data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-5"
        >
          <Box
            bg={'white'}
            borderRadius={'md'}
            overflow={'hidden'}
            border={'base'}
            data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-20"
          >
            <TableContainer data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-18">
              <Table
                bg={'white'}
                variant={'workflow'}
                data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-19"
              >
                <Thead data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-6">
                  <Tr data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-7">
                    <Th data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-8">
                      {t('workflow:Variable_name')}
                    </Th>
                    <Th data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-9">
                      {t('common:core.workflow.Value type')}
                    </Th>
                  </Tr>
                </Thead>
                <Tbody data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-10">
                  {outputs.map((output) => (
                    <Tr
                      key={output.id}
                      data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-11"
                    >
                      <Td data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-12">
                        <Flex
                          alignItems={'center'}
                          data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-13"
                        >
                          <MyIcon
                            name={'core/workflow/inputType/array'}
                            w={'14px'}
                            mr={1}
                            color={'primary.600'}
                            data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-14"
                          />
                          {t(output.label as any)}
                        </Flex>
                      </Td>
                      {output.valueType && (
                        <Td data-testid="app-detail-workflow-components-flow-nodes-loop-node-loo-15">
                          {FlowValueTypeMap[output.valueType]?.label}
                        </Td>
                      )}
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </TableContainer>
          </Box>
        </Box>
      </NodeCard>
    );
  }, [data, outputs, selected, t]);

  return Render;
};

export default React.memo(NodeLoopStart);
