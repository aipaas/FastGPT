import React from 'react';
import { ModalBody, Box, Flex, Input, ModalFooter, Button } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import type { OpenaiAccountType } from '@fastgpt/global/support/user/team/type';
import { useUserStore } from '@/web/support/user/useUserStore';
import { putUpdateTeam } from '@/web/support/user/team/api';

const OpenAIAccountModal = ({
  defaultData,
  onClose
}: {
  defaultData?: OpenaiAccountType;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { userInfo, initUserInfo } = useUserStore();
  const { register, handleSubmit } = useForm({
    defaultValues: defaultData
  });

  const { runAsync: onSubmit, loading } = useRequest(
    async (data: OpenaiAccountType) => {
      if (!userInfo?.team.teamId) return;
      return putUpdateTeam({
        openaiAccount: data
      });
    },
    {
      onSuccess: () => {
        initUserInfo();
        onClose();
      },
      successToast: t('common:update_success'),
      errorToast: t('common:update_failed')
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="common/openai"
      title={t('account_thirdParty:openai_account_configuration')}
      data-testid="account-third-party-open-aiaccount-modal-modal-1"
    >
      <ModalBody data-testid="account-third-party-open-aiaccount-modal-modal-body-1">
        <Box
          fontSize={'sm'}
          color={'myGray.500'}
          data-testid="account-third-party-open-aiaccount-modal-box-1"
        >
          {t('account_thirdParty:open_api_notice')}
        </Box>
        <Flex
          alignItems={'center'}
          mt={5}
          data-testid="account-third-party-open-aiaccount-modal-flex-1"
        >
          <Box flex={'0 0 65px'} data-testid="account-third-party-open-aiaccount-modal-box-2">
            API Key:
          </Box>
          <Input
            flex={1}
            {...register('key')}
            data-testid="account-third-party-open-aiaccount-modal-input-el-1"
          ></Input>
        </Flex>
        <Flex
          alignItems={'center'}
          mt={5}
          data-testid="account-third-party-open-aiaccount-modal-flex-2"
        >
          <Box flex={'0 0 65px'} data-testid="account-third-party-open-aiaccount-modal-box-3">
            BaseUrl:
          </Box>
          <Input
            flex={1}
            {...register('baseUrl')}
            placeholder={t('account_thirdParty:request_address_notice')}
            data-testid="account-third-party-open-aiaccount-modal-input-el-2"
          />
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="account-third-party-open-aiaccount-modal-modal-footer-1">
        <Button
          mr={3}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="account-third-party-open-aiaccount-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          onClick={handleSubmit(onSubmit)}
          data-testid="account-third-party-open-aiaccount-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default OpenAIAccountModal;
