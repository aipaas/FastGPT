import React from 'react';
import { Flex, Box, Button, ModalBody, Input, Link } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { DingtalkAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { createShareChat, updateShareChat } from '@/web/support/outLink/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import BasicInfo from '../components/BasicInfo';
import { getDocPath } from '@/web/common/system/doc';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const DingTalkEditModal = ({
  appId,
  defaultData,
  onClose,
  onCreate,
  onEdit,
  isEdit = false
}: {
  appId: string;
  defaultData: OutLinkEditType<DingtalkAppType>;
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
    (e: Omit<OutLinkEditType<DingtalkAppType>, 'appId' | 'type'>) =>
      createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.dingtalk,
        app: {
          clientId: e?.app?.clientId?.trim() ?? '',
          clientSecret: e.app?.clientSecret?.trim() ?? ''
        }
      }),
    {
      errorToast: t('common:create_failed'),
      successToast: t('common:create_success'),
      onSuccess: onCreate
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest(
    (e) =>
      updateShareChat({
        ...e,
        app: {
          clientId: e?.app?.clientId?.trim() ?? '',
          clientSecret: e.app?.clientSecret?.trim() ?? ''
        }
      }),
    {
      errorToast: t('common:update_failed'),
      successToast: t('common:update_success'),
      onSuccess: onEdit
    }
  );

  const { feConfigs } = useSystemStore();

  return (
    <MyModal
      iconSrc="common/dingtalkFill"
      title={
        isEdit ? t('publish:dingtalk.edit_modal_title') : t('publish:dingtalk.create_modal_title')
      }
      minW={['auto', '60rem']}
      data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-modal-1"
    >
      <ModalBody
        display={'grid'}
        gridTemplateColumns={['1fr', '1fr 1fr']}
        fontSize={'14px'}
        p={0}
        data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-modal-body"
      >
        <Box
          p={8}
          h={['auto', '400px']}
          borderRight={'base'}
          data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-box-1"
        >
          <BasicInfo
            register={register}
            setValue={setValue}
            defaultData={defaultData}
            data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-basicinfo-"
          />
        </Box>
        <Flex
          p={8}
          h={['auto', '400px']}
          flexDirection="column"
          gap={6}
          data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-1"
        >
          <Flex
            alignItems="center"
            data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-2"
          >
            <Box
              color="myGray.600"
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-box-2"
            >
              {t('publish:dingtalk.api')}
            </Box>
            {feConfigs?.docUrl && (
              <Link
                href={getDocPath('/docs/use-cases/external-integration/dingtalk/')}
                target={'_blank'}
                ml={2}
                color={'primary.500'}
                fontSize={'sm'}
                data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-link-1"
              >
                <Flex
                  alignItems={'center'}
                  data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-3"
                >
                  <MyIcon
                    w={'17px'}
                    h={'17px'}
                    name="book"
                    mr="1"
                    data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-book-icon"
                  />
                  {t('common:read_doc')}
                </Flex>
              </Link>
            )}
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-4"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-form-label"
            >
              Client ID
            </FormLabel>
            <Input
              placeholder={'Client ID'}
              {...register('app.clientId', {
                required: true
              })}
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-input-el-1"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-5"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-form--2"
            >
              Client secret
            </FormLabel>
            <Input
              placeholder={'Client secret'}
              {...register('app.clientSecret', {
                required: true
              })}
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-input-el-2"
            />
          </Flex>
          <Box flex={1} data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-box-3"></Box>

          <Flex
            justifyContent={'end'}
            data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-flex-6"
          >
            <Button
              variant={'whiteBase'}
              mr={3}
              onClick={onClose}
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-close-btn"
            >
              {t('common:Close')}
            </Button>
            <Button
              isLoading={creating || updating}
              onClick={submitShareChat((data) =>
                isEdit ? onclickUpdate(data) : onclickCreate(data)
              )}
              data-testid="app-detail-publish-ding-talk-ding-talk-edit-modal-submit-sha"
            >
              {t('common:Confirm')}
            </Button>
          </Flex>
        </Flex>
      </ModalBody>
    </MyModal>
  );
};

export default DingTalkEditModal;
