'use client';
import { serviceSideProps } from '@/web/common/i18n/utils';
import React, { useState } from 'react';
import DashboardContainer from '@/pageComponents/dashboard/Container';
import {
  Box,
  Button,
  Flex,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Card
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { deleteMcpServer, getMcpServerList } from '@/web/support/mcp/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import InfoBanner from '@fastgpt/web/components/common/InfoBanner';
import EditMcpModal, {
  defaultForm,
  type EditMcForm
} from '@/pageComponents/dashboard/mcp/EditModal';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import dynamic from 'next/dynamic';
import { type McpKeyType } from '@fastgpt/global/support/mcp/type';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { useUserStore } from '@/web/support/user/useUserStore';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';

const UsageWay = dynamic(() => import('@/pageComponents/dashboard/mcp/usageWay'), {
  ssr: false
});

const McpServer = () => {
  const { t } = useTranslation();
  const { isPc } = useSystem();
  const { userInfo } = useUserStore();

  const {
    data: mcpServerList = [],
    loading: loadingList,
    refresh: loadMcpList
  } = useRequest(getMcpServerList, {
    manual: false
  });

  const [editMcp, setEditMcp] = useState<EditMcForm>();
  const [usageWay, setUsageWay] = useState<McpKeyType>();

  const { runAsync: onDeleteMcpServer } = useRequest(deleteMcpServer, {
    manual: true,
    onSuccess: () => {
      loadMcpList();
    }
  });

  const isLoading = loadingList;

  return (
    <>
      <DashboardContainer data-testid="dashboard-mcp-server-index-dashboardcontainer-container-1">
        {({ MenuIcon }) => (
          <MyBox
            isLoading={isLoading}
            h={'100%'}
            px={4}
            pb={3}
            display={'flex'}
            flexDirection={'column'}
            data-testid="dashboard-mcp-server-index-box-1"
          >
            {isPc ? (
              <Flex
                alignItems={'center'}
                justifyContent={'space-between'}
                h={'76px'}
                data-testid="dashboard-mcp-server-index-flex-1"
              >
                <Box
                  fontSize={'lg'}
                  color={'myGray.900'}
                  fontWeight={500}
                  data-testid="dashboard-mcp-server-index-box-1-1"
                >
                  {t('dashboard_mcp:mcp_server')}
                </Box>
                <Button
                  isDisabled={!userInfo?.team.permission.hasAppCreatePer}
                  onClick={() => setEditMcp(defaultForm)}
                  data-testid="dashboard-mcp-server-index-btn-1"
                >
                  {t('dashboard_mcp:create_mcp_server')}
                </Button>
              </Flex>
            ) : (
              <>
                <HStack data-testid="dashboard-mcp-server-index-hstack-1">
                  <Box data-testid="dashboard-mcp-server-index-box-2">{MenuIcon}</Box>
                  <Box
                    fontSize={'lg'}
                    color={'myGray.900'}
                    fontWeight={500}
                    data-testid="dashboard-mcp-server-index-box-3"
                  >
                    {t('dashboard_mcp:mcp_server')}
                  </Box>
                </HStack>
                <Flex
                  mt={2}
                  justifyContent={'flex-end'}
                  data-testid="dashboard-mcp-server-index-flex-2"
                >
                  <Button
                    isDisabled={!userInfo?.team.permission.hasAppCreatePer}
                    onClick={() => setEditMcp(defaultForm)}
                    data-testid="dashboard-mcp-server-index-btn-2"
                  >
                    {t('dashboard_mcp:create_mcp_server')}
                  </Button>
                </Flex>
              </>
            )}
            <Card
              flex={1}
              px={4}
              display={'flex'}
              flexDirection={'column'}
              data-testid="dashboard-mcp-server-index-card-1"
            >
              {/* table */}
              <TableContainer
                mt={4}
                overflowY={'auto'}
                fontSize={'sm'}
                data-testid="dashboard-mcp-server-index-table-container-1"
              >
                <Table data-testid="dashboard-mcp-server-index-table-1">
                  <Thead data-testid="dashboard-mcp-server-index-thead-1">
                    <Tr data-testid="dashboard-mcp-server-index-tr-1">
                      <Th data-testid="dashboard-mcp-server-index-th-1">
                        {t('dashboard_mcp:mcp_name')}
                      </Th>
                      <Th data-testid="dashboard-mcp-server-index-th-2">
                        {t('dashboard_mcp:mcp_apps')}
                      </Th>
                      <Th w={'311px'} data-testid="dashboard-mcp-server-index-th-3">
                        {t('common:Action')}
                      </Th>
                    </Tr>
                  </Thead>
                  <Tbody data-testid="dashboard-mcp-server-index-tbody-1">
                    {mcpServerList.map((mcp) => {
                      return (
                        <Tr
                          key={mcp._id}
                          _hover={{ bg: 'myGray.100' }}
                          h={'50px'}
                          data-testid="dashboard-mcp-server-index-tr-2"
                        >
                          <Td data-testid="dashboard-mcp-server-index-td-1">{mcp.name}</Td>
                          <Td data-testid="dashboard-mcp-server-index-td-2">{mcp.apps.length}</Td>
                          <Td
                            h={'50px'}
                            w={'311px'}
                            py={'10px'}
                            data-testid="dashboard-mcp-server-index-td-3"
                          >
                            <HStack spacing={2} data-testid="dashboard-mcp-server-index-hstack-2">
                              <Button
                                variant={'whiteBase'}
                                size={'sm'}
                                onClick={() => setUsageWay(mcp)}
                                data-testid="dashboard-mcp-server-index-btn-3"
                              >
                                {t('dashboard_mcp:start_use')}
                              </Button>
                              <Button
                                variant={'whiteBase'}
                                size={'sm'}
                                onClick={() =>
                                  setEditMcp({
                                    id: mcp._id,
                                    name: mcp.name,
                                    apps: mcp.apps
                                  })
                                }
                                data-testid="dashboard-mcp-server-index-btn-4"
                              >
                                {t('common:Edit')}
                              </Button>

                              <PopoverConfirm
                                Trigger={
                                  <Button
                                    variant={'whiteBase'}
                                    size={'sm'}
                                    data-testid="dashboard-mcp-server-index-button-el-1"
                                  >
                                    {t('common:Delete')}
                                  </Button>
                                }
                                type="delete"
                                content={t('dashboard_mcp:delete_mcp_server_confirm_tip')}
                                onConfirm={() => onDeleteMcpServer(mcp._id)}
                                data-testid="dashboard-mcp-server-index-tcommon-delete-popover"
                              />
                            </HStack>
                          </Td>
                        </Tr>
                      );
                    })}
                  </Tbody>
                </Table>
              </TableContainer>
              {mcpServerList.length === 0 && (
                <EmptyTip
                  flex={1}
                  py={0}
                  justifyContent={'center'}
                  data-testid="dashboard-mcp-server-index-empty-tip-1"
                />
              )}
            </Card>
          </MyBox>
        )}
      </DashboardContainer>

      {!!usageWay && (
        <UsageWay
          mcp={usageWay}
          onClose={() => setUsageWay(undefined)}
          data-testid="dashboard-mcp-server-index-usageway-el-1"
        />
      )}
      {!!editMcp && (
        <EditMcpModal
          editMcp={editMcp}
          onClose={() => setEditMcp(undefined)}
          onSuccess={() => {
            setEditMcp(undefined);
            loadMcpList();
          }}
          data-testid="dashboard-mcp-server-index-editmcpmodal-modal-1"
        />
      )}
    </>
  );
};

export default McpServer;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['dashboard_mcp', 'account']))
    }
  };
}
