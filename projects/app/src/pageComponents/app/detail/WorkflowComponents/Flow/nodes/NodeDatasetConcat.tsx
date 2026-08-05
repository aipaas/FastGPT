import React, { useCallback, useMemo } from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from './render/NodeCard';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import Container from '../components/Container';
import RenderInput from './render/RenderInput';
import { Box, Button, Flex, HStack } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { SmallAddIcon } from '@chakra-ui/icons';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { getOneQuoteInputTemplate } from '@fastgpt/global/core/workflow/template/system/datasetConcat';
import {
  type FlowNodeInputItemType,
  type ReferenceItemValueType
} from '@fastgpt/global/core/workflow/type/io';
import RenderOutput from './render/RenderOutput';
import IOTitle from '../components/IOTitle';
import { useContextSelector } from 'use-context-selector';
import { WorkflowBufferDataContext } from '../../context/workflowInitContext';
import { ReferSelector, useReference } from './render/RenderInput/templates/Reference';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import ValueTypeLabel from './render/ValueTypeLabel';
import MyIcon from '@fastgpt/web/components/common/Icon';
import InputSlider from '@fastgpt/web/components/common/MySlider/InputSlider';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import { WorkflowActionsContext } from '../../context/workflowActionsContext';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';

const NodeDatasetConcat = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { t } = useTranslation();
  const { nodeId, inputs, outputs } = data;
  const llmMaxQuoteContext = useContextSelector(
    WorkflowBufferDataContext,
    (v) => v.llmMaxQuoteContext
  );
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const quoteList = useMemoEnhance(() => inputs.filter((item) => item.canEdit), [inputs]);

  const maxTokenStep = useMemo(() => {
    if (!llmMaxQuoteContext || llmMaxQuoteContext < 8000) return 80;
    return Math.ceil(llmMaxQuoteContext / 80 / 100) * 100;
  }, [llmMaxQuoteContext]);

  const CustomComponent = useMemo(() => {
    return {
      [NodeInputKeyEnum.datasetMaxTokens]: (item: FlowNodeInputItemType) =>
        llmMaxQuoteContext ? (
          <Box
            px={2}
            bg={'white'}
            py={2}
            border={'base'}
            borderRadius={'md'}
            data-testid="app-detail-workflow-components-flow-nodes-node-dataset-conca"
          >
            <InputSlider
              min={100}
              max={llmMaxQuoteContext}
              step={maxTokenStep}
              value={item.value}
              onChange={(e) => {
                onChangeNode({
                  nodeId,
                  type: 'updateInput',
                  key: item.key,
                  value: {
                    ...item,
                    value: e
                  }
                });
              }}
              data-testid="app-detail-workflow-components-flow-nodes-node-dataset--2"
            />
          </Box>
        ) : (
          <MyNumberInput
            size={'sm'}
            min={100}
            max={1000000}
            step={100}
            value={item.value}
            name={NodeInputKeyEnum.datasetMaxTokens}
            inputFieldProps={{ bg: 'white' }}
            onChange={(e) => {
              onChangeNode({
                nodeId,
                type: 'updateInput',
                key: item.key,
                value: {
                  ...item,
                  value: e
                }
              });
            }}
            data-testid="app-detail-workflow-components-flow-nodes-node-dataset--3"
          />
        ),
      [NodeInputKeyEnum.datasetQuoteList]: (item: FlowNodeInputItemType) => {
        return (
          <>
            <HStack
              className="nodrag"
              cursor={'default'}
              position={'relative'}
              data-testid="app-detail-workflow-components-flow-nodes-node-dataset--4"
            >
              <HStack
                spacing={1}
                position={'relative'}
                fontWeight={'medium'}
                color={'myGray.600'}
                data-testid="app-detail-workflow-components-flow-nodes-node-dataset--5"
              >
                <Box data-testid="app-detail-workflow-components-flow-nodes-node-dataset--6">
                  {t('common:core.workflow.Dataset quote')}
                </Box>
              </HStack>
              <Box
                flex={'1 0 0'}
                data-testid="app-detail-workflow-components-flow-nodes-node-dataset--7"
              />
              <Button
                variant={'whiteBase'}
                leftIcon={
                  <SmallAddIcon data-testid="app-detail-workflow-components-flow-nodes-node-dataset--8" />
                }
                iconSpacing={1}
                size={'sm'}
                onClick={() => {
                  onChangeNode({
                    nodeId,
                    type: 'addInput',
                    value: getOneQuoteInputTemplate({ index: quoteList.length + 1 })
                  });
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-dataset--9"
              >
                {t('common:add_new')}
              </Button>
            </HStack>
            <Box mt={2} data-testid="app-detail-workflow-components-flow-nodes-node-dataset--10">
              {quoteList.map((children) => (
                <Box
                  key={children.key}
                  _notLast={{ mb: 3 }}
                  data-testid="app-detail-workflow-components-flow-nodes-node-dataset--11"
                >
                  <VariableSelector
                    nodeId={nodeId}
                    inputChildren={children}
                    data-testid="app-detail-workflow-components-flow-nodes-node-dataset--12"
                  />
                </Box>
              ))}
            </Box>
          </>
        );
      }
    };
  }, [maxTokenStep, llmMaxQuoteContext, nodeId, onChangeNode, quoteList, t]);

  const Render = useMemo(() => {
    return (
      <NodeCard
        minW={'400px'}
        selected={selected}
        {...data}
        data-testid="app-detail-workflow-components-flow-nodes-node-dataset--13"
      >
        <Container
          position={'relative'}
          data-testid="app-detail-workflow-components-flow-nodes-node-dataset--14"
        >
          <RenderInput
            nodeId={nodeId}
            flowInputList={inputs}
            CustomComponent={CustomComponent}
            data-testid="app-detail-workflow-components-flow-nodes-node-dataset--15"
          />
          {/* {RenderQuoteList} */}
        </Container>
        <Container data-testid="app-detail-workflow-components-flow-nodes-node-dataset--16">
          <IOTitle
            text={t('common:Output')}
            data-testid="app-detail-workflow-components-flow-nodes-node-dataset--17"
          />
          <RenderOutput
            nodeId={nodeId}
            flowOutputList={outputs}
            data-testid="app-detail-workflow-components-flow-nodes-node-dataset--18"
          />
        </Container>
      </NodeCard>
    );
  }, [CustomComponent, data, inputs, nodeId, outputs, selected, t]);

  return Render;
};
export default React.memo(NodeDatasetConcat);

const VariableSelector = ({
  nodeId,
  inputChildren
}: {
  nodeId: string;
  inputChildren: FlowNodeInputItemType;
}) => {
  const { t } = useTranslation();
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const { referenceList } = useReference({
    nodeId,
    valueType: inputChildren.valueType
  });

  const onSelect = useCallback(
    (e?: ReferenceItemValueType) => {
      if (!e) return;

      onChangeNode({
        nodeId,
        type: 'replaceInput',
        key: inputChildren.key,
        value: {
          ...inputChildren,
          value: e
        }
      });
    },
    [inputChildren, nodeId, onChangeNode]
  );

  const onDel = useCallback(() => {
    onChangeNode({
      nodeId,
      type: 'delInput',
      key: inputChildren.key
    });
  }, [inputChildren.key, nodeId, onChangeNode]);

  return (
    <>
      <Flex
        alignItems={'center'}
        mb={1}
        data-testid="app-detail-workflow-components-flow-nodes-node-dataset--19"
      >
        <FormLabel
          required={inputChildren.required}
          data-testid="app-detail-workflow-components-flow-nodes-node-dataset--20"
        >
          {t(inputChildren.label as any)}
        </FormLabel>
        {/* value */}
        <ValueTypeLabel
          valueType={inputChildren.valueType}
          valueDesc={inputChildren.valueDesc}
          data-testid="app-detail-workflow-components-flow-nodes-node-dataset--21"
        />

        <MyIcon
          className="delete"
          name={'delete'}
          w={'14px'}
          color={'myGray.500'}
          cursor={'pointer'}
          ml={2}
          _hover={{ color: 'red.600' }}
          onClick={onDel}
          data-testid="app-detail-workflow-components-flow-nodes-node-dataset--22"
        />
      </Flex>
      <ReferSelector
        placeholder={t(
          (inputChildren.referencePlaceholder as any) ||
            t('common:core.module.Dataset quote.select')
        )}
        list={referenceList}
        value={inputChildren.value}
        onSelect={onSelect}
        isArray={false}
        data-testid="app-detail-workflow-components-flow-nodes-node-dataset--23"
      />
    </>
  );
};
