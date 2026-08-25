import { useSystemStore } from '@/web/common/system/useSystemStore';
import {
  ChatSettingTabOptionEnum,
  ChatSidebarPaneEnum,
  defaultCollapseStatus,
  type CollapseStatusType
} from '@/pageComponents/chat/constants';
import { getChatSetting, getRecentlyUsedApps } from '@/web/core/chat/api';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import type { ChatSettingType } from '@fastgpt/global/core/chat/setting/type';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createContext } from 'use-context-selector';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useMemoizedFn, useMount } from 'ahooks';
import type { GetRecentlyUsedAppsResponseType } from '@fastgpt/global/openapi/core/chat/api';
import type { UserType } from '@fastgpt/global/support/user/type';
import {
  getChatNavigationFromSearch,
  getChatNavigationUrl,
  normalizeChatNavigation,
  type ChatNavigationState
} from './chatRoute';

export type ChatPageContextValue = {
  appId: string;
  pane: ChatSidebarPaneEnum;
  settingTab: ChatSettingTabOptionEnum;
  teamParentId: string;
  handlePaneChange: (
    pane: ChatSidebarPaneEnum,
    _id?: string,
    _tab?: ChatSettingTabOptionEnum
  ) => void;
  handleTeamParentChange: (parentId?: string | null) => void;
  collapse: CollapseStatusType;
  onTriggerCollapse: () => void;
  chatSettings: ChatSettingType | undefined;
  refreshChatSetting: () => Promise<ChatSettingType | undefined>;
  isInitedUser: boolean;
  userInfo: UserType | null;
  myApps: GetRecentlyUsedAppsResponseType;
  refreshRecentlyUsed: () => void;
};

export const ChatPageContext = createContext<ChatPageContextValue>({
  appId: '',
  pane: ChatSidebarPaneEnum.HOME,
  settingTab: ChatSettingTabOptionEnum.HOME,
  teamParentId: '',
  handlePaneChange: () => {},
  handleTeamParentChange: () => {},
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

type ChatPageContextProviderProps = {
  appId: string;
  initialPane?: ChatSidebarPaneEnum | null;
  initialTab?: ChatSettingTabOptionEnum | null;
  initialParentId?: string;
  fromPublish?: string;
  children: React.ReactNode;
};

export const ChatPageContextProvider = ({
  appId: initialAppId,
  initialPane,
  initialTab,
  initialParentId,
  fromPublish,
  children
}: ChatPageContextProviderProps) => {
  const { feConfigs } = useSystemStore();
  const { setSource, setAppId, setNavigationState, lastPane } = useChatStore();
  const { userInfo, initUserInfo } = useUserStore();

  const [navigation, setNavigation] = useState<ChatNavigationState>(() =>
    normalizeChatNavigation({
      appId: initialAppId,
      pane: initialPane,
      tab: initialTab,
      parentId: initialParentId,
      fallbackPane: lastPane || ChatSidebarPaneEnum.HOME
    })
  );
  const [collapse, setCollapse] = useState<CollapseStatusType>(defaultCollapseStatus);
  const [isInitedUser, setIsInitedUser] = useState(false);
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  const syncBrowserUrl = useMemoizedFn(
    (nextNavigation: ChatNavigationState, mode: 'push' | 'replace' = 'replace') => {
      if (typeof window === 'undefined') return;

      const url = getChatNavigationUrl({
        currentUrl: window.location.href,
        navigation: nextNavigation
      });

      // Published chats have app-specific server configuration and retain full navigation semantics.
      if (fromPublish) {
        window.location.assign(url);
        return;
      }

      const currentHistoryState = window.history.state || {};
      const nextRouterUrl = getChatNavigationUrl({
        currentUrl: currentHistoryState.url || url,
        navigation: nextNavigation
      });
      window.history[`${mode}State`](
        {
          ...currentHistoryState,
          url: nextRouterUrl,
          as: url,
          options: { ...currentHistoryState.options, shallow: true }
        },
        '',
        url
      );
    }
  );

  const commitNavigation = useMemoizedFn(
    (nextNavigation: ChatNavigationState, mode: 'push' | 'replace' = 'replace') => {
      // 发布渠道仅展示单个应用的对话，不参与子页面导航
      if (fromPublish) return;

      const current = navigationRef.current;
      if (
        current.appId === nextNavigation.appId &&
        current.pane === nextNavigation.pane &&
        current.tab === nextNavigation.tab &&
        current.parentId === nextNavigation.parentId
      ) {
        return;
      }

      setNavigation(nextNavigation);
      setNavigationState({ appId: nextNavigation.appId, pane: nextNavigation.pane });
      syncBrowserUrl(nextNavigation, mode);
    }
  );

  const { data: myApps = [], refresh: refreshRecentlyUsed } = useRequest(
    () => getRecentlyUsedApps(),
    {
      manual: false,
      errorToast: '',
      refreshDeps: [userInfo?.team?.tmbId],
      pollingInterval: 30000,
      throttleWait: 500
    }
  );

  useMount(async () => {
    setAppId(initialAppId);
    try {
      await initUserInfo();
    } catch (error) {
      console.log('User not logged in:', error);
    } finally {
      setSource('online');
      setAppId(initialAppId);
      setIsInitedUser(true);
    }
  });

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

        const current = navigationRef.current;
        if (!data.enableHome && current.pane === ChatSidebarPaneEnum.HOME) {
          handlePaneChange(ChatSidebarPaneEnum.TEAM_APPS);
          return;
        }

        if (
          current.pane === ChatSidebarPaneEnum.HOME &&
          current.appId !== data.appId &&
          data.quickAppList.every((q) => q._id !== current.appId)
        ) {
          handlePaneChange(ChatSidebarPaneEnum.HOME, data.appId);
        }
      }
    }
  );

  const handlePaneChange = useMemoizedFn(
    (newPane: ChatSidebarPaneEnum, id?: string, tab?: ChatSettingTabOptionEnum) => {
      const current = navigationRef.current;
      // 仅聊天类 pane（HOME/RECENTLY_USED_APPS）需要保留 appId；列表/设置类 pane 切走时清空，避免在列表页持有无关应用上下文
      const nextAppId =
        id ||
        (newPane === ChatSidebarPaneEnum.HOME && chatSettings?.appId
          ? chatSettings.appId
          : '');

      commitNavigation({
        ...current,
        appId: nextAppId,
        pane: newPane,
        tab: tab || current.tab
      });
    }
  );

  const handleTeamParentChange = useMemoizedFn((parentId?: string | null) => {
    commitNavigation(
      {
        ...navigationRef.current,
        pane: ChatSidebarPaneEnum.TEAM_APPS,
        parentId: parentId || ''
      },
      'push'
    );
  });

  useEffect(() => {
    const handlePopState = () => {
      const nextNavigation = getChatNavigationFromSearch({
        search: window.location.search,
        fallback: navigationRef.current
      });
      setNavigation(nextNavigation);
      setNavigationState({ appId: nextNavigation.appId, pane: nextNavigation.pane });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setNavigationState]);

  const onTriggerCollapse = useCallback(() => {
    setCollapse((value) => (value === 0 ? 1 : 0));
  }, []);

  const value: ChatPageContextValue = useMemoEnhance(
    () => ({
      appId: navigation.appId,
      pane: navigation.pane,
      settingTab: navigation.tab,
      teamParentId: navigation.parentId,
      handlePaneChange,
      handleTeamParentChange,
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
      navigation,
      handlePaneChange,
      handleTeamParentChange,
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
