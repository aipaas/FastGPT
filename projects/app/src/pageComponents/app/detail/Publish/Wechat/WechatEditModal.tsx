import React from 'react';
import { Box, Button, Flex, Grid, Input, ModalBody, ModalFooter } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { WechatAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { createShareChat, updateShareChat } from '@/web/support/outLink/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

const WechatEditModal = ({
  appId,
  defaultData,
  onClose,
  onCreate,
  onEdit,
  isEdit = false
}: {
  appId: string;
  defaultData: OutLinkEditType<WechatAppType>;
  onClose: () => void;
  onCreate: (shareId: string) => Promise<string | undefined>;
  onEdit: () => void;
  isEdit?: boolean;
}) => {
  const { t } = useTranslation();
  const { register, setValue, handleSubmit } = useForm({
    defaultValues: defaultData
  });

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    (e) =>
      createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.wechat
      }),
    {
      errorToast: t('common:create_failed'),
      successToast: t('common:create_success'),
      onSuccess: async (shareId) => {
        const _id = await onCreate(shareId);
        if (_id) setValue('_id', _id);
        onClose();
      }
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest((e) => updateShareChat(e), {
    errorToast: t('common:update_failed'),
    successToast: t('common:update_success'),
    onSuccess: () => {
      onEdit();
      onClose();
    }
  });

  return (
    <MyModal
      iconSrc="core/app/publish/wechat"
      title={isEdit ? t('publish:wechat.edit') : t('publish:wechat.create')}
      minW={['auto', '500px']}
      onClose={onClose}
      data-testid="app-detail-publish-wechat-wechat-edit-modal-modal-1"
    >
      <ModalBody
        fontSize={'14px'}
        p={8}
        data-testid="app-detail-publish-wechat-wechat-edit-modal-modal-body-1"
      >
        <Grid
          gridTemplateColumns={'1fr'}
          gap={4}
          data-testid="app-detail-publish-wechat-wechat-edit-modal-grid-1"
        >
          <Flex
            flexDir={'column'}
            gap={2}
            data-testid="app-detail-publish-wechat-wechat-edit-modal-flex-1"
          >
            <FormLabel
              required
              data-testid="app-detail-publish-wechat-wechat-edit-modal-form-label-1"
            >
              {t('common:Name')}
            </FormLabel>
            <Input
              placeholder={t('publish:wechat.name_placeholder')}
              maxLength={100}
              {...register('name', { required: t('common:name_is_empty') })}
              data-testid="app-detail-publish-wechat-wechat-edit-modal-input-el-1"
            />
          </Flex>

          <Flex
            flexDir={'column'}
            gap={2}
            data-testid="app-detail-publish-wechat-wechat-edit-modal-flex-2"
          >
            <FormLabel data-testid="app-detail-publish-wechat-wechat-edit-modal-form-label-2">
              {t('common:support.outlink.Max usage points')}
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.Max usage points tip')}
                data-testid="app-detail-publish-wechat-wechat-edit-modal-question-tip-1"
              />
            </FormLabel>
            <Input
              {...register('limit.maxUsagePoints', {
                min: -1,
                max: 10000000,
                valueAsNumber: true
              })}
              data-testid="app-detail-publish-wechat-wechat-edit-modal-input-el-2"
            />
          </Flex>
        </Grid>
      </ModalBody>
      <ModalFooter data-testid="app-detail-publish-wechat-wechat-edit-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="app-detail-publish-wechat-wechat-edit-modal-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          isLoading={creating || updating}
          onClick={handleSubmit((data) => (isEdit ? onclickUpdate(data) : onclickCreate(data)))}
          data-testid="app-detail-publish-wechat-wechat-edit-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default WechatEditModal;
