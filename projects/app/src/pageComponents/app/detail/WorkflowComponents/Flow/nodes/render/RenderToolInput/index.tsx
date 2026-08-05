import React, { useMemo, useState } from 'react';
import type { FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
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
  HStack
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import dynamic from 'next/dynamic';
import { defaultEditFormData } from './EditFieldModal';
import { useContextSelector } from 'use-context-selector';
import IOTitle from '../../../components/IOTitle';
import { SmallAddIcon } from '@chakra-ui/icons';
import { FlowNodeInputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { WorkflowUtilsContext } from '../../../../context/workflowUtilsContext';
import { WorkflowActionsContext } from '../../../../context/workflowActionsContext';
const EditFieldModal = dynamic(() => import('./EditFieldModal'));

const RenderToolInput = ({
  nodeId,
  inputs
}: {
  nodeId: string;
  inputs: FlowNodeInputItemType[];
}) => {
  const { t } = useTranslation();
  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);
  const splitToolInputs = useContextSelector(WorkflowUtilsContext, (ctx) => ctx.splitToolInputs);
  const { toolInputs } = useMemoEnhance(
    () => splitToolInputs(inputs, nodeId),
    [inputs, nodeId, splitToolInputs]
  );

  const dynamicInput = useMemo(() => {
    return inputs.find((item) => item.renderTypeList[0] === FlowNodeInputTypeEnum.addInputParam);
  }, [inputs]);

  const [editField, setEditField] = useState<FlowNodeInputItemType>();

  return (
    <>
      <HStack
        mb={2}
        justifyContent={'space-between'}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-291"
      >
        <IOTitle
          text={t('workflow:tool_input')}
          mb={0}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-294"
        />
        {dynamicInput && (
          <Button
            variant={'whiteBase'}
            leftIcon={
              <SmallAddIcon data-testid="app-detail-workflow-components-flow-nodes-render-render-297" />
            }
            iconSpacing={1}
            size={'sm'}
            onClick={() => setEditField(defaultEditFormData)}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-300"
          >
            {t('common:add_new')}
          </Button>
        )}
      </HStack>

      <Box
        borderRadius={'md'}
        overflow={'hidden'}
        border={'base'}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-302"
      >
        <TableContainer data-testid="app-detail-workflow-components-flow-nodes-render-render-304">
          <Table
            bg={'white'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-306"
          >
            <Thead data-testid="app-detail-workflow-components-flow-nodes-render-render-308">
              <Tr data-testid="app-detail-workflow-components-flow-nodes-render-render-310">
                <Th data-testid="app-detail-workflow-components-flow-nodes-render-render-312">
                  {t('common:item_name')}
                </Th>
                <Th data-testid="app-detail-workflow-components-flow-nodes-render-render-314">
                  {t('common:item_description')}
                </Th>
                <Th data-testid="app-detail-workflow-components-flow-nodes-render-render-316">
                  {t('common:required')}
                </Th>
                {dynamicInput && (
                  <Th data-testid="app-detail-workflow-components-flow-nodes-render-render-318"></Th>
                )}
              </Tr>
            </Thead>
            <Tbody data-testid="app-detail-workflow-components-flow-nodes-render-render-320">
              {toolInputs.map((item, index) => (
                <Tr
                  key={index}
                  position={'relative'}
                  whiteSpace={'pre-wrap'}
                  wordBreak={'break-all'}
                  data-testid="app-detail-workflow-components-flow-nodes-render-render-322"
                >
                  <Td data-testid="app-detail-workflow-components-flow-nodes-render-render-324">
                    {item.key}
                  </Td>
                  <Td data-testid="app-detail-workflow-components-flow-nodes-render-render-326">
                    {item.toolDescription}
                  </Td>
                  <Td data-testid="app-detail-workflow-components-flow-nodes-render-render-328">
                    {item.required ? '✔' : ''}
                  </Td>
                  {dynamicInput && (
                    <Td
                      whiteSpace={'nowrap'}
                      data-testid="app-detail-workflow-components-flow-nodes-render-render-330"
                    >
                      <MyIcon
                        mr={3}
                        name={'common/settingLight'}
                        w={'16px'}
                        cursor={'pointer'}
                        onClick={() => setEditField(item)}
                        data-testid="app-detail-workflow-components-flow-nodes-render-render-332"
                      />
                      <MyIcon
                        name={'delete'}
                        w={'16px'}
                        cursor={'pointer'}
                        onClick={() => {
                          onChangeNode({
                            nodeId,
                            type: 'delInput',
                            key: item.key
                          });
                        }}
                        data-testid="app-detail-workflow-components-flow-nodes-render-render-334"
                      />
                    </Td>
                  )}
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableContainer>
      </Box>

      {!!editField && (
        <EditFieldModal
          defaultValue={editField}
          nodeId={nodeId}
          onClose={() => setEditField(undefined)}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-336"
        />
      )}
    </>
  );
};

export default React.memo(RenderToolInput);
