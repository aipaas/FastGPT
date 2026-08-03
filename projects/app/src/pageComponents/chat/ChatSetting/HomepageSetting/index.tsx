import {
  Switch,
  Box,
  Button,
  Flex,
  Grid,
  IconButton,
  Input,
  useDisclosure
} from '@chakra-ui/react';
import { useTranslation } from 'react-i18next';
import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { updateChatSetting } from '@/web/core/chat/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import ToolSelectModal from '@/pageComponents/chat/ChatSetting/ToolSelectModal';
import type { FlowNodeTemplateType } from '@fastgpt/global/core/workflow/type/node';
import Avatar from '@fastgpt/web/components/common/Avatar';
import type { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { useMount } from 'ahooks';
import { useContextSelector } from 'use-context-selector';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import dynamic from 'next/dynamic';
import type { ChatSettingType } from '@fastgpt/global/core/chat/setting/type';

const AddQuickAppModal = dynamic(
  () => import('@/pageComponents/chat/ChatSetting/HomepageSetting/AddQuickAppModal')
);

type Props = {
  Header: React.FC<{ children?: React.ReactNode }>;
};

const HomepageSetting = ({ Header }: Props) => {
  const { t } = useTranslation();

  const chatSettings = useContextSelector(ChatPageContext, (v) => v.chatSettings);
  const refreshChatSetting = useContextSelector(ChatPageContext, (v) => v.refreshChatSetting);

  const chatSettings2Form = useCallback(
    (data?: ChatSettingType) => {
      return {
        enableHome: data?.enableHome,
        slogan: data?.slogan || t('chat:setting.home.slogan.default'),
        selectedTools: data?.selectedTools || [],
        quickAppList: data?.quickAppList || []
      };
    },
    [t]
  );

  const { register, handleSubmit, reset, setValue, watch } = useForm<ChatSettingType>({
    defaultValues: chatSettings2Form(chatSettings)
  });

  const formQuickApps = watch('quickAppList');

  useMount(async () => {
    reset(chatSettings2Form(await refreshChatSetting()));
  });

  const [toolSelectModalOpen, setToolSelectModalOpen] = useState(false);
  const selectedTools = watch('selectedTools');

  const handleAddTool = useCallback(
    async (tool: FlowNodeTemplateType) => {
      if (!selectedTools.some((t) => t.pluginId === tool.pluginId)) {
        const next = [
          ...selectedTools,
          {
            name: tool.name,
            pluginId: tool.pluginId || '',
            avatar: tool.avatar || '',
            inputs: tool.inputs?.reduce(
              (acc, input) => {
                acc[input.key] = input.value;
                return acc;
              },
              {} as Record<`${NodeInputKeyEnum}` | string, any>
            )
          }
        ];
        setValue('selectedTools', next);
      }
    },
    [selectedTools, setValue]
  );
  const handleRemoveToolById = useCallback(
    (toolId?: string) => {
      if (!toolId) return;
      const next = selectedTools.filter((t) => t.pluginId !== toolId);
      setValue('selectedTools', next);
    },
    [selectedTools, setValue]
  );

  const { runAsync: onSubmit, loading: isSaving } = useRequest(
    async (values: ChatSettingType) => {
      const { quickAppList, ...params } = values;
      return updateChatSetting({
        ...params,
        quickAppIds: quickAppList.map((q) => q._id),
        selectedTools: values.selectedTools.map((tool) => ({
          pluginId: tool.pluginId,
          inputs: tool.inputs
        }))
      });
    },
    {
      onSuccess() {
        refreshChatSetting();
      },
      successToast: t('chat:setting.save_success')
    }
  );

  const {
    isOpen: isOpenAddQuickApp,
    onOpen: onOpenAddQuickApp,
    onClose: onCloseAddQuickApp
  } = useDisclosure();

  return (
    <Flex
      gap={['26px', '52px']}
      flexDir="column"
      h="100%"
      data-testid="chat-chat-setting-homepage-setting-index-flex-1"
    >
      <Header data-testid="chat-chat-setting-homepage-setting-index-header-1">
        <Button
          variant={'outline'}
          borderColor={'primary.300'}
          _hover={{ bg: 'primary.50' }}
          color={'primary.700'}
          isLoading={isSaving}
          leftIcon={
            <MyIcon
              name={'save'}
              w="14px"
              h="14px"
              color="primary.700"
              data-testid="chat-chat-setting-homepage-setting-index-icon-1"
            />
          }
          onClick={handleSubmit(onSubmit)}
          data-testid="chat-chat-setting-homepage-setting-index-submit-btn"
        >
          {t('chat:setting.save')}
        </Button>
      </Header>

      <Flex
        pl={[2, 0]}
        pr={[4, 0]}
        w="100%"
        flexGrow="1"
        overflowY="auto"
        flexDir="column"
        alignSelf="center"
        alignItems="center"
        justifyContent="flex-start"
        data-testid="chat-chat-setting-homepage-setting-index-flex-2"
      >
        <Flex w={['100%', '630px']} data-testid="chat-chat-setting-homepage-setting-index-flex-3">
          <Flex
            flexDir="column"
            gap={6}
            w="100%"
            data-testid="chat-chat-setting-homepage-setting-index-flex-4"
          >
            {/* ENABLE HOME */}
            <Box fontWeight={'500'} data-testid="chat-chat-setting-homepage-setting-index-box-1">
              <Flex
                fontWeight={'500'}
                fontSize="14px"
                alignItems={'center'}
                gap={2}
                data-testid="chat-chat-setting-homepage-setting-index-flex-5"
              >
                <Box data-testid="chat-chat-setting-homepage-setting-index-box-2">
                  {t('chat:setting.home.enable')}
                </Box>
                <Switch
                  size="sm"
                  {...register('enableHome')}
                  data-testid="chat-chat-setting-homepage-setting-index-switch-el-1"
                />
              </Flex>
            </Box>

            {/* QUICK APPS */}
            <Box fontWeight={'500'} data-testid="chat-chat-setting-homepage-setting-index-box-3">
              <Flex
                fontWeight={'500'}
                fontSize="14px"
                mb={2}
                alignItems={'center'}
                gap={2}
                data-testid="chat-chat-setting-homepage-setting-index-flex-6"
              >
                <Box data-testid="chat-chat-setting-homepage-setting-index-box-4">
                  {t('chat:setting.home.quick_apps')}
                </Box>
              </Flex>

              <Flex
                alignItems="center"
                gap={2}
                data-testid="chat-chat-setting-homepage-setting-index-flex-7"
              >
                <Flex
                  flex="1"
                  minH="40px"
                  border="sm"
                  borderColor="myGray.200"
                  borderRadius="6px"
                  bg="myGray.50"
                  p={2}
                  alignItems="center"
                  gap={2}
                  data-testid="chat-chat-setting-homepage-setting-index-flex-8"
                >
                  {(formQuickApps || []).length > 0 ? (
                    <Flex
                      flexWrap="wrap"
                      gap={3}
                      data-testid="chat-chat-setting-homepage-setting-index-flex-9"
                    >
                      {formQuickApps.map((q) => (
                        <Flex
                          key={q._id}
                          alignItems="center"
                          gap={1}
                          _notLast={{
                            pr: '3',
                            borderRight: 'sm',
                            borderColor: 'myGray.300'
                          }}
                          data-testid="chat-chat-setting-homepage-setting-index-flex-10"
                        >
                          <Avatar
                            src={q.avatar}
                            w={5}
                            borderRadius="xs"
                            data-testid="chat-chat-setting-homepage-setting-index-avatar-1"
                          />
                          <Box
                            fontSize="xs"
                            data-testid="chat-chat-setting-homepage-setting-index-box-5"
                          >
                            {q.name}
                          </Box>
                        </Flex>
                      ))}
                    </Flex>
                  ) : (
                    <Box
                      fontSize="xs"
                      fontWeight="400"
                      userSelect="none"
                      data-testid="chat-chat-setting-homepage-setting-index-box-6"
                    >
                      {t('chat:setting.home.quick_apps.placeholder')}
                    </Box>
                  )}
                </Flex>

                <IconButton
                  flexShrink="0"
                  icon={
                    <MyIcon
                      name="common/setting"
                      w="20px"
                      color="myGray.500"
                      data-testid="chat-chat-setting-homepage-setting-index-commonsetting-ico"
                    />
                  }
                  aria-label="add quick apps"
                  variant="ghost"
                  size="sm"
                  color="primary.700"
                  onClick={onOpenAddQuickApp}
                  data-testid="chat-chat-setting-homepage-setting-index-add-quick-apps-ic"
                />
              </Flex>
            </Box>

            {/* AVAILABLE TOOLS */}
            <Box fontWeight={'500'} data-testid="chat-chat-setting-homepage-setting-index-box-7">
              <Flex
                fontWeight={'500'}
                fontSize="14px"
                mb={2}
                justifyContent={'space-between'}
                alignItems={'center'}
                gap={2}
                data-testid="chat-chat-setting-homepage-setting-index-flex-11"
              >
                <Box data-testid="chat-chat-setting-homepage-setting-index-box-8">
                  {t('chat:setting.home.available_tools')}
                </Box>

                {selectedTools.length > 0 && (
                  <Button
                    color="myGray.600"
                    leftIcon={
                      <MyIcon
                        w="12px"
                        h="12px"
                        fill="currentColor"
                        name={'common/add2'}
                        data-testid="chat-chat-setting-homepage-setting-index-icon-2"
                      />
                    }
                    _hover={{ bg: 'primary.50' }}
                    variant={'outline'}
                    size={'sm'}
                    fontWeight={'400'}
                    onClick={() => setToolSelectModalOpen(true)}
                    data-testid="chat-chat-setting-homepage-setting-index-btn-1"
                  >
                    {t('chat:setting.home.available_tools.add')}
                  </Button>
                )}
              </Flex>

              {selectedTools.length === 0 && (
                <Flex
                  alignItems={'center'}
                  gap={2}
                  justifyContent={'center'}
                  py={8}
                  border="1px dashed"
                  borderColor="myGray.200"
                  borderRadius="8px"
                  cursor="pointer"
                  color="myGray.400"
                  _hover={{ borderColor: 'primary.200', bg: 'primary.50', color: 'primary.500' }}
                  onClick={() => setToolSelectModalOpen(true)}
                  data-testid="chat-chat-setting-homepage-setting-index-flex-12"
                >
                  <MyIcon
                    w="13px"
                    h="13px"
                    name={'common/add2'}
                    data-testid="chat-chat-setting-homepage-setting-index-icon-3"
                  />
                  <Box fontSize="14px" data-testid="chat-chat-setting-homepage-setting-index-box-9">
                    {t('chat:setting.home.available_tools.add')}
                  </Box>
                </Flex>
              )}

              {selectedTools.length > 0 && (
                <Grid
                  templateColumns={['repeat(1, 1fr)', 'repeat(3, 1fr)']}
                  gap={2}
                  data-testid="chat-chat-setting-homepage-setting-index-grid-1"
                >
                  {selectedTools.map((tool) => (
                    <Flex
                      key={tool.pluginId}
                      alignItems="center"
                      justifyContent="space-between"
                      p={2}
                      border="1px solid"
                      borderColor="myGray.200"
                      borderRadius="6px"
                      bg="white"
                      boxShadow="sm"
                      _hover={{ '.chakra-icon': { display: 'block' } }}
                      data-testid="chat-chat-setting-homepage-setting-index-flex-13"
                    >
                      <Flex
                        alignItems="center"
                        gap={2}
                        flex={1}
                        data-testid="chat-chat-setting-homepage-setting-index-flex-14"
                      >
                        <Avatar
                          src={tool.avatar}
                          w={4}
                          borderRadius="xs"
                          data-testid="chat-chat-setting-homepage-setting-index-avatar-2"
                        />
                        <Box
                          fontSize="xs"
                          data-testid="chat-chat-setting-homepage-setting-index-box-10"
                        >
                          {tool.name}
                        </Box>
                      </Flex>
                      <MyIcon
                        name="common/trash"
                        w="14px"
                        h="14px"
                        cursor="pointer"
                        color="myGray.500"
                        display="none"
                        _hover={{ color: 'red.500' }}
                        onClick={() => handleRemoveToolById(tool.pluginId)}
                        data-testid="chat-chat-setting-homepage-setting-index-commontrash-icon"
                      />
                    </Flex>
                  ))}
                </Grid>
              )}

              {toolSelectModalOpen && (
                <ToolSelectModal
                  selectedTools={selectedTools}
                  onAddTool={handleAddTool}
                  onRemoveTool={(tool) => handleRemoveToolById(tool.id)}
                  onClose={() => setToolSelectModalOpen(false)}
                  data-testid="chat-chat-setting-homepage-setting-index-toolselectmodal-m"
                />
              )}
            </Box>

            {/* SLOGAN */}
            <Box fontWeight={'500'} data-testid="chat-chat-setting-homepage-setting-index-box-11">
              <Flex
                fontWeight={'500'}
                fontSize="14px"
                mb={2}
                alignItems={'center'}
                gap={2}
                data-testid="chat-chat-setting-homepage-setting-index-flex-15"
              >
                <Box data-testid="chat-chat-setting-homepage-setting-index-box-12">
                  {t('chat:setting.home.slogan')}
                </Box>
              </Flex>

              <Box data-testid="chat-chat-setting-homepage-setting-index-box-13">
                <Input
                  placeholder={t('chat:setting.home.slogan_placeholder')}
                  {...register('slogan', { required: true })}
                  data-testid="chat-chat-setting-homepage-setting-index-input-el-1"
                />
              </Box>
            </Box>
          </Flex>
        </Flex>
      </Flex>

      {isOpenAddQuickApp && (
        <AddQuickAppModal
          selectedIds={(formQuickApps || []).map((q) => q._id)}
          onClose={onCloseAddQuickApp}
          onConfirm={(list) => setValue('quickAppList', list)}
          data-testid="chat-chat-setting-homepage-setting-index-addquickappmodal-"
        />
      )}
    </Flex>
  );
};

export default HomepageSetting;
