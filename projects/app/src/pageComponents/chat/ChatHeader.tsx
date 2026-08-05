import React, { useState, useCallback } from 'react';
import { Flex, Box, useDisclosure } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Avatar from '@fastgpt/web/components/common/Avatar';
import ToolMenu from './ToolMenu';
import type { ChatItemMiniType } from '@fastgpt/global/core/chat/type';
import { useTranslation } from 'next-i18next';
import { DEFAULT_SYSTEM_TITLE } from '@fastgpt/global/common/system/constants';

import MyTag from '@fastgpt/web/components/common/Tag/index';
import { useContextSelector } from 'use-context-selector';
import { ChatContext } from '@/web/core/chat/context/chatContext';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { AppFolderTypeList, AppTypeEnum } from '@fastgpt/global/core/app/constants';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import { useRouter } from 'next/router';
import {
  type GetResourceFolderListProps,
  type GetResourceListItemResponse
} from '@fastgpt/global/common/parentFolder/type';
import { getMyApps } from '@/web/core/app/api';
import SelectOneResource from '@/components/common/folder/SelectOneResource';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import VariablePopover from '@/components/core/chat/ChatContainer/components/VariablePopover';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { LOGO_ICON } from '@fastgpt/global/common/system/constants';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import type { ChatSettingType } from '@fastgpt/global/core/chat/setting/type';

import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';

const ChatHeader = ({
  history,
  showHistory,
  totalRecordsCount,

  pane,
  chatSettings,
  reserveSpace,
  hideMenu
}: {
  pane: ChatSidebarPaneEnum;
  chatSettings?: ChatSettingType;

  history: ChatItemMiniType[];
  showHistory?: boolean;
  totalRecordsCount: number;
  reserveSpace?: boolean;
  hideMenu?: boolean;
}) => {
  const { t } = useTranslation();
  const { isPc } = useSystem();
  const { source } = useChatStore();
  const { feConfigs } = useSystemStore();

  const chatData = useContextSelector(ChatItemContext, (v) => v.chatBoxData);
  const isVariableVisible = useContextSelector(ChatItemContext, (v) => v.isVariableVisible);
  const isPlugin = chatData.app.type === AppTypeEnum.workflowTool;
  const isShare = source === 'share';
  const chatType = isShare ? ChatTypeEnum.share : ChatTypeEnum.chat;

  return isPc && isPlugin ? null : (
    <Flex
      alignItems={'center'}
      px={[3, 6]}
      minH={['46px', '60px']}
      color={'myGray.900'}
      bg={'blue.25'}
      fontSize={'sm'}
      data-testid="chat-chat-header-flex-1"
    >
      {isPc ? (
        <>
          <PcHeader
            totalRecordsCount={totalRecordsCount}
            title={chatData.title || t('common:core.chat.New Chat')}
            chatModels={chatData.app.chatModels}
            chatId={chatData.chatId || ''}
            data-testid="chat-chat-header-pcheader-header-1"
          />
          <Box flex={1} data-testid="chat-chat-header-box-1" />
        </>
      ) : (
        <MobileHeader
          appId={chatData.appId}
          name={
            pane === ChatSidebarPaneEnum.HOME && !isShare
              ? feConfigs?.systemTitle || DEFAULT_SYSTEM_TITLE
              : chatData.app.name
          }
          avatar={
            pane === ChatSidebarPaneEnum.HOME && !isShare
              ? feConfigs?.systemLogo || LOGO_ICON
              : chatData.app.avatar
          }
          showHistory={showHistory}
          data-testid="chat-chat-header-mobileheader-header-1"
        />
      )}

      <Flex gap={2} alignItems={'center'} data-testid="chat-chat-header-flex-2">
        {!isVariableVisible && (
          <VariablePopover
            chatType={chatType}
            data-testid="chat-chat-header-variablepopover-popover-1"
          />
        )}

        {/* control */}
        {!isPlugin && !hideMenu && (
          <ToolMenu
            history={history}
            reserveSpace={reserveSpace}
            data-testid="chat-chat-header-toolmenu-menu-1"
          />
        )}
      </Flex>
    </Flex>
  );
};

