'use client';
import { Box, Button, Flex } from '@chakra-ui/react';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useTranslation } from 'next-i18next';
import ApplyInvoiceModal from '@/pageComponents/account/bill/ApplyInvoiceModal';
import { useRouter } from 'next/router';
import AccountContainer from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';

export enum InvoiceTabEnum {
  bill = 'bill',
  invoice = 'invoice',
  invoiceHeader = 'invoiceHeader'
}

const BillTable = dynamic(() => import('@/pageComponents/account/bill/BillTable'));
const InvoiceHeaderForm = dynamic(() => import('@/pageComponents/account/bill/InvoiceHeaderForm'));
const InvoiceTable = dynamic(() => import('@/pageComponents/account/bill/InvoiceTable'));
const BillAndInvoice = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { invoiceTab = InvoiceTabEnum.bill } = router.query as { invoiceTab: `${InvoiceTabEnum}` };

  const [isOpenInvoiceModal, setIsOpenInvoiceModal] = useState(false);

  return (
    <AccountContainer data-testid="account-bill-index-accountcontainer-container-1">
      <Flex
        h={'100%'}
        flexDirection={'column'}
        p={['2', '4']}
        data-testid="account-bill-index-flex-1"
      >
        <Flex
          justifyContent={'space-between'}
          alignItems={'center'}
          pb={'0.75rem'}
          data-testid="account-bill-index-flex-2"
        >
          <FillRowTabs
            py={1}
            testIdPrefix="bill-tab"
            list={[
              { label: t('account_bill:bill_record'), value: InvoiceTabEnum.bill },
              {
                label: t('account_bill:support_wallet_bill_tag_invoice'),
                value: InvoiceTabEnum.invoice
              },
              {
                label: t('account_bill:default_header'),
                value: InvoiceTabEnum.invoiceHeader
              }
            ]}
            value={invoiceTab}
            onChange={(e) => {
              router.replace({
                query: {
                  ...router.query,
                  invoiceTab: e
                }
              });
            }}
            data-testid="account-bill-index-row-tabs-1"
          ></FillRowTabs>
          {invoiceTab !== InvoiceTabEnum.invoiceHeader && (
            <Button
              variant={'primary'}
              px="0"
              onClick={() => setIsOpenInvoiceModal(true)}
              data-testid="account-bill-index-btn-1"
            >
              <Flex alignItems={'center'} px={'20px'} data-testid="account-bill-index-flex-3">
                <Box px={'1.25rem'} py={'0.5rem'} data-testid="account-bill-index-box-1">
                  {t('account_bill:support_wallet_invoicing')}
                </Box>
              </Flex>
            </Button>
          )}
        </Flex>
        <Box flex={'1 0 0'} h={0} overflow={'auto'} data-testid="account-bill-index-box-2">
          {invoiceTab === InvoiceTabEnum.bill && (
            <BillTable data-testid="account-bill-index-billtable-tab-1" />
          )}
          {invoiceTab === InvoiceTabEnum.invoice && (
            <InvoiceTable data-testid="account-bill-index-invoicetable-tab-1" />
          )}
          {invoiceTab === InvoiceTabEnum.invoiceHeader && (
            <InvoiceHeaderForm data-testid="account-bill-index-invoiceheaderform-form-1" />
          )}
        </Box>
        {isOpenInvoiceModal && (
          <ApplyInvoiceModal
            onClose={() => {
              setIsOpenInvoiceModal(false);
            }}
            data-testid="account-bill-index-applyinvoicemodal-modal-1"
          />
        )}
      </Flex>
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['account_bill', 'account', 'user']))
    }
  };
}

export default BillAndInvoice;
