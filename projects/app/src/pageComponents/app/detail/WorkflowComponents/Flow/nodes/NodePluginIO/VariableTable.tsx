import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { Table, Thead, Tbody, Tr, Th, Td, TableContainer, Flex } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';

const VariableTable = ({
  variables = [],
  onEdit,
  onDelete
}: {
  variables: { icon?: string; label: string; type: string; key: string; isTool?: boolean }[];
  onEdit: (key: string) => void;
  onDelete: (key: string) => void;
}) => {
  const { t } = useTranslation();
  const showToolColumn = variables.some((item) => item.isTool);

  return (
    <TableContainer
      borderRadius={'md'}
      overflow={'hidden'}
      border={'1px solid'}
      borderColor={'myGray.200'}
      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-io-var"
    >
      <Table
        variant={'workflow'}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-126"
      >
        <Thead data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-129">
          <Tr data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-132">
            <Th data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-135">
              {t('workflow:Variable_name')}
            </Th>
            <Th data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-138">
              {t('common:core.workflow.Value type')}
            </Th>
            {showToolColumn && (
              <Th data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-141">
                {t('workflow:tool_input')}
              </Th>
            )}
            <Th data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-144">
              {t('user:operations')}
            </Th>
          </Tr>
        </Thead>
        <Tbody data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-146">
          {variables.map((item, index) => (
            <Tr
              key={item.key}
              data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-148"
            >
              <Td data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-150">
                <Flex
                  alignItems={'center'}
                  fontSize={'xs'}
                  data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-152"
                >
                  {!!item.icon ? (
                    <MyIcon
                      name={item.icon as any}
                      w={'14px'}
                      mr={1}
                      color={'myGray.600'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-154"
                    />
                  ) : (
                    <MyIcon
                      name={'checkCircle'}
                      w={'14px'}
                      mr={1}
                      color={'myGray.600'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-156"
                    />
                  )}
                  {item.label || item.key}
                </Flex>
              </Td>
              <Td data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-158">
                {item.type}
              </Td>
              {showToolColumn && (
                <Td data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-160">
                  {item.isTool ? (
                    <Flex
                      alignItems={'center'}
                      data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-162"
                    >
                      <MyIcon
                        name={'check'}
                        w={'16px'}
                        color={'myGray.900'}
                        mr={2}
                        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-164"
                      />
                    </Flex>
                  ) : (
                    ''
                  )}
                </Td>
              )}
              <Td data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-166">
                <Flex data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-168">
                  <MyIconButton
                    icon={'common/settingLight'}
                    onClick={() => onEdit(item.key)}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-170"
                  />
                  <MyIconButton
                    icon={'delete'}
                    hoverColor={'red.500'}
                    onClick={() => onDelete(item.key)}
                    data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-172"
                  />
                </Flex>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </TableContainer>
  );
};

export default React.memo(VariableTable);
