import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { type NodeProps } from 'reactflow';
import NodeCard from '../render/NodeCard';
import React, { useMemo, useState } from 'react';
import Container from '../../components/Container';
import {
  Box,
  Button,
  Flex,
  FormLabel,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { SmallAddIcon } from '@chakra-ui/icons';
import { type FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
import { defaultEditFormData } from '../render/RenderToolInput/EditFieldModal';
import ToolParamsEditModal from './ToolParamsEditModal';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useContextSelector } from 'use-context-selector';
import { WorkflowActionsContext } from '../../../context/workflowActionsContext';

const NodeToolParams = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();
  const [editField, setEditField] = useState<FlowNodeInputItemType>();
  const { nodeId, inputs } = data;
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const Render = useMemo(() => {
    return (
      <NodeCard
        selected={selected}
        {...data}
        data-testid="app-detail-workflow-components-flow-nodes-node-tool-params-i"
      >
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-2">
          <Flex
            alignItems={'center'}
            justifyContent={'space-between'}
            mb={1.5}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-3"
          >
            <FormLabel
              fontSize={'sm'}
              data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-4"
            >
              {t('workflow:tool_custom_field')}
            </FormLabel>
            <Button
              variant={'whiteBase'}
              leftIcon={
                <SmallAddIcon data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-5" />
              }
              iconSpacing={1}
              size={'sm'}
              onClick={() => setEditField(defaultEditFormData)}
              data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-6"
            >
              {t('common:add_new_param')}
            </Button>
            {!!editField && (
              <ToolParamsEditModal
                defaultValue={editField}
                nodeId={nodeId}
                onClose={() => setEditField(undefined)}
                data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-7"
              />
            )}
          </Flex>
          <TableContainer
            borderRadius={'md'}
            overflow={'hidden'}
            border={'1px solid'}
            borderColor={'myGray.200'}
            data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-8"
          >
            <Table
              bg={'white'}
              data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-9"
            >
              <Thead data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-10">
                <Tr h={8} data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-11">
                  <Th
                    p={0}
                    px={4}
                    bg={'myGray.50'}
                    borderBottomLeftRadius={'none !important'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-12"
                  >
                    {t('workflow:tool_params.params_name')}
                  </Th>
                  <Th
                    p={0}
                    px={4}
                    bg={'myGray.50'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-13"
                  >
                    {t('workflow:tool_params.params_description')}
                  </Th>
                  <Th
                    p={0}
                    px={4}
                    bg={'myGray.50'}
                    borderBottomRightRadius={'none !important'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-14"
                  >
                    {t('common:Operation')}
                  </Th>
                </Tr>
              </Thead>
              <Tbody data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-15">
                {inputs.map((item, index) => (
                  <Tr
                    key={index}
                    position={'relative'}
                    whiteSpace={'pre-wrap'}
                    wordBreak={'break-all'}
                    h={10}
                    data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-16"
                  >
                    <Td
                      p={0}
                      px={4}
                      borderBottom={index === inputs.length - 1 ? 'none' : undefined}
                      data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-17"
                    >
                      <Flex
                        alignItems={'center'}
                        fontSize={'xs'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-18"
                      >
                        <MyIcon
                          name={'checkCircle'}
                          w={'14px'}
                          mr={1}
                          color={'myGray.600'}
                          data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-19"
                        />
                        {item.key}
                      </Flex>
                    </Td>
                    <Td
                      p={0}
                      px={4}
                      borderBottom={index === inputs.length - 1 ? 'none' : undefined}
                      fontSize={'xs'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-20"
                    >
                      {item.toolDescription}
                    </Td>
                    <Td
                      p={0}
                      px={4}
                      borderBottom={index === inputs.length - 1 ? 'none' : undefined}
                      whiteSpace={'nowrap'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-21"
                    >
                      <Flex
                        alignItems={'center'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-22"
                      >
                        <Flex
                          mr={3}
                          p={1}
                          color={'myGray.500'}
                          rounded={'sm'}
                          alignItems={'center'}
                          bg={'transparent'}
                          transition={'background 0.1s'}
                          cursor={'pointer'}
                          _hover={{
                            bg: 'myGray.05',
                            color: 'primary.600'
                          }}
                          onClick={() => setEditField(item)}
                          data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-23"
                        >
                          <MyIcon
                            name={'common/settingLight'}
                            w={'16px'}
                            data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-24"
                          />
                        </Flex>
                        <Flex
                          p={1}
                          color={'myGray.500'}
                          rounded={'sm'}
                          alignItems={'center'}
                          bg={'transparent'}
                          transition={'background 0.1s'}
                          cursor={'pointer'}
                          _hover={{
                            bg: 'myGray.05',
                            color: 'red.500'
                          }}
                          onClick={() => {
                            onChangeNode({
                              nodeId,
                              type: 'delInput',
                              key: item.key
                            });
                            onChangeNode({
                              nodeId,
                              type: 'delOutput',
                              key: item.key
                            });
                          }}
                          data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-25"
                        >
                          <MyIcon
                            name={'delete'}
                            w={'16px'}
                            data-testid="app-detail-workflow-components-flow-nodes-node-tool-par-26"
                          />
                        </Flex>
                      </Flex>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        </Container>
      </NodeCard>
    );
  }, [selected, data, t, editField, inputs, onChangeNode, nodeId]);

  return Render;
};

export default React.memo(NodeToolParams);
