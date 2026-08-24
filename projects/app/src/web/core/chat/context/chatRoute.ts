import { ChatSettingTabOptionEnum, ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';

export type ChatNavigationState = {
  appId: string;
  pane: ChatSidebarPaneEnum;
  tab: ChatSettingTabOptionEnum;
  parentId: string;
};

type ChatNavigationInput = {
  appId?: string | null;
  pane?: ChatSidebarPaneEnum | string | null;
  tab?: ChatSettingTabOptionEnum | string | null;
  parentId?: string | null;
  fallbackPane?: ChatSidebarPaneEnum;
};

const isChatPane = (value: string | null | undefined): value is ChatSidebarPaneEnum =>
  Object.values(ChatSidebarPaneEnum).includes(value as ChatSidebarPaneEnum);

const isSettingTab = (value: string | null | undefined): value is ChatSettingTabOptionEnum =>
  Object.values(ChatSettingTabOptionEnum).includes(value as ChatSettingTabOptionEnum);

export const normalizeChatNavigation = ({
  appId = '',
  pane,
  tab,
  parentId = '',
  fallbackPane = ChatSidebarPaneEnum.HOME
}: ChatNavigationInput): ChatNavigationState => ({
  appId: typeof appId === 'string' ? appId : '',
  pane: isChatPane(pane) ? pane : fallbackPane,
  tab: isSettingTab(tab) ? tab : ChatSettingTabOptionEnum.HOME,
  parentId: typeof parentId === 'string' ? parentId : ''
});

export const getChatNavigationFromSearch = ({
  search,
  fallback
}: {
  search: string;
  fallback: ChatNavigationState;
}): ChatNavigationState => {
  const params = new URLSearchParams(search);

  return normalizeChatNavigation({
    appId: params.has('appId') ? params.get('appId') || '' : fallback.appId,
    pane: params.get('pane') || fallback.pane,
    tab: params.get('tab') || fallback.tab,
    parentId: params.has('parentId') ? params.get('parentId') || '' : fallback.parentId,
    fallbackPane: fallback.pane
  });
};

export const getChatNavigationUrl = ({
  currentUrl,
  navigation
}: {
  currentUrl: string;
  navigation: ChatNavigationState;
}) => {
  const url = new URL(currentUrl, 'http://localhost');

  url.searchParams.set('appId', navigation.appId);
  url.searchParams.set('pane', navigation.pane);

  if (navigation.pane === ChatSidebarPaneEnum.SETTING) {
    url.searchParams.set('tab', navigation.tab);
  } else {
    url.searchParams.delete('tab');
  }

  if (navigation.pane === ChatSidebarPaneEnum.TEAM_APPS && navigation.parentId) {
    url.searchParams.set('parentId', navigation.parentId);
  } else {
    url.searchParams.delete('parentId');
  }

  return `${url.pathname}${url.search}${url.hash}`;
};
