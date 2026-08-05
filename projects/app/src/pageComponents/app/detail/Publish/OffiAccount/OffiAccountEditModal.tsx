import React from 'react';
import { Flex, Box, Button, ModalBody, Input, Link } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { OffiAccountAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { createShareChat, updateShareChat } from '@/web/support/outLink/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import BasicInfo from '../components/BasicInfo';
import { getDocPath } from '@/web/common/system/doc';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const OffiAccountEditModal = ({
  appId,
  defaultData,
  onClose,
  onCreate,
  onEdit,
  isEdit = false
}: {
  appId: string;
  defaultData: OutLinkEditType<OffiAccountAppType>;
  onClose: () => void;
  onCreate: (id: string) => void;
  onEdit: () => void;
  isEdit?: boolean;
}) => {
  const { t } = useTranslation();
  const {
    register,
    setValue,
    handleSubmit: submitShareChat
  } = useForm({
    defaultValues: defaultData
  });

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    (e: OutLinkEditType<OffiAccountAppType>) => {
      if (e?.app) {
        e.app.appId = e.app.appId?.trim();
        e.app.secret = e.app.secret?.trim();
        e.app.CallbackToken = e.app.CallbackToken?.trim();
        e.app.CallbackEncodingAesKey = e.app.CallbackEncodingAesKey?.trim();
      }
      return createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.officialAccount
      });
    },
    {
      errorToast: t('common:create_failed'),
      successToast: t('common:create_success'),
      onSuccess: onCreate
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest(
    (e) => {
      if (e?.app) {
        e.app.appId = e.app.appId?.trim();
        e.app.secret = e.app.secret?.trim();
        e.app.CallbackToken = e.app.CallbackToken?.trim();
        e.app.CallbackEncodingAesKey = e.app.CallbackEncodingAesKey?.trim();
      }
      return updateShareChat(e);
    },
    {
      errorToast: t('common:update_failed'),
      successToast: t('common:update_success'),
      onSuccess: onEdit
    }
  );

  const { feConfigs } = useSystemStore();

  return (
    <MyModal
      iconSrc="/imgs/modal/shareFill.svg"
      title={
        isEdit
          ? t('publish:official_account.edit_modal_title')
          : t('publish:official_account.create_modal_title')
      }
      minW={['auto', '60rem']}
      data-testid="app-detail-publish-offi-account-offi-account-edit-modal-moda"
    >
      <ModalBody
        display={'grid'}
        gridTemplateColumns={['1fr', '1fr 1fr']}
        fontSize={'14px'}
        p={0}
        data-testid="app-detail-publish-offi-account-offi-account-edit-modal-2"
      >
        <Box
          p={8}
          minH={['auto', '400px']}
          borderRight={'base'}
          data-testid="app-detail-publish-offi-account-offi-account-edit-modal-box-"
        >
          <BasicInfo
            register={register}
            setValue={setValue}
            defaultData={defaultData}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-basi"
          />
        </Box>
        <Flex
          p={8}
          minH={['auto', '400px']}
          flexDirection="column"
          gap={6}
          data-testid="app-detail-publish-offi-account-offi-account-edit-modal-flex"
        >
          <Flex
            alignItems="center"
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-9"
          >
            <Box
              color="myGray.600"
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-3"
            >
              {t('publish:official_account.params')}
            </Box>
            {feConfigs?.docUrl && (
              <Link
                href={getDocPath('/docs/use-cases/external-integration/official_account/')}
                target={'_blank'}
                ml={2}
                color={'primary.500'}
                fontSize={'sm'}
                data-testid="app-detail-publish-offi-account-offi-account-edit-modal-link"
              >
                <Flex
                  alignItems={'center'}
                  data-testid="app-detail-publish-offi-account-offi-account-edit-modal-10"
                >
                  <MyIcon
                    name="book"
                    w={'17px'}
                    h={'17px'}
                    mr="1"
                    data-testid="app-detail-publish-offi-account-offi-account-edit-modal-book"
                  />
                  {t('common:read_doc')}
                </Flex>
              </Link>
            )}
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-4"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-form"
            >
              App ID
            </FormLabel>
            <Input
              placeholder="App ID"
              {...register('app.appId', {
                required: true
              })}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-inpu"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-5"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-11"
            >
              Secret
            </FormLabel>
            <Input
              placeholder="Secret"
              {...register('app.secret', {
                required: true
              })}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-12"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-6"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-13"
            >
              Token
            </FormLabel>
            <Input
              placeholder="Token"
              {...register('app.CallbackToken', {
                required: true
              })}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-14"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-7"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-16"
            >
              AES Key
            </FormLabel>
            <Input
              placeholder="AES Key"
              {...register('app.CallbackEncodingAesKey')}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-17"
            />
          </Flex>

          <Box
            flex={1}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-15"
          ></Box>

          <Flex
            justifyContent={'end'}
            data-testid="app-detail-publish-offi-account-offi-account-edit-modal-8"
          >
            <Button
              variant={'whiteBase'}
              mr={3}
              onClick={onClose}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-clos"
            >
              {t('common:Close')}
            </Button>
            <Button
              isLoading={creating || updating}
              onClick={submitShareChat((data) =>
                isEdit ? onclickUpdate(data) : onclickCreate(data)
              )}
              data-testid="app-detail-publish-offi-account-offi-account-edit-modal-subm"
            >
              {t('common:Confirm')}
            </Button>
          </Flex>
        </Flex>
      </ModalBody>
    </MyModal>
  );
};

export default OffiAccountEditModal;
