import React, { useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MyModal from '@fastgpt/web/components/common/MyModal';
import {
  Box,
  Button,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  useDisclosure
} from '@chakra-ui/react';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { postCreateTeam, putUpdateTeam } from '@/web/support/user/team/api';
import { type CreateTeamProps } from '@fastgpt/global/support/user/team/controller';
import { DEFAULT_TEAM_AVATAR } from '@fastgpt/global/common/system/constants';
import Icon from '@fastgpt/web/components/common/Icon';
import dynamic from 'next/dynamic';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';
const UpdateContact = dynamic(() => import('@/components/support/user/inform/UpdateContactModal'));

export type EditTeamFormDataType = CreateTeamProps & {
  id?: string;
  notificationAccount?: string;
};

export const defaultForm = {
  name: '',
  avatar: DEFAULT_TEAM_AVATAR
};

function EditModal({
  defaultData = defaultForm,
  onClose,
  onSuccess
}: {
  defaultData?: EditTeamFormDataType;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();

  const { register, setValue, handleSubmit, watch } = useForm<CreateTeamProps>({
    defaultValues: defaultData
  });
  const avatar = watch('avatar');
  const notificationAccount = watch('notificationAccount');

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    async (data: CreateTeamProps) => {
      return postCreateTeam(data);
    },
    {
      onSuccess() {
        onSuccess();
        onClose();
      },
      successToast: t('common:create_success'),
      errorToast: t('common:create_failed')
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest(
    async (data: EditTeamFormDataType) => {
      if (!data.id) return Promise.resolve('');
      return putUpdateTeam({
        name: data.name,
        avatar: data.avatar
      });
    },
    {
      onSuccess() {
        onSuccess();
        onClose();
      },
      successToast: t('common:update_success'),
      errorToast: t('common:update_failed')
    }
  );

  const { isOpen: isOpenContact, onClose: onCloseContact, onOpen: onOpenContact } = useDisclosure();

  const afterUploadAvatar = useCallback(
    (avatar: string) => {
      setValue('avatar', avatar);
    },
    [setValue]
  );
  const { Component: AvatarUploader, handleFileSelectorOpen } = useUploadAvatar(
    getUploadAvatarPresignedUrl,
    {
      onSuccess: afterUploadAvatar
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="support/team/group"
      iconColor="primary.600"
      title={defaultData.id ? t('user:team.Update Team') : t('user:team.Create Team')}
      data-testid="account-team-edit-info-modal-modal-1"
    >
      <ModalBody data-testid="account-team-edit-info-modal-modal-body-1">
        <Box
          color={'myGray.800'}
          fontWeight={'bold'}
          data-testid="account-team-edit-info-modal-box-1"
        >
          {t('account_team:set_name_avatar')}
        </Box>
        <AvatarUploader data-testid="account-team-edit-info-modal-avatar-uploader-1" />
        <Flex mt={3} alignItems={'center'} data-testid="account-team-edit-info-modal-flex-1">
          <MyTooltip
            label={t('common:set_avatar_in_edit_modal')}
            data-testid="account-team-edit-info-modal-tooltip-1"
          >
            <Avatar
              flexShrink={0}
              src={avatar}
              w={['28px', '32px']}
              h={['28px', '32px']}
              cursor={'pointer'}
              borderRadius={'md'}
              onClick={handleFileSelectorOpen}
              data-testid="account-team-edit-info-modal-avatar-1"
            />
          </MyTooltip>
          <Input
            flex={1}
            ml={4}
            autoFocus
            bg={'myWhite.600'}
            maxLength={100}
            placeholder={t('user:team.Team Name')}
            {...register('name', {
              required: t('common:please_input_name')
            })}
            data-testid="account-team-edit-info-modal-input-el-1"
          />
        </Flex>
        <Box
          color={'myGray.800'}
          fontWeight={'bold'}
          mt={4}
          data-testid="account-team-edit-info-modal-box-2"
        >
          {t('account_team:notification_recieve')}
        </Box>
        <HStack
          w="full"
          justifyContent={'space-between'}
          data-testid="account-team-edit-info-modal-hstack-1"
        >
          {(() => {
            return notificationAccount ? (
              <Box width="full" data-testid="account-team-edit-info-modal-box-3">
                {notificationAccount}
              </Box>
            ) : (
              <HStack
                px="3"
                py="1"
                color="red.600"
                bgColor="red.50"
                borderRadius="md"
                fontSize={'sm'}
                width={'fit-content'}
                data-testid="account-team-edit-info-modal-hstack-2"
              >
                <Icon
                  name="common/info"
                  w="1rem"
                  data-testid="account-team-edit-info-modal-commoninfo-icon"
                />
                <Box width="fit-content" data-testid="account-team-edit-info-modal-box-4">
                  {t('account_team:please_bind_contact')}
                </Box>
              </HStack>
            );
          })()}
          <Button
            variant={'whiteBase'}
            leftIcon={
              <Icon
                name="common/setting"
                w="1rem"
                data-testid="account-team-edit-info-modal-commonsetting-icon"
              />
            }
            onClick={() => {
              onOpenContact();
            }}
            data-testid="account-team-edit-info-modal-btn-1"
          >
            {t('common:Setting')}
          </Button>
        </HStack>
      </ModalBody>

      <ModalFooter data-testid="account-team-edit-info-modal-modal-footer-1">
        {!!defaultData.id ? (
          <>
            <Box flex={1} data-testid="account-team-edit-info-modal-box-5" />
            <Button
              variant={'whiteBase'}
              mr={3}
              onClick={onClose}
              data-testid="account-team-edit-info-modal-close-btn"
            >
              {t('common:Close')}
            </Button>
            <Button
              isLoading={updating}
              onClick={handleSubmit((data) => onclickUpdate(data))}
              data-testid="account-team-edit-info-modal-submit-btn"
            >
              {t('common:confirm_update')}
            </Button>
          </>
        ) : (
          <Button
            w={'100%'}
            isLoading={creating}
            onClick={handleSubmit((data) => onclickCreate(data))}
            data-testid="account-team-edit-info-modal-submit-btn-1"
          >
            {t('common:comfirn_create')}
          </Button>
        )}
      </ModalFooter>
      {isOpenContact && (
        <UpdateContact
          onClose={onCloseContact}
          onSuccess={(val) => {
            setValue('notificationAccount', val);
          }}
          mode="notification_account"
          data-testid="account-team-edit-info-modal-updatecontact-el-1"
        />
      )}
    </MyModal>
  );
}

export default React.memo(EditModal);
