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
  Alert,
  AlertIcon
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
import { useMyStep } from '@fastgpt/web/hooks/useStep';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import DateTimePicker from '@fastgpt/web/components/common/DateTimePicker';
import MyRadio from '@/components/common/MyRadio';
import { useToast } from '@fastgpt/web/hooks/useToast';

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
    control,
    getValues
  } = useForm({
    defaultValues: defaultData,
    shouldFocusError: false
  });

  const { toast } = useToast();

  const mode = useWatch({ control, name: 'app.mode' }) || 'webhook';

  const {
    runAsync: onclickCreate,
    loading: creating,
    data: createShareId
  } = useRequest(
    (e) =>
      createShareChat({
        ...e,
        appId,
        type: PublishChannelEnum.wecom
      }),
    {
      errorToast: t('common:create_failed'),
      successToast: t('common:create_success'),
      onSuccess: async (shareId) => {
        const _id = await onCreate(shareId);
        if (_id) {
          setValue('_id', _id);
        }
      }
    }
  );

  const {
    runAsync: onclickUpdate,
    loading: updating,
    data: updatedShareId
  } = useRequest((e) => updateShareChat(e), {
    errorToast: t('common:update_failed'),
    successToast: t('common:update_success'),
    onSuccess: onEdit
  });

  const shareId = useMemo(() => createShareId || updatedShareId, [createShareId, updatedShareId]);

  // 判断是否已经创建成功（有 createShareId 说明已经创建）
  const isCreated = useMemo(() => !!createShareId, [createShareId]);
  const isEditMode = useMemo(() => isEdit || isCreated, [isEdit, isCreated]);
  const isWebsocketMode = mode === 'websocket';

  const { feConfigs } = useSystemStore();
  // 流程固定为两步：长连接模式在第 1 步保存后直接关闭；URL 回调模式进入第 2 步显示回调地址。
  // 不渲染步骤条（设计稿要求），仅用 activeStep/goToNext/goToPrevious 控制流程。
  const { activeStep, goToNext, goToPrevious } = useMyStep({
    steps: [
      {
        title: t('publish:wecom.create_modal.step.1')
      },
      {
        title: t('publish:wecom.create_modal.step.2')
      }
    ]
  });

  const baseUrl = useMemo(
    () => feConfigs?.customApiDomain || `${location.origin}/api`,
    [feConfigs?.customApiDomain]
  );

  const modeList = useMemo(
    () => [
      {
        title: t('publish:wecom.connection_mode.websocket'),
        desc: t('publish:wecom.connection_mode.websocket_desc'),
        value: 'websocket'
      },
      {
        title: t('publish:wecom.connection_mode.webhook'),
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
      if (isWebsocketMode) {
        onClose();
      } else {
        goToNext();
      }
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
        fontSize={'14px'}
        p={8}
        data-testid="app-detail-publish-wecom-wecom-edit-modal-modal-body-1"
      >
        {activeStep === 0 && (
          <>
            <Grid
              gridTemplateColumns={['1fr', '1fr 1fr']}
              gap={6}
              mt="4"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-grid-1"
            >
              {/* 左栏：基本信息 */}
              <Flex
                flexDir={'column'}
                gap="4"
                data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-1"
              >
                <Box
                  color="myGray.900"
                  fontWeight={'500'}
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
                      defaultData.limit?.expiredTime
                        ? new Date(defaultData.limit.expiredTime)
                        : null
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
                gap="4"
                data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-6"
              >
                <Flex
                  h="min"
                  alignItems={'center'}
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-7"
                >
                  <Box
                    color="myGray.900"
                    fontWeight="500"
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
                    <Alert
                      status="info"
                      variant="left-accent"
                      borderRadius={'md'}
                      data-testid="app-detail-publish-wecom-wecom-edit-modal-alert-el-1"
                    >
                      <AlertIcon data-testid="app-detail-publish-wecom-wecom-edit-modal-alerticon-icon-1" />
                      {t('publish:wecom.callback_tip')}
                    </Alert>
                  </>
                )}
              </Flex>
            </Grid>
          </>
        )}
        {activeStep === 1 && !isWebsocketMode && (
          <Flex
            flexDir="column"
            alignItems="center"
            mt="8"
            px="8"
            data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-15"
          >
            <Flex
              w="64px"
              h="64px"
              borderRadius="full"
              bg="green.50"
              alignItems="center"
              justifyContent="center"
              mb="4"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-16"
            >
              <MyIcon
                name="check"
                w="32px"
                h="32px"
                color="green.500"
                data-testid="app-detail-publish-wecom-wecom-edit-modal-check-icon"
              />
            </Flex>
            <Box
              fontSize="lg"
              fontWeight="500"
              color="myGray.900"
              mb="2"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-box-3"
            >
              {t('publish:wecom.create_success')}
            </Box>
            <Box
              fontSize="sm"
              color="myGray.500"
              mb="8"
              textAlign="center"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-box-4"
            >
              {t('publish:wecom.create_success_tip')}
            </Box>

            <Box
              w="100%"
              maxW="480px"
              data-testid="app-detail-publish-wecom-wecom-edit-modal-box-5"
            >
              <FormLabel data-testid="app-detail-publish-wecom-wecom-edit-modal-form-label-10">
                {t('publish:wecom.callback_address')}
              </FormLabel>
              <Flex gap="2" data-testid="app-detail-publish-wecom-wecom-edit-modal-flex-17">
                <Input
                  value={`${baseUrl}/support/outLink/wecom/${shareId}`}
                  isReadOnly
                  flex="1"
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-input-el-8"
                />
                <Button
                  variant="whitePrimary"
                  onClick={() => {
                    navigator.clipboard.writeText(`${baseUrl}/support/outLink/wecom/${shareId}`);
                    toast({
                      status: 'success',
                      title: t('common:copy_successful')
                    });
                  }}
                  data-testid="app-detail-publish-wecom-wecom-edit-modal-btn-1"
                >
                  {t('common:Copy')}
                </Button>
              </Flex>
              <Box
                fontSize="sm"
                color="myGray.500"
                mt="2"
                data-testid="app-detail-publish-wecom-wecom-edit-modal-box-6"
              >
                {t('publish:wecom.callback_verify_tip')}
              </Box>
            </Box>
          </Flex>
        )}
      </ModalBody>
      <ModalFooter data-testid="app-detail-publish-wecom-wecom-edit-modal-modal-footer-1">
        {activeStep === 1 && !isWebsocketMode && (
          <Button
            variant={'whiteBase'}
            mr={3}
            onClick={() => {
              goToPrevious();
            }}
            data-testid="app-detail-publish-wecom-wecom-edit-modal-btn-2"
          >
            {t('common:last_step')}
          </Button>
        )}
        <Button
          isLoading={creating || updating}
          onClick={() => {
            if (activeStep === 0) {
              onSubmitStep();
            } else {
              onClose();
            }
          }}
          data-testid="app-detail-publish-wecom-wecom-edit-modal-btn-3"
        >
          {activeStep === 1 && !isWebsocketMode
            ? t('common:Finish')
            : activeStep === 0
              ? t('common:Confirm')
              : t('common:Close')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default WecomEditModal;
