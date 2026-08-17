import React, { useMemo } from 'react';
import {
  Flex,
  Box,
  Button,
  ModalBody,
  Input,
  Link,
  ModalFooter,
  Grid,
  HStack
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { WecomAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { useTranslation } from 'next-i18next';
import { useForm, useWatch } from 'react-hook-form';
import { createShareChat, updateShareChat } from '@/web/support/outLink/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import DateTimePicker from '@fastgpt/web/components/common/DateTimePicker';
import MyRadio from '@/components/common/MyRadio';

const WecomEditModal = ({
  appId,
  defaultData,
  onClose,
  onCreate,
  onEdit,
  isEdit = false
}: {
  appId: string;
  defaultData: OutLinkEditType<WecomAppType>;
  onClose: () => void;
  onCreate: (shareId: string) => Promise<string | undefined>;
  onEdit: () => void;
  isEdit?: boolean;
}) => {
  const { t } = useTranslation();
  const {
    register,
    setValue,
    handleSubmit: submitShareChat,
    control
  } = useForm({
    defaultValues: defaultData,
    shouldFocusError: false
  });

  const mode = useWatch({ control, name: 'app.mode' }) || 'webhook';

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    (e) =>
      createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.wecom
      }),
    {
      errorToast: t('common:create_failed'),
      successToast: t('common:create_success'),
      onSuccess: onCreate
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest((e) => updateShareChat(e), {
    errorToast: t('common:update_failed'),
    successToast: t('common:update_success'),
    onSuccess: onEdit
  });

  const isEditMode = isEdit;
  const isWebsocketMode = mode === 'websocket';

  const { feConfigs } = useSystemStore();

  const modeList = useMemo(
    () => [
      {
        title: <Box fontWeight="600">{t('publish:wecom.connection_mode.websocket')}</Box>,
        desc: t('publish:wecom.connection_mode.websocket_desc'),
        value: 'websocket'
      },
      {
        title: <Box fontWeight="600">{t('publish:wecom.connection_mode.webhook')}</Box>,
        desc: t('publish:wecom.connection_mode.webhook_desc'),
        value: 'webhook'
      }
    ],
    [t]
  );

  const isSubmitting = creating || updating;

  const onSubmitStep = submitShareChat((data) => {
    // 提交开始时移除焦点，避免按钮进入 loading/disabled 后焦点被浏览器恢复到输入框
    (document.activeElement as HTMLElement | null)?.blur?.();

    const submitAction = isEditMode ? onclickUpdate(data) : onclickCreate(data);
    return submitAction.then(() => {
      onClose();
    });
  });

  return (
    <MyModal
      iconSrc="core/app/publish/wecom"
      title={
        isEditMode ? t('publish:wecom.edit_modal_title') : t('publish:wecom.create_modal_title')
      }
      minW={['auto', '60rem']}
      onClose={onClose}
      data-testid="app-detail-publish-wecom-wecom-edit-modal-modal-1"
    >
      <ModalBody
        flex={'1 1 auto'}
        minH={0}
        overflowY={'auto'}
        fontSize={'14px'}
        px={6}
        py={3}
        data-testid="app-detail-publish-wecom-wecom-edit-modal-modal-body-1"
      >
        <Grid
          gridTemplateColumns={['1fr', 'minmax(0, 0.8fr) minmax(0, 1.2fr)']}
          gap={5}
          data-testid="app-detail-publish-wecom-wecom-edit-modal-grid-1"
        >
          {/* 左栏：基本信息 */}
          <Flex
            flexDir={'column'}
            gap="3"
            borderRight={['none', 'base']}
            pr={[0, 5]}
            data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-1"
          >
            <Box
              color="myGray.900"
              fontWeight={'600'}
              data-testid="app-detail-publish-wecom-wecom-edit-modal-box-1"
            >
              {t('publish:basic_info')}
            </Box>
            <Flex
              flexDir={'column'}
              gap="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-2"
            >
              <FormLabel
                required
                data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-1"
              >
                {t('common:Name')}
              </FormLabel>
              <Input
                placeholder={t('publish:publish_name')}
                maxLength={100}
                disabled={isSubmitting}
                {...register('name', {
                  required: t('common:name_is_empty')
                })}
                data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-1"
              />
            </Flex>
            <Flex
              flexDir={'column'}
              gap="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-3"
            >
              <FormLabel data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-2">
                QPM
                <QuestionTip
                  ml={1}
                  label={t('publish:qpm_tips')}
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-question-tip-1"
                ></QuestionTip>
              </FormLabel>
              <Input
                max={1000}
                disabled={isSubmitting}
                {...register('limit.QPM', {
                  min: 0,
                  max: 1000,
                  valueAsNumber: true,
                  required: t('publish:qpm_is_empty')
                })}
                data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-2"
              />
            </Flex>
            <Flex
              flexDir={'column'}
              gap="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-4"
            >
              <FormLabel data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-3">
                {t('common:support.outlink.Max usage points')}
                <QuestionTip
                  ml={1}
                  label={t('common:support.outlink.Max usage points tip')}
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-question-tip-2"
                ></QuestionTip>
              </FormLabel>
              <Input
                disabled={isSubmitting}
                {...register('limit.maxUsagePoints', {
                  min: -1,
                  max: 10000000,
                  valueAsNumber: true,
                  required: true
                })}
                data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-3"
              />
            </Flex>
            <Flex
              flexDir={'column'}
              gap="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-5"
            >
              <FormLabel data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-4">
                {t('common:expired_time')}
              </FormLabel>
              <DateTimePicker
                value={
                  defaultData.limit?.expiredTime ? new Date(defaultData.limit.expiredTime) : null
                }
                disabled={isSubmitting}
                onChange={(date) => {
                  setValue('limit.expiredTime', date || undefined);
                }}
                data-testid="app-detail-publish-wecom-wecom-edit-modal-input-1"
              />
            </Flex>
          </Flex>

          {/* 右栏：企微接口 */}
          <Flex
            flexDir={'column'}
            gap="3"
            data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-6"
          >
            <Flex
              h="min"
              alignItems={'center'}
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-7"
            >
              <Box
                color="myGray.900"
                fontWeight="600"
                data-testid="app-detail-publish-wecom-wecom-edit-modal-box-2"
              >
                {t('publish:wecom.api')}
              </Box>
              <Flex data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-8">
                {feConfigs?.docUrl && (
                  <Link
                    href={getDocPath('/docs/use-cases/external-integration/wecom')}
                    target={'_blank'}
                    ml={2}
                    color={'primary.500'}
                    fontSize={'sm'}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-link-1"
                  >
                    <Flex
                      alignItems={'center'}
                      data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-9"
                    >
                      <MyIcon
                        name="book"
                        w={'17px'}
                        h={'17px'}
                        mr="1"
                        data-testid="app-detail-publish-wecom-wecom-edit-modal-book-icon"
                      />
                      {t('common:read_doc')}
                    </Flex>
                  </Link>
                )}
              </Flex>
            </Flex>

            <Flex
              flexDir={'column'}
              gap="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-10"
            >
              <FormLabel
                required
                data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-5"
              >
                {t('publish:wecom.connection_mode')}
              </FormLabel>
              <MyRadio
                gridTemplateColumns={['repeat(1,1fr)', 'repeat(2,1fr)']}
                list={modeList}
                value={mode}
                hiddenCircle
                pointerEvents={isSubmitting ? 'none' : 'auto'}
                opacity={isSubmitting ? 0.6 : 1}
                onChange={(value) => {
                  setValue('app.mode', value);
                }}
                data-testid="app-detail-publish-wecom-wecom-edit-modal-myradio-el-1"
              />
            </Flex>

            {isWebsocketMode ? (
              <>
                <Flex
                  flexDir={'column'}
                  gap="2"
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-11"
                >
                  <FormLabel
                    required
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-6"
                  >
                    {t('publish:wecom.bot_id')}
                  </FormLabel>
                  <Input
                    placeholder="Bot ID"
                    disabled={isSubmitting}
                    {...register('app.botId', {
                      required: true
                    })}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-4"
                  />
                </Flex>
                <Flex
                  flexDir={'column'}
                  gap="2"
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-12"
                >
                  <FormLabel
                    required
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-7"
                  >
                    {t('publish:wecom.secret')}
                  </FormLabel>
                  <Input
                    placeholder="Secret"
                    type="password"
                    disabled={isSubmitting}
                    {...register('app.secret', { required: true })}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-5"
                  />
                </Flex>
              </>
            ) : (
              <>
                <Flex
                  flexDir={'column'}
                  gap="2"
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-13"
                >
                  <FormLabel
                    required
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-8"
                  >
                    Token
                  </FormLabel>
                  <Input
                    placeholder="Token"
                    disabled={isSubmitting}
                    {...register('app.CallbackToken', {
                      required: true
                    })}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-6"
                  />
                </Flex>
                <Flex
                  flexDir={'column'}
                  gap="2"
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-14"
                >
                  <FormLabel
                    required
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-9"
                  >
                    AES key
                  </FormLabel>
                  <Input
                    placeholder="AES key"
                    disabled={isSubmitting}
                    {...register('app.CallbackEncodingAesKey', { required: true })}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-7"
                  />
                </Flex>
                <HStack
                  px={3}
                  py={2}
                  bg={'#F5F9FF'}
                  borderRadius={'md'}
                  spacing={2}
                  align={'flex-start'}
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-alert-el-1"
                >
                  <MyIcon
                    name={'common/info'}
                    w={'16px'}
                    flexShrink={0}
                    color={'#1464CC'}
                    mt={'1px'}
                    data-testid="app-detail-publish-wecom-wecom-edit-modal-alerticon-icon-1"
                  />
                  <Box fontSize={'12px'} color={'#1464CC'} lineHeight="1.5" wordBreak="break-word">
                    {t('publish:wecom.callback_tip')}
                  </Box>
                </HStack>
              </>
            )}
          </Flex>
        </Grid>
      </ModalBody>
      <ModalFooter
        flexShrink={0}
        py={3}
        data-testid="app-detail-publish-wecom-wecom-edit-modal-modal-footer-1"
      >
        <Button
          variant={'whitePrimary'}
          isDisabled={isSubmitting}
          mr={3}
          onClick={onClose}
          data-testid="app-detail-publish-wecom-wecom-edit-modal-cancel-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={creating || updating}
          onClick={onSubmitStep}
          data-testid="app-detail-publish-wecom-wecom-edit-modal-btn-3"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default WecomEditModal;