const MobileDrawer = ({ onCloseDrawer, appId }: { onCloseDrawer: () => void; appId: string }) => {
  enum TabEnum {
    recently = 'recently',
    app = 'app'
  }
  const { t } = useTranslation();

  const { setChatId } = useChatStore();
  const myApps = useContextSelector(ChatPageContext, (v) => v.myApps);

  const [currentTab, setCurrentTab] = useState<TabEnum>(TabEnum.recently);

  const getAppList = useCallback(async ({ parentId }: GetResourceFolderListProps) => {
    return getMyApps({ parentId }).then((res) =>
      res.map<GetResourceListItemResponse>((item) => ({
        id: item._id,
        name: item.name,
        avatar: item.avatar,
        isFolder: AppFolderTypeList.includes(item.type)
      }))
    );
  }, []);

  const handlePaneChange = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);

  const onclickApp = (id: string) => {
    handlePaneChange(ChatSidebarPaneEnum.RECENTLY_USED_APPS, id);
    onCloseDrawer();
    setChatId();
  };

  return (
    <Box
      position={'absolute'}
      top={'45px'}
      w={'100vw'}
      h={'calc(100% - 45px)'}
      background={'rgba(0, 0, 0, 0.2)'}
      left={0}
      zIndex={5}
      onClick={() => {
        onCloseDrawer();
      }}
      data-testid="chat-chat-header-box-2"
    >
      {/* menu */}
      <Box
        w={'100vw'}
        px={[2, 5]}
        padding={2}
        onClick={(e) => e.stopPropagation()}
        background={'white'}
        position={'relative'}
        data-testid="chat-chat-header-box-3"
      >
        <LightRowTabs<TabEnum>
          gap={3}
          inlineStyles={{
            px: 2
          }}
          list={[
            { label: t('common:core.chat.Recent use'), value: TabEnum.recently },
            { label: t('app:all_apps'), value: TabEnum.app }
          ]}
          value={currentTab}
          onChange={setCurrentTab}
        />
      </Box>
      <Box
        width={'100%'}
        minH={'10vh'}
        background={'white'}
        onClick={(e) => e.stopPropagation()}
        borderRadius={'0 0 10px 10px'}
        position={'relative'}
        py={3}
        pt={0}
        pb={4}
        h={'65vh'}
        data-testid="chat-chat-header-box-4"
      >
        {/* history */}
        {currentTab === TabEnum.recently && (
          <Box px={3} overflow={'auto'} h={'100%'} data-testid="chat-chat-header-box-5">
            {Array.isArray(myApps) &&
              myApps.map((item) => (
                <Flex justify={'center'} key={item.appId} data-testid="chat-chat-header-flex-3">
                  <Flex
                    py={2.5}
                    px={2}
                    width={'100%'}
                    borderRadius={'md'}
                    alignItems={'center'}
                    {...(item.appId === appId
                      ? {
                          backgroundColor: 'primary.50 !important',
                          color: 'primary.600'
                        }
                      : {
                          onClick: () => onclickApp(item.appId)
                        })}
                    data-testid="chat-chat-header-flex-4"
                  >
                    <Avatar
                      src={item.avatar}
                      w={'24px'}
                      borderRadius={'sm'}
                      data-testid="chat-chat-header-avatar-1"
                    />
                    <Box ml={2} className={'textEllipsis'} data-testid="chat-chat-header-box-6">
                      {item.name}
                    </Box>
                  </Flex>
                </Flex>
              ))}
          </Box>
        )}
        {currentTab === TabEnum.app && (
          <SelectOneResource
            value={appId}
            onSelect={(item) => {
              if (!item) return;
              onclickApp(item.id);
            }}
            server={getAppList}
            data-testid="chat-chat-header-selectoneresource-select-1"
          />
        )}
      </Box>
    </Box>
  );
};

