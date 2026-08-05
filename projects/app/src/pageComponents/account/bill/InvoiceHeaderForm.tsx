import Divider from '@/pageComponents/app/detail/WorkflowComponents/Flow/components/Divider';
import { getTeamInvoiceHeader, updateTeamInvoiceHeader } from '@/web/support/user/team/api';
import {
  Box,
  Button,
  Flex,
  HStack,
  Input,
  type InputProps,
  Radio,
  RadioGroup
} from '@chakra-ui/react';
import { type TeamInvoiceHeaderType } from '@fastgpt/global/support/user/team/type';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { type UseFormReturn, useForm } from 'react-hook-form';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

export const InvoiceHeaderSingleForm = ({
  inputForm,
  required = false
}: {
  inputForm: UseFormReturn<TeamInvoiceHeaderType, any>;
  required?: boolean;
}) => {
  const { t } = useTranslation();

  const { watch, register } = inputForm;
  const needSpecialInvoice = watch('needSpecialInvoice');

  const styles: InputProps = {
    bg: 'myGray.50',
    w: '21.25rem'
  };

  return (
    <>
      <Flex
        w={['auto', '36rem']}
        flexDir={'column'}
        gap={'1rem'}
        fontWeight={'500'}
        color={'myGray.900'}
        fontSize={'14px'}
        data-testid="account-bill-invoice-header-form-flex-1"
      >
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-2"
        >
          <FormLabel
            required={required}
            data-testid="account-bill-invoice-header-form-form-label-1"
          >
            {t('account_bill:organization_name')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:organization_name')}
            {...register('teamName', { required })}
            data-testid="account-bill-invoice-header-form-input-el-1"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-3"
        >
          <FormLabel
            required={required}
            data-testid="account-bill-invoice-header-form-form-label-2"
          >
            {t('account_bill:unit_code')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:unit_code')}
            {...register('unifiedCreditCode', {
              required
            })}
            data-testid="account-bill-invoice-header-form-input-el-2"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-4"
        >
          <FormLabel
            required={!!needSpecialInvoice && required}
            data-testid="account-bill-invoice-header-form-form-label-3"
          >
            {t('account_bill:company_address')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:company_address')}
            {...register('companyAddress', { required: !!needSpecialInvoice && required })}
            data-testid="account-bill-invoice-header-form-input-el-3"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-5"
        >
          <FormLabel
            required={!!needSpecialInvoice && required}
            data-testid="account-bill-invoice-header-form-form-label-4"
          >
            {t('account_bill:company_phone')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:company_phone')}
            {...register('companyPhone', { required: !!needSpecialInvoice && required })}
            data-testid="account-bill-invoice-header-form-input-el-4"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-6"
        >
          <FormLabel
            required={!!needSpecialInvoice && required}
            data-testid="account-bill-invoice-header-form-form-label-5"
          >
            {t('account_bill:bank_name')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:bank_name')}
            {...register('bankName', { required: !!needSpecialInvoice && required })}
            data-testid="account-bill-invoice-header-form-input-el-5"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-7"
        >
          <FormLabel
            required={!!needSpecialInvoice && required}
            data-testid="account-bill-invoice-header-form-form-label-6"
          >
            {t('account_bill:bank_account')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:bank_account')}
            {...register('bankAccount', { required: !!needSpecialInvoice && required })}
            data-testid="account-bill-invoice-header-form-input-el-6"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-8"
        >
          <FormLabel
            required={required}
            data-testid="account-bill-invoice-header-form-form-label-7"
          >
            {t('account_bill:need_special_invoice')}
          </FormLabel>
          {/* @ts-ignore */}
          <RadioGroup
            value={`${needSpecialInvoice}`}
            onChange={(e) => {
              inputForm.setValue('needSpecialInvoice', e === 'true');
            }}
            w={'21.25rem'}
            data-testid="account-bill-invoice-header-form-radiogroup-group-1"
          >
            <HStack h={'2rem'} data-testid="account-bill-invoice-header-form-hstack-1">
              <Radio
                value="true"
                pr={'1rem'}
                data-testid="account-bill-invoice-header-form-radio-radio-1"
              >
                <Box fontSize={'14px'} data-testid="account-bill-invoice-header-form-box-1">
                  {t('account:yes')}
                </Box>
              </Radio>
              <Radio value="false" data-testid="account-bill-invoice-header-form-radio-radio-2">
                <Box fontSize={'14px'} data-testid="account-bill-invoice-header-form-box-2">
                  {t('account:no')}
                </Box>
              </Radio>
            </HStack>
          </RadioGroup>
        </Flex>
        <Box w={'100%'} data-testid="account-bill-invoice-header-form-box-3">
          <Divider
            showBorderBottom={false}
            data-testid="account-bill-invoice-header-form-divider-1"
          />
        </Box>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-9"
        >
          <FormLabel
            required={required}
            data-testid="account-bill-invoice-header-form-form-label-8"
          >
            {t('account_bill:contact_phone')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:contact_phone')}
            {...register('contactPhone', {
              required,
              pattern: {
                value: /^[1]{1}[0-9]{10}$/,
                message: t('account_bill:contact_phone_void')
              }
            })}
            data-testid="account-bill-invoice-header-form-input-el-7"
          />
        </Flex>
        <Flex
          justify={'space-between'}
          alignItems={['flex-start', 'center']}
          flexDir={['column', 'row']}
          data-testid="account-bill-invoice-header-form-flex-10"
        >
          <FormLabel
            required={required}
            data-testid="account-bill-invoice-header-form-form-label-9"
          >
            {t('account_bill:email_address')}
          </FormLabel>
          <Input
            {...styles}
            placeholder={t('account_bill:email_address')}
            {...register('emailAddress', {
              required,
              pattern: {
                value: /(^[A-Za-z0-9]+([_\.][A-Za-z0-9]+)*@([A-Za-z0-9\-]+\.)+[A-Za-z]{2,6}$)/,
                message: t('user:password.email_phone_error')
              }
            })}
            data-testid="account-bill-invoice-header-form-input-el-8"
          />
        </Flex>
      </Flex>
    </>
  );
};

const InvoiceHeaderForm = () => {
  const inputForm = useForm<TeamInvoiceHeaderType>({
    defaultValues: {
      teamName: '',
      unifiedCreditCode: '',
      companyAddress: '',
      companyPhone: '',
      bankName: '',
      bankAccount: '',
      needSpecialInvoice: false,
      emailAddress: '',
      contactPhone: ''
    }
  });

  const { loading: isLoading } = useRequest(() => getTeamInvoiceHeader(), {
    manual: false,
    onSuccess: (data) => {
      console.log(data, '--');
      inputForm.reset(data);
    }
  });

  const { t } = useTranslation();

  const { loading: isSubmitting, runAsync: onUpdateHeader } = useRequest(
    (data: TeamInvoiceHeaderType) => updateTeamInvoiceHeader(data),
    {
      manual: true,
      successToast: t('account_bill:save_success'),
      errorToast: t('account_bill:save_failed')
    }
  );

  return (
    <>
      <MyBox
        isLoading={isLoading}
        pt={'1rem'}
        data-testid="account-bill-invoice-header-form-box-1-1"
      >
        <Flex
          w={'100%'}
          overflow={'auto'}
          justify={'center'}
          flexDir={'column'}
          align={'center'}
          data-testid="account-bill-invoice-header-form-flex-11"
        >
          <InvoiceHeaderSingleForm
            inputForm={inputForm}
            data-testid="account-bill-invoice-header-form-invoiceheadersingleform-for"
          />
          <Flex
            w={'100%'}
            justify={'center'}
            mt={'3rem'}
            data-testid="account-bill-invoice-header-form-flex-12"
          >
            <Button
              variant={'primary'}
              px="0"
              onClick={inputForm.handleSubmit(onUpdateHeader)}
              isLoading={isSubmitting}
              data-testid="account-bill-invoice-header-form-input-form-btn"
            >
              <Flex
                alignItems={'center'}
                px={'20px'}
                data-testid="account-bill-invoice-header-form-flex-13"
              >
                <Box
                  px={'1.25rem'}
                  py={'0.5rem'}
                  data-testid="account-bill-invoice-header-form-box-4"
                >
                  {t('account_bill:save')}
                </Box>
              </Flex>
            </Button>
          </Flex>
        </Flex>
      </MyBox>
    </>
  );
};

export default InvoiceHeaderForm;
