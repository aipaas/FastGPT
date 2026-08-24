import { useSystemStore } from '@/web/common/system/useSystemStore';
import type { ChatSettingTabOptionEnum } from '@/pageComponents/chat/constants';
import {
  ChatSidebarPaneEnum,
  defaultCollapseStatus,
  type CollapseStatusType
} from '@/pageComponents/chat/constants';
import { getChatSetting } from '@/web/core/chat/api';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import type { ChatSettingType } from '@fastgpt/global/core/chat/setting/type';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createContext } from 'use-context-selector';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { getRecentlyUsedApps } from '@/web/core/chat/api';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useLatest, useMount } from 'ahooks';
import type { GetRecentlyUsedAppsResponseType } from '@fastgpt/global/openapi/core/chat/api';
import type { UserType } from '@fastgpt/global/support/user/type';
import { canShallowRouteInChat, getChatRouteQuery } from './chatRoute';

export type ChatPageContextValue = {
  // Pane & collapse
  appId: string;
  pane: ChatSidebarPaneEnum;
  handlePaneChange: (
    pane: ChatSidebarPaneEnum,
    _id?: string,
    _tab?: ChatSettingTabOptionEnum
  ) => void;
  collapse: CollapseStatusType;
  onTriggerCollapse: () => void;
  // Chat settings
  chatSettings: ChatSettingType | undefined;
  refreshChatSetting: () => Promise<ChatSettingType | undefined>;

  // User & apps
  isInitedUser: boolean;
  userInfo: UserType | null;
  myApps: GetRecentlyUsedAppsResponseType;
  refreshRecentlyUsed: () => void;
};

export const ChatPageContext = createContext<ChatPageContextValue>({
  appId: '',
  pane: ChatSidebarPaneEnum.HOME,
  handlePaneChange: () => {},
  collapse: defaultCollapseStatus,
  onTriggerCollapse: () => {},
  chatSettings: undefined,
  refreshChatSetting: function (): Promise<ChatSettingType | undefined> {
    throw new Error('Function not implemented.');
  },
  isInitedUser: false,
  userInfo: null,
  myApps: [],
  refreshRecentlyUsed: () => {}
});

export const ChatPageContextProvider = ({
  appId: routeAppId,
  children
}: {
  appId: string;
  children: React.ReactNode;
}) => {
  const router = useRouter();
  const { feConfigs } = useSystemStore();
  const { setSource, setAppId, setLastPane, setLastChatAppId, lastPane } = useChatStore();
  const { userInfo, initUserInfo } = useUserStore();

  const { pane = lastPane || ChatSidebarPaneEnum.HOME } = router.query as {
    pane: ChatSidebarPaneEnum;
  };

  const [collapse, setCollapse] = useState<CollapseStatusType>(defaultCollapseStatus);
  const [isInitedUser, setIsInitedUser] = useState(false);

  // Get recently used apps
  const { data: myApps = [], refresh: refreshRecentlyUsed } = useRequest(
    () => getRecentlyUsedApps(),
    {
      manual: false,
      errorToast: '',
      refreshDeps: [userInfo?.team?.tmbId],
      pollingInterval: 30000,
      throttleWait: 500 // 500ms throttle
    }
  );

  // Initialize user info
  useMount(async () => {
    setAppId(routeAppId);
    try {
      await initUserInfo();
    } catch (error) {
      console.log('User not logged in:', error);
    } finally {
      setSource('online');
      // setSource may restore the last app. The route remains authoritative on /chat.
      setAppId(routeAppId);
      setIsInitedUser(true);
    }
  });

  // Sync appId to store as route/appId changes
  useEffect(() => {
    setAppId(routeAppId);
  }, [routeAppId, setAppId]);

  const { data: chatSettings, runAsync: refreshChatSetting } = useRequest(
    async () => {
      if (!feConfigs.isPlus) return;
      return await getChatSetting();
    },
    {
      manual: false,
      refreshDeps: [feConfigs.isPlus],
      onSuccess: (data) => {
        if (!data) return;

        if (!data.enableHome && pane === ChatSidebarPaneEnum.HOME) {
          handlePaneChange(ChatSidebarPaneEnum.TEAM_APPS);
          return;
        }

        if (
          pane === ChatSidebarPaneEnum.HOME &&
          routeAppId !== data.appId &&
          data.quickAppList.every((q) => q._id !== routeAppId)
        ) {
          handlePaneChange(ChatSidebarPaneEnum.HOME, data.appId);
        }
      }
    }
  );

  const lastestPane = useLatest(pane);
  const handlePaneChange = useCallback(
    async (newPane: ChatSidebarPaneEnum, id?: string, tab?: ChatSettingTabOptionEnum) => {
      if (newPane === lastestPane.current && !id && !tab) return;

      const _id = (() => {
        if (id) return id;

        const hiddenAppId = chatSettings?.appId;
        if (newPane === ChatSidebarPaneEnum.HOME && hiddenAppId) {
          return hiddenAppId;
        }

        return '';
      })();

      setAppId(_id);
      setLastPane(newPane);
      setLastChatAppId(_id);

      const query = getChatRouteQuery({
        currentQuery: router.query,
        appId: _id,
        pane: newPane,
        tab
      });

      await router.replace(
        {
          pathname: router.pathname,
          query
        },
        undefined,
        {
          // Published chats depend on app-specific server props and retain full routing.
          shallow: canShallowRouteInChat({
            pathname: router.pathname,
            fromPublish: router.query.fromPublish
          }),
          scroll: false
        }
      );
    },
    [lastestPane, router, setAppId, setLastPane, setLastChatAppId, chatSettings?.appId]
  );

  useEffect(() => {
    if (!Object.values(ChatSidebarPaneEnum).includes(pane)) {
      handlePaneChange(ChatSidebarPaneEnum.HOME);
    }
  }, [pane, handlePaneChange]);

  const onTriggerCollapse = useCallback(() => {
    setCollapse(collapse === 0 ? 1 : 0);
  }, [collapse]);

  const value: ChatPageContextValue = useMemoEnhance(
    () => ({
      appId: routeAppId,
      pane,
      handlePaneChange,
      collapse,
      onTriggerCollapse,
      chatSettings,
      refreshChatSetting,
      isInitedUser,
      userInfo,
      myApps,
      refreshRecentlyUsed
    }),
    [
      routeAppId,
      pane,
      handlePaneChange,
      collapse,
      onTriggerCollapse,
      chatSettings,
      refreshChatSetting,
      isInitedUser,
      userInfo,
      myApps,
      refreshRecentlyUsed
    ]
  );

  return <ChatPageContext.Provider value={value}>{children}</ChatPageContext.Provider>;
};
