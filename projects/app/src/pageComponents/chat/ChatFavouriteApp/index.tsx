import { getFavouriteApps } from '@/web/core/chat/api';
import {
  Box,
  Button,
  Flex,
  Grid,
  GridItem,
  Input,
  InputGroup,
  InputLeftElement,
  Tab,
  TabIndicator,
  TabList,
  Tabs
} from '@chakra-ui/react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { useContextSelector } from 'use-context-selector';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import { useMemo } from 'react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { ChatSettingTabOptionEnum, ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import NextHead from '@/components/common/NextHead';
import { DEFAULT_SYSTEM_TITLE } from '@fastgpt/global/common/system/constants';
import MyBox from '@fastgpt/web/components/common/MyBox';
import ChatSliderMobileDrawer from '@/pageComponents/chat/slider/ChatSliderMobileDrawer';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { ChatContext } from '@/web/core/chat/context/chatContext';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';
import { useUserStore } from '@/web/support/user/useUserStore';

const ChatFavouriteApp = () => {
  const { isPc } = useSystem();
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { userInfo } = useUserStore();

  const onOpenSlider = useContextSelector(ChatContext, (v) => v.onOpenSlider);
  const handlePaneChange = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);

  const tags = useContextSelector(ChatPageContext, (v) => v.chatSettings?.favouriteTags || []);
  const tagCache = useMemo(() => {
    return tags.reduce(
      (acc, tag) => {
        acc[tag.id] = tag;
        return acc;
      },
      {} as Record<string, (typeof tags)[number]>
    );
  }, [tags]);
  const tagOptions = useMemo(
    () => [
      { label: t('chat:setting.favourite.category_tab.all'), value: '' },
      ...tags.map((tag) => ({
        label: tag.name,
        value: tag.id
      }))
    ],
    [tags, t]
  );

  const { register, watch, setValue } = useForm<{ name: string; tag: string }>({
    defaultValues: {
      name: '',
      tag: ''
    }
  });
  const searchAppName = watch('name');
  const selectedTag = watch('tag');

  // load all favourites for checked state and saving
  const { loading: isSearching, data: favouriteApps = [] } = useRequest(
    async () => {
      return await getFavouriteApps({
        name: searchAppName,
        tag: selectedTag
      });
    },
    {
      manual: false,
      throttleWait: 500,
      refreshDeps: [searchAppName, selectedTag]
    }
  );

  const TagBox = ({ id }: { id: string }) => {
    const tag = tagCache[id];

    if (!tag) return null;

    return (
      <Flex
        key={id}
        fontSize="xs"
        borderRadius="sm"
        bg="myGray.100"
        px="1.5"
        py="0.5"
        cursor="text"
        minW="40px"
        justifyContent="center"
        onClick={(e) => e.stopPropagation()}
        data-testid="chat-chat-favourite-app-index-flex-1"
      >
        {tag.name}
      </Flex>
    );
  };

  return (
    <MyBox
      isLoading={isSearching}
      display="flex"
      flexDirection={'column'}
      h={'100%'}
      data-testid="chat-chat-favourite-app-index-box-1"
    >
      <NextHead
        title={feConfigs?.systemTitle || DEFAULT_SYSTEM_TITLE}
        data-testid="chat-chat-favourite-app-index-next-head-1"
      />

      {!isPc && (
        <Flex
          py={4}
          color="myGray.900"
          gap={2}
          alignItems={'center'}
          px={4}
          justifyContent={'space-between'}
          data-testid="chat-chat-favourite-app-index-flex-2"
        >
          <MyIcon
            w="20px"
            color="myGray.500"
            name="core/chat/sidebar/menu"
            onClick={onOpenSlider}
            data-testid="chat-chat-favourite-app-index-corechatsidebarme-icon"
          />

          <Box w="70%" data-testid="chat-chat-favourite-app-index-box-1-1">
            <InputGroup w="100%" data-testid="chat-chat-favourite-app-index-input-group-1">
              <InputLeftElement
                h="36px"
                data-testid="chat-chat-favourite-app-index-inputleftelement-input-1"
              >
                <MyIcon
                  name="common/searchLight"
                  w="16px"
                  color="myGray.500"
                  data-testid="chat-chat-favourite-app-index-commonsearch-light-icon"
                />
              </InputLeftElement>
              <Input
                placeholder={t('chat:setting.favourite.search_placeholder')}
                {...register('name')}
                data-testid="chat-chat-favourite-app-index-input-el-1"
              />
            </InputGroup>
          </Box>

          <ChatSliderMobileDrawer
            showList={false}
            showMenu={false}
            menuConfirmButtonText={t('common:core.chat.Confirm to clear history')}
            data-testid="chat-chat-favourite-app-index-chatslidermobiledrawer-drawe"
          />
        </Flex>
      )}

      {/* header */}
      <Flex
        w="full"
        p={['0 16px 0 16px', '24px 24px 0 24px']}
        gap={4}
        justifyContent="space-between"
        data-testid="chat-chat-favourite-app-index-flex-3"
      >
        {/* tag tabs */}
        <Tabs variant="unstyled" data-testid="chat-chat-favourite-app-index-tabs-1">
          <TabList
            gap={5}
            overflowX="auto"
            overflowY="hidden"
            flexWrap="nowrap"
            position="relative"
            css={{
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              '&::-webkit-scrollbar': { display: 'none' }
            }}
            data-testid="chat-chat-favourite-app-index-tab-list-1"
          >
            {tagOptions.map((option) => (
              <Tab
                px={0}
                flexShrink="0"
                key={option.value}
                value={option.value}
                fontWeight={500}
                color={selectedTag === option.value ? 'primary.700' : 'myGray.500'}
                onClick={() => setValue('tag', option.value)}
                data-testid="chat-chat-favourite-app-index-tab-1"
              >
                {option.label}
              </Tab>
            ))}
            <TabIndicator
              mt="36px"
              height="2px"
              bg="primary.600"
              borderRadius="1px"
              data-testid="chat-chat-favourite-app-index-tabindicator-tab-1"
            />
          </TabList>
        </Tabs>

        {/* search input */}
        {isPc && (
          <InputGroup maxW="300px" data-testid="chat-chat-favourite-app-index-input-group-2">
            <InputLeftElement
              h="36px"
              data-testid="chat-chat-favourite-app-index-inputleftelement-input-2"
            >
              <MyIcon
                name="common/searchLight"
                w="16px"
                color="myGray.500"
                data-testid="chat-chat-favourite-app-index-commonsearch-light-icon-1"
              />
            </InputLeftElement>
            <Input
              placeholder={t('chat:setting.favourite.search_placeholder')}
              {...register('name')}
              data-testid="chat-chat-favourite-app-index-input-el-2"
            />
          </InputGroup>
        )}
      </Flex>

      {/* list */}
      {favouriteApps.length > 0 ? (
        <Grid
          templateColumns={['1fr', 'repeat(3, 1fr)']}
          gap={4}
          p={['4', '6']}
          overflowY="auto"
          data-testid="chat-chat-favourite-app-index-grid-1"
        >
          {favouriteApps.map((app) => (
            <GridItem
              key={app.appId}
              cursor="pointer"
              data-testid="chat-chat-favourite-app-index-grid-item-1"
            >
              <Flex
                flexDirection={'column'}
                justifyContent="flex-start"
                gap={2}
                p={4}
                borderRadius={8}
                border="sm"
                borderColor="myGray.200"
                boxShadow="sm"
                bg="white"
                h="160px"
                transition="all 0.1s ease-in-out"
                _hover={{
                  borderColor: 'primary.300'
                }}
                onClick={() => handlePaneChange(ChatSidebarPaneEnum.RECENTLY_USED_APPS, app.appId)}
                data-testid="chat-chat-favourite-app-index-flex-4"
              >
                <Flex
                  fontSize="16px"
                  fontWeight="500"
                  alignItems="center"
                  gap={2}
                  data-testid="chat-chat-favourite-app-index-flex-5"
                >
                  <Avatar
                    src={app.avatar}
                    borderRadius={8}
                    data-testid="chat-chat-favourite-app-index-avatar-1"
                  />
                  <Box
                    flex={'1'}
                    width={'0'}
                    className={'textEllipsis'}
                    color={'myGray.900'}
                    data-testid="chat-chat-favourite-app-index-box-2"
                  >
                    {app.name}
                  </Box>
                </Flex>

                <Box
                  fontSize="xs"
                  color="myGray.500"
                  minH="0"
                  noOfLines={2}
                  overflow="hidden"
                  data-testid="chat-chat-favourite-app-index-box-3"
                >
                  {app.intro || t('common:no_intro')}
                </Box>

                <Flex
                  gap="2"
                  flexWrap="wrap"
                  mt="auto"
                  data-testid="chat-chat-favourite-app-index-flex-6"
                >
                  {app.favouriteTags.slice(0, 3).map((id) => (
                    <TagBox
                      key={id}
                      id={id}
                      data-testid="chat-chat-favourite-app-index-tagbox-box-1"
                    />
                  ))}

                  {app.favouriteTags.length > 3 && (
                    <MyPopover
                      placement="bottom"
                      trigger="hover"
                      width="fit-content"
                      Trigger={
                        <Box
                          fontSize="xs"
                          borderRadius={8}
                          bg="myGray.100"
                          px="1.5"
                          py="0.5"
                          onClick={(e) => e.stopPropagation()}
                          data-testid="chat-chat-favourite-app-index-box-4"
                        >
                          +{app.favouriteTags.length - 3}
                        </Box>
                      }
                    >
                      {() => (
                        <Flex
                          p="2"
                          gap="2"
                          flexWrap="wrap"
                          maxW="200px"
                          onClick={(e) => e.stopPropagation()}
                          data-testid="chat-chat-favourite-app-index-flex-7"
                        >
                          {app.favouriteTags.slice(3).map((id) => (
                            <TagBox
                              key={id}
                              id={id}
                              data-testid="chat-chat-favourite-app-index-tagbox-box-2"
                            />
                          ))}
                        </Flex>
                      )}
                    </MyPopover>
                  )}
                </Flex>
              </Flex>
            </GridItem>
          ))}
        </Grid>
      ) : (
        <Flex
          flexDir="column"
          flex="1"
          justifyContent="center"
          alignItems="center"
          gap={4}
          data-testid="chat-chat-favourite-app-index-flex-8"
        >
          <EmptyTip
            p="0"
            text={t('chat:setting.favourite.category.no_data')}
            data-testid="chat-chat-favourite-app-index-empty-tip-1"
          />

          {userInfo?.permission.hasManagePer && (
            <Button
              variant="primary"
              leftIcon={
                <MyIcon
                  name="common/settingLight"
                  w="16px"
                  data-testid="chat-chat-favourite-app-index-commonsetting-light-icon"
                />
              }
              onClick={() =>
                handlePaneChange(
                  ChatSidebarPaneEnum.SETTING,
                  undefined,
                  ChatSettingTabOptionEnum.FAVOURITE_APPS
                )
              }
              data-testid="chat-chat-favourite-app-index-btn-1"
            >
              {t('chat:setting.favourite.goto_add')}
            </Button>
          )}
        </Flex>
      )}
    </MyBox>
  );
};

export default ChatFavouriteApp;
