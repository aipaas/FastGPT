import { postCreateInvitationLink } from '@/web/support/user/team/api';
import {
  Box,
  Button,
  Grid,
  Radio,
  RadioGroup,
  Input,
  ModalBody,
  ModalCloseButton,
  ModalFooter,
  HStack
} from '@chakra-ui/react';
import {
  type InvitationLinkCreateType,
  type InvitationLinkExpiresType
} from '@fastgpt/service/support/user/team/invitationLink/type';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';

function CreateInvitationModal({
  onSuccess,
  onClose
}: {
  onSuccess: (linkId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const expiresOptions: Array<{ label: string; value: InvitationLinkExpiresType }> = [
    { label: t('account_team:30mins'), value: '30m' }, // 30 mins
    { label: t('account_team:7days'), value: '7d' }, // 7 days
    { label: t('account_team:1year'), value: '1y' } // 1 year
  ];

  const { register, handleSubmit, watch, setValue } = useForm<InvitationLinkCreateType>({
    defaultValues: {
      description: '',
      expires: expiresOptions[1].value,
      usedTimesLimit: 1
    }
  });

  const expires = watch('expires');
  const usedTimesLimit = watch('usedTimesLimit');

  const { runAsync: createInvitationLink, loading } = useRequest(postCreateInvitationLink, {
    manual: true,
    errorToast: t('common:create_failed'),
    onSuccess: (data) => {
      onSuccess(data);
      onClose();
    }
  });

  return (
    <MyModal
      isOpen
      iconSrc="common/addLight"
      iconColor="primary.500"
      title={
        <Box data-testid="account-team-invite-create-invitation-modal-box-1">
          {t('account_team:create_invitation_link')}
        </Box>
      }
      data-testid="account-team-invite-create-invitation-modal-modal-1"
    >
      <ModalCloseButton
        onClick={() => onClose()}
        data-testid="account-team-invite-create-invitation-modal-modal-close-btn-"
      />
      <ModalBody data-testid="account-team-invite-create-invitation-modal-modal-body-1">
        <Grid
          gap={6}
          templateColumns="max-content 1fr"
          alignItems="center"
          data-testid="account-team-invite-create-invitation-modal-grid-1"
        >
          <>
            <FormLabel
              required={true}
              data-testid="account-team-invite-create-invitation-modal-form-label-1"
            >
              {t('account_team:invitation_link_description')}
            </FormLabel>
            <Input
              {...register('description', { required: true })}
              data-testid="account-team-invite-create-invitation-modal-input-el-1"
            />
          </>

          <>
            <FormLabel
              required={true}
              data-testid="account-team-invite-create-invitation-modal-form-label-2"
            >
              {t('account_team:expires')}
            </FormLabel>
            <MySelect
              list={expiresOptions}
              value={expires}
              onChange={(val) => setValue('expires', val)}
              minW="120px"
              data-testid="account-team-invite-create-invitation-modal-select-1"
            />
          </>

          <>
            <FormLabel
              required={true}
              data-testid="account-team-invite-create-invitation-modal-form-label-3"
            >
              {t('account_team:used_times_limit')}
            </FormLabel>
            <RadioGroup
              onChange={(val: '1' | '-1') => setValue('usedTimesLimit', Number(val) as 1 | -1)}
              value={String(usedTimesLimit)}
              data-testid="account-team-invite-create-invitation-modal-radiogroup-group"
            >
              <HStack gap={6} data-testid="account-team-invite-create-invitation-modal-hstack-1">
                <Radio
                  value="1"
                  data-testid="account-team-invite-create-invitation-modal-radio-radio-1"
                >
                  {t('account_team:1person')}
                </Radio>
                <Radio
                  value="-1"
                  data-testid="account-team-invite-create-invitation-modal-radio-radio-2"
                >
                  {t('account_team:unlimited')}
                </Radio>
              </HStack>
            </RadioGroup>
          </>
        </Grid>
      </ModalBody>
      <ModalFooter data-testid="account-team-invite-create-invitation-modal-modal-footer-1">
        <Button
          isLoading={loading}
          onClick={() => onClose()}
          variant="outline"
          data-testid="account-team-invite-create-invitation-modal-btn-1"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          onClick={handleSubmit(createInvitationLink)}
          ml="4"
          data-testid="account-team-invite-create-invitation-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default CreateInvitationModal;
