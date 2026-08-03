import { Box, Button, Flex, Input, ModalBody, ModalFooter } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import React from 'react';
import { type ThirdPartyAccountType } from '../../../pages/account/thirdParty/index';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { useUserStore } from '@/web/support/user/useUserStore';
import { putUpdateTeam } from '@/web/support/user/team/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';

const WorkflowVariableModal = ({
  defaultData,
  onClose
}: {
  defaultData: ThirdPartyAccountType;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { userInfo, initUserInfo } = useUserStore();

  const { register, handleSubmit } = useForm({
    defaultValues: {
      value: '',
      key: defaultData.key || ''
    }
  });

  const { runAsync: onSubmit, loading } = useRequest(
    async (data: { key: string; value: string }) => {
      if (!userInfo?.team.teamId) return;

      await putUpdateTeam({
        externalWorkflowVariable: data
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
      title={t('account_thirdParty:modal_title', { name: defaultData.name })}
      iconSrc={'edit'}
      iconColor={'primary.600'}
      data-testid="account-third-party-workflow-variable-modal-modal-1"
    >
      <ModalBody w={'420px'} data-testid="account-third-party-workflow-variable-modal-modal-body-1">
        <Box
          fontSize={'14px'}
          color={'myGray.900'}
          data-testid="account-third-party-workflow-variable-modal-box-1"
        >
          {defaultData.intro}
        </Box>
        <Box
          h={'1px'}
          bg={'myGray.150'}
          my={4}
          data-testid="account-third-party-workflow-variable-modal-box-2"
        ></Box>
        <Flex
          alignItems={'center'}
          data-testid="account-third-party-workflow-variable-modal-flex-1"
        >
          <Box
            fontSize={'14px'}
            color={'myGray.900'}
            fontWeight={'medium'}
            data-testid="account-third-party-workflow-variable-modal-box-3"
          >
            {t('common:value')}
          </Box>
          <Input
            ml={8}
            bg={'myGray.50'}
            placeholder={t('account_thirdParty:value_placeholder')}
            flex={1}
            {...register('value')}
            data-testid="account-third-party-workflow-variable-modal-input-el-1"
          />
        </Flex>
        <Box
          mt={1}
          color={'myGray.500'}
          fontSize={'xs'}
          data-testid="account-third-party-workflow-variable-modal-box-4"
        >
          {t('account_thirdParty:value_not_return_tip')}
        </Box>
      </ModalBody>
      <ModalFooter data-testid="account-third-party-workflow-variable-modal-modal-footer-1">
        <Button
          mr={3}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="account-third-party-workflow-variable-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          onClick={handleSubmit(onSubmit)}
          data-testid="account-third-party-workflow-variable-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default React.memo(WorkflowVariableModal);
