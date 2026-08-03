import { ModalBody, Box, Input, Button, ModalFooter, Grid } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { updateCustomDomainVerifyFile } from '@/web/support/customDomain/api';
import { useForm } from 'react-hook-form';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

function domainVerifyModal({ onClose, domain }: { onClose: () => void; domain: string }) {
  const { t } = useTranslation();
  const { watch, handleSubmit, register } = useForm({
    defaultValues: {
      path: '',
      content: ''
    }
  });

  const path = watch('path');
  const content = watch('content');

  const { runAsync: updateVerifyFile, loading: isUpdating } = useRequest(
    updateCustomDomainVerifyFile,
    {
      manual: true,
      onSuccess: () => {
        onClose();
      },
      successToast: t('common:Success')
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      title={t('account:custom_domain.domain_verify')}
      minW="800px"
      data-testid="account-custom-domain-domain-verify-modal-modal-1"
    >
      <ModalBody data-testid="account-custom-domain-domain-verify-modal-modal-body-1">
        <Grid
          gridTemplateColumns="1fr 1fr"
          gap="16px"
          data-testid="account-custom-domain-domain-verify-modal-grid-1"
        >
          <Box data-testid="account-custom-domain-domain-verify-modal-box-1">
            <FormLabel
              required
              data-testid="account-custom-domain-domain-verify-modal-form-label-1"
            >
              {t('account:custom_domain.domain_verify.path')}
            </FormLabel>
            <Input
              {...register('path')}
              data-testid="account-custom-domain-domain-verify-modal-input-el-1"
            />
          </Box>
          <Box data-testid="account-custom-domain-domain-verify-modal-box-2">
            <FormLabel
              required
              data-testid="account-custom-domain-domain-verify-modal-form-label-2"
            >
              {t('account:custom_domain.domain_verify.content')}
            </FormLabel>
            <Input
              {...register('content')}
              data-testid="account-custom-domain-domain-verify-modal-input-el-2"
            />
          </Box>
        </Grid>
        <Box mt="2" data-testid="account-custom-domain-domain-verify-modal-box-3">
          {t('account:custom_domain.domain_verify.desc', { domain, path, content })}
        </Box>
      </ModalBody>
      <ModalFooter data-testid="account-custom-domain-domain-verify-modal-modal-footer-1">
        <Button
          onClick={handleSubmit(() => updateVerifyFile({ domain, path, content }))}
          data-testid="account-custom-domain-domain-verify-modal-submit-btn"
          isLoading={isUpdating}
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default domainVerifyModal;
