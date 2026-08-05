import {
  Box,
  Flex,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  HStack
} from '@chakra-ui/react';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { useTranslation } from 'next-i18next';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { getOperationLogs } from '@/web/support/user/team/operantionLog/api';
import { auditLogMap } from '@fastgpt/web/support/user/audit/constants';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import UserBox from '@fastgpt/web/components/common/UserBox';
import MultipleSelect, {
  useMultipleSelect
} from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { getTeamMembers } from '@/web/support/user/team/api';
import { specialProcessors } from './processors';
import { defaultMetadataProcessor } from './processors/commonProcessor';
import { useSystemStore } from '@/web/common/system/useSystemStore';

function AuditLog({ Tabs }: { Tabs: React.ReactNode }) {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const [searchParams, setSearchParams] = useState<{
    tmbIds?: string[];
    events?: AuditEventEnum[];
  }>({});

  const { data: members, ScrollData } = useScrollPagination(getTeamMembers, {});
  const tmbList = useMemo(
    () =>
      members.map((item) => ({
        label: (
          <HStack spacing={1} color={'myGray.500'} data-testid="account-team-audit-index-hstack-1">
            <Avatar
              src={item.avatar}
              w={'1.2rem'}
              mr={1}
              rounded={'full'}
              data-testid="account-team-audit-index-avatar-1"
            />
            <Box data-testid="account-team-audit-index-box-1">{item.memberName}</Box>
          </HStack>
        ),
        value: item.tmbId
      })),
    [members]
  );

  const eventOptions = useMemo(
    () =>
      Object.values(AuditEventEnum)
        .filter((event) => {
          if (feConfigs?.show_evaluation === false && event.includes('EVALUATION')) {
            return false;
          }
          return true;
        })
        .map((event) => ({
          label: t(auditLogMap[event].typeLabel),
          value: event
        })),
    [t, feConfigs?.show_evaluation]
  );

  const processMetadataByEvent = useCallback(
    (event: string, metadata: any) => {
      const defaultFormat = defaultMetadataProcessor(metadata, t);
      const specialFormat = specialProcessors[event as AuditEventEnum]?.(defaultFormat, t);
      return specialFormat || defaultFormat;
    },
    [t]
  );

  const {
    data: auditLog = [],
    isLoading: loadingLogs,
    ScrollData: LogScrollData
  } = useScrollPagination(getOperationLogs, {
    pageSize: 30,
    refreshDeps: [searchParams],
    params: searchParams
  });

  const {
    value: selectedTmbIds,
    setValue: setSelectedTmbIds,
    isSelectAll: isSelectAllTmb,
    setIsSelectAll: setIsSelectAllTmb
  } = useMultipleSelect<string>(
    tmbList.map((item) => item.value),
    true
  );

  const {
    value: selectedEvents,
    setValue: setSelectedEvents,
    isSelectAll: isSelectAllEvent,
    setIsSelectAll: setIsSelectAllEvent
  } = useMultipleSelect<AuditEventEnum>(
    eventOptions.map((item) => item.value),
    true
  );

  useEffect(() => {
    setSearchParams({
      ...(isSelectAllTmb ? {} : { tmbIds: selectedTmbIds }),
      ...(isSelectAllEvent ? {} : { events: selectedEvents })
    });
  }, [selectedTmbIds, selectedEvents, isSelectAllTmb, isSelectAllEvent]);

  const isLoading = loadingLogs;

  return (
    <>
      <Flex
        justify={'flex-start'}
        align={'center'}
        pb={'1rem'}
        gap={2}
        wrap="wrap"
        data-testid="account-team-audit-index-flex-1"
      >
        {Tabs}
        <Flex alignItems={'center'} gap={2} data-testid="account-team-audit-index-flex-2">
          <Box
            fontSize={'mini'}
            fontWeight={'medium'}
            color={'myGray.900'}
            data-testid="account-team-audit-index-box-2"
          >
            {t('account_team:log_user')}
          </Box>
          <Box data-testid="account-team-audit-index-box-3">
            <MultipleSelect<string>
              list={tmbList}
              value={selectedTmbIds}
              onSelect={(val) => {
                setSelectedTmbIds(val as string[]);
              }}
              itemWrap={false}
              height={'32px'}
              bg={'myGray.50'}
              w={'160px'}
              ScrollData={ScrollData}
              isSelectAll={isSelectAllTmb}
              setIsSelectAll={setIsSelectAllTmb}
            />
          </Box>
        </Flex>
        <Flex alignItems={'center'} gap={2} data-testid="account-team-audit-index-flex-3">
          <Box
            fontSize={'mini'}
            fontWeight={'medium'}
            color={'myGray.900'}
            data-testid="account-team-audit-index-box-4"
          >
            {t('account_team:log_type')}
          </Box>
          <Box data-testid="account-team-audit-index-box-5">
            <MultipleSelect
              list={eventOptions}
              value={selectedEvents}
              onSelect={setSelectedEvents}
              isSelectAll={isSelectAllEvent}
              setIsSelectAll={setIsSelectAllEvent}
              itemWrap={false}
              height={'32px'}
              bg={'myGray.50'}
              w={'160px'}
              data-testid="account-team-audit-index-multi-select-1"
            />
          </Box>
        </Flex>
      </Flex>

      <MyBox
        isLoading={isLoading}
        flex={'1 0 0'}
        overflow={'auto'}
        data-testid="account-team-audit-index-box-1-1"
      >
        <LogScrollData data-testid="account-team-audit-index-logscrolldata-el-1">
          <TableContainer
            overflow={'unset'}
            fontSize={'sm'}
            data-testid="account-team-audit-index-table-container-1"
          >
            <Table overflow={'unset'} data-testid="account-team-audit-index-table-1">
              <Thead data-testid="account-team-audit-index-thead-1">
                <Tr bgColor={'white !important'} data-testid="account-team-audit-index-tr-1">
                  <Th
                    borderLeftRadius="6px"
                    bgColor="myGray.100"
                    data-testid="account-team-audit-index-th-1"
                  >
                    {t('account_team:log_user')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-audit-index-th-2">
                    {t('account_team:log_time')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-audit-index-th-3">
                    {t('account_team:log_type')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-audit-index-th-4">
                    {t('account_team:log_details')}
                  </Th>
                </Tr>
              </Thead>
              <Tbody data-testid="account-team-audit-index-tbody-1">
                {auditLog?.map((log) => {
                  const i18nData = auditLogMap[log.event];
                  const metadata = processMetadataByEvent(log.event, { ...log.metadata });

                  return i18nData ? (
                    <Tr
                      key={log._id}
                      overflow={'unset'}
                      data-testid="account-team-audit-index-tr-2"
                    >
                      <Td data-testid="account-team-audit-index-td-1">
                        <UserBox
                          sourceMember={log.sourceMember}
                          fontSize="sm"
                          avatarSize="1rem"
                          spacing={0.5}
                          data-testid="account-team-audit-index-userbox-box-1"
                        />
                      </Td>
                      <Td data-testid="account-team-audit-index-td-2">
                        {formatTime2YMDHMS(log.timestamp)}
                      </Td>
                      <Td data-testid="account-team-audit-index-td-3">{t(i18nData.typeLabel)}</Td>
                      <Td data-testid="account-team-audit-index-td-4">
                        {t(i18nData.content as any, metadata)}
                      </Td>
                    </Tr>
                  ) : null;
                })}
              </Tbody>
            </Table>
          </TableContainer>
        </LogScrollData>
      </MyBox>
    </>
  );
}

export default AuditLog;