const MobileHeader = ({
  showHistory,
  name,
  avatar,
  appId
}: {
  showHistory?: boolean;
  avatar: string;
  name: string;
  appId: string;
}) => {
  const router = useRouter();
  const onOpenSlider = useContextSelector(ChatContext, (v) => v.onOpenSlider);
  const { isOpen: isOpenDrawer, onToggle: toggleDrawer, onClose: onCloseDrawer } = useDisclosure();
  const isShareChat = router.pathname === '/chat/share';

  return (
    <>
      {showHistory && (
        <MyIcon
          name={'core/chat/sidebar/menu'}
          w={'20px'}
          h={'20px'}
          color={'myGray.900'}
          onClick={onOpenSlider}
          data-testid="chat-chat-header-icon-1"
        />
      )}
      <Flex
        px={3}
        alignItems={'center'}
        flex={'1 0 0'}
        w={0}
        justifyContent={'center'}
        data-testid="chat-chat-header-flex-5"
      >
        <Flex alignItems={'center'} onClick={toggleDrawer} data-testid="chat-chat-header-flex-6">
          <Avatar
            borderRadius={'sm'}
            src={avatar}
            w={'1rem'}
            data-testid="chat-chat-header-avatar-2"
          />

          <Box ml={1} className="textEllipsis" data-testid="chat-chat-header-box-7">
            {name}
          </Box>

          {isShareChat ? null : (
            <MyIcon
              name={'core/chat/chevronSelector'}
              w={'1.25rem'}
              color={isOpenDrawer ? 'primary.600' : 'myGray.900'}
              data-testid="chat-chat-header-icon-2"
            />
          )}
        </Flex>
      </Flex>

      {isOpenDrawer && !isShareChat && (
        <MobileDrawer
          appId={appId}
          onCloseDrawer={onCloseDrawer}
          data-testid="chat-chat-header-mobiledrawer-drawer-1"
        />
      )}
    </>
  );
};

export const PcHeader = ({
  title,
  chatModels,
  totalRecordsCount,
  chatId
}: {
  title: string;
  chatModels?: string[];
  totalRecordsCount: number;
  chatId: string;
}) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();

  return (
    <>
      <MyTooltip
        label={chatId ? t('common:chat_chatId', { chatId }) : ''}
        shouldWrapChildren={false}
        data-testid="chat-chat-header-tooltip-1"
      >
        <Box
          mr={3}
          maxW={'200px'}
          className="textEllipsis"
          color={'myWhite.1000'}
          fontWeight={600}
          fontSize={'14px'}
          cursor={'pointer'}
          onClick={() => {
            copyData(chatId);
          }}
          data-testid="chat-chat-header-box-8"
        >
          {title}
        </Box>
      </MyTooltip>
      {totalRecordsCount !== 0 && (
        <MyTag colorSchema="lightBlue" data-testid="chat-chat-header-tag-1">
          <MyIcon name={'history'} w={'14px'} data-testid="chat-chat-header-icon-3" />
          <Box ml={1} data-testid="chat-chat-header-box-9">
            {t('common:core.chat.History Amount', { amount: totalRecordsCount })}
          </Box>
        </MyTag>
      )}
      {/* {!!chatModels && chatModels.length > 0 && (
        <MyTooltip label={chatModels.join(',')} data-testid="chat-chat-header-tooltip-2">
          <MyTag ml={2} colorSchema={'green'} data-testid="chat-chat-header-tag-2">
            <MyIcon name={'core/chat/chatModelTag'} w={'14px'}  data-testid="chat-chat-header-icon-4"/>
            <Box ml={1} maxW={'200px'} className="textEllipsis" data-testid="chat-chat-header-box-10">
              {chatModels.join(',')}
            </Box>
          </MyTag>
        </MyTooltip>
      )} */}
    </>
  );
};

export default ChatHeader;
