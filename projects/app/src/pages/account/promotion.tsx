'use client';
import React from 'react';
import {
  Grid,
  Box,
  Flex,
  type BoxProps,
  useTheme,
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useQuery } from '@tanstack/react-query';
import { getPromotionInitData, getPromotionRecords } from '@/web/support/activity/promotion/api';
import { useUserStore } from '@/web/support/user/useUserStore';

import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import dayjs from 'dayjs';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import AccountContainer from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';

const Promotion = () => {
  const { t } = useTranslation();
  const theme = useTheme();
  const { copyData } = useCopyData();
  const { userInfo } = useUserStore();
  const { Loading } = useLoading();

  const {
    data: promotionRecords,
    isLoading,
    total,
    pageSize,
    Pagination
  } = usePagination(getPromotionRecords, {
    defaultPageSize: 20
  });

  const { data: { invitedAmount = 0, earningsAmount = 0 } = {} } = useQuery(
    ['getPromotionInitData'],
    getPromotionInitData
  );

  const statisticsStyles: BoxProps = {
    p: [4, 5],
    border: theme.borders.base,
    textAlign: 'center',
    fontSize: ['md', 'lg'],
    borderRadius: 'md'
  };
  const titleStyles: BoxProps = {
    mt: 2,
    fontSize: ['lg', '28px'],
    fontWeight: 'bold'
  };

  return (
    <AccountContainer data-testid="account-promotion-accountcontainer-container-1">
      <Flex
        flexDirection={'column'}
        py={[0, 5]}
        px={5}
        h={'100%'}
        position={'relative'}
        data-testid="account-promotion-flex-1"
      >
        <Grid
          gridTemplateColumns={['1fr 1fr', 'repeat(2,1fr)', 'repeat(4,1fr)']}
          gridGap={5}
          data-testid="account-promotion-grid-1"
        >
          <Box {...statisticsStyles} data-testid="account-promotion-box-1">
            <Box data-testid="account-promotion-box-2">{t('account_promotion:total_invited')}</Box>
            <Box {...titleStyles} data-testid="account-promotion-box-3">
              {invitedAmount}
            </Box>
          </Box>
          <Box {...statisticsStyles} data-testid="account-promotion-box-4">
            <Box data-testid="account-promotion-box-5">{t('account_promotion:earnings')}</Box>
            <Box {...titleStyles} data-testid="account-promotion-box-6">
              {earningsAmount}
            </Box>
          </Box>
          <Box {...statisticsStyles} data-testid="account-promotion-box-7">
            <Flex
              alignItems={'center'}
              justifyContent={'center'}
              data-testid="account-promotion-flex-2"
            >
              <Box data-testid="account-promotion-box-8">
                {t('account_promotion:cashback_ratio')}
              </Box>
              <QuestionTip
                ml={1}
                label={t('account_promotion:cashback_ratio_description')}
                data-testid="account-promotion-question-tip-1"
              ></QuestionTip>
            </Flex>
            <Box {...titleStyles} data-testid="account-promotion-box-9">
              {userInfo?.promotionRate || 15}%
            </Box>
          </Box>
          <Box {...statisticsStyles} data-testid="account-promotion-box-10">
            <Flex
              alignItems={'center'}
              justifyContent={'center'}
              data-testid="account-promotion-flex-3"
            >
              <Box data-testid="account-promotion-box-11">{t('account_promotion:invite_url')}</Box>
              <QuestionTip
                ml={1}
                label={t('account_promotion:invite_url_tip')}
                data-testid="account-promotion-question-tip-2"
              ></QuestionTip>
            </Flex>
            <Button
              mt={4}
              variant={'whitePrimary'}
              fontSize={'sm'}
              onClick={() => {
                copyData(`${location.origin}/?hiId=${userInfo?._id}`);
              }}
              data-testid="account-promotion-btn-1"
            >
              {t('account_promotion:copy_invite_link')}
            </Button>
          </Box>
        </Grid>
        <Box mt={5} data-testid="account-promotion-box-12">
          <TableContainer
            position={'relative'}
            overflow={'hidden'}
            minH={'100px'}
            data-testid="account-promotion-table-container-1"
          >
            <Table data-testid="account-promotion-table-1">
              <Thead data-testid="account-promotion-thead-1">
                <Tr data-testid="account-promotion-tr-1">
                  <Th data-testid="account-promotion-th-1">{t('account_promotion:time')}</Th>
                  <Th data-testid="account-promotion-th-2">{t('account_promotion:type')}</Th>
                  <Th data-testid="account-promotion-th-3">{t('account_promotion:amount')}</Th>
                </Tr>
              </Thead>
              <Tbody fontSize={'sm'} data-testid="account-promotion-tbody-1">
                {promotionRecords.map((item) => (
                  <Tr key={item._id} data-testid="account-promotion-tr-2">
                    <Td data-testid="account-promotion-td-1">
                      {item.createTime ? dayjs(item.createTime).format('YYYY/MM/DD HH:mm:ss') : '-'}
                    </Td>
                    <Td data-testid="account-promotion-td-2">
                      {t(`user:promotion.${item.type}` as any)}
                    </Td>
                    <Td data-testid="account-promotion-td-3">{item.amount}</Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>

          {!isLoading && promotionRecords.length === 0 && (
            <EmptyTip
              text={t('account_promotion:no_invite_records')}
              data-testid="account-promotion-empty-tip-1"
            ></EmptyTip>
          )}
          {total > pageSize && (
            <Flex mt={3} justifyContent={'center'} data-testid="account-promotion-flex-4">
              <Pagination data-testid="account-promotion-pagination-el-1" />
            </Flex>
          )}
          <Loading loading={isLoading} fixed={false} data-testid="account-promotion-loading-1" />
        </Box>
      </Flex>
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['account', 'account_promotion']))
    }
  };
}

export default Promotion;
