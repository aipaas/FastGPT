import { Box, Button, Input, ModalBody, ModalFooter } from '@chakra-ui/react';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'next-i18next';

type FormType = {
  versionName: string;
  isPublish: boolean | undefined;
};

const SaveAndPublishModal = ({
  onClose,
  isLoading,
  onClickSave
}: {
  onClose: () => void;
  isLoading: boolean;
  onClickSave: (data: { isPublish: boolean; versionName: string }) => Promise<void>;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast({
    containerStyle: {
      mt: '60px',
      fontSize: 'sm'
    }
  });
  const { register, handleSubmit } = useForm<FormType>({
    defaultValues: {
      versionName: formatTime2YMDHMS(new Date()),
      isPublish: undefined
    }
  });

  return (
    <MyModal
      title={t('common:core.workflow.Save and publish')}
      iconSrc={'core/workflow/publish'}
      maxW={'400px'}
      isOpen
      onClose={onClose}
      data-testid="app-detail-workflow-components-flow-components-save-and-publ"
    >
      <ModalBody data-testid="app-detail-workflow-components-flow-components-save-and-2">
        <Box
          mb={2.5}
          color={'myGray.900'}
          fontSize={'14px'}
          fontWeight={'500'}
          data-testid="app-detail-workflow-components-flow-components-save-and-3"
        >
          {t('common:Name')}
        </Box>
        <Box mb={3} data-testid="app-detail-workflow-components-flow-components-save-and-4">
          <Input
            autoFocus
            placeholder={t('app:app.Version name')}
            bg={'myWhite.600'}
            {...register('versionName', {
              required: t('app:app.version_name_tips')
            })}
            data-testid="app-detail-workflow-components-flow-components-save-and-5"
          />
        </Box>
        <Box
          fontSize={'14px'}
          data-testid="app-detail-workflow-components-flow-components-save-and-6"
        >
          {t('app:app.version_publish_tips')}
        </Box>
      </ModalBody>
      <ModalFooter gap={3} data-testid="app-detail-workflow-components-flow-components-save-and-7">
        <Button
          onClick={() => {
            onClose();
          }}
          variant={'whiteBase'}
          data-testid="app-detail-workflow-components-flow-components-save-and-8"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={isLoading}
          onClick={handleSubmit(async (data) => {
            await onClickSave({ ...data, isPublish: true });
            toast({
              status: 'success',
              title: t('app:publish_success'),
              position: 'top-right',
              isClosable: true
            });
            onClose();
          })}
          data-testid="app-detail-workflow-components-flow-components-save-and-9"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default SaveAndPublishModal;
