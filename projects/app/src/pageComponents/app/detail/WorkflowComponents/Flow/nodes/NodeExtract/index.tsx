import React, { useMemo, useState } from 'react';
import {
  Box,
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Flex
} from '@chakra-ui/react';
import { type NodeProps } from 'reactflow';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { useTranslation } from 'next-i18next';
import NodeCard from '../render/NodeCard';
import Container from '../../components/Container';
import { AddIcon } from '@chakra-ui/icons';
import RenderInput from '../render/RenderInput';
import type { ContextExtractAgentItemType } from '@fastgpt/global/core/workflow/template/system/contextExtract/type';
import RenderOutput from '../render/RenderOutput';
import MyIcon from '@fastgpt/web/components/common/Icon';
import ExtractFieldModal, { defaultField } from './ExtractFieldModal';
import { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { FlowNodeOutputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import RenderToolInput from '../render/RenderToolInput';
import {
  type FlowNodeInputItemType,
  type FlowNodeOutputItemType
} from '@fastgpt/global/core/workflow/type/io';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import IOTitle from '../../components/IOTitle';
import { useContextSelector } from 'use-context-selector';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import CatchError from '../render/RenderOutput/CatchError';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { WorkflowUtilsContext } from '../../../context/workflowUtilsContext';
import { WorkflowActionsContext } from '../../../context/workflowActionsContext';

const NodeExtract = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { inputs, outputs, nodeId, catchError } = data;

  const { t } = useTranslation();
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const { splitToolInputs, splitOutput } = useContextSelector(WorkflowUtilsContext, (ctx) => ctx);
  const { isTool, commonInputs } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );

  const { successOutputs, errorOutputs } = useMemoEnhance(
    () => splitOutput(outputs),
    [splitOutput, outputs]
  );

  const [editExtractFiled, setEditExtractField] = useState<ContextExtractAgentItemType>();

  const CustomComponent = useMemo(
    () => ({
      [NodeInputKeyEnum.extractKeys]: ({
        value: extractKeys = [],
        ...props
      }: Omit<FlowNodeInputItemType, 'value'> & {
        value?: ContextExtractAgentItemType[];
      }) => (
        <Box mt={-2} data-testid="app-detail-workflow-components-flow-nodes-node-extract-index">
          <Flex
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--39"
          >
            <Box
              flex={'1 0 0'}
              fontSize={'sm'}
              fontWeight={'medium'}
              color={'myGray.600'}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--40"
            >
              {t('common:core.module.extract.Target field')}
            </Box>
            <Button
              size={'sm'}
              variant={'grayGhost'}
              px={2}
              color={'myGray.600'}
              leftIcon={
                <AddIcon
                  fontSize={'10px'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-extract--41"
                />
              }
              onClick={() => setEditExtractField(defaultField)}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--42"
            >
              {t('common:core.module.extract.Add field')}
            </Button>
          </Flex>

          <TableContainer
            borderRadius={'md'}
            overflow={'auto'}
            borderWidth={'1px'}
            mt={2}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--43"
          >
            <Table
              variant={'workflow'}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--44"
            >
              <Thead data-testid="app-detail-workflow-components-flow-nodes-node-extract--45">
                <Tr data-testid="app-detail-workflow-components-flow-nodes-node-extract--46">
                  <Th data-testid="app-detail-workflow-components-flow-nodes-node-extract--47">
                    {t('common:item_name')}
                  </Th>
                  <Th data-testid="app-detail-workflow-components-flow-nodes-node-extract--48">
                    {t('common:item_description')}
                  </Th>
                  <Th data-testid="app-detail-workflow-components-flow-nodes-node-extract--49">
                    {t('common:required')}
                  </Th>
                  <Th data-testid="app-detail-workflow-components-flow-nodes-node-extract--50"></Th>
                </Tr>
              </Thead>
              <Tbody data-testid="app-detail-workflow-components-flow-nodes-node-extract--51">
                {extractKeys.map((item, index) => (
                  <Tr
                    key={index}
                    data-testid="app-detail-workflow-components-flow-nodes-node-extract--52"
                  >
                    <Td data-testid="app-detail-workflow-components-flow-nodes-node-extract--53">
                      <Flex
                        alignItems={'center'}
                        maxW={'300px'}
                        className={'textEllipsis'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-extract--54"
                      >
                        <MyIcon
                          name={'checkCircle'}
                          w={'14px'}
                          mr={1}
                          color={'myGray.600'}
                          data-testid="app-detail-workflow-components-flow-nodes-node-extract--55"
                        />
                        {item.key}
                      </Flex>
                    </Td>
                    <Td data-testid="app-detail-workflow-components-flow-nodes-node-extract--56">
                      <Box
                        maxW={'300px'}
                        whiteSpace={'pre-wrap'}
                        data-testid="app-detail-workflow-components-flow-nodes-node-extract--57"
                      >
                        {item.desc}
                      </Box>
                    </Td>
                    <Td data-testid="app-detail-workflow-components-flow-nodes-node-extract--58">
                      {item.required ? (
                        <Flex
                          alignItems={'center'}
                          data-testid="app-detail-workflow-components-flow-nodes-node-extract--59"
                        >
                          <MyIcon
                            name={'check'}
                            w={'16px'}
                            color={'myGray.900'}
                            mr={2}
                            data-testid="app-detail-workflow-components-flow-nodes-node-extract--60"
                          />
                        </Flex>
                      ) : (
                        '-'
                      )}
                    </Td>
                    <Td data-testid="app-detail-workflow-components-flow-nodes-node-extract--61">
                      <Flex data-testid="app-detail-workflow-components-flow-nodes-node-extract--62">
                        <MyIconButton
                          icon={'common/settingLight'}
                          onClick={() => {
                            setEditExtractField(item);
                          }}
                          data-testid="app-detail-workflow-components-flow-nodes-node-extract--63"
                        />
                        <MyIconButton
                          icon={'delete'}
                          hoverColor={'red.500'}
                          onClick={() => {
                            onChangeNode({
                              nodeId,
                              type: 'updateInput',
                              key: NodeInputKeyEnum.extractKeys,
                              value: {
                                ...props,
                                value: extractKeys.filter((extract) => item.key !== extract.key)
                              }
                            });

                            onChangeNode({
                              nodeId,
                              type: 'delOutput',
                              key: item.key
                            });
                          }}
                          data-testid="app-detail-workflow-components-flow-nodes-node-extract--27"
                        />
                      </Flex>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        </Box>
      )
    }),
    [nodeId, onChangeNode, t]
  );

  return (
    <NodeCard
      minW={'400px'}
      selected={selected}
      {...data}
      data-testid="app-detail-workflow-components-flow-nodes-node-extract--28"
    >
      {isTool && (
        <>
          <Container data-testid="app-detail-workflow-components-flow-nodes-node-extract--29">
            <RenderToolInput
              nodeId={nodeId}
              inputs={inputs}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--30"
            />
          </Container>
        </>
      )}
      <Container data-testid="app-detail-workflow-components-flow-nodes-node-extract--31">
        <IOTitle
          text={t('common:Input')}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--32"
        />
        <RenderInput
          nodeId={nodeId}
          flowInputList={commonInputs}
          CustomComponent={CustomComponent}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--33"
        />
      </Container>
      <Container data-testid="app-detail-workflow-components-flow-nodes-node-extract--34">
        <IOTitle
          text={t('common:Output')}
          nodeId={nodeId}
          catchError={catchError}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--35"
        />
        <RenderOutput
          nodeId={nodeId}
          flowOutputList={successOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--36"
        />
      </Container>
      {catchError && (
        <CatchError
          nodeId={nodeId}
          errorOutputs={errorOutputs}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--37"
        />
      )}

      {!!editExtractFiled && (
        <ExtractFieldModal
          defaultField={editExtractFiled}
          onClose={() => setEditExtractField(undefined)}
          onSubmit={(data) => {
            const input = inputs.find(
              (input) => input.key === NodeInputKeyEnum.extractKeys
            ) as FlowNodeInputItemType;
            const extracts: ContextExtractAgentItemType[] = input.value || [];

            const exists = extracts.find((item) => item.key === editExtractFiled.key);

            const newInputs = exists
              ? extracts.map((item) => (item.key === editExtractFiled.key ? data : item))
              : extracts.concat(data);

            onChangeNode({
              nodeId,
              type: 'updateInput',
              key: NodeInputKeyEnum.extractKeys,
              value: {
                ...input,
                value: newInputs
              }
            });

            const newOutput: FlowNodeOutputItemType = {
              id: getNanoid(),
              key: data.key,
              label: `${data.key} - ${t('common:extraction_results')}`,
              valueType: data.valueType || WorkflowIOValueTypeEnum.string,
              type: FlowNodeOutputTypeEnum.static
            };

            if (exists) {
              if (editExtractFiled.key === data.key) {
                const output = outputs.find(
                  (output) => output.key === data.key
                ) as FlowNodeOutputItemType;

                // update
                onChangeNode({
                  nodeId,
                  type: 'updateOutput',
                  key: data.key,
                  value: {
                    ...output,
                    valueType: newOutput.valueType,
                    label: newOutput.label
                  }
                });
              } else {
                onChangeNode({
                  nodeId,
                  type: 'replaceOutput',
                  key: editExtractFiled.key,
                  value: newOutput
                });
              }
            } else {
              onChangeNode({
                nodeId,
                type: 'addOutput',
                value: newOutput
              });
            }

            setEditExtractField(undefined);
          }}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--38"
        />
      )}
    </NodeCard>
  );
};

export default React.memo(NodeExtract);
