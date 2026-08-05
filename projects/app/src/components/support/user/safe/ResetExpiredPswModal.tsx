import React from 'react';
import { ModalBody, Box, Flex, Input, ModalFooter, Button, HStack } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { resetPassword, getCheckPswExpired } from '@/web/support/user/api';
import { checkPasswordRule } from '@fastgpt/global/common/string/password';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useUserStore } from '@/web/support/user/useUserStore';
import Icon from '@fastgpt/web/components/common/Icon';

type FormType = {
  newPsw: string;
  confirmPsw: string;
};

const ResetPswModal = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { userInfo } = useUserStore();

  const { register, handleSubmit, getValues } = useForm<FormType>({
    defaultValues: {
      newPsw: '',
      confirmPsw: ''
    }
  });

  const {
    data: passwordExpired = false,
    runAsync,
    loading: isFetching
  } = useRequest(
    async () => {
      if (!userInfo?._id) {
        return false;
      }
      return getCheckPswExpired();
    },
    {
      manual: false,
      refreshDeps: [userInfo?._id]
    }
  );

  const { runAsync: onSubmit, loading: isSubmitting } = useRequest(resetPassword, {
    onSuccess() {
      runAsync();
    },
    successToast: t('common:user.Update password successful'),
    errorToast: t('common:user.Update password failed')
  });

  const onSubmitErr = (err: Record<string, any>) => {
    const val = Object.values(err)[0];
    if (!val) return;
    if (val.message) {
      toast({
        status: 'warning',
        title: val.message,
        duration: 3000,
        isClosable: true
      });
    }
  };

  return passwordExpired ? (
    <MyModal
      isOpen
      iconSrc="/imgs/modal/password.svg"
      title={t('common:user.reset_password')}
      data-testid="support-user-safe-reset-expired-psw-modal-modal-1"
    >
      <ModalBody data-testid="support-user-safe-reset-expired-psw-modal-modal-body-1">
        <HStack
          p="3"
          color="primary.600"
          bgColor="primary.50"
          borderRadius="md"
          data-testid="support-user-safe-reset-expired-psw-modal-hstack-1"
        >
          <Icon
            name="common/info"
            w="1rem"
            data-testid="support-user-safe-reset-expired-psw-modal-commoninfo-icon"
          />
          <Box fontSize={'xs'} data-testid="support-user-safe-reset-expired-psw-modal-box-1">
            {t('common:user.reset_password_tip')}
          </Box>
        </HStack>
        <Flex
          alignItems={'center'}
          mt={5}
          data-testid="support-user-safe-reset-expired-psw-modal-flex-1"
        >
          <Box
            flex={'0 0 70px'}
            fontSize={'sm'}
            data-testid="support-user-safe-reset-expired-psw-modal-box-2"
          >
            {t('common:user.new_password') + ':'}
          </Box>
          <Input
            flex={1}
            type={'password'}
            placeholder={t('common:user.password_tip')}
            {...register('newPsw', {
              required: true,
              validate: (val) => {
                if (!checkPasswordRule(val)) {
                  return t('common:user.password_tip');
                }
                return true;
              }
            })}
            data-testid="support-user-safe-reset-expired-psw-modal-input-el-1"
          ></Input>
        </Flex>
        <Flex
          alignItems={'center'}
          mt={5}
          data-testid="support-user-safe-reset-expired-psw-modal-flex-2"
        >
          <Box
            flex={'0 0 70px'}
            fontSize={'sm'}
            data-testid="support-user-safe-reset-expired-psw-modal-box-3"
          >
            {t('common:user.confirm_password') + ':'}
          </Box>
          <Input
            flex={1}
            type={'password'}
            placeholder={t('common:user.confirm_password')}
            {...register('confirmPsw', {
              required: true,
              validate: (val) => (getValues('newPsw') === val ? true : t('user:password.not_match'))
            })}
            data-testid="support-user-safe-reset-expired-psw-modal-input-el-2"
          ></Input>
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="support-user-safe-reset-expired-psw-modal-modal-footer-1">
        <Button
          isLoading={isSubmitting || isFetching}
          onClick={handleSubmit((data) => onSubmit(data.newPsw), onSubmitErr)}
          data-testid="support-user-safe-reset-expired-psw-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  ) : null;
};

export default React.memo(ResetPswModal);
