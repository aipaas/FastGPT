import {
  Box,
  Button,
  Flex,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import { formatNumber } from '@fastgpt/global/common/math/tools';
import { UsageSourceMap } from '@fastgpt/global/support/wallet/usage/constants';
import { type UsageListItemType } from '@fastgpt/global/support/wallet/usage/type';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import MyBox from '@fastgpt/web/components/common/MyBox';
import dayjs from 'dayjs';
import React, { useMemo, useState, useRef } from 'react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { getUserUsages } from '@/web/support/wallet/usage/api';
import { addDays } from 'date-fns';
import dynamic from 'next/dynamic';
import { type UsageFilterParams } from './type';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { downloadFetch } from '@/web/common/system/utils';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';

const UsageDetail = dynamic(() => import('./UsageDetail'));
const RechargeModal = dynamic(() =>
  import('@/components/support/wallet/NotSufficientModal/index').then((mod) => mod.RechargeModal)
);

const UsageTableList = ({
  filterParams,
  Tabs,
  Selectors
}: {
  Tabs: React.ReactNode;
  Selectors: React.ReactNode;
  filterParams: UsageFilterParams;
}) => {
  const { t } = useSafeTranslation();
  const {
    isOpen: isOpenRecharge,
    onOpen: onOpenRecharge,
    onClose: onCloseRecharge
  } = useDisclosure();

  const { dateRange, memberFilter, isSelectAllTmb, usageSources, isSelectAllSource, projectName } =
    filterParams;
  const requestParams = useMemo(() => {
    return {
      dateStart: dayjs(dateRange.from || new Date()).format(),
      dateEnd: dayjs(addDays(dateRange.to || new Date(), 1)).format(),
      sources: isSelectAllSource ? undefined : usageSources,
      memberFilter: isSelectAllTmb ? undefined : memberFilter,
      projectName
    };
  }, [
    dateRange.from,
    dateRange.to,
    isSelectAllSource,
    isSelectAllTmb,
    projectName,
    memberFilter,
    usageSources
  ]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const {
    data: usages,
    isLoading,
    Pagination,
    total
  } = usePagination(getUserUsages, {
    defaultPageSize: 20,
    params: requestParams,
    refreshDeps: [requestParams],
    scrollContainerRef
  });

  const [usageDetail, setUsageDetail] = useState<UsageListItemType>();

  const { runAsync: exportUsage } = useRequest(
    async () => {
      await downloadFetch({
        url: `/api/proApi/support/wallet/usage/exportUsage`,
        filename: `usage.csv`,
        body: {
          ...requestParams,
          appNameMap: {
            ['core.app.Question Guide']: t('common:core.app.Question Guide'),
            ['common:support.wallet.usage.Audio Speech']: t(
              'common:support.wallet.usage.Audio Speech'
            ),
            ['support.wallet.usage.Whisper']: t('common:support.wallet.usage.Whisper'),
            ['account_usage:embedding_index']: t('account_usage:embedding_index'),
            ['account_usage:qa']: t('account_usage:qa'),
            ['core.dataset.training.Auto mode']: t('common:core.dataset.training.Auto mode'),
            ['common:core.module.template.ai_chat']: t('common:core.module.template.ai_chat')
          },
          sourcesMap: Object.fromEntries(
            Object.entries(UsageSourceMap).map(([key, config]) => [
              key,
              {
                label: t(config.label as any)
              }
            ])
          ),
          title: t('account_usage:export_title')
        }
      });
    },
    {
      refreshDeps: [requestParams]
    }
  );

  return (
    <MyBox
      display={'flex'}
      flexDirection={'column'}
      h={'100%'}
      isLoading={isLoading}
      data-testid="account-usage-usage-table-box-1"
    >
      <Flex data-testid="account-usage-usage-table-flex-1">
        <Box data-testid="account-usage-usage-table-box-1-1">{Tabs}</Box>
        <Box flex={1} data-testid="account-usage-usage-table-box-2" />
        <Button
          size={'md'}
          variant={'transparentBase'}
          color={'primary.700'}
          onClick={onOpenRecharge}
          data-testid="account-usage-usage-table-open-recharge-btn"
        >
          {t('account_usage:check_left_points')}
        </Button>
      </Flex>
      <Flex mt={4} w={'100%'} data-testid="account-usage-usage-table-flex-2">
        <Box data-testid="account-usage-usage-table-box-3">{Selectors}</Box>
        <Box flex={'1'} data-testid="account-usage-usage-table-box-4" />

        <PopoverConfirm
          Trigger={
            <Button size={'md'} data-testid="account-usage-usage-table-button-el-1">
              {t('common:Export')}
            </Button>
          }
          showCancel
          content={t('account_usage:export_confirm_tip', { total })}
          onConfirm={exportUsage}
          data-testid="account-usage-usage-table-popoverconfirm-popover-1"
        />
      </Flex>
      <TableContainer
        ref={scrollContainerRef}
        mt={3}
        flex={'1 0 0'}
        h={0}
        overflowY={'auto'}
        data-testid="account-usage-usage-table-table-container-1"
      >
        <Table data-testid="account-usage-usage-table-table-1">
          <Thead data-testid="account-usage-usage-table-thead-1">
            <Tr data-testid="account-usage-usage-table-tr-1">
              <Th data-testid="account-usage-usage-table-th-1">{t('common:user.Time')}</Th>
              <Th data-testid="account-usage-usage-table-th-2">{t('account_usage:member')}</Th>
              <Th data-testid="account-usage-usage-table-th-3">{t('account_usage:source')}</Th>
              <Th data-testid="account-usage-usage-table-th-4">
                {t('account_usage:project_name')}
              </Th>
              <Th data-testid="account-usage-usage-table-th-5">
                {t('account_usage:total_points')}
              </Th>
              <Th data-testid="account-usage-usage-table-th-6">
                {t('account_usage:total_tokens')}
              </Th>
              <Th data-testid="account-usage-usage-table-th-7">
                {t('account_usage:input_tokens')}
              </Th>
              <Th data-testid="account-usage-usage-table-th-8">
                {t('account_usage:output_tokens')}
              </Th>
              <Th data-testid="account-usage-usage-table-th-9"></Th>
            </Tr>
          </Thead>
          <Tbody fontSize={'sm'} data-testid="account-usage-usage-table-tbody-1">
            {usages.map((item) => (
              <Tr key={item.id} data-testid="account-usage-usage-table-tr-2">
                <Td data-testid="account-usage-usage-table-td-1">
                  {dayjs(item.time).format('YYYY/MM/DD HH:mm:ss')}
                </Td>
                <Td data-testid="account-usage-usage-table-td-2">
                  <Flex
                    alignItems={'center'}
                    color={'myGray.500'}
                    data-testid="account-usage-usage-table-flex-3"
                  >
                    <Avatar
                      src={item.sourceMember.avatar}
                      w={'20px'}
                      mr={1}
                      rounded={'full'}
                      data-testid="account-usage-usage-table-avatar-1"
                    />
                    {item.sourceMember.name}
                  </Flex>
                </Td>
                <Td data-testid="account-usage-usage-table-td-3">
                  {t(UsageSourceMap[item.source]?.label as any) || '-'}
                </Td>
                <Td
                  className="textEllipsis"
                  maxW={'400px'}
                  title={t(item.appName as any)}
                  data-testid="account-usage-usage-table-td-4"
                >
                  {t(item.appName as any) || '-'}
                </Td>
                <Td data-testid="account-usage-usage-table-td-5">
                  {formatNumber(item.totalPoints) || 0}
                </Td>
                <Td data-testid="account-usage-usage-table-td-6">
                  {(item.inputTokens || 0) + (item.outputTokens || 0)}
                </Td>
                <Td data-testid="account-usage-usage-table-td-7">{item.inputTokens || 0}</Td>
                <Td data-testid="account-usage-usage-table-td-8">{item.outputTokens || 0}</Td>
                <Td data-testid="account-usage-usage-table-td-9">
                  <Button
                    size={'sm'}
                    variant={'whitePrimary'}
                    onClick={() => setUsageDetail(item)}
                    data-testid="account-usage-usage-table-btn-1"
                  >
                    {t('account_usage:details')}
                  </Button>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
        {!isLoading && usages.length === 0 && (
          <EmptyTip
            text={t('account_usage:no_usage_records')}
            data-testid="account-usage-usage-table-empty-tip-1"
          ></EmptyTip>
        )}
      </TableContainer>
      <Flex mt={3} justifyContent={'center'} data-testid="account-usage-usage-table-flex-4">
        <Pagination data-testid="account-usage-usage-table-pagination-el-1" />
      </Flex>

      {!!usageDetail && (
        <UsageDetail
          usage={usageDetail}
          onClose={() => setUsageDetail(undefined)}
          data-testid="account-usage-usage-table-usagedetail-el-1"
        />
      )}

      {isOpenRecharge && (
        <RechargeModal
          onClose={onCloseRecharge}
          onPaySuccess={onCloseRecharge}
          data-testid="account-usage-usage-table-rechargemodal-modal-1"
        />
      )}
    </MyBox>
  );
};

export default React.memo(UsageTableList);
