import { getInvoiceRecords } from '@/web/support/wallet/bill/invoice/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useTranslation } from 'next-i18next';
import { useState } from 'react';
import {
  Box,
  Button,
  Flex,
  FormLabel,
  ModalBody,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { type InvoiceSchemaType } from '@fastgpt/global/support/wallet/bill/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import dayjs from 'dayjs';
import { formatStorePrice2Read } from '@fastgpt/global/support/wallet/usage/tools';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { downloadFetch } from '@/web/common/system/utils';

const InvoiceTable = () => {
  const { t } = useTranslation();
  const [invoiceDetailData, setInvoiceDetailData] = useState<InvoiceSchemaType | ''>('');
  const {
    data: invoices,
    isLoading,
    Pagination,
    total,
    pageSize
  } = usePagination(getInvoiceRecords, {
    defaultPageSize: 10
  });

  return (
    <MyBox
      isLoading={isLoading}
      position={'relative'}
      minH={'50vh'}
      overflow={'overlay'}
      data-testid="account-bill-invoice-table-box-1"
    >
      <TableContainer data-testid="account-bill-invoice-table-table-container-1">
        <Table data-testid="account-bill-invoice-table-table-1">
          <Thead h="3rem" data-testid="account-bill-invoice-table-thead-1">
            <Tr data-testid="account-bill-invoice-table-tr-1">
              <Th w={'20%'} data-testid="account-bill-invoice-table-th-1">
                #
              </Th>
              <Th w={'20%'} data-testid="account-bill-invoice-table-th-2">
                {t('account_bill:time')}
              </Th>
              <Th w={'20%'} data-testid="account-bill-invoice-table-th-3">
                {t('account:support_wallet_amount')}
              </Th>
              <Th w={'20%'} data-testid="account-bill-invoice-table-th-4">
                {t('account:status')}
              </Th>
              <Th w={'20%'} data-testid="account-bill-invoice-table-th-5"></Th>
            </Tr>
          </Thead>
          <Tbody fontSize={'sm'} data-testid="account-bill-invoice-table-tbody-1">
            {invoices.map((item, i) => (
              <Tr key={item._id} data-testid="account-bill-invoice-table-tr-2">
                <Td data-testid="account-bill-invoice-table-td-1">{i + 1}</Td>
                <Td data-testid="account-bill-invoice-table-td-2">
                  {item.createTime ? dayjs(item.createTime).format('YYYY/MM/DD HH:mm:ss') : '-'}
                </Td>
                <Td data-testid="account-bill-invoice-table-td-3">
                  {t('account:yuan', { amount: formatStorePrice2Read(item.amount) })}
                </Td>
                <Td data-testid="account-bill-invoice-table-td-4">
                  <Flex
                    px={'0.75rem'}
                    py={'0.38rem'}
                    w={'4.25rem'}
                    h={'1.75rem'}
                    bg={item.status === 1 ? 'blue.50' : 'green.50'}
                    rounded={'md'}
                    justify={'center'}
                    align={'center'}
                    color={item.status === 1 ? 'blue.600' : 'green.600'}
                    data-testid="account-bill-invoice-table-flex-1"
                  >
                    <MyIcon
                      name="point"
                      w={'6px'}
                      h={'6px'}
                      data-testid="account-bill-invoice-table-point-icon"
                    />
                    <Box ml={'0.25rem'} data-testid="account-bill-invoice-table-box-1-1">
                      {item.status === 1
                        ? t('account_bill:submitted')
                        : t('account_bill:completed')}
                    </Box>
                  </Flex>
                </Td>
                <Td data-testid="account-bill-invoice-table-td-5">
                  <Button
                    onClick={() => setInvoiceDetailData(item)}
                    h={'2rem'}
                    w={'4.5rem'}
                    variant={'whiteBase'}
                    size={'sm'}
                    py={'0.5rem'}
                    px={'0.75rem'}
                    _hover={{
                      color: 'blue.600'
                    }}
                    data-testid="account-bill-invoice-table-btn-1"
                  >
                    <Flex data-testid="account-bill-invoice-table-flex-2">
                      <MyIcon
                        name="paragraph"
                        w={'16px'}
                        h={'16px'}
                        data-testid="account-bill-invoice-table-paragraph-icon"
                      />
                      <Box ml={'0.38rem'} data-testid="account-bill-invoice-table-box-2">
                        {t('account_bill:detail')}
                      </Box>
                    </Flex>
                  </Button>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
        {!isLoading && invoices.length === 0 && (
          <Flex
            mt={'20vh'}
            flexDirection={'column'}
            alignItems={'center'}
            justifyContent={'center'}
            data-testid="account-bill-invoice-table-flex-3"
          >
            <MyIcon
              name="empty"
              w={'48px'}
              h={'48px'}
              color={'transparent'}
              data-testid="account-bill-invoice-table-empty-icon"
            />
            <Box mt={2} color={'myGray.500'} data-testid="account-bill-invoice-table-box-3">
              {t('account_bill:no_invoice_record_tip')}
            </Box>
          </Flex>
        )}
      </TableContainer>
      {total >= pageSize && (
        <Flex mt={3} justifyContent={'center'} data-testid="account-bill-invoice-table-flex-4">
          <Pagination data-testid="account-bill-invoice-table-pagination-el-1" />
        </Flex>
      )}
      {!!invoiceDetailData && (
        <InvoiceDetailModal
          invoice={invoiceDetailData}
          onClose={() => setInvoiceDetailData('')}
          data-testid="account-bill-invoice-table-invoicedetailmodal-modal-1"
        />
      )}
    </MyBox>
  );
};

export default InvoiceTable;

function InvoiceDetailModal({
  invoice,
  onClose
}: {
  invoice: InvoiceSchemaType;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const { runAsync: handleDownloadInvoice } = useRequest(async (id: string) => {
    await downloadFetch({
      url: `/api/proApi/support/wallet/bill/invoice/downloadFile?id=${id}`,
      filename: `${invoice.teamName}.pdf`
    });
  });

  return (
    <MyModal
      maxW={['90vw', '700px']}
      isOpen={true}
      onClose={onClose}
      title={
        <Flex align={'center'} data-testid="account-bill-invoice-table-flex-5">
          <MyIcon
            name="paragraph"
            w={'20px'}
            h={'20px'}
            color={'blue.600'}
            data-testid="account-bill-invoice-table-paragraph-icon-1"
          />
          <Box ml={'0.62rem'} data-testid="account-bill-invoice-table-box-4">
            {t(
              'account_bill:invoice_de data-testid="account-bill-invoice-table-paragraph-modal"tail'
            )}
          </Box>
        </Flex>
      }
    >
      <ModalBody px={'3.25rem'} py={'2rem'} data-testid="account-bill-invoice-table-modal-body-1">
        <Flex
          w={'100%'}
          h={'100%'}
          flexDir={'column'}
          gap={'1rem'}
          data-testid="account-bill-invoice-table-flex-6"
        >
          <LabelItem
            label={t('account_bill:invoice_amount')}
            value={t('account:yuan', { amount: formatStorePrice2Read(invoice.amount) })}
            data-testid="account-bill-invoice-table-labelitem-label-1"
          />
          <LabelItem
            label={t('account_bill:organization_name')}
            value={invoice.teamName}
            data-testid="account-bill-invoice-table-labelitem-label-2"
          />
          <LabelItem
            label={t('account_bill:unit_code')}
            value={invoice.unifiedCreditCode}
            data-testid="account-bill-invoice-table-labelitem-label-3"
          />
          <LabelItem
            label={t('account_bill:company_address')}
            value={invoice.companyAddress}
            data-testid="account-bill-invoice-table-labelitem-label-4"
          />
          <LabelItem
            label={t('account_bill:company_phone')}
            value={invoice.companyPhone}
            data-testid="account-bill-invoice-table-labelitem-label-5"
          />
          <LabelItem
            label={t('account_bill:bank_name')}
            value={invoice.bankName}
            data-testid="account-bill-invoice-table-labelitem-label-6"
          />
          <LabelItem
            label={t('account_bill:bank_account')}
            value={invoice.bankAccount}
            data-testid="account-bill-invoice-table-labelitem-label-7"
          />
          <LabelItem
            label={t('account_bill:need_special_invoice')}
            value={invoice.needSpecialInvoice ? t('account:yes') : t('account:no')}
            data-testid="account-bill-invoice-table-labelitem-label-8"
          />
          <LabelItem
            label={t('account_bill:contact_phone')}
            value={invoice.contactPhone}
            data-testid="account-bill-invoice-table-labelitem-label-9"
          />
          <LabelItem
            label={t('account_bill:email_address')}
            value={invoice.emailAddress}
            data-testid="account-bill-invoice-table-labelitem-label-10"
          />
          {invoice.status === 2 && (
            <Flex
              alignItems={'center'}
              justify={'space-between'}
              data-testid="account-bill-invoice-table-flex-7"
            >
              <FormLabel flex={'0 0 120px'} data-testid="account-bill-invoice-table-form-label-1">
                {t('account_bill:Invoice_document')}
              </FormLabel>
              <Box
                cursor={'pointer'}
                onClick={() => handleDownloadInvoice(invoice._id)}
                data-testid="account-bill-invoice-table-box-5"
              >
                {t('account_bill:click_to_download')}
              </Box>
            </Flex>
          )}
        </Flex>
      </ModalBody>
    </MyModal>
  );
}

function LabelItem({ label, value }: { label: string; value?: string }) {
  return (
    <Flex
      alignItems={'center'}
      justify={'space-between'}
      data-testid="account-bill-invoice-table-flex-8"
    >
      <FormLabel flex={'0 0 120px'} data-testid="account-bill-invoice-table-form-label-2">
        {label}
      </FormLabel>
      <Box data-testid="account-bill-invoice-table-box-6">{value || '-'}</Box>
    </Flex>
  );
}
