import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import React from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from './render/NodeCard';
import IOTitle from '../components/IOTitle';
import Container from '../components/Container';
import { useTranslation } from 'next-i18next';
import { Box, Flex } from '@chakra-ui/react';

const NodeToolSet = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();

  const { toolConfig } = data;
  const toolList =
    toolConfig?.mcpToolSet?.toolList ??
    toolConfig?.httpToolSet?.toolList ??
    toolConfig?.systemToolSet?.toolList ??
    [];

  return (
    <NodeCard
      minW={'350px'}
      selected={selected}
      {...data}
      data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-node"
    >
      <Container data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-cont">
        <IOTitle
          text={t('app:MCP_tools_list')}
          {...data}
          catchError={undefined}
          data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-io-t"
        />
        <Box
          maxH={'500px'}
          overflowY={'auto'}
          className="nowheel"
          data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-box-"
        >
          {toolList?.map((tool, index) => (
            <Flex
              key={index}
              borderBottom={'1px solid'}
              borderColor={'myGray.200'}
              alignItems={'center'}
              py={2}
              px={3}
              data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-flex"
            >
              <Box
                w={'20px'}
                fontSize={'14px'}
                color={'myGray.500'}
                fontWeight={'medium'}
                data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-2"
              >
                {index + 1 < 10 ? `0${index + 1}` : index + 1}
              </Box>
              <Box
                maxW={'full'}
                pl={2}
                position="relative"
                width="400px"
                data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-3"
              >
                <Box
                  fontSize={'14px'}
                  color={'myGray.900'}
                  whiteSpace="nowrap"
                  overflow="hidden"
                  textOverflow="ellipsis"
                  data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-4"
                >
                  {tool.name}
                </Box>
                <Box
                  fontSize={'12px'}
                  color={'myGray.500'}
                  whiteSpace="nowrap"
                  overflow="hidden"
                  textOverflow="ellipsis"
                  data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-5"
                >
                  {tool.description || t('app:tools_no_description')}
                </Box>
              </Box>
              <Box
                flex={1}
                data-testid="app-detail-workflow-components-flow-nodes-node-tool-set-6"
              />
            </Flex>
          ))}
        </Box>
      </Container>
    </NodeCard>
  );
};

export default React.memo(NodeToolSet);
