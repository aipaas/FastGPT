import {
  getInvoiceBillsList,
  type invoiceBillDataType,
  submitInvoice
} from '@/web/support/wallet/bill/invoice/api';
import {
  Box,
  Button,
  Checkbox,
  Flex,
  ModalBody,
  ModalFooter,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import { billTypeMap } from '@fastgpt/global/support/wallet/bill/constants';
import { formatStorePrice2Read } from '@fastgpt/global/support/wallet/usage/tools';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import dayjs from 'dayjs';
import { useTranslation } from 'next-i18next';
import { useCallback, useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Divider from '@/pageComponents/app/detail/WorkflowComponents/Flow/components/Divider';
import { type TeamInvoiceHeaderType } from '@fastgpt/global/support/user/team/type';
import { InvoiceHeaderSingleForm } from './InvoiceHeaderForm';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { getTeamInvoiceHeader } from '@/web/support/user/team/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useRouter } from 'next/router';
import { useForm } from 'react-hook-form';

type chosenBillDataType = {
  _id: string;
  price: number;
};

const ApplyInvoiceModal = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const router = useRouter();

  const [chosenBillDataList, setChosenBillDataList] = useState<chosenBillDataType[]>([]);
  const [totalPrice, setTotalPrice] = useState(0);
  const {
    isOpen: isOpenSettleModal,
    onOpen: onOpenSettleModal,
    onClose: onCloseSettleModal
  } = useDisclosure();

  const {
    loading: isLoading,
    data: billsList,
    run: getInvoiceBills
  } = useRequest(() => getInvoiceBillsList(), {
    manual: false
  });

  const handleSingleCheck = useCallback(
    (item: invoiceBillDataType) => {
      if (chosenBillDataList.find((bill) => bill._id === item._id)) {
        setChosenBillDataList(chosenBillDataList.filter((bill) => bill._id !== item._id));
      } else {
        setChosenBillDataList([...chosenBillDataList, { _id: item._id, price: item.price }]);
      }
    },
    [chosenBillDataList]
  );

  const { runAsync: onSubmitApply, loading: isSubmitting } = useRequest(
    (data) =>
      submitInvoice({
        amount: totalPrice,
        billIdList: chosenBillDataList.map((item) => item._id),
        ...data
      }),
    {
      manual: true,
      successToast: t('account_bill:submit_success'),
      errorToast: t('account_bill:submit_failed'),
      onSuccess: () => {
        onClose();
        router.reload();
      }
    }
  );

  const inputForm = useForm<TeamInvoiceHeaderType>({
    defaultValues: {
      teamName: '',
      unifiedCreditCode: '',
      companyAddress: '',
      companyPhone: '',
      bankName: '',
      bankAccount: '',
      needSpecialInvoice: false,
      contactPhone: '',
      emailAddress: ''
    }
  });

  const { loading: isLoadingHeader } = useRequest(() => getTeamInvoiceHeader(), {
    manual: false,
    onSuccess: (res) => inputForm.reset(res)
  });

  const handleBack = useCallback(() => {
    setChosenBillDataList([]);
    getInvoiceBills();
    onCloseSettleModal();
  }, [getInvoiceBills, onCloseSettleModal]);

  return (
    <MyModal
      isOpen={true}
      isCentered
      iconSrc="/imgs/modal/invoice.svg"
      w={'43rem'}
      onClose={onClose}
      isLoading={isLoading}
      title={t('account_bill:support_wallet_apply_invoice')}
      data-testid="account-bill-apply-invoice-modal-modal-1"
    >
      {isOpenSettleModal ? (
        <>
          <ModalBody data-testid="account-bill-apply-invoice-modal-modal-body-1">
            <Box
              w={'100%'}
              fontSize={'0.875rem'}
              data-testid="account-bill-apply-invoice-modal-box-1"
            >
              <Flex
                w={'100%'}
                justifyContent={'space-between'}
                data-testid="account-bill-apply-invoice-modal-flex-1"
              >
                <Box data-testid="account-bill-apply-invoice-modal-box-2">
                  {t('account_bill:total_amount')}
                </Box>
                <Box data-testid="account-bill-apply-invoice-modal-box-3">
                  {t('account:yuan', { amount: formatStorePrice2Read(totalPrice) })}
                </Box>
              </Flex>
              <Box w={'100%'} py={4} data-testid="account-bill-apply-invoice-modal-box-4">
                <Divider
                  showBorderBottom={false}
                  data-testid="account-bill-apply-invoice-modal-divider-1"
                />
              </Box>
            </Box>
            <MyBox
              isLoading={isLoadingHeader}
              data-testid="account-bill-apply-invoice-modal-box-1-1"
            >
              <Flex justify={'center'} data-testid="account-bill-apply-invoice-modal-flex-2">
                <InvoiceHeaderSingleForm
                  inputForm={inputForm}
                  required
                  data-testid="account-bill-apply-invoice-modal-invoiceheadersingleform-for"
                />
              </Flex>
            </MyBox>
            <Flex
              align={'center'}
              w={'19.8rem'}
              h={'1.75rem'}
              mt={4}
              px={'0.75rem'}
              py={'0.38rem'}
              bg={'blue.50'}
              borderRadius={'sm'}
              color={'blue.600'}
              data-testid="account-bill-apply-invoice-modal-flex-3"
            >
              <MyIcon
                name="infoRounded"
                w={'14px'}
                h={'14px'}
                data-testid="account-bill-apply-invoice-modal-info-rounded-icon"
              />
              <Box
                ml={2}
                fontSize={'0.6875rem'}
                data-testid="account-bill-apply-invoice-modal-box-5"
              >
                {t('account_bill:invoice_sending_info')}
              </Box>
            </Flex>
          </ModalBody>
          <ModalFooter data-testid="account-bill-apply-invoice-modal-modal-footer-1">
            <Button
              variant={'outline'}
              mr={'0.75rem'}
              px="0"
              onClick={handleBack}
              data-testid="account-bill-apply-invoice-modal-back-btn"
            >
              <Flex alignItems={'center'} data-testid="account-bill-apply-invoice-modal-flex-4">
                <Box
                  px={'1.25rem'}
                  py={'0.5rem'}
                  data-testid="account-bill-apply-invoice-modal-box-6"
                >
                  {t('account_bill:back')}
                </Box>
              </Flex>
            </Button>
            <Button
              isLoading={isSubmitting}
              px="0"
              onClick={inputForm.handleSubmit(onSubmitApply)}
              data-testid="account-bill-apply-invoice-modal-input-form-btn"
            >
              <Flex alignItems={'center'} data-testid="account-bill-apply-invoice-modal-flex-5">
                <Box
                  px={'1.25rem'}
                  py={'0.5rem'}
                  data-testid="account-bill-apply-invoice-modal-box-7"
                >
                  {t('account_bill:confirm')}
                </Box>
              </Flex>
            </Button>
          </ModalFooter>
        </>
      ) : (
        <>
          <ModalBody data-testid="account-bill-apply-invoice-modal-modal-body-2">
            <Box
              fontWeight={500}
              fontSize={'1rem'}
              pb={'0.75rem'}
              data-testid="account-bill-apply-invoice-modal-box-8"
            >
              {t('account_bill:support_wallet_apply_invoice')}
            </Box>
            <TableContainer
              minH={'50vh'}
              data-testid="account-bill-apply-invoice-modal-table-container-1"
            >
              <Table data-testid="account-bill-apply-invoice-modal-table-1">
                <Thead data-testid="account-bill-apply-invoice-modal-thead-1">
                  <Tr data-testid="account-bill-apply-invoice-modal-tr-1">
                    <Th data-testid="account-bill-apply-invoice-modal-th-1">
                      <Checkbox
                        isChecked={
                          chosenBillDataList.length === billsList?.length && billsList?.length !== 0
                        }
                        onChange={(e) => {
                          !e.target.checked
                            ? setChosenBillDataList([])
                            : setChosenBillDataList(
                                billsList?.map((item) => ({
                                  _id: item._id,
                                  price: item.price
                                })) || []
                              );
                        }}
                        data-testid="account-bill-apply-invoice-modal-checkbox-1"
                      />
                    </Th>
                    <Th data-testid="account-bill-apply-invoice-modal-th-2">
                      {t('account_bill:type')}
                    </Th>
                    <Th data-testid="account-bill-apply-invoice-modal-th-3">
                      {t('account_bill:time')}
                    </Th>
                    <Th data-testid="account-bill-apply-invoice-modal-th-4">
                      {t('account:support_wallet_amount')}
                    </Th>
                  </Tr>
                </Thead>
                <Tbody fontSize={'0.875rem'} data-testid="account-bill-apply-invoice-modal-tbody-1">
                  {billsList?.map((item) => (
                    <Tr
                      cursor={'pointer'}
                      key={item._id}
                      onClick={(e: any) => {
                        if (e.target?.name && e.target.name === 'check') return;
                        handleSingleCheck(item);
                      }}
                      _hover={{
                        bg: 'blue.50'
                      }}
                      data-testid="account-bill-apply-invoice-modal-tr-2"
                    >
                      <Td data-testid="account-bill-apply-invoice-modal-td-1">
                        <Checkbox
                          name="check"
                          isChecked={chosenBillDataList.some((i) => i._id === item._id)}
                          data-testid="account-bill-apply-invoice-modal-check-el"
                        />
                      </Td>
                      <Td data-testid="account-bill-apply-invoice-modal-td-2">
                        {t(billTypeMap[item.type]?.label as any)}
                      </Td>
                      <Td data-testid="account-bill-apply-invoice-modal-td-3">
                        {item.createTime
                          ? dayjs(item.createTime).format('YYYY/MM/DD HH:mm:ss')
                          : '-'}
                      </Td>
                      <Td data-testid="account-bill-apply-invoice-modal-td-4">
                        {t('account:yuan', { amount: formatStorePrice2Read(item.price) })}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
              {!isLoading && billsList && billsList.length === 0 && (
                <Flex
                  mt={'20vh'}
                  flexDirection={'column'}
                  alignItems={'center'}
                  justifyContent={'center'}
                  data-testid="account-bill-apply-invoice-modal-flex-6"
                >
                  <MyIcon
                    name="empty"
                    w={'48px'}
                    h={'48px'}
                    color={'transparent'}
                    data-testid="account-bill-apply-invoice-modal-empty-icon"
                  />
                  <Box
                    mt={2}
                    color={'myGray.500'}
                    data-testid="account-bill-apply-invoice-modal-box-9"
                  >
                    {t('account_bill:no_invoice_record')}
                  </Box>
                </Flex>
              )}
            </TableContainer>
          </ModalBody>
          <ModalFooter data-testid="account-bill-apply-invoice-modal-modal-footer-2">
            <Button
              variant={'primary'}
              px="0"
              isDisabled={!chosenBillDataList.length}
              onClick={() => {
                let total = chosenBillDataList.reduce((acc, cur) => acc + Number(cur.price), 0);
                if (!total) return;
                setTotalPrice(total);
                onOpenSettleModal();
              }}
              data-testid="account-bill-apply-invoice-modal-btn-1"
            >
              <Flex alignItems={'center'} data-testid="account-bill-apply-invoice-modal-flex-7">
                <Box
                  px={'1.25rem'}
                  py={'0.5rem'}
                  data-testid="account-bill-apply-invoice-modal-box-10"
                >
                  {t('account_bill:confirm')}
                </Box>
              </Flex>
            </Button>
          </ModalFooter>
        </>
      )}
    </MyModal>
  );
};

export default ApplyInvoiceModal;
