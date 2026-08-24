import React, { useMemo, useState } from 'react';
import { Box, Flex, Tab, TabIndicator, TabList, Tabs } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useContextSelector } from 'use-context-selector';
import AppListContextProvider, { AppListContext } from '@/pageComponents/dashboard/agent/context';
import FolderPath from '@/components/common/folder/Path';
import { useRouter } from 'next/router';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { DEFAULT_SYSTEM_TITLE } from '@fastgpt/global/common/system/constants';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import List from '@/pageComponents/chat/ChatTeamApp/List';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { ChatContext } from '@/web/core/chat/context/chatContext';
import NextHead from '@/components/common/NextHead';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ChatSliderMobileDrawer from '@/pageComponents/chat/slider/ChatSliderMobileDrawer';

const MyApps = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { isPc } = useSystem();
  const { feConfigs } = useSystemStore();

  const { paths, myApps, isFetchingApps, setSearchKey } = useContextSelector(
    AppListContext,
    (v) => v
  );

  const onOpenSlider = useContextSelector(ChatContext, (v) => v.onOpenSlider);

  const map = useMemo(
    () => ({
      all: t('common:core.module.template.all_team_app'),
      [AppTypeEnum.chatAgent]: 'Agent',
      [AppTypeEnum.simple]: t('app:type.Chat_Agent'),
      [AppTypeEnum.workflow]: t('app:type.Workflow bot'),
      [AppTypeEnum.workflowTool]: t('app:toolType_workflow'),
      [AppTypeEnum.httpPlugin]: t('app:toolType_http'),
      [AppTypeEnum.httpToolSet]: t('app:toolType_http'),
      [AppTypeEnum.folder]: t('common:Folder'),
      [AppTypeEnum.mcpToolSet]: t('app:toolType_mcp'),
      [AppTypeEnum.tool]: t('app:toolType_mcp'),
      [AppTypeEnum.hidden]: t('app:type.hidden'),
      [AppTypeEnum.assistant]: t('app:type.Smart customer service')
    }),
    [t]
  );

  const [appType, setAppType] = useState<AppTypeEnum | 'all'>('all');
  const tabs = [
    'all' as const,
    AppTypeEnum.assistant,
    AppTypeEnum.workflow,
    AppTypeEnum.workflowTool
  ];

  return (
    <Flex flexDirection={'column'} h={'100%'} data-testid="chat-chat-team-app-index-flex-1">
      <NextHead
        title={feConfigs?.systemTitle || DEFAULT_SYSTEM_TITLE}
        data-testid="chat-chat-team-app-index-next-head-1"
      />

      {!isPc && (
        <Flex
          py={4}
          color="myGray.900"
          gap={2}
          alignItems={'center'}
          pr={2}
          justifyContent={'space-between'}
          data-testid="chat-chat-team-app-index-flex-2"
        >
          <MyIcon
            ml={3}
            w="20px"
            color="myGray.500"
            name="core/chat/sidebar/menu"
            onClick={onOpenSlider}
            data-testid="chat-chat-team-app-index-corechatsidebarme-icon"
          />

          <Box w="70%" data-testid="chat-chat-team-app-index-box-1">
            <SearchInput
              onChange={(e) => setSearchKey(e.target.value)}
              placeholder={t('app:search_app')}
              maxLength={30}
              data-testid="chat-chat-team-app-index-search-1"
            />
          </Box>

          <ChatSliderMobileDrawer
            showList={false}
            showMenu={false}
            menuConfirmButtonText={t('common:core.chat.Confirm to clear history')}
            data-testid="chat-chat-team-app-index-chatslidermobiledrawer-drawer-1"
          />
        </Flex>
      )}

      {paths.length > 0 && (
        <Box pt={[4, 6]} pl={5} data-testid="chat-chat-team-app-index-box-2">
          <FolderPath
            paths={paths}
            hoverStyle={{ bg: 'myGray.200' }}
            forbidLastClick
            onClick={(parentId) => {
              router.push(
                {
                  pathname: router.pathname,
                  query: {
                    ...router.query,
                    parentId
                  }
                },
                undefined,
                { shallow: true, scroll: false }
              );
            }}
            data-testid="chat-chat-team-app-index-folder-path-1"
          />
        </Box>
      )}

      <Flex gap={5} flex={'1 0 0'} h={0} data-testid="chat-chat-team-app-index-flex-3">
        <Flex
          px={[3, 6]}
          flex={'1 0 0'}
          flexDirection={'column'}
          h={'100%'}
          overflowY={'auto'}
          overflowX={'hidden'}
          data-testid="chat-chat-team-app-index-flex-4"
        >
          <Flex
            pt={paths.length > 0 ? 3 : [0, 6]}
            alignItems={'center'}
            gap={3}
            data-testid="chat-chat-team-app-index-flex-5"
          >
            {isPc && (
              <Tabs
                variant="unstyled"
                onChange={(index) => setAppType(tabs[index])}
                data-testid="chat-chat-team-app-index-tabs-1"
              >
                <TabList gap={5} data-testid="chat-chat-team-app-index-tab-list-1">
                  {tabs.map((item, index) => (
                    <Tab
                      key={item}
                      color={appType === item ? 'primary.700' : 'myGray.500'}
                      fontWeight={500}
                      px={0}
                      data-testid="chat-chat-team-app-index-tab-1"
                    >
                      {map[item as keyof typeof map]}
                    </Tab>
                  ))}
                </TabList>
                <TabIndicator
                  mt="-1.5px"
                  height="2px"
                  bg="primary.600"
                  borderRadius="1px"
                  data-testid="chat-chat-team-app-index-tabindicator-tab-1"
                />
              </Tabs>
            )}
            <Box flex={1} data-testid="chat-chat-team-app-index-box-3" />

            {isPc && (
              <SearchInput
                maxW={['auto', '250px']}
                onChange={(e) => setSearchKey(e.target.value)}
                placeholder={t('app:search_app')}
                maxLength={30}
                data-testid="chat-chat-team-app-index-search-2"
              />
            )}
          </Flex>

          <MyBox
            flex={'1 0 0'}
            isLoading={myApps.length === 0 && isFetchingApps}
            data-testid="chat-chat-team-app-index-box-1-1"
          >
            <List appType={appType} data-testid="chat-chat-team-app-index-list-list-1" />
          </MyBox>
        </Flex>
      </Flex>
    </Flex>
  );
};

function ContextRender() {
  return (
    <AppListContextProvider data-testid="chat-chat-team-app-index-applistcontextprovider-list-1">
      <MyApps data-testid="chat-chat-team-app-index-myapps-el-1" />
    </AppListContextProvider>
  );
}

export default ContextRender;
