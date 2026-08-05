import React from 'react';
import {
  ModalBody,
  Box,
  Flex,
  Input,
  ModalFooter,
  Button,
  UnorderedList,
  ListItem
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { updatePasswordByOld } from '@/web/support/user/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { checkPasswordRule } from '@fastgpt/global/common/string/password';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

type FormType = {
  oldPsw: string;
  newPsw: string;
  confirmPsw: string;
};

const UpdatePswModal = ({ onClose }: { onClose: () => void }) => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();

  // 根据语言设置不同的标签宽度
  const labelWidth = i18n.language === 'en' ? '120px' : '70px';

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors }
  } = useForm<FormType>({
    defaultValues: {
      oldPsw: '',
      newPsw: '',
      confirmPsw: ''
    }
  });

  const { runAsync: onSubmit, loading: isLoading } = useRequest(updatePasswordByOld, {
    onSuccess() {
      onClose();
    },
    successToast: t('account_info:password_update_success'),
    errorToast: t('account_info:password_update_error')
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
  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="/imgs/modal/password.svg"
      width={'500px'}
      title={t('account_info:update_password')}
      data-testid="account-info-update-psw-modal-modal-1"
    >
      <ModalBody data-testid="account-info-update-psw-modal-modal-body-1">
        <Flex alignItems={'center'} data-testid="account-info-update-psw-modal-flex-1">
          <Box
            flex={`0 0 ${labelWidth}`}
            mr={3}
            fontSize={'sm'}
            minWidth="70px"
            data-testid="account-info-update-psw-modal-box-1"
          >
            {t('account_info:old_password') + ':'}
          </Box>
          <Input
            flex={1}
            type={'password'}
            {...register('oldPsw', { required: true })}
            data-testid="account-info-update-psw-modal-input-el-1"
          ></Input>
        </Flex>
        <Flex alignItems={'center'} mt={5} data-testid="account-info-update-psw-modal-flex-2">
          <Box
            flex={`0 0 ${labelWidth}`}
            mr={3}
            fontSize={'sm'}
            minWidth="70px"
            data-testid="account-info-update-psw-modal-box-2"
          >
            {t('account_info:new_password') + ':'}
          </Box>
          <MyTooltip
            shouldWrapChildren={false}
            label={
              <UnorderedList data-testid="account-info-update-psw-modal-unorderedlist-list-1">
                <ListItem data-testid="account-info-update-psw-modal-listitem-list-1">
                  {t('account_info:password_min_length')}
                </ListItem>
                <ListItem data-testid="account-info-update-psw-modal-listitem-list-2">
                  {t('account_info:password_requirement')}
                </ListItem>
              </UnorderedList>
            }
            data-testid="account-info-update-psw-modal-tooltip-1"
          >
            <Input
              flex={1}
              isInvalid={!!errors.newPsw}
              type={'password'}
              {...register('newPsw', {
                required: true,
                validate: (val) => {
                  if (!checkPasswordRule(val)) {
                    return t('login:password_tip');
                  }
                  return true;
                }
              })}
              data-testid="account-info-update-psw-modal-input-el-2"
            ></Input>
          </MyTooltip>
        </Flex>
        <Flex alignItems={'center'} mt={5} data-testid="account-info-update-psw-modal-flex-3">
          <Box
            flex={`0 0 ${labelWidth}`}
            mr={3}
            fontSize={'sm'}
            minWidth="70px"
            data-testid="account-info-update-psw-modal-box-3"
          >
            {t('account_info:confirm_password') + ':'}
          </Box>
          <Input
            flex={1}
            type={'password'}
            {...register('confirmPsw', {
              required: true,
              validate: (val) => (getValues('newPsw') === val ? true : t('user:password.not_match'))
            })}
            data-testid="account-info-update-psw-modal-input-el-3"
          ></Input>
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="account-info-update-psw-modal-modal-footer-1">
        <Button
          mr={3}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="account-info-update-psw-modal-close-btn"
        >
          {t('account_info:cancel')}
        </Button>
        <Button
          isLoading={isLoading}
          onClick={handleSubmit((data) => onSubmit(data))}
          data-testid="account-info-update-psw-modal-submit-btn"
        >
          {t('account_info:confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default UpdatePswModal;
