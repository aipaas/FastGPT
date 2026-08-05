import React, { useCallback } from 'react';
import { ModalFooter, ModalBody, Input, Button, Box, Textarea, HStack } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal/index';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useForm } from 'react-hook-form';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';

export type EditResourceInfoFormType = {
  id: string;
  name: string;
  avatar?: string;
  intro?: string;
};

const EditResourceModal = ({
  onClose,
  onEdit,
  title,
  ...defaultForm
}: EditResourceInfoFormType & {
  title: string;
  onClose: () => void;
  onEdit: (data: EditResourceInfoFormType) => any;
}) => {
  const { t } = useTranslation();
  const { register, watch, setValue, handleSubmit } = useForm<EditResourceInfoFormType>({
    defaultValues: defaultForm
  });
  const avatar = watch('avatar');

  const { runAsync: onSave, loading } = useRequest(
    (data: EditResourceInfoFormType) => onEdit(data),
    {
      onSuccess: (res) => {
        onClose();
      }
    }
  );

  const afterUploadAvatar = useCallback(
    (avatar: string) => {
      setValue('avatar', avatar);
    },
    [setValue]
  );
  const { Component: AvatarUploader, handleFileSelectorOpen: handleAvatarSelectorOpen } =
    useUploadAvatar(getUploadAvatarPresignedUrl, { onSuccess: afterUploadAvatar });

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc={avatar}
      title={title}
      data-testid="common-modal-edit-resource-modal-modal-1"
    >
      <ModalBody data-testid="common-modal-edit-resource-modal-modal-body-1">
        <Box data-testid="common-modal-edit-resource-modal-box-1">
          <FormLabel mb={1} data-testid="common-modal-edit-resource-modal-form-label-1">
            {t('common:core.app.Name and avatar')}
          </FormLabel>
          <HStack spacing={4} data-testid="common-modal-edit-resource-modal-hstack-1">
            <MyTooltip
              label={t('common:set_avatar')}
              data-testid="common-modal-edit-resource-modal-tooltip-1"
            >
              <Avatar
                flex={'0 0 2rem'}
                src={avatar}
                w={'2rem'}
                h={'2rem'}
                cursor={'pointer'}
                borderRadius={'sm'}
                onClick={handleAvatarSelectorOpen}
                data-testid="common-modal-edit-resource-modal-avatar-1"
              />
            </MyTooltip>
            <Input
              {...register('name', { required: true })}
              bg={'myGray.50'}
              autoFocus
              maxLength={100}
              data-testid="common-modal-edit-resource-modal-input-el-1"
            />
          </HStack>
        </Box>
        <Box mt={4} data-testid="common-modal-edit-resource-modal-box-2">
          <FormLabel mb={1} data-testid="common-modal-edit-resource-modal-form-label-2">
            {t('common:Intro')}
          </FormLabel>
          <Textarea
            {...register('intro')}
            bg={'myGray.50'}
            maxLength={200}
            data-testid="common-modal-edit-resource-modal-textarea-el-1"
          />
        </Box>
      </ModalBody>
      <ModalFooter data-testid="common-modal-edit-resource-modal-modal-footer-1">
        <Button
          isLoading={loading}
          onClick={handleSubmit(onSave)}
          px={6}
          data-testid="common-modal-edit-resource-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>

      <AvatarUploader data-testid="common-modal-edit-resource-modal-avatar-uploader-1" />
    </MyModal>
  );
};

export default EditResourceModal;
