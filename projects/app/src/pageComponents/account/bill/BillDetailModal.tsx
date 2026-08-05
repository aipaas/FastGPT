import React, { useMemo } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { Box, Flex, ModalBody } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import dayjs from 'dayjs';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import {
  billTypeMap,
  billStatusMap,
  billPayWayMap
} from '@fastgpt/global/support/wallet/bill/constants';
import { formatStorePrice2Read } from '@fastgpt/global/support/wallet/usage/tools';
import { standardSubLevelMap, subModeMap } from '@fastgpt/global/support/wallet/sub/constants';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getBillDetail } from '@/web/support/wallet/bill/api';
import { i18nT } from '@fastgpt/global/common/i18n/utils';

type BillDetailModalProps = {
  billId: string;
  onClose: () => void;
};

const BillDetailModal = ({ billId, onClose }: BillDetailModalProps) => {
  const { t } = useTranslation();

  const { data: bill, loading } = useRequest(() => getBillDetail(billId), {
    refreshDeps: [billId],
    manual: false
  });

  const customConfigItems = useMemo(() => {
    if (bill?.metadata.standSubLevel !== 'custom') return [];
    const customSub = bill?.couponDetail?.subscriptions?.find(
      (sub) => sub.type === 'standard' && sub.level === 'custom' && sub.customConfig
    );

    if (!customSub?.customConfig) return [];

    const config = customSub.customConfig;
    const items = [];

    if (config.maxTeamMember !== undefined) {
      items.push({
        key: i18nT('account:max_team_member'),
        value: config.maxTeamMember,
        unit: ''
      });
    }
    if (config.maxAppAmount !== undefined) {
      items.push({
        key: i18nT('account:max_app_amount'),
        value: config.maxAppAmount,
        unit: ''
      });
    }
    if (config.maxDatasetAmount !== undefined) {
      items.push({
        key: i18nT('account:max_dataset_amount'),
        value: config.maxDatasetAmount,
        unit: ''
      });
    }
    if (config.requestsPerMinute !== undefined) {
      items.push({
        key: i18nT('account:requests_per_minute'),
        value: config.requestsPerMinute,
        unit: ''
      });
    }
    if (config.maxDatasetSize !== undefined) {
      items.push({
        key: i18nT('account:max_dataset_size'),
        value: config.maxDatasetSize,
        unit: ''
      });
    }
    if (config.chatHistoryStoreDuration !== undefined) {
      items.push({
        key: i18nT('account:chat_history_store_duration'),
        value: config.chatHistoryStoreDuration,
        unit: 'day'
      });
    }
    if (config.websiteSyncPerDataset !== undefined) {
      items.push({
        key: i18nT('account:website_sync_per_dataset'),
        value: config.websiteSyncPerDataset,
        unit: ''
      });
    }
    if (config.appRegistrationCount !== undefined) {
      items.push({
        key: i18nT('account:app_registration_count'),
        value: config.appRegistrationCount,
        unit: ''
      });
    }
    if (config.auditLogStoreDuration !== undefined) {
      items.push({
        key: i18nT('account:audit_log_store_duration'),
        value: config.auditLogStoreDuration,
        unit: 'day'
      });
    }
    if (config.ticketResponseTime !== undefined) {
      items.push({
        key: i18nT('account:ticket_response_time'),
        value: config.ticketResponseTime,
        unit: 'h'
      });
    }
    if (config.customDomain !== undefined) {
      items.push({
        key: i18nT('common:custom_domain'),
        value: config.customDomain,
        unit: ''
      });
    }

    return items;
  }, [bill?.couponDetail?.subscriptions]);

  return (
    <MyModal
      isOpen={true}
      onClose={onClose}
      iconSrc="/imgs/modal/bill.svg"
      title={t('account:bill_detail')}
      maxW={['90vw', '700px']}
      isLoading={loading}
      data-testid="account-bill-bill-detail-modal-modal-1"
    >
      <ModalBody minH={400} data-testid="account-bill-bill-detail-modal-modal-body-1">
        <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-1">
          <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-1">
            {t('account:order_number')}:
          </FormLabel>
          <Box data-testid="account-bill-bill-detail-modal-box-1">{bill?.orderId}</Box>
        </Flex>
        <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-2">
          <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-2">
            {t('account:generation_time')}:
          </FormLabel>
          <Box data-testid="account-bill-bill-detail-modal-box-2">
            {dayjs(bill?.createTime).format('YYYY/MM/DD HH:mm:ss')}
          </Box>
        </Flex>
        {bill?.type && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-3">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-3">
              {t('account:order_type')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-3">
              {t(billTypeMap[bill.type]?.label as any)}
            </Box>
          </Flex>
        )}
        {bill?.status && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-4">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-4">
              {t('account:status')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-4">
              {t(billStatusMap[bill.status]?.label as any)}
            </Box>
          </Flex>
        )}
        {!!bill?.discountCouponName && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-5">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-5">
              {t('account_info:discount_coupon')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-5">
              {t(bill?.discountCouponName as any)}
            </Box>
          </Flex>
        )}
        {!!bill?.metadata?.payWay && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-6">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-6">
              {t('account:payment_method')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-6">
              {t(billPayWayMap[bill?.metadata.payWay]?.label as any)}
            </Box>
          </Flex>
        )}
        {!!bill?.price && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-7">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-7">
              {t('account:support_wallet_amount')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-7">
              {t('account:yuan', { amount: formatStorePrice2Read(bill?.price) })}
            </Box>
          </Flex>
        )}
        {bill?.metadata && !!bill?.price && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-8">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-8">
              {t('account:has_invoice')}:
            </FormLabel>
            {bill?.metadata.payWay === 'balance' ? (
              t('user:bill.not_need_invoice')
            ) : (
              <Box data-testid="account-bill-bill-detail-modal-box-8">
                {bill.hasInvoice ? t('account:yes') : t('account:no')}
              </Box>
            )}
          </Flex>
        )}
        {!!bill?.metadata?.subMode && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-9">
            <FormLabel flex={'0 0 120px'} data-testid="account-bill-bill-detail-modal-form-label-9">
              {t('account:subscription_period')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-9">
              {t(subModeMap[bill.metadata.subMode]?.label as any)}
            </Box>
          </Flex>
        )}
        {!!bill?.metadata?.standSubLevel && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-10">
            <FormLabel
              flex={'0 0 120px'}
              data-testid="account-bill-bill-detail-modal-form-label-10"
            >
              {t('account:subscription_package')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-10">
              {t(standardSubLevelMap[bill.metadata.standSubLevel]?.label as any)}
            </Box>
          </Flex>
        )}
        {bill?.metadata?.month !== undefined && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-11">
            <FormLabel
              flex={'0 0 120px'}
              data-testid="account-bill-bill-detail-modal-form-label-11"
            >
              {t('account:subscription_mode_month')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-11">{`${bill.metadata?.month} ${t('account:month')}`}</Box>
          </Flex>
        )}
        {bill?.metadata?.datasetSize !== undefined && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-12">
            <FormLabel
              flex={'0 0 120px'}
              data-testid="account-bill-bill-detail-modal-form-label-12"
            >
              {t('account:extra_dataset_size')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-12">
              {bill.metadata?.datasetSize}
            </Box>
          </Flex>
        )}
        {bill?.metadata?.extraPoints !== undefined && (
          <Flex alignItems={'center'} pb={4} data-testid="account-bill-bill-detail-modal-flex-13">
            <FormLabel
              flex={'0 0 120px'}
              data-testid="account-bill-bill-detail-modal-form-label-13"
            >
              {t('account:extra_ai_points')}:
            </FormLabel>
            <Box data-testid="account-bill-bill-detail-modal-box-13">
              {bill.metadata.extraPoints}
            </Box>
          </Flex>
        )}
        {customConfigItems.length > 0 && (
          <Flex
            alignItems={'flex-start'}
            pb={4}
            data-testid="account-bill-bill-detail-modal-flex-14"
          >
            <FormLabel
              flex={'0 0 120px'}
              data-testid="account-bill-bill-detail-modal-form-label-14"
            >
              {t('account:custom_config_details')}:
            </FormLabel>
            <Box
              flex={1}
              fontSize="sm"
              color="gray.600"
              data-testid="account-bill-bill-detail-modal-box-14"
            >
              {customConfigItems.map((item, idx) => (
                <Box key={idx} pb={0.5} data-testid="account-bill-bill-detail-modal-box-15">
                  {t(item.key)}: {item.value}
                  {item.unit &&
                    (item.unit === 'day'
                      ? t('account:day')
                      : item.unit === 'h'
                        ? t('account:hour')
                        : item.unit)}
                </Box>
              ))}
            </Box>
          </Flex>
        )}
      </ModalBody>
    </MyModal>
  );
};

export default BillDetailModal;
