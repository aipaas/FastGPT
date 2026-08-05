import React from 'react';
import { Flex, Box, Button, ModalBody, Input, Link } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { FeishuAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { createShareChat, updateShareChat } from '@/web/support/outLink/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import BasicInfo from '../components/BasicInfo';
import { getDocPath } from '@/web/common/system/doc';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const FeiShuEditModal = ({
  appId,
  defaultData,
  onClose,
  onCreate,
  onEdit,
  isEdit = false
}: {
  appId: string;
  defaultData: OutLinkEditType<FeishuAppType>;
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
    (e: Omit<OutLinkEditType<FeishuAppType>, 'appId' | 'type'>) =>
      createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.feishu,
        app: {
          appId: e?.app?.appId?.trim() ?? '',
          appSecret: e.app?.appSecret?.trim() ?? '',
          encryptKey: e.app?.encryptKey?.trim()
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
          appId: e?.app?.appId?.trim() ?? '',
          appSecret: e.app?.appSecret?.trim() ?? '',
          encryptKey: e.app?.encryptKey?.trim()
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
      iconSrc="core/app/publish/lark"
      title={isEdit ? t('publish:edit_feishu_bot') : t('publish:new_feishu_bot')}
      minW={['auto', '60rem']}
      data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-modal-1"
    >
      <ModalBody
        display={'grid'}
        gridTemplateColumns={['1fr', '1fr 1fr']}
        fontSize={'14px'}
        p={0}
        data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-modal-body-1"
      >
        <Box
          p={8}
          h={['auto', '400px']}
          borderRight={'base'}
          data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-box-1"
        >
          <BasicInfo
            register={register}
            setValue={setValue}
            defaultData={defaultData}
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-basicinfo-el-1"
          />
        </Box>
        <Flex
          p={8}
          h={['auto', '400px']}
          flexDirection="column"
          gap={6}
          data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-1"
        >
          <Flex
            alignItems="center"
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-2"
          >
            <Box
              color="myGray.600"
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-box-2"
            >
              {t('publish:feishu_api')}
            </Box>
            {feConfigs?.docUrl && (
              <Link
                href={getDocPath('/docs/use-cases/external-integration/feishu/')}
                target={'_blank'}
                ml={2}
                color={'primary.500'}
                fontSize={'sm'}
                data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-link-1"
              >
                <Flex
                  alignItems={'center'}
                  data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-3"
                >
                  <MyIcon
                    w={'17px'}
                    h={'17px'}
                    name="book"
                    mr="1"
                    data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-book-icon"
                  />
                  {t('common:read_doc')}
                </Flex>
              </Link>
            )}
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-4"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-form-label-1"
            >
              App ID
            </FormLabel>
            <Input
              placeholder={t('common:core.module.http.AppId')}
              {...register('app.appId', {
                required: true
              })}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-input-el-1"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-5"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              required
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-form-label-2"
            >
              App secret
            </FormLabel>
            <Input
              placeholder={'App secret'}
              {...register('app.appSecret', {
                required: true
              })}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-input-el-2"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-6"
          >
            <FormLabel
              flex={'0 0 6.25rem'}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-form-label-3"
            >
              Encrypt key
            </FormLabel>
            <Input
              placeholder="Encrypt key"
              {...register('app.encryptKey')}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-input-el-3"
            />
          </Flex>

          <Box flex={1} data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-box-3"></Box>

          <Flex
            justifyContent={'end'}
            data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-flex-7"
          >
            <Button
              variant={'whiteBase'}
              mr={3}
              onClick={onClose}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-close-btn"
            >
              {t('common:Close')}
            </Button>
            <Button
              isLoading={creating || updating}
              onClick={submitShareChat((data) =>
                isEdit ? onclickUpdate(data) : onclickCreate(data)
              )}
              data-testid="app-detail-publish-fei-shu-fei-shu-edit-modal-submit-share-c"
            >
              {t('common:Confirm')}
            </Button>
          </Flex>
        </Flex>
      </ModalBody>
    </MyModal>
  );
};

export default FeiShuEditModal;
