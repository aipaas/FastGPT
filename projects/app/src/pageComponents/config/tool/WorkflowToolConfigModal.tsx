import React, { useMemo, useState, useRef, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import {
  Box,
  Button,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Switch,
  Textarea,
  useDisclosure
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { getPluginToolTags } from '@/web/core/plugin/toolTag/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import { PluginStatusEnum } from '@fastgpt/global/core/plugin/type';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MultipleSelect, {
  useMultipleSelect
} from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import { useTranslation } from 'next-i18next';
import type { UpdateToolBodyType } from '@fastgpt/global/openapi/core/plugin/admin/tool/api';
import {
  delAdminSystemTool,
  getAdminAllSystemAppTool,
  getAdminSystemToolDetail,
  postAdminCreateAppTypeTool,
  putAdminUpdateTool
} from '@/web/core/plugin/admin/tool/api';
import { parseI18nString } from '@fastgpt/global/common/i18n/utils';

export const defaultForm: UpdateToolBodyType = {
  pluginId: '',
  defaultInstalled: false,
  name: '',
  avatar: 'core/app/type/pluginFill',
  intro: '',
  status: PluginStatusEnum.Normal,
  hasTokenFee: false,
  originCost: 0,
  currentCost: 0,
  userGuide: '',
  author: '',
  associatedPluginId: ''
};

const WorkflowToolConfigModal = ({
  toolId,
  onSuccess,
  onClose
}: {
  toolId: string;
  onSuccess: () => void;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();

  const { value: selectedTags, setValue: setSelectedTags } = useMultipleSelect<string>([], false);

  const { register, reset, setValue, watch, handleSubmit } = useForm<UpdateToolBodyType>({
    defaultValues: defaultForm
  });
  const name = watch('name');
  const avatar = watch('avatar');
  const associatedPluginId = watch('associatedPluginId');
  const currentCost = watch('currentCost');
  const status = watch('status');
  const defaultInstalled = watch('defaultInstalled');

  React.useEffect(() => {
    setValue('tagIds', selectedTags);
  }, [selectedTags, setValue]);

  const rawTagsRef = useRef<string[]>([]);
  const hasFilteredTagsRef = useRef(false);

  useRequest(
    async () => {
      if (toolId) {
        const res = await getAdminSystemToolDetail({ toolId });
        const form: UpdateToolBodyType = {
          pluginId: res.id,
          status: res.status,
          defaultInstalled: res.defaultInstalled,
          originCost: res.originCost,
          currentCost: res.currentCost,
          systemKeyCost: res.systemKeyCost,
          hasTokenFee: res.hasTokenFee,
          inputListVal: res.inputListVal,
          name: res.name,
          avatar: res.avatar,
          intro: res.intro,
          tagIds: res.tags || [],
          associatedPluginId: res.associatedPluginId,
          userGuide: res.userGuide || '',
          author: res.author
        };
        rawTagsRef.current = res.tags || [];
        setSelectedTags(res.tags || []);
        return form;
      }
      return defaultForm;
    },
    {
      onSuccess(res) {
        reset(res);
      },
      manual: false
    }
  );

  const isEdit = !!toolId;

  const [searchKey, setSearchKey] = useState('');
  const [lastPluginId, setLastPluginId] = useState<string | undefined>('');

  const { data: apps = [], loading: loadingPlugins } = useRequest(
    () => getAdminAllSystemAppTool({ searchKey }),
    {
      manual: false,
      refreshDeps: [searchKey]
    }
  );

  const { data: tags = [], loading: loadingTags } = useRequest(getPluginToolTags, {
    manual: false
  });

  useEffect(() => {
    hasFilteredTagsRef.current = false;
  }, [toolId]);

  useEffect(() => {
    if (!hasFilteredTagsRef.current && rawTagsRef.current.length > 0 && tags.length > 0) {
      hasFilteredTagsRef.current = true;
      const validTagIds = rawTagsRef.current.filter((tagId) =>
        tags.some((tag) => tag.tagId === tagId)
      );
      if (validTagIds.length !== rawTagsRef.current.length) {
        setSelectedTags(validTagIds);
      }
    }
  }, [tags]);
  const pluginTypeSelectList = useMemo(
    () =>
      tags?.map((tag) => ({
        label: parseI18nString(tag.tagName, i18n.language),
        value: tag.tagId
      })) || [],
    [i18n.language, tags]
  );

  const currentApp = useMemo(() => {
    return apps.find((item) => item._id === associatedPluginId);
  }, [apps, associatedPluginId]);

  const {
    isOpen: isOpenAppListMenu,
    onClose: onCloseAppListMenu,
    onOpen: onOpenAppListMenu
  } = useDisclosure();

  const {
    Component: AvatarUploader,
    handleFileSelectorOpen: handleAvatarSelectorOpen,
    uploading: isUploadingAvatar
  } = useUploadAvatar(getUploadAvatarPresignedUrl, {
    onSuccess(avatarUrl) {
      setValue('avatar', avatarUrl);
    }
  });

  const { runAsync: onSubmit, loading: isSubmitting } = useRequest(
    (data: UpdateToolBodyType) => {
      if (!data.associatedPluginId) {
        return Promise.reject(t('app:custom_plugin_associated_plugin_required'));
      }

      const formatData: UpdateToolBodyType = {
        ...data,
        pluginId: toolId
      };

      if (formatData.pluginId) {
        return putAdminUpdateTool(formatData);
      }

      return postAdminCreateAppTypeTool(formatData);
    },
    {
      manual: true,
      successToast: t('app:custom_plugin_config_success'),
      onSuccess: () => {
        onSuccess();
        onClose();
      },
      onError() {},
      refreshDeps: [toolId]
    }
  );

  const { runAsync: onDelete, loading: isDeleting } = useRequest(delAdminSystemTool, {
    onSuccess() {
      toast({
        title: t('app:custom_plugin_delete_success'),
        status: 'success'
      });
      onSuccess();
      onClose();
    }
  });

  return (
    <MyModal
      isCentered
      isOpen
      title={t('app:custom_plugin_config_title', { name: name || t('app:custom_plugin') })}
      maxW={['90vw', '900px']}
      w={'100%'}
      iconSrc={avatar}
      position={'relative'}
      onClose={onClose}
      isLoading={loadingPlugins || loadingTags}
      data-testid="config-tool-workflow-tool-config-modal-modal-1"
    >
      <ModalBody
        flex={1}
        w={'full'}
        data-testid="config-tool-workflow-tool-config-modal-modal-body-1"
      >
        <Flex w={'full'} gap={5} data-testid="config-tool-workflow-tool-config-modal-flex-1">
          <Box w={'full'} data-testid="config-tool-workflow-tool-config-modal-box-1">
            <Box
              color={'myGray.900'}
              fontWeight={'medium'}
              fontSize={'sm'}
              data-testid="config-tool-workflow-tool-config-modal-box-2"
            >
              {t('app:custom_plugin_name_label')}
            </Box>
            <Flex
              mt={2}
              alignItems={'center'}
              data-testid="config-tool-workflow-tool-config-modal-flex-2"
            >
              <MyTooltip
                label={
                  isUploadingAvatar
                    ? t('app:custom_plugin_uploading')
                    : t('app:custom_plugin_click_upload_avatar')
                }
                data-testid="config-tool-workflow-tool-config-modal-tooltip-1"
              >
                <Avatar
                  flexShrink={0}
                  src={avatar}
                  w={['28px', '36px']}
                  h={['28px', '36px']}
                  cursor={isUploadingAvatar ? 'not-allowed' : 'pointer'}
                  borderRadius={'md'}
                  onClick={isUploadingAvatar ? undefined : handleAvatarSelectorOpen}
                  opacity={isUploadingAvatar ? 0.6 : 1}
                  data-testid="config-tool-workflow-tool-config-modal-avatar-1"
                />
              </MyTooltip>
              <Input
                flex={1}
                ml={3}
                autoFocus
                bg={'myWhite.600'}
                {...register('name', {
                  required: t('app:custom_plugin_name_required')
                })}
              />
            </Flex>
            <Box mt={6} data-testid="config-tool-workflow-tool-config-modal-box-3">
              <Box
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                mb={2}
                data-testid="config-tool-workflow-tool-config-modal-box-4"
              >
                {t('app:custom_plugin_intro_label')}
              </Box>
              <Textarea
                data-testid="workflow-tool-intro-input"
                {...register('intro')}
                bg={'myGray.50'}
                placeholder={t('app:custom_plugin_intro_placeholder')}
              />
            </Box>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-1">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-5"
              >
                {t('app:custom_plugin_associated_plugin_label')}
              </Box>
              <Flex
                flex={'1 0 0'}
                flexDirection={'column'}
                data-testid="config-tool-workflow-tool-config-modal-flex-3"
              >
                {associatedPluginId && (
                  <Avatar
                    src={currentApp?.avatar}
                    mt={2}
                    ml={4}
                    w={'20px'}
                    borderRadius={'2px'}
                    position="absolute"
                    zIndex={1}
                    data-testid="config-tool-workflow-tool-config-modal-avatar-2"
                  />
                )}
                <Input
                  pl={associatedPluginId ? 10 : 4}
                  fontSize={'14px'}
                  placeholder={t('app:custom_plugin_associated_plugin_placeholder')}
                  value={currentApp?.name}
                  onChange={(e) => {
                    setSearchKey(e.target.value);
                  }}
                  onFocus={() => {
                    onOpenAppListMenu();
                    setLastPluginId(associatedPluginId);
                    setValue('associatedPluginId', undefined);
                  }}
                  onBlur={() => {
                    onCloseAppListMenu();
                    if (associatedPluginId) return;
                    setValue('associatedPluginId', lastPluginId);
                  }}
                  bg={'myGray.50'}
                />
                {isOpenAppListMenu && apps.length > 0 && (
                  <Flex
                    position={'absolute'}
                    mt={9}
                    w={'100%'}
                    flexDirection={'column'}
                    gap={2}
                    p={1}
                    boxShadow="lg"
                    bg="white"
                    borderRadius="md"
                    zIndex={10}
                    maxH={'200px'}
                    maxW={'260px'}
                    overflow={'auto'}
                    data-testid="config-tool-workflow-tool-config-modal-flex-4"
                  >
                    {apps.map((item) => (
                      <Flex
                        key={item._id}
                        p="2"
                        alignItems={'center'}
                        _hover={{ bg: 'myGray.100' }}
                        mx="1"
                        borderRadius="sm"
                        cursor={'pointer'}
                        onMouseDown={() => {
                          setSearchKey(item.name);
                          setValue('associatedPluginId', item._id);
                          onCloseAppListMenu();
                        }}
                      >
                        <Avatar
                          src={item.avatar}
                          w="1.25rem"
                          rounded={'2px'}
                          data-testid="config-tool-workflow-tool-config-modal-avatar-3"
                        />
                        <Box
                          ml="2"
                          fontSize={'14px'}
                          data-testid="config-tool-workflow-tool-config-modal-box-6"
                        >
                          {item.name}
                        </Box>
                      </Flex>
                    ))}
                  </Flex>
                )}
              </Flex>
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-2">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                mb={2}
                data-testid="config-tool-workflow-tool-config-modal-box-7"
              >
                {t('app:custom_plugin_tags_label')}
              </Box>
              <MultipleSelect
                list={pluginTypeSelectList}
                value={selectedTags}
                onSelect={(newTags) => {
                  if (newTags.length > 3) {
                    toast({
                      title: t('app:custom_plugin_tags_max_limit'),
                      status: 'warning'
                    });
                    return;
                  }
                  setSelectedTags(newTags);
                }}
                placeholder={t('app:custom_plugin_tags_label')}
                maxW={270}
                h={9}
                borderRadius={'sm'}
                bg={'myGray.50'}
              />
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-3">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-8"
              >
                {t('app:custom_plugin_author_label')}
              </Box>
              <Box flex={1} data-testid="config-tool-workflow-tool-config-modal-box-9">
                <Input
                  placeholder={t('app:custom_plugin_author_placeholder')}
                  h={9}
                  bg={'myGray.50'}
                  data-testid="workflow-tool-author-input"
                  {...register('author')}
                />
              </Box>
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-4">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-10"
              >
                {t('app:custom_plugin_plugin_status_label')}
              </Box>
              <Box flex={'1 0 0'} data-testid="config-tool-workflow-tool-config-modal-box-11">
                <MySelect<PluginStatusEnum>
                  value={status}
                  w={'full'}
                  bg={'myGray.50'}
                  list={[
                    { label: t('app:toolkit_status_normal'), value: PluginStatusEnum.Normal },
                    {
                      label: t('app:toolkit_status_soon_offline'),
                      value: PluginStatusEnum.SoonOffline
                    },
                    { label: t('app:toolkit_status_offline'), value: PluginStatusEnum.Offline }
                  ]}
                  onChange={(e) => {
                    setValue('status', e);
                    if (e !== PluginStatusEnum.Normal) {
                      setValue('defaultInstalled', false);
                    }
                  }}
                  fontWeight={'normal'}
                />
              </Box>
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-5">
              <Box
                flex={1}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-12"
              >
                {t('app:custom_plugin_default_installed_label')}
              </Box>
              <Switch
                isChecked={defaultInstalled}
                onChange={(e) => {
                  const newDefaultInstalled = e.target.checked;
                  setValue('defaultInstalled', newDefaultInstalled);
                  if (newDefaultInstalled && status !== PluginStatusEnum.Normal) {
                    setValue('status', PluginStatusEnum.Normal);
                  }
                }}
              />
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-6">
              <Box
                flex={1}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-13"
              >
                {t('app:custom_plugin_has_token_fee_label')}
              </Box>
              <Switch data-testid="workflow-tool-fee-switch" {...register('hasTokenFee')} />
            </HStack>
            <HStack mt={6} data-testid="config-tool-workflow-tool-config-modal-hstack-7">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                data-testid="config-tool-workflow-tool-config-modal-box-14"
              >
                {t('app:custom_plugin_call_price_label')}
              </Box>
              <Box flex={'1 0 0'} data-testid="config-tool-workflow-tool-config-modal-box-15">
                <MyNumberInput
                  value={currentCost ?? 0}
                  onChange={(e) => setValue('currentCost', e ?? 0)}
                  max={1000}
                  min={0}
                  step={0.1}
                  w={'full'}
                  h={9}
                  data-testid="config-tool-workflow-tool-config-modal-num-input-1"
                />
              </Box>
            </HStack>
          </Box>
          <Box w={'full'} data-testid="config-tool-workflow-tool-config-modal-box-16">
            <Box
              mb={'9px'}
              color={'myGray.900'}
              fontWeight={'medium'}
              fontSize={'sm'}
              data-testid="config-tool-workflow-tool-config-modal-box-17"
            >
              {t('app:custom_plugin_user_guide_label')}
            </Box>
            <Textarea
              data-testid="workflow-tool-guide-input"
              {...register('userGuide')}
              placeholder={t('app:custom_plugin_user_guide_placeholder')}
              bg={'myGray.50'}
              minH={'562px'}
              maxH={'562px'}
            />
          </Box>
        </Flex>
      </ModalBody>
      <ModalFooter
        justifyContent={'space-between'}
        data-testid="config-tool-workflow-tool-config-modal-modal-footer-1"
      >
        {toolId ? (
          <PopoverConfirm
            type="delete"
            content={t('app:confirm_delete_tool')}
            onConfirm={() => onDelete({ toolId })}
            Trigger={
              <Button variant={'whiteDanger'} isLoading={isDeleting}>
                {t('common:Delete')}
              </Button>
            }
          />
        ) : (
          <Box data-testid="config-tool-workflow-tool-config-modal-box-18" />
        )}

        <Flex gap={4} data-testid="config-tool-workflow-tool-config-modal-flex-5">
          <Button
            variant={'whiteBase'}
            onClick={onClose}
            data-testid="projects-app-src-pageComponents-config-tool-WorkflowToolConfigModal-switch-1"
          >
            {t('common:Close')}
          </Button>
          <Button isLoading={isSubmitting || isUploadingAvatar} onClick={handleSubmit(onSubmit)}>
            {isEdit ? t('app:custom_plugin_update') : t('app:custom_plugin_create')}
          </Button>
        </Flex>
      </ModalFooter>
      <AvatarUploader data-testid="config-tool-workflow-tool-config-modal-avatar-uploader-1" />
    </MyModal>
  );
};

export default WorkflowToolConfigModal;
