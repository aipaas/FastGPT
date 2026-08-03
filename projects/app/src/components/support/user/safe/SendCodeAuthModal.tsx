import { getCaptchaPic } from '@/web/support/user/api';
import { Button, Input, ModalBody, ModalFooter, Skeleton } from '@chakra-ui/react';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';

const SendCodeAuthModal = ({
  username,
  onClose,
  onSending,
  onSendCode
}: {
  username: string;
  onClose: () => void;

  onSending: boolean;
  onSendCode: (e: { username: string; captcha: string }) => Promise<void>;
}) => {
  const { t } = useTranslation();

  const { register, handleSubmit } = useForm({
    defaultValues: {
      code: ''
    }
  });

  const {
    data,
    loading,
    runAsync: getCaptcha
  } = useRequest(() => getCaptchaPic(username), { manual: false });

  const onSubmit = async ({ code }: { code: string }) => {
    await onSendCode({ username, captcha: code });
    onClose();
  };

  const onError = (err: any) => {
    console.log(err);
  };

  const handleEnterKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key.toLowerCase() !== 'enter') return;
    handleSubmit(onSubmit, onError)();
  };

  return (
    <MyModal isOpen={true} data-testid="support-user-safe-send-code-auth-modal-modal-1">
      <ModalBody pt={8} data-testid="support-user-safe-send-code-auth-modal-modal-body-1">
        <Skeleton
          minH="200px"
          isLoaded={!loading}
          fadeDuration={1}
          display={'flex'}
          justifyContent={'center'}
          my={1}
          data-testid="support-user-safe-send-code-auth-modal-skeleton-el-1"
        >
          <MyImage
            borderRadius={'md'}
            w={'100%'}
            h={'200px'}
            _hover={{ cursor: 'pointer' }}
            mb={8}
            onClick={getCaptcha}
            src={data?.captchaImage}
            alt=""
            data-testid="support-user-safe-send-code-auth-modal-image-1"
          />
        </Skeleton>

        <Input
          placeholder={t('common:support.user.captcha_placeholder')}
          {...register('code')}
          onKeyDown={handleEnterKeyDown}
          data-testid="support-user-safe-send-code-auth-modal-input-1"
        />
      </ModalBody>
      <ModalFooter gap={2} data-testid="support-user-safe-send-code-auth-modal-modal-footer-1">
        <Button
          isLoading={onSending}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="support-user-safe-send-code-auth-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={onSending}
          onClick={handleSubmit(onSubmit, onError)}
          data-testid="support-user-safe-send-code-auth-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default SendCodeAuthModal;
