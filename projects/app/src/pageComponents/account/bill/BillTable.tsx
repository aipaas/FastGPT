import React, { useState, useMemo, useEffect } from 'react';
import {
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Flex,
  Box
} from '@chakra-ui/react';
import {
  getBills,
  checkBalancePayResult,
  cancelBill,
  putUpdatePayment
} from '@/web/support/wallet/bill/api';
import dayjs from 'dayjs';
import { formatStorePrice2Read } from '@fastgpt/global/support/wallet/usage/tools';
import { useToast } from '@fastgpt/web/hooks/useToast';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import type { BillPayWayEnum, BillTypeEnum } from '@fastgpt/global/support/wallet/bill/constants';
import {
  BillStatusEnum,
  billStatusMap,
  billTypeMap
} from '@fastgpt/global/support/wallet/bill/constants';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import QRCodePayModal, { type QRPayProps } from '@/components/support/wallet/QRCodePayModal';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import BillDetailModal from './BillDetailModal';
import type { BillSchemaType } from '@fastgpt/global/support/wallet/bill/type';

const BillTable = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [billType, setBillType] = useState<BillTypeEnum | undefined>(undefined);
  const [billDetailId, setBillDetailId] = useState<string>();
  const [qrPayData, setQRPayData] = useState<QRPayProps>();

  const billTypeList = useMemo(
    () =>
      [
        { label: t('account_bill:all'), value: undefined },
        ...Object.entries(billTypeMap).map(([key, value]) => ({
          label: t(value.label as any),
          value: key
        }))
      ] as {
        label: string;
        value: BillTypeEnum | undefined;
      }[],
    [t]
  );

  const {
    data: bills,
    isLoading,
    Pagination,
    getData,
    total,
    pageSize
  } = usePagination(getBills, {
    defaultPageSize: 20,
    storeToQuery: true,
    params: {
      type: billType
    },
    refreshDeps: [billType]
  });

  const { runAsync: handleRefreshPayOrder, loading: isRefreshing } = useRequest(
    async (bill: BillSchemaType) => {
      const { status, description } = await checkBalancePayResult(bill._id);
      if (status === BillStatusEnum.SUCCESS) {
        toast({
          title: t('common:pay_success'),
          status: 'success'
        });
      } else if (status === BillStatusEnum.NOTPAY) {
        const payWay = bill.metadata?.payWay as BillPayWayEnum;
        const paymentData = await putUpdatePayment({
          billId: bill._id,
          payWay
        });

        // 企微支付直接打开 URL
        if (payWay === 'wecom' && paymentData.payUrl) {
          toast({
            title: t('account_bill:wecom_not_pay_tip'),
            status: 'success'
          });
          window.open(paymentData.payUrl, '_blank');
          return;
        }

        setQRPayData({
          billId: bill._id,
          readPrice: formatStorePrice2Read(bill.price),
          payment: payWay,
          ...paymentData
        });
      } else {
        toast({
          title: t(description as any),
          status: 'warning'
        });
      }

      if (status === BillStatusEnum.SUCCESS || status === BillStatusEnum.CLOSED) {
        getData(1);
      }
    }
  );

  const { runAsync: handleCancelBill, loading: isCancelling } = useRequest(
    async (billId: string) => {
      await cancelBill({ billId });
    },
    {
      manual: true,
      onSuccess: () => {
        getData(1);
      }
    }
  );

  return (
    <MyBox
      isLoading={isLoading}
      display={'flex'}
      flexDir={'column'}
      h={'100%'}
      data-testid="account-bill-bill-table-box-1"
    >
      <TableContainer
        flex={'1 0 0'}
        h={0}
        overflowY={'auto'}
        data-testid="account-bill-bill-table-table-container-1"
      >
        <Table data-testid="account-bill-bill-table-table-1">
          <Thead data-testid="account-bill-bill-table-thead-1">
            <Tr data-testid="account-bill-bill-table-tr-1">
              <Th data-testid="account-bill-bill-table-th-1">#</Th>
              <Th data-testid="account-bill-bill-table-th-2">
                <MySelect
                  list={billTypeList}
                  value={billType}
                  size={'sm'}
                  onChange={(e) => {
                    setBillType(e);
                  }}
                  w={'130px'}
                  data-testid="account-bill-bill-table-select-1"
                ></MySelect>
              </Th>
              <Th data-testid="account-bill-bill-table-th-3">{t('account_bill:time')}</Th>
              <Th data-testid="account-bill-bill-table-th-4">
                {t('account:support_wallet_amount')}
              </Th>
              <Th data-testid="account-bill-bill-table-th-5">{t('account:status')}</Th>
              <Th data-testid="account-bill-bill-table-th-6"></Th>
            </Tr>
          </Thead>
          <Tbody fontSize={'sm'} data-testid="account-bill-bill-table-tbody-1">
            {bills.map((item, i) => (
              <Tr key={item._id} data-testid="account-bill-bill-table-tr-2">
                <Td data-testid="account-bill-bill-table-td-1">{i + 1}</Td>
                <Td data-testid="account-bill-bill-table-td-2">
                  {t(billTypeMap[item.type]?.label as any)}
                </Td>
                <Td data-testid="account-bill-bill-table-td-3">
                  {item.createTime ? dayjs(item.createTime).format('YYYY/MM/DD HH:mm:ss') : '-'}
                </Td>
                <Td data-testid="account-bill-bill-table-td-4">
                  {t('account:yuan', { amount: formatStorePrice2Read(item.price) })}
                </Td>
                <Td data-testid="account-bill-bill-table-td-5">
                  {t(billStatusMap[item.status]?.label as any)}
                </Td>
                <Td
                  display={'flex'}
                  justifyContent={'end'}
                  data-testid="account-bill-bill-table-td-6"
                >
                  {item.status === 'NOTPAY' && (
                    <>
                      <Button
                        isLoading={isRefreshing}
                        mr={2}
                        onClick={() => handleRefreshPayOrder(item)}
                        size={'sm'}
                        variant={'primary'}
                        data-testid="account-bill-bill-table-btn-1"
                      >
                        {t('common:Update')}
                      </Button>
                      <PopoverConfirm
                        content={t('common:cancel_bill_confirm')}
                        type={'delete'}
                        onConfirm={() => handleCancelBill(item._id)}
                        Trigger={
                          <Button
                            isLoading={isCancelling}
                            mr={2}
                            size={'sm'}
                            variant={'whiteBase'}
                            data-testid="account-bill-bill-table-button-el-1"
                          >
                            {t('common:cancel_bill')}
                          </Button>
                        }
                        data-testid="account-bill-bill-table-tcommoncancel_bill-popover"
                      />
                    </>
                  )}
                  <Button
                    variant={'whiteBase'}
                    size={'sm'}
                    onClick={() => setBillDetailId(item._id)}
                    data-testid="account-bill-bill-table-btn-2"
                  >
                    {t('account_bill:detail')}
                  </Button>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
        {!isLoading && bills.length === 0 && (
          <Flex
            mt={'20vh'}
            flexDirection={'column'}
            alignItems={'center'}
            justifyContent={'center'}
            data-testid="account-bill-bill-table-flex-1"
          >
            <MyIcon
              name="empty"
              w={'48px'}
              h={'48px'}
              color={'transparent'}
              data-testid="account-bill-bill-table-empty-icon"
            />
            <Box mt={2} color={'myGray.500'} data-testid="account-bill-bill-table-box-1-1">
              {t('account_bill:no_invoice_record')}
            </Box>
          </Flex>
        )}
      </TableContainer>

      {total >= pageSize && (
        <Flex mt={3} justifyContent={'center'} data-testid="account-bill-bill-table-flex-2">
          <Pagination data-testid="account-bill-bill-table-pagination-el-1" />
        </Flex>
      )}
      {!!billDetailId && (
        <BillDetailModal
          billId={billDetailId}
          onClose={() => setBillDetailId(undefined)}
          data-testid="account-bill-bill-table-billdetailmodal-modal-1"
        />
      )}
      {!!qrPayData && (
        <QRCodePayModal
          onClose={() => {
            setQRPayData(undefined);
            getData(1);
          }}
          discountCouponName={qrPayData.discountCouponName}
          {...qrPayData}
          onSuccess={() => {
            setQRPayData(undefined);
            toast({
              title: t('common:pay_success'),
              status: 'success'
            });
            getData(1);
          }}
          data-testid="account-bill-bill-table-qrcodepaymodal-modal-1"
        />
      )}
    </MyBox>
  );
};

export default BillTable;
